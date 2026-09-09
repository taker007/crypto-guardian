// =============================================================================
// CRYPTO GUARDIAN - TYPE DEFINITIONS
// =============================================================================

/**
 * Risk level types returned by the analysis
 */
// MEDIUM was absent until Phase 6C, and its absence had teeth. The H1 hotfix
// deliberately changed an inconclusive sell simulation from HIGH to MEDIUM —
// "we could not find out" must not read as "the answer is bad". But the Snap
// could not represent MEDIUM, and mapRiskLevel's `default:` sent it to HIGH,
// so the hotfix was undone at this boundary. See index.tsx mapRiskLevel.
export type RiskLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

/**
 * Tradeability status types
 */
export type Tradeability = 'VERIFIED' | 'UNVERIFIED' | 'BLOCKED_BY_CONTRACT';

/**
 * Token analysis result structure
 */
export interface TokenAnalysis {
  riskLevel: RiskLevel;
  tradeability: Tradeability;
  // Paid tier fields (optional)
  reason?: string;
  meaning?: string;
  observations?: string[];
  warnings?: string[];
  // Intelligence-enriched fields (optional, from aggregator)
  tokenName?: string;
  tokenSymbol?: string;
  confidencePercent?: number;    // 0-100
  sourcesUsed?: number;
  sourceNames?: string[];        // e.g. ['GoPlus', 'DexScreener', 'Birdeye']
  intelObservations?: string[];  // Real observations from risk flags
  recommendation?: string;       // 'SAFE' | 'CAUTION' | 'DANGEROUS'
  riskSummary?: string;          // Human-readable risk summary
  confidenceExplanation?: string; // e.g. "Confidence: 87% based on 7 sources"
  intelReportUrl?: string;       // Link to full intel report
}

// =============================================================================
// USAGE & CONVERSION SIGNALS (from /api/scan response)
// =============================================================================

/**
 * Usage signals — always present in /api/scan response
 */
export interface UsageSignals {
  totalScans: number;
  dailyScans: number;
  remainingLifetime: number | null;
  remainingDaily: number | null;
  isUnlimited: boolean;
  tier: 'FREE' | 'PRO' | 'ELITE';
}

/**
 * Conversion signals — guide when/how to show upgrade prompts
 */
export interface ConversionSignals {
  stage: 'EARLY' | 'MID' | 'LATE' | 'BLOCKED';
  approachingLimit: boolean;
  softPrompt: boolean;
  hardBlock: boolean;
  recommendedAction: 'NONE' | 'SIGNUP' | 'UPGRADE';
  isAnonymous: boolean;
  channelHints?: {
    snapEligible?: boolean;
  };
}

// =============================================================================
// SCAN OUTCOME — structured result from backend connector
// =============================================================================

/** Successful scan with data */
export interface ScanSuccess {
  type: 'success';
  data: import('./backend').ScanResponse;
  usage: UsageSignals | null;
  conversion: ConversionSignals | null;
}

/** Scan blocked by rate limit / usage limit */
export interface ScanBlocked {
  type: 'blocked';
  usage: UsageSignals | null;
  conversion: ConversionSignals | null;
}

/**
 * The target is not a token contract.
 *
 * `addressClass` comes from the BACKEND, which is the only party that can
 * answer it authoritatively — it holds the chain connection. The Snap must not
 * re-derive this.
 *
 * The distinction matters because `eth_getCode !== '0x'` is NOT sufficient to
 * call something a token contract. An EIP-7702 delegated EOA is an ordinary
 * wallet that has set its code to `0xef0100 ‖ <address>`; it therefore HAS
 * bytecode. Before the H1 backend hotfix such a wallet was run through ERC-20
 * honeypot simulation, the sell simulation failed as it must for a wallet, and
 * the customer was told their own smart wallet was a CONFIRMED honeypot.
 */
export interface ScanNonContract {
  type: 'non-contract';
  addressClass: 'eoa' | 'delegated-eoa' | 'unknown';
  /** EIP-7702 delegation target, when the backend supplies it. */
  delegatesTo?: string;
  /** Backend-supplied explanation, safe to show. */
  detail?: string;
}

/**
 * The analysis could not be completed. This is an OPERATIONAL state and must
 * never be rendered as a security verdict in either direction — not HIGH
 * ("dangerous"), and not LOW ("safe"). `kind` exists so the UI can be specific
 * about what went wrong without ever implying something about the token.
 */
/**
 * `rate-limited` is separated from `blocked` deliberately. A 429 is not
 * automatically a quota state: crypto-intel answers 429 when REDIS IS DOWN
 * (scanRateLimiter.ts:580,685 -> paywallResponse(..., 'SERVICE_UNAVAILABLE')),
 * and the snap-platform gateway answers 429 for a 60-second per-IP limit
 * (redis-rate-limit.ts:90). Both rendered "You have used your available free
 * scans" with a signup CTA, to users who had used none.
 */
export interface ScanUnavailable {
  type: 'unavailable';
  kind:
    | 'timeout'
    | 'server-error'
    | 'network'
    | 'malformed'
    | 'analysis-unavailable'
    | 'rate-limited';
  reason?: string;
}

/** The target itself was rejected as malformed. Not a security verdict. */
export interface ScanInvalidInput {
  type: 'invalid-input';
  reason?: string;
}

/**
 * Union of every scan outcome. The six variants map one-to-one onto the six
 * semantic categories the product requires be kept distinct:
 *
 *   success       → a completed analysis with evidence (the ONLY variant that
 *                   may carry a security verdict)
 *   non-contract  → not a token; nothing to say about token risk
 *   blocked       → quota / paywall; a billing state, not a risk state
 *   unavailable   → operational failure; we could not find out
 *   invalid-input → the caller's target was malformed
 *
 * "Incomplete analysis" is deliberately NOT a variant: it is a property of a
 * SUCCESSFUL response (the backend answered, but with thin coverage), so it is
 * carried on the success path and surfaced by the renderer.
 */
/**
 * The target resolved to a liquidity pool whose underlying token could not be
 * identified. The backend answers this with **HTTP 200** and
 * `risk.level: 'UNKNOWN'` (scan.ts:1403-1415), which is why it needs its own
 * outcome: routing on `response.ok` alone classified it as a successful
 * analysis, and `mapRiskLevel('UNKNOWN')` then fabricated a HIGH verdict for
 * an address the backend explicitly declined to assess.
 */
export interface ScanPoolUnresolved {
  type: 'pool-unresolved';
  poolId?: string;
  chain?: string;
  reason?: string;
}

export type ScanOutcome =
  | ScanSuccess
  | ScanBlocked
  | ScanNonContract
  | ScanUnavailable
  | ScanInvalidInput
  | ScanPoolUnresolved;
