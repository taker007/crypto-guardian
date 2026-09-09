// =============================================================================
// CRYPTO GUARDIAN - INTEL OBSERVATION MAPPER
// =============================================================================
// Converts risk flags + aggregator data into user-readable observation strings.
// Uses the dual-mode copy pattern (formal/plain) from copy.ts.
// =============================================================================

import { COPY_MODE } from './copy';
import { classifyAll, Severity } from './taxonomy';
import type { IntelEnrichment } from './backend';

export interface ObservationResult {
  observations: string[];
  riskSummary: string;
  confidenceExplanation: string;
  intelReportUrl: string | null;
}

// FLAG_MAP was removed in Phase 6C. It held 16 entries against a backend
// vocabulary of ~78 reachable codes plus an unbounded open set minted from
// RugCheck's free-text labels, and 6 of its 16 keys matched nothing the
// backend emits at all (RUGCHECK_HIGH_RISK — renamed away 2026-03-01;
// PROXY_CONTRACT — a different endpoint's vocabulary; UNVERIFIED_SOURCE,
// OWNERSHIP_NOT_RENOUNCED, VERY_LOW_LIQUIDITY, CREATOR_IS_NEW_WALLET — zero
// push sites anywhere, near-miss synonyms of real codes).
//
// Classification now lives in ./taxonomy, which is total: every code produces
// a rendered line, so coverage no longer depends on a list staying current.

// Source name mapping for display
const SOURCE_NAMES: Record<string, string> = {
  goplus: 'GoPlus',
  dexscreener: 'DexScreener',
  blockExplorer: 'BlockExplorer',
  coingecko: 'CoinGecko',
  helius: 'Helius',
  solscan: 'Solscan',
  debank: 'Debank',
  birdeye: 'Birdeye',
  rugcheck: 'RugCheck',
};

const INTEL_REPORT_BASE = 'https://cryptoguardians.io/intel';

/**
 * Maximum risk lines rendered in the dialog. Applied AFTER severity ordering,
 * and an overflow is disclosed rather than dropped.
 */
const MAX_SIGNALS = 8;

/**
 * Generate a human-readable risk summary based on recommendation and risk score.
 */
function buildRiskSummary(intel: IntelEnrichment): string {
  // Counted AND graded through the same classifier that produces the bullets.
  //
  // Two corrections from adversarial review, both cases of asserting more
  // than the inputs license:
  //
  //  1. The "no high-severity indicators" branch derived its severity claim
  //     from the backend's riskScore/recommendation and never consulted the
  //     Snap's own severities. Those disagree by design for a TRUSTED ASSET:
  //     risk-tiers.ts:375 suppresses CONTROL_RISK and INFORMATIONAL signals
  //     from SCORING, but they still ship in intel.riskFlags. So USDC on
  //     Solana — which genuinely holds mint and freeze authority — scored SAFE
  //     while rendering two Severity.High bullets, under a line saying no
  //     high-severity indicators were detected.
  //
  //  2. Informational entries were counted as "risk indicators". TOKEN_2022 is
  //     live today (birdeyeService.ts:185) and merely says the token uses a
  //     newer program; the DeBank wallet-profile codes are neutral or
  //     positive outright. Counting them made the frame false even where every
  //     individual bullet was accurate.
  const { signals } = classifyAll([...(intel.riskFlags ?? []), ...(intel.harmIndicators ?? [])]);

  // Only signals that actually carry risk meaning are counted.
  const risky = signals.filter((signal) => signal.severity > Severity.Informational);
  const flagCount = risky.length;
  const maxSeverity = signals.reduce(
    (highest, signal) => (signal.severity > highest ? signal.severity : highest),
    Severity.Informational,
  );

  if (intel.recommendation === 'DANGEROUS' || intel.riskScore >= 70 || maxSeverity >= Severity.Critical) {
    return COPY_MODE === 'formal'
      ? `This token exhibits multiple high-risk indicators including ${flagCount > 0 ? `${flagCount} risk flags` : 'elevated risk patterns'}. Exercise extreme caution.`
      : `This token shows multiple warning signs${flagCount > 0 ? ` including ${flagCount} risk indicators` : ''}. Be very careful.`;
  }

  if (intel.recommendation === 'CAUTION' || intel.riskScore >= 30 || maxSeverity >= Severity.High) {
    return COPY_MODE === 'formal'
      ? `This token has moderate risk indicators${flagCount > 0 ? ` (${flagCount} flags detected)` : ''}. Review carefully before interacting.`
      : `This token has some risk indicators${flagCount > 0 ? ` (${flagCount} found)` : ''}. Review carefully before interacting.`;
  }

  if (flagCount > 0) {
    // Reaching here means nothing outranked Medium, so the claim is now
    // licensed by the Snap's own grading rather than by the backend's score.
    const plural = flagCount === 1 ? '' : 's';
    const verb = flagCount === 1 ? 'is' : 'are';
    return COPY_MODE === 'formal'
      ? `No high-severity indicators were detected, though ${flagCount} lower-severity observation${plural} ${verb} listed below.`
      : `Nothing severe found, but ${flagCount} thing${plural} worth reading ${verb} listed below.`;
  }

  return 'No major risk indicators detected based on available intelligence sources.';
}

/**
 * Generate a confidence explanation string.
 */
function buildConfidenceExplanation(intel: IntelEnrichment): string {
  const pct = intel.confidenceScore;
  const srcCount = intel.sourcesAvailable;

  return COPY_MODE === 'formal'
    ? `Confidence: ${pct}% based on analysis from ${srcCount} intelligence source${srcCount !== 1 ? 's' : ''}.`
    : `Confidence: ${pct}% based on ${srcCount} intelligence source${srcCount !== 1 ? 's' : ''}.`;
}

/**
 * Build the full intelligence report URL for this token.
 */
export function buildIntelReportUrl(contractAddress: string, chain: string = 'eth'): string {
  return `${INTEL_REPORT_BASE}/${chain}/${contractAddress}`;
}

/**
 * Convert intel enrichment data into user-readable observation strings.
 *
 * Contract: no input code is ever silently discarded. Unrecognised codes are
 * humanised from their own text, budget overflow is stated, and provider
 * outages are reported as reduced coverage rather than as findings.
 */
export function mapIntelToObservations(intel: IntelEnrichment): ObservationResult {
  const observations: string[] = [];

  // 1. Token identity (if known)
  if (intel.tokenName && intel.tokenSymbol) {
    const line = COPY_MODE === 'formal'
      ? `Token identified: ${intel.tokenName} (${intel.tokenSymbol})`
      : `Token: ${intel.tokenName} (${intel.tokenSymbol})`;
    observations.push(line);
  }

  // 2. Contract verification status
  if (intel.isVerified) {
    observations.push(
      COPY_MODE === 'formal'
        ? 'Contract source: Verified on block explorer'
        : 'Contract code: Publicly verified',
    );
  }

  // 3. Liquidity snapshot
  if (intel.liquidityUsd > 0) {
    const formatted = intel.liquidityUsd >= 1_000_000
      ? `$${(intel.liquidityUsd / 1_000_000).toFixed(1)}M`
      : intel.liquidityUsd >= 1_000
        ? `$${(intel.liquidityUsd / 1_000).toFixed(0)}K`
        : `$${intel.liquidityUsd.toFixed(0)}`;
    observations.push(
      COPY_MODE === 'formal'
        ? `Liquidity pool depth: ${formatted}`
        : `Liquidity: ${formatted}`,
    );
  }

  // 4. Risk signals.
  //
  // ORDER MATTERS, and the shipped version had it backwards:
  //
  //     for (const flag of intel.riskFlags.slice(0, 5))   <- truncate
  //       const mapping = FLAG_MAP[flag];                 <- then look up
  //       if (mapping) { ... }                            <- then drop silently
  //
  // Five unrecognised codes consumed the entire budget, and a HONEYPOT at
  // index 5 was never looked up. Since every MALICIOUS_CRITICAL code the
  // backend can emit was unrecognised, a confirmed honeypot could render zero
  // risk bullets.
  //
  // The correct order is classify -> sort by severity -> truncate. Truncation
  // is now the LAST step and operates on ranked output, so nothing can crowd
  // out a critical finding.
  const { signals, diagnostics, malformed } = classifyAll([
    ...(intel.riskFlags ?? []),
    ...(intel.harmIndicators ?? []),
  ]);

  const shown = signals.slice(0, MAX_SIGNALS);
  for (const signal of shown) {
    observations.push(signal.text);
  }

  // A budget overflow is disclosed, never silent. The customer is told that
  // more was found than fits, which is the opposite of the old behaviour.
  const hidden = signals.length - shown.length;
  if (hidden > 0) {
    observations.push(
      COPY_MODE === 'formal'
        ? `${hidden} further risk signal${hidden === 1 ? '' : 's'} not shown`
        : `Plus ${hidden} more warning${hidden === 1 ? '' : 's'}`,
    );
  }

  // 5. Operational diagnostics are reported as REDUCED COVERAGE, never as a
  //    risk bullet and never as reassurance. `_FALLBACK: ${reason}` carries a
  //    caught exception message (goplusService.ts:348) and reaches this field
  //    verbatim; rendering it as a finding would be the H1 defect exactly —
  //    an outage displayed as evidence.
  // A non-string array member cannot be a code, so it is not rendered — but
  // it is not concealed either. The counter existed and was inert until
  // review pointed out that leaving it unread contradicted this module's
  // stated contract.
  if (malformed > 0) {
    observations.push(
      COPY_MODE === 'formal'
        ? `${malformed} unreadable entr${malformed === 1 ? 'y was' : 'ies were'} returned and could not be shown`
        : `${malformed} item${malformed === 1 ? '' : 's'} couldn't be read`,
    );
  }

  if (diagnostics.length > 0) {
    observations.push(
      COPY_MODE === 'formal'
        ? `${diagnostics.length} intelligence source${diagnostics.length === 1 ? '' : 's'} did not respond — this analysis is incomplete`
        : `${diagnostics.length} data source${diagnostics.length === 1 ? '' : 's'} didn't respond, so this check is incomplete`,
    );
  }

  return {
    observations,
    riskSummary: buildRiskSummary(intel),
    confidenceExplanation: buildConfidenceExplanation(intel),
    intelReportUrl: null, // URL is built per-token at render time
  };
}

/**
 * Get the display names for sources used in analysis.
 */
export function getSourceNames(sourceKeys: string[]): string[] {
  return sourceKeys
    .map((key) => SOURCE_NAMES[key] || key)
    .filter(Boolean);
}
