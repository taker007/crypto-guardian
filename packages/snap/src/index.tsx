import type { OnRpcRequestHandler, OnTransactionHandler } from '@metamask/snaps-sdk';
import { Box, Text, Bold, Divider, Heading, Row, Link } from '@metamask/snaps-sdk/jsx';

import type {
  RiskLevel,
  Tradeability,
  TokenAnalysis,
  ConversionSignals,
  UsageSignals,
} from './types';
import { getCopy, getDynamicCopy, COPY_MODE } from './copy';
import { fetchRiskFromCryptoIntel } from './backend';
import type { ScanResponse } from './backend';
import { mapRiskLevel, getRiskLevelLabel, mapTradeability } from './riskLevel';
import { isSupportedTransactionChain, isSupportedSimulationChain } from './chain';
import { mapIntelToObservations, buildIntelReportUrl } from './intelMapper';
import { simulateTransaction } from './simulationClient';
import type { DisplayMessage } from './simulationClient';
import { renderTxWarning, renderFallbackWarning } from './warningDialog';

// =============================================================================
// CRYPTO GUARDIAN SNAP v1.1.3 - UI IMPLEMENTATION
// =============================================================================
// This SNAP provides risk signals for Ethereum tokens AND transaction warnings.
// It is advisory only and does NOT block transactions.
//
// v1.1.3 changes:
// - Consumes usage + conversion signals from /api/scan
// - Hard block (429) → dedicated blocked/paywall UI
// - EOA (400) → dedicated guidance UI
// - Prompt suppression — upgrade hints only when contextually appropriate
// - Anonymous vs authenticated CTA distinction
// - snapEligible awareness
// =============================================================================

const API_BASE = 'https://cryptoguardians.io';

// ── Prompt frequency suppression ────────────────────────────────────────────
// Track last shown conversion stage to avoid repeating same prompt.
// This is session-scoped (resets when Snap restarts, which is fine).
let lastShownConversionStage: string | null = null;

/**
 * Get display label for risk level
 */

/**
 * Get display label for tradeability based on copy mode
 */
function getTradeabilityLabel(tradeability: Tradeability): string {
  const dynamicCopy = getDynamicCopy();
  return dynamicCopy.tradeabilityLabels[tradeability];
}

/**
 * Map a backend risk level string to the SNAP RiskLevel type.
 * The backend may return "MEDIUM" which has no SNAP equivalent — fall back to HIGH.
 */

/**
 * Map a backend tradeability string to the SNAP Tradeability type.
 * Unknown values fall back to UNVERIFIED (safest default).
 */

/**
 * Convert a Crypto Intel ScanResponse into a SNAP TokenAnalysis.
 *
 * FALLBACK_ANALYSIS — `{ riskLevel: 'HIGH', warnings: ['Unable to verify this
 * token at the moment.'] }`, described as "returned when the backend is
 * unreachable" — was removed here in Phase 6C. It was already unreachable
 * (this is only called from the `success` branch, where `data` is non-null),
 * but it encoded precisely the defect H1 removed: an outage rendered as a
 * HIGH security verdict. Leaving it in place meant one careless re-wiring
 * would reintroduce it. Backend failures are now their own outcomes and are
 * rendered by renderUnavailableState, which asserts nothing about the token.
 */
function mapScanToAnalysis(scan: ScanResponse): TokenAnalysis {
  const base: TokenAnalysis = {
    riskLevel: mapRiskLevel(scan.risk.level),
    tradeability: mapTradeability(scan.risk.tradeability),
    warnings: scan.risk.warnings,
  };

  // Enrich with intelligence data if available
  if (scan.intel) {
    const { observations, riskSummary, confidenceExplanation } = mapIntelToObservations(scan.intel);
    base.tokenName = scan.intel.tokenName;
    base.tokenSymbol = scan.intel.tokenSymbol;
    base.confidencePercent = scan.intel.confidenceScore;
    base.sourcesUsed = scan.intel.sourcesAvailable;
    // `sourceNames` was widened to optional in Phase 6C (production removed it
    // from /api/scan in f950349 and it is never present on this path). Under
    // exactOptionalPropertyTypes, assigning `undefined` to an optional
    // property is an error — assign only when it is actually there.
    if (scan.intel.sourceNames) {
      base.sourceNames = scan.intel.sourceNames;
    }
    base.intelObservations = observations;
    base.recommendation = scan.intel.recommendation;
    base.riskSummary = riskSummary;
    base.confidenceExplanation = confidenceExplanation;
    base.intelReportUrl = buildIntelReportUrl(scan.token, scan.chainId);
  }

  return base;
}

// =============================================================================
// BLOCKED STATE — shown when user has exhausted free scans
// =============================================================================

/**
 * The quota screen. Measured against production crypto-intel bd4f6b6 during
 * Phase 6C, because the previous copy — "You have used your available free
 * scans." — was true but materially incomplete in two ways:
 *
 *  1. IT IMPLIES A DEAD END. The free allowance is 10 lifetime scans
 *     (scan:lifetime:<id>, no TTL) and then TWO PER DAY, indefinitely
 *     (scan:daily:<id>:<date>, 86400s TTL). Proven live: after the tenth scan
 *     the response header flips to `X-RateLimit-Phase: daily` and two more
 *     succeed. Telling a customer they are simply out of scans, with a signup
 *     link, misstates their actual position.
 *
 *  2. IT MISLEADS PAYING CUSTOMERS. PRO and ELITE bypass the quota entirely
 *     (scanRateLimiter.ts:565-566) — but only when the backend can resolve a
 *     tier, which needs a wallet header or a session cookie. The Snap sends
 *     NEITHER to /api/scan, deliberately: that is the B-2 identity separation
 *     and the basis of the "no account address is sent" privacy claim. So a
 *     paying customer is served as anonymous FREE and told they have used
 *     their free scans. The Snap cannot fix that alone; it can stop being
 *     silently wrong about it.
 */
function renderBlockedState(
  conversion: ConversionSignals | null,
  usage: UsageSignals | null,
) {
  const c = getCopy();
  const isAnon = conversion?.isAnonymous ?? true;
  const dailyResumes = (usage?.remainingLifetime ?? null) === 0;

  return (
    <Box>
      <Heading>{c.blockedHeadline}</Heading>
      <Divider />

      <Text>{c.blockedBody}</Text>

      {dailyResumes && <Text>{c.blockedDailyResumes}</Text>}

      <Text>{c.blockedPaidHint}</Text>

      <Divider />

      <Text>
        <Bold>{isAnon ? c.blockedCtaAnonymous : c.blockedCtaAuthenticated}</Bold>
      </Text>

      {isAnon && (
        <Text>
          <Link href={`${API_BASE}/auth/signup?source=snap`}>
            Continue with Email
          </Link>
        </Text>
      )}

      {/*
        `isAnon` is ALWAYS true here. The Snap sends no wallet header and no
        session cookie to /api/scan, so conversion.isAnonymous is invariably
        true and only the signup link above could ever render — meaning a
        paying ELITE customer whose shared quota bucket was exhausted was
        invited to "Continue with Email". Anonymity to the backend is not
        evidence that someone has no plan, so the sign-in path is offered too.
      */}
      {isAnon && (
        <Text>
          <Link href={`${API_BASE}/auth/login?source=snap`}>
            Already have a plan? Sign in
          </Link>
        </Text>
      )}

      {!isAnon && (
        <Text>
          <Link href={`${API_BASE}/pricing?source=snap`}>
            Upgrade to Pro
          </Link>
        </Text>
      )}

      <Divider />

      <Text>{c.footer}</Text>
    </Box>
  );
}

// =============================================================================
// EOA STATE — shown when address is a wallet, not a token contract
// =============================================================================

/**
 * The target is not a token contract.
 *
 * A DELEGATED EOA gets its own sentence. It is an ordinary wallet that has
 * adopted smart-account behaviour under EIP-7702, so it does have bytecode —
 * and telling that customer "make sure you used the token's contract address"
 * would be wrong: they may well have pasted exactly what they meant to. This
 * is also the address class that, before the backend hotfix, was reported as a
 * CONFIRMED honeypot.
 */
function renderNonContractState(outcome: {
  addressClass: 'eoa' | 'delegated-eoa' | 'unknown';
  delegatesTo?: string;
}) {
  const c = getCopy();
  const isDelegated = outcome.addressClass === 'delegated-eoa';

  return (
    <Box>
      <Heading>{isDelegated ? 'This is a wallet, not a token' : c.eoaHeadline}</Heading>
      <Divider />

      <Text>
        {isDelegated
          ? 'This address is a wallet that uses smart-account features (EIP-7702). It is not a token contract, so token analysis does not apply to it.'
          : c.eoaBody}
      </Text>

      <Divider />

      <Text>• {c.eoaGuidance1}</Text>
      <Text>• {c.eoaGuidance2}</Text>

      <Divider />

      <Text>{c.footer}</Text>
    </Box>
  );
}

// =============================================================================
// UNAVAILABLE STATE — shown when backend is unreachable or timed out
// =============================================================================

/**
 * The address the caller supplied could not be read as an address at all.
 * That is a fact about the REQUEST, so it must not carry any risk wording.
 */
function renderInvalidInputState(reason?: string) {
  const c = getCopy();

  return (
    <Box>
      <Heading>We could not read that address</Heading>
      <Divider />

      <Text>
        {reason
          ? `The address could not be checked: ${reason}`
          : 'The address could not be checked because it is not in a recognised format.'}
      </Text>

      <Divider />

      <Text>Check the address and try again. This is not a finding about any token.</Text>

      <Divider />

      <Text>{c.footer}</Text>
    </Box>
  );
}

/**
 * An operational failure. Every branch below ends with the same promise —
 * this says nothing about the token — because the entire class of defect this
 * version exists to remove was operational failure being read as a verdict.
 */
/**
 * The address is a liquidity pool whose underlying token could not be
 * identified. Arrives as HTTP 200 with `risk.level:'UNKNOWN'`, which both
 * shipped versions turned into a HIGH verdict.
 *
 * This screen deliberately shows NO risk level, NO tradeability row and NO
 * score. The backend did not assess anything, so there is nothing to report
 * in either direction — stating "HIGH" and stating "LOW" are equally
 * fabricated here.
 */
function renderPoolUnresolvedState(outcome: { poolId?: string; chain?: string; reason?: string }) {
  return (
    <Box>
      <Heading>That's a trading pool, not a token</Heading>
      <Divider />

      <Text>
        This address is a liquidity pool. We could not work out which token it
        holds, so there is nothing here for us to check.
      </Text>

      <Text>Try the token's own contract address instead.</Text>

      <Divider />

      <Text>
        <Link href={`${API_BASE}/intel`}>
          Look this up on cryptoguardians.io
        </Link>
      </Text>
    </Box>
  );
}

function renderUnavailableState(
  kind?:
    | 'timeout'
    | 'server-error'
    | 'network'
    | 'malformed'
    | 'analysis-unavailable'
    | 'rate-limited',
) {
  const c = getCopy();

  const body =
    kind === 'rate-limited'
      ? 'We are receiving too many requests right now. This is not a limit on your account — please try again in a moment.'
      : kind === 'timeout'
      ? 'The analysis took too long to complete. This does not indicate a problem with the token.'
      : kind === 'network'
        ? 'We could not reach the analysis service. This does not indicate a problem with the token.'
        : kind === 'malformed'
          ? 'We received an unreadable response from the analysis service. This does not indicate a problem with the token.'
          : 'We could not complete the analysis at this time. This does not indicate a problem with the token.';

  return (
    <Box>
      <Heading>Analysis Unavailable</Heading>
      <Divider />

      <Text>{body}</Text>

      <Divider />

      <Text><Bold>Proceed with caution if you choose to continue.</Bold></Text>

      <Text>
        <Link href={`${API_BASE}/intel`}>
          Try scanning on cryptoguardians.io
        </Link>
      </Text>

      <Divider />

      <Text>{c.footer}</Text>
    </Box>
  );
}

// =============================================================================
// ANALYSIS RESULT — conversion-aware rendering
// =============================================================================

/**
 * Determine whether an upgrade/conversion hint should be shown.
 * Rules:
 * - EARLY stage: never show
 * - MID/LATE: show subtle hint, but only once per stage per session
 * - BLOCKED: handled separately (renderBlockedState)
 * - snapEligible must be true for Snap-specific prompts
 * - Never repeat the same stage prompt
 */
function shouldShowConversionHint(conversion: ConversionSignals | null): boolean {
  if (!conversion) return false;
  if (conversion.hardBlock) return false; // Handled by blocked state
  if (conversion.stage === 'EARLY') return false;

  // Only show if snap is eligible for prompts
  if (conversion.channelHints?.snapEligible === false) return false;

  // Suppress repeated same-stage prompts
  if (lastShownConversionStage === conversion.stage) return false;

  // MID with softPrompt, or LATE with approachingLimit
  if (conversion.stage === 'MID' && conversion.softPrompt) {
    lastShownConversionStage = conversion.stage;
    return true;
  }
  if (conversion.stage === 'LATE' && conversion.approachingLimit) {
    lastShownConversionStage = conversion.stage;
    return true;
  }

  return false;
}

/**
 * Render the analysis screen with conversion awareness.
 * Shows: Risk level, tradeability, intel, contextual upgrade hint.
 */
function renderAnalysis(analysis: TokenAnalysis, conversion: ConversionSignals | null) {
  const c = getCopy();
  const showHint = shouldShowConversionHint(conversion);

  return (
    <Box>
      <Heading>{c.warningHeadline}</Heading>
      <Divider />

      <Row label={c.labelRiskLevel}>
        <Text><Bold>{getRiskLevelLabel(analysis.riskLevel)}</Bold></Text>
      </Row>

      <Row label={c.labelTradeability}>
        <Text><Bold>{getTradeabilityLabel(analysis.tradeability)}</Bold></Text>
      </Row>

      {analysis.confidencePercent !== undefined && (
        <Row label={c.labelConfidence}>
          {/* String(): snaps-sdk children accept string | boolean | null and
              NEVER a number. A raw number here is rejected by snap_dialog's
              param validation with `invalidParams`, so the whole panel fails
              to render. TypeScript reported this as TS2322 on this exact line
              and it was pinned as "baseline". */}
          <Text><Bold>{String(analysis.confidencePercent)}%</Bold></Text>
        </Row>
      )}

      {analysis.sourcesUsed !== undefined && (
        <Row label={c.labelSources}>
          <Text><Bold>{String(analysis.sourcesUsed)} checked</Bold></Text>
        </Row>
      )}

      {analysis.riskSummary && (
        <Box>
          <Divider />
          <Text><Bold>{c.sectionRiskSummary}</Bold></Text>
          <Text>{analysis.riskSummary}</Text>
        </Box>
      )}

      {analysis.confidenceExplanation && (
        <Text>{analysis.confidenceExplanation}</Text>
      )}

      {analysis.sourceNames && analysis.sourceNames.length > 0 && (
        <Text>{c.labelSourcesUsed}: {analysis.sourceNames.join(', ')}</Text>
      )}

      {analysis.intelObservations && analysis.intelObservations.length > 0 && (
        <Box>
          <Divider />
          <Text><Bold>{c.sectionIntelObservations}</Bold></Text>
          {analysis.intelObservations.map((obs, index) => (
            // Keyed by index, not by a 10-character prefix: the curated
            // vocabulary now contains several observations sharing one —
            // "Very high fee when buying" / "…when selling" / "Very high fees
            // when buying or selling" all begin "Very high ". Collisions were
            // a latent duplicate-key bug that grew with the table.
            <Text key={`intel-${String(index)}`}>• {obs}</Text>
          ))}
        </Box>
      )}

      <Divider />

      {analysis.intelReportUrl && (
        <Text>
          <Link href={analysis.intelReportUrl}>{c.linkIntelReport}</Link>
        </Text>
      )}

      <Text>
        {c.disclaimerAnalysis}
      </Text>

      {showHint && (
        <Box>
          <Divider />
          <Text>{c.conversionHint}</Text>
        </Box>
      )}

      <Divider />

      <Text>
        {c.footer}
      </Text>
    </Box>
  );
}

/**
 * Render the Risk Acknowledgement screen
 * Shown only for HIGH or CRITICAL risk when user clicks "Proceed anyway"
 */
function renderRiskAcknowledgement() {
  const c = getCopy();

  return (
    <Box>
      <Heading>{c.acknowledgementHeadline}</Heading>
      <Divider />

      <Text>
        {c.acknowledgementBody1}
      </Text>

      <Text>
        {c.acknowledgementBody2}
      </Text>

      <Divider />

      <Text>
        {c.footer}
      </Text>
    </Box>
  );
}

/**
 * Get mock analysis data for UI testing
 */
function getMockAnalysis(tradeability: Tradeability): TokenAnalysis {
  const dynamicCopy = getDynamicCopy();

  const riskLevels: Record<Tradeability, RiskLevel> = {
    'VERIFIED': 'LOW',
    'UNVERIFIED': 'HIGH',
    'BLOCKED_BY_CONTRACT': 'CRITICAL',
  };

  return {
    riskLevel: riskLevels[tradeability],
    tradeability,
    reason: dynamicCopy.reasons[tradeability],
    meaning: dynamicCopy.meanings[tradeability],
    observations: dynamicCopy.observations[tradeability],
  };
}

// =============================================================================
// RPC REQUEST HANDLER
// =============================================================================

/**
 * Handle incoming JSON-RPC requests from dApps
 *
 * Available methods:
 * - showWarning: Display analysis screen (for testing)
 * - showAnalysis: Display analysis screen with observations (for testing)
 * - showAcknowledgement: Display risk acknowledgement screen
 * - analyzeToken: Analyze a token via Crypto Intel backend
 * - simulateTransaction: Manually simulate a transaction and show warning dialog
 * - getCopyMode: Returns current copy mode ('formal' or 'plain')
 */
export const onRpcRequest: OnRpcRequestHandler = async ({
  origin,
  request,
}) => {
  switch (request.method) {

    // Show analysis screen (for testing)
    case 'showWarning': {
      const params = request.params as { tradeability?: Tradeability } | undefined;
      const tradeability = params?.tradeability || 'BLOCKED_BY_CONTRACT';
      const analysis = getMockAnalysis(tradeability);

      return snap.request({
        method: 'snap_dialog',
        params: {
          type: 'confirmation',
          content: renderAnalysis(analysis, null),
        },
      });
    }

    // Show analysis screen with observations (for testing)
    case 'showAnalysis': {
      const params = request.params as { tradeability?: Tradeability } | undefined;
      const tradeability = params?.tradeability || 'BLOCKED_BY_CONTRACT';
      const analysis = getMockAnalysis(tradeability);

      return snap.request({
        method: 'snap_dialog',
        params: {
          type: 'confirmation',
          content: renderAnalysis(analysis, null),
        },
      });
    }

    // Show risk acknowledgement screen (for testing)
    case 'showAcknowledgement': {
      return snap.request({
        method: 'snap_dialog',
        params: {
          type: 'confirmation',
          content: renderRiskAcknowledgement(),
        },
      });
    }

    // Analyze a token address via Crypto Intel backend
    case 'analyzeToken': {
      const params = request.params as { tokenAddress?: string; chainId?: string } | undefined;

      if (!params?.tokenAddress) {
        throw new Error('Token address is required');
      }

      const outcome = await fetchRiskFromCryptoIntel(
        params.tokenAddress,
        params.chainId || 'eth',
      );

      // Route to appropriate UI based on outcome
      let content;
      switch (outcome.type) {
        case 'blocked':
          content = renderBlockedState(outcome.conversion, outcome.usage);
          break;
        case 'non-contract':
          content = renderNonContractState(outcome);
          break;
        case 'invalid-input':
          content = renderInvalidInputState(outcome.reason);
          break;
        case 'pool-unresolved':
          content = renderPoolUnresolvedState(outcome);
          break;
        case 'unavailable':
          content = renderUnavailableState(outcome.kind);
          break;
        case 'success': {
          const analysis = mapScanToAnalysis(outcome.data);
          content = renderAnalysis(analysis, outcome.conversion);
          break;
        }
        default:
          // Deliberately NOT falling through to 'success'. The previous
          // `case 'success': default:` meant any outcome the switch did not
          // recognise was rendered as a completed analysis — so adding a
          // variant and forgetting a case would silently manufacture a
          // verdict. Unrecognised outcomes are operational, by definition.
          content = renderUnavailableState(undefined);
          break;
      }

      return snap.request({
        method: 'snap_dialog',
        params: {
          type: 'confirmation',
          content,
        },
      });
    }

    // Manually simulate a transaction and show confirmation dialog
    case 'simulateTransaction': {
      const params = request.params as {
        from?: string;
        to?: string;
        data?: string;
        value?: string;
        chainId?: string;
      } | undefined;

      if (!params?.from || !params?.to) {
        throw new Error('Both "from" and "to" addresses are required');
      }

      // Gated for the same reason onTransaction is: the simulator resolves an
      // RPC only for Ethereum, so anything else produces a result about a
      // different contract — and sends the caller's addresses and call data
      // off-wallet for a network our disclosure does not cover.
      if (!isSupportedSimulationChain(params.chainId)) {
        return snap.request({
          method: 'snap_dialog',
          params: { type: 'confirmation', content: renderFallbackWarning() },
        });
      }

      const simResult = await simulateTransaction({
        from: params.from,
        to: params.to,
        data: params.data,
        value: params.value,
        chainId: params.chainId,
      });

      const content = simResult
        ? renderTxWarning(simResult.message, simResult.reportUrl)
        : renderFallbackWarning();

      return snap.request({
        method: 'snap_dialog',
        params: {
          type: 'confirmation',
          content,
        },
      });
    }

    // Return current copy mode (for debugging/testing)
    case 'getCopyMode': {
      return { mode: COPY_MODE };
    }

    default:
      throw new Error(`Method not found: ${request.method}`);
  }
};

// =============================================================================
// TRANSACTION INSIGHTS — onTransaction Handler
// =============================================================================
// This handler fires automatically when the user initiates any transaction in
// MetaMask. It sends the transaction to the simulation backend and returns
// compliant warning content that MetaMask displays in the confirmation screen.
//
// COMPLIANCE:
// - NEVER blocks the transaction — returns insights content only
// - NEVER modifies the transaction
// - Degrades gracefully if backend is unavailable (shows fallback)
// - All warning text is pre-sanitized by the backend compliant engine
// - Uses severity: 'critical' only for HIGH severity warnings
// =============================================================================

export const onTransaction: OnTransactionHandler = async ({
  transaction,
  chainId,
}) => {
  // Extract transaction fields (MetaMask provides hex-encoded strings)
  const from = (transaction.from as string) || '';
  const to = (transaction.to as string) || '';
  const data = (transaction.data as string) || '0x';
  const value = (transaction.value as string) || '0x0';

  // Skip simulation for contract creation (no 'to' address)
  if (!to) {
    return {
      content: renderFallbackWarning(),
    };
  }

  // ── CHAIN GATE ──────────────────────────────────────────────────────
  //
  // `endowment:transaction-insight` cannot be scoped to a chain — its only
  // allowed caveats are TransactionOrigin and MaxRequestTime — so this handler
  // fires on EVERY EVM network the user transacts on: Polygon, Base,
  // Arbitrum, BSC, all of them.
  //
  // The previous code initialised `chain = 'eth'` and every branch reassigned
  // 'eth', so the real chain was discarded and every transaction was sent to
  // the simulator labelled Ethereum. The simulator resolves exactly one RPC —
  // snap-platform txSimulator.ts:35-37 returns a URL only for 'eth' — so a
  // Base transaction was simulated against Ethereum mainnet. The same address
  // on another chain is a DIFFERENT contract, so the verdict shown to the user
  // described something other than the transaction they were about to sign.
  //
  // That is a fabricated verdict, and it also sent transaction data on chains
  // no public disclosure covers. Until the simulator supports a chain, the
  // honest answer is that we have nothing to say about it.
  if (!isSupportedTransactionChain(chainId)) {
    return { content: renderFallbackWarning() };
  }
  const chain = 'eth';

  // Call simulation backend (2s timeout, never throws)
  const result = await simulateTransaction({
    chainId: chain,
    from,
    to,
    data,
    value,
  });

  // Backend unavailable — show fallback
  if (!result) {
    return {
      content: renderFallbackWarning(),
    };
  }

  const { message, reportUrl } = result;

  // HIGH riskLevel — use MetaMask's critical warning overlay
  if (message.riskLevel === 'HIGH') {
    return {
      content: renderTxWarning(message, reportUrl),
      severity: 'critical',
    };
  }

  // MEDIUM, LOW, UNKNOWN — show insights panel (no blocking overlay)
  return {
    content: renderTxWarning(message, reportUrl),
  };
};
