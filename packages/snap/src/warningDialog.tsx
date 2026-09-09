// =============================================================================
// CRYPTO GUARDIANS - TRANSACTION INSIGHT DIALOG (v1.1.2)
// =============================================================================
// Renders the transaction-insight panel from backend data.
// Uses ONLY message.riskLevel as the single source of truth.
// NO severity, NO score, NO confidence, NO derived risk variables.
//
// This header used to claim "PURE DISPLAY LAYER — renders backend data exactly
// as received". That was false and worth correcting, because a reviewer who
// trusts it looks for text changes in the wrong file: this layer truncates
// detail bullets to a budget, and normalizeDetail() rewrites security prose
// ("the contract" -> "this token") with a blind global replace.
// =============================================================================

import { panel, heading, text, divider } from '@metamask/snaps-sdk';
import type { Component } from '@metamask/snaps-sdk';
import type { DisplayMessage } from './simulationClient';

/**
 * Extract token identity from the details array.
 */
function extractTokenLine(details: string[]): string | null {
  const tokenDetail = details.find((d) => d.startsWith('Token:') || d.startsWith('Token Involved:'));
  if (!tokenDetail) return null;
  const match = tokenDetail.match(/^Token(?:\s+Involved)?:\s*(.+?\([A-Z0-9]+\))/);
  if (match) return `Token Involved: ${match[1]}`;

  // The regex requires a trailing "(SYMBOL)" group. When it does not match,
  // this used to return null — and the caller then filtered the same detail
  // out of the bullet list as a Token: line, so the identity of the contract
  // the user is about to sign against vanished entirely, uncounted. That is
  // the silent-drop defect this release exists to remove, surviving in the
  // transaction path. Fall back to the raw text rather than losing it.
  return tokenDetail.startsWith('Token Involved:') ? tokenDetail : `Token Involved: ${tokenDetail.replace(/^Token:\s*/u, '')}`;
}

/**
 * Normalize detail bullets: replace "contract" references with "token".
 */
function normalizeDetail(detail: string): string {
  return detail
    .replace(/\bThe contract\b/gi, 'This token')
    .replace(/\bthe contract\b/gi, 'this token');
}

/**
 * Render the transaction insight content.
 * All UI decisions driven solely by message.riskLevel.
 */
export function renderTxWarning(message: DisplayMessage, reportUrl: string | null) {
  const riskLevel = message.riskLevel;
  const tokenLine = extractTokenLine(message.details);

  // Missing risk level → generic fallback (no risk claim)
  if (!riskLevel || riskLevel === 'UNKNOWN') {
    return panel([
      heading('Limited Data Available'),
      divider(),
      text('Not enough information to assess this transaction.'),
      divider(),
      text('**Use extra caution before proceeding.**'),
      divider(),
      text('CryptoGuardians provides risk signals to help you decide. You are always in control.'),
    ]);
  }

  const content: Component[] = [];

  // Title: always from backend
  content.push(heading(message.title));
  content.push(divider());

  // Risk indicator: driven ONLY by riskLevel
  if (riskLevel === 'HIGH') {
    content.push(text('**🔴 High Risk**'));
  } else if (riskLevel === 'MEDIUM') {
    content.push(text('**⚠ Elevated**'));
  }
  // LOW: no risk indicator

  // Summary: always from backend
  content.push(text(message.summary));
  content.push(divider());

  // Token line + detail bullets: from backend
  if (tokenLine) {
    content.push(text(`• ${tokenLine}`));
  }

  // These are backend-supplied English strings, already ordered by the
  // compliant engine, so there is nothing for the Snap to rank. But the
  // truncation was silent — structurally the same defect as intelMapper's old
  // `.slice(0, 5)`, on the handler that fires automatically on every
  // transaction. The overflow is now stated.
  const DETAIL_BUDGET = 2;
  const relevantDetails = message.details.filter(
    (d) => !d.startsWith('Token:') && !d.startsWith('Token Involved:'),
  );

  for (const detail of relevantDetails.slice(0, DETAIL_BUDGET)) {
    content.push(text(`• ${normalizeDetail(detail)}`));
  }

  const hiddenDetails = relevantDetails.length - DETAIL_BUDGET;
  if (hiddenDetails > 0) {
    content.push(
      text(`• ${hiddenDetails} further detail${hiddenDetails === 1 ? '' : 's'} not shown`),
    );
  }

  content.push(divider());

  // Recommendation: always from backend
  content.push(text(`**${message.recommendation}**`));

  // Deep link
  if (reportUrl) {
    content.push(divider());
    content.push(text(`[View Full Analysis →](${reportUrl})`));
  }

  content.push(divider());
  content.push(text('CryptoGuardians provides risk signals to help you decide. You are always in control.'));

  return panel(content);
}

/**
 * Render the fallback when backend is unavailable.
 */
export function renderFallbackWarning() {
  return panel([
    heading('Limited Data Available'),
    divider(),
    text('Not enough information to assess this transaction.'),
    divider(),
    text('**Use extra caution before proceeding.**'),
    divider(),
    text('CryptoGuardians provides risk signals to help you decide. You are always in control.'),
  ]);
}
