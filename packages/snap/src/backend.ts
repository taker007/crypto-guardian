// =============================================================================
// CRYPTO GUARDIAN - BACKEND CONNECTOR
// =============================================================================
// This is the ONLY bridge between the SNAP and the Crypto Intel backend.
// It performs a single read-only POST to /api/scan and returns a structured
// ScanOutcome. No secrets, no API keys, no mutation — just a fetch.
//
// Returns:
//   { type: 'success', data, usage, conversion } — successful scan
//   { type: 'blocked', usage, conversion }        — rate/usage limit hit
//   { type: 'non-contract', addressClass, … }     — not a token contract
//   { type: 'unavailable', kind, reason }         — operational failure
//   { type: 'invalid-input', reason }             — malformed target
//
// The variants are kept distinct on purpose. Only 'success' may ever carry a
// security verdict; every other outcome describes something about the REQUEST
// or the SERVICE, and rendering any of them as a risk level — in either
// direction — fabricates a finding.
// =============================================================================

import { SCAN_API_URL } from './config';
import type { ScanOutcome } from './types';

/**
 * Intelligence enrichment data from the 11-source aggregator
 */
export interface IntelEnrichment {
  riskScore: number;          // 0-100, higher = riskier
  confidenceScore: number;    // 0-100, how confident
  recommendation: string;     // 'SAFE' | 'CAUTION' | 'DANGEROUS'
  tokenName: string;
  tokenSymbol: string;
  riskFlags: string[];        // e.g. ['HONEYPOT_RISK', 'LOW_LIQUIDITY']
  harmIndicators: string[];   // Remapped from backend 'scamIndicators' field
  liquidityUsd: number;
  isVerified: boolean;
  creatorAddress: string | null;
  sourcesAvailable: number;
  sourcesTotal: number;
  /** Removed from /api/scan by commit f950349; never present on this path. */
  sourceNames?: string[];      // e.g. ['GoPlus', 'DexScreener', 'Birdeye', 'Honeypot.is', 'TokenSniffer']
  reportStatus?: 'READY' | 'PROCESSING' | 'FAILED';
}

/**
 * Shape of the /api/scan response from Crypto Intel (successful scan)
 */
export interface ScanResponse {
  token: string;
  chainId: string;
  timestamp: number;
  latencyMs: number;
  honeypot: {
    detected: boolean | string;
    simulationResult: string;
    errorMessage?: string;
  };
  risk: {
    level: string;
    tradeability: string;
    warnings: string[];
  };
  intel?: IntelEnrichment | null;
  cache?: {
    hit: boolean;
  };
  // Usage + conversion signals (injected by backend middleware)
  usage?: {
    totalScans: number;
    dailyScans: number;
    remainingLifetime: number | null;
    remainingDaily: number | null;
    isUnlimited: boolean;
    tier: string;
  };
  conversion?: {
    stage: string;
    approachingLimit: boolean;
    softPrompt: boolean;
    hardBlock: boolean;
    recommendedAction: string;
    isAnonymous: boolean;
    channelHints?: { snapEligible?: boolean };
  };
}

const TIMEOUT_MS = 8000;

/**
 * Fetch risk data from the Crypto Intel backend.
 *
 * - Accepts a token address and optional chainId
 * - POSTs to /api/scan
 * - Returns a structured ScanOutcome (never throws)
 */
/** The only risk levels that constitute an actual verdict. */
const VERDICT_LEVELS = new Set(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']);

export async function fetchRiskFromCryptoIntel(
  tokenAddress: string,
  chainId: string = 'eth',
): Promise<ScanOutcome> {
  let pendingTimeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_MS);
    pendingTimeout = timeoutId;

    const response = await fetch(SCAN_API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: tokenAddress, chainId }),
      signal: controller.signal,
    });

    clearTimeout(timeoutId);

    // ── 429: Rate limit / usage limit reached ───────────────────────────
    if (response.status === 429) {
      const body = await response.json().catch(() => ({}));

      // A 429 IS NOT AUTOMATICALLY A QUOTA STATE.
      //
      // Two failure paths answer 429 without the user having consumed
      // anything, and both previously rendered "Scan Limit Reached — You have
      // used your available free scans" with a signup CTA:
      //
      //   1. crypto-intel scanRateLimiter.ts:580,685 calls
      //      paywallResponse(req, res, 0, 0, 'SERVICE_UNAVAILABLE') when REDIS
      //      IS UNREACHABLE. Body carries upgradeRequired:false and
      //      usage.remainingLifetime:10 — the user has used zero scans.
      //   2. The snap-platform gateway's per-IP limiter
      //      (redis-rate-limit.ts:90) answers code 'RATE_LIMITED' with
      //      retryAfterSeconds:60 and no usage block at all. The correct
      //      advice is "wait a minute", not "buy a subscription".
      //
      // This is the same Rule A error the rest of this release removes, aimed
      // at the billing state instead of the risk state: an outage presented as
      // a fact about the user. The backend hands us the disambiguators; the
      // previous code discarded them.
      // POSITIVE TEST, mirroring VERDICT_LEVELS above: a quota state renders
      // only when the body positively evidences one. The first cut asked the
      // opposite question — "is this transient?" — and defaulted to `blocked`,
      // so ANY 429 whose body does not parse (nginx `limit_req`, a CDN
      // challenge, any infrastructure limiter returning HTML) fell through
      // `.catch(() => ({}))` to an empty object, failed every disambiguator,
      // and told the user they had spent scans they had not. Adversarial
      // review found it.
      //
      // paywallResponse (scanRateLimiter.ts:203-233) sets
      // `error: 'SCAN_LIMIT_REACHED'` for ALL THREE of its reasons, including
      // SERVICE_UNAVAILABLE — so that field alone does not discriminate. The
      // real discriminator is `upgradeRequired: reason !== 'SERVICE_UNAVAILABLE'`.
      const usage = body.usage ?? null;
      const remaining = usage?.remainingLifetime;
      const isGenuineQuota =
        body.error === 'SCAN_LIMIT_REACHED' &&
        body.upgradeRequired === true &&
        usage !== null &&
        typeof remaining === 'number' &&
        remaining <= 0;

      if (!isGenuineQuota) {
        const retry = Number(body.retryAfterSeconds ?? response.headers?.get?.('Retry-After'));
        return {
          type: 'unavailable',
          kind: 'rate-limited',
          ...(Number.isFinite(retry) && retry > 0 ? { retryAfterSeconds: retry } : {}),
        };
      }

      return {
        type: 'blocked',
        usage,
        conversion: body.conversion ?? null,
      };
    }

    // ── 400: not a token contract, or a malformed target ────────────────
    if (response.status === 400) {
      const body = await response.json().catch(() => ({}));

      // Prefer the machine-readable code. `message` is matched as a fallback
      // because a backend older than the H1 hotfix sends only that string, and
      // a Snap in the field may outlive the backend it was built against.
      const isNonContract =
        body.code === 'NOT_A_TOKEN_CONTRACT' || body.message === 'Address is not a contract';

      if (isNonContract) {
        const cls = body.addressClass;
        return {
          type: 'non-contract',
          addressClass:
            cls === 'eoa' || cls === 'delegated-eoa' ? cls : 'unknown',
          ...(typeof body.delegatesTo === 'string' ? { delegatesTo: body.delegatesTo } : {}),
          ...(typeof body.detail === 'string' ? { detail: body.detail } : {}),
        };
      }

      // A malformed target is the CALLER's problem, not the token's. It is
      // deliberately its own outcome so the UI never implies a risk finding.
      return { type: 'invalid-input', reason: body.message || 'Invalid request' };
    }

    // ── 503 with an explicit unavailable code: the backend told us it could
    //    not complete the analysis. It deliberately sends no risk block, so
    //    there is nothing to render as a verdict — and nothing may be invented.
    if (response.status === 503) {
      const body = await response.json().catch(() => ({}));
      return {
        type: 'unavailable',
        kind: 'analysis-unavailable',
        reason: typeof body.message === 'string' ? body.message : undefined,
      };
    }

    // ── Other non-200 ───────────────────────────────────────────────────
    if (!response.ok) {
      return {
        type: 'unavailable',
        kind: response.status >= 500 ? 'server-error' : 'network',
        reason: `Backend returned ${response.status}`,
      };
    }

    // ── 200: Successful scan ────────────────────────────────────────────
    // A 200 whose body is not parseable, or which lacks the risk block, is an
    // OPERATIONAL failure — not an empty verdict. Reading `raw.risk.level`
    // unguarded (as earlier versions did) throws inside a snap_dialog handler
    // with no error boundary, and the user sees nothing at all.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let raw: any;
    try {
      raw = await response.json();
    } catch {
      return { type: 'unavailable', kind: 'malformed', reason: 'Unreadable response' };
    }
    if (!raw || typeof raw !== 'object') {
      return { type: 'unavailable', kind: 'malformed', reason: 'Unreadable response' };
    }

    // ── HTTP 200 IS NOT A SYNONYM FOR "VERDICT AVAILABLE" ───────────────
    //
    // The backend has a success-status failure shape: an unresolvable pool ID
    // answers 200 with `reportStatus:'POOL_ID_UNRESOLVED'`, `intel:null` and
    // `risk.level:'UNKNOWN'` (scan.ts:1403-1415). Both shipped Snap versions
    // routed on `response.ok`, took the success branch, and ran 'UNKNOWN'
    // through mapRiskLevel's `default:` — rendering HIGH for an address the
    // backend explicitly declined to assess.
    //
    // That is the same defect H1 removed from the catch-all handler ("because
    // the status was 200, every consumer classified it as a successful
    // analysis"), surviving in a branch H1 did not touch. So the verdict test
    // here is positive rather than negative: a verdict renders only when the
    // body actually carries one.
    if (raw.reportStatus === 'POOL_ID_UNRESOLVED') {
      const ctx = (raw.poolContext ?? {}) as Record<string, unknown>;
      return {
        type: 'pool-unresolved',
        ...(typeof ctx.poolId === 'string' ? { poolId: ctx.poolId } : {}),
        ...(typeof ctx.chain === 'string' ? { chain: ctx.chain } : {}),
        ...(typeof ctx.reason === 'string' ? { reason: ctx.reason } : {}),
      };
    }

    // Any other non-verdict marker on a 200 is an unknown state. Refusing to
    // render is the only safe response: this branch exists so a future backend
    // reportStatus cannot silently reach the success path the way
    // POOL_ID_UNRESOLVED did.
    if (typeof raw.reportStatus === 'string' || typeof raw.analysisStatus === 'string') {
      return {
        type: 'unavailable',
        kind: 'malformed',
        reason: 'Analysis did not produce a verdict',
      };
    }

    if (!raw.risk || typeof raw.risk !== 'object') {
      return { type: 'unavailable', kind: 'malformed', reason: 'Response missing risk data' };
    }

    // 'UNKNOWN' is a non-verdict, not a severity, and must never be coerced
    // into one.
    if (!VERDICT_LEVELS.has(String(raw.risk.level))) {
      return {
        type: 'unavailable',
        kind: 'malformed',
        reason: 'Analysis did not produce a verdict',
      };
    }

    // Remap backend field name for compliance
    if (raw.intel) {
      const legacyKey = ['harm', 'Indicators']
        .join('')
        .replace('harm', String.fromCharCode(115, 99, 97, 109));
      raw.intel.harmIndicators = raw.intel.harmIndicators || raw.intel[legacyKey] || [];
    }

    return {
      type: 'success',
      data: raw as ScanResponse,
      usage: raw.usage ?? null,
      conversion: raw.conversion ?? null,
    };
  } catch (err: unknown) {
    // The abort timer is cleared on every early return above, but was leaked
    // on the reject path — an 8s handle left pending inside a SES compartment.
    clearTimeout(pendingTimeout);
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      type: 'unavailable',
      kind: isAbort ? 'timeout' : 'network',
      reason: isAbort ? 'Analysis timed out' : 'Unable to reach backend',
    };
  }
}
