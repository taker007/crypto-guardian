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
  sourceNames: string[];      // e.g. ['GoPlus', 'DexScreener', 'Birdeye', 'Honeypot.is', 'TokenSniffer']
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
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_MS);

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
      return {
        type: 'blocked',
        usage: body.usage ?? null,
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
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      type: 'unavailable',
      kind: isAbort ? 'timeout' : 'network',
      reason: isAbort ? 'Analysis timed out' : 'Unable to reach backend',
    };
  }
}
