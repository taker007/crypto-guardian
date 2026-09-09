import type { RiskLevel, Tradeability } from './types';

/**
 * Pure risk-level mapping, extracted from index.tsx in Phase 6C.
 *
 * It lives in its own module because index.tsx cannot be imported by a unit
 * test: it does not typecheck under the project's own tsconfig (8 pre-existing
 * errors, present at 97ca14a and in published 1.1.3 — `mm-snap build` does not
 * typecheck, so nothing ever caught them). Keeping this logic behind that wall
 * is why the MEDIUM defect below had no test.
 */

/**
 * Map a backend risk level string to the Snap's RiskLevel.
 *
 * REGRESSION HISTORY. This function used to read:
 *
 *     case 'LOW': return 'LOW';
 *     case 'CRITICAL': return 'CRITICAL';
 *     default: return 'HIGH';
 *
 * with `RiskLevel = 'LOW' | 'HIGH' | 'CRITICAL'` — no MEDIUM anywhere. Two
 * consequences, both silent:
 *
 *   - MEDIUM became HIGH. The H1 hotfix had just changed the inconclusive
 *     sell-simulation verdict from HIGH to MEDIUM, precisely so that "we could
 *     not find out" would stop reading as "the answer is bad". The Snap
 *     converted it straight back, undoing the fix at the client boundary.
 *   - 'UNKNOWN' became HIGH. The backend returns risk.level 'UNKNOWN' on an
 *     unresolvable pool ID with HTTP 200 (scan.ts:1403-1415), so an address
 *     the backend explicitly declined to assess was rendered as high risk.
 *
 * The second is now handled upstream — backend.ts refuses to build a success
 * outcome from a non-verdict level, so a non-verdict never reaches here.
 */
export function mapRiskLevel(level: string): RiskLevel {
  switch (level) {
    case 'LOW':
      return 'LOW';
    case 'MEDIUM':
      return 'MEDIUM';
    case 'HIGH':
      return 'HIGH';
    case 'CRITICAL':
      return 'CRITICAL';
    default:
      // Residual only. HIGH is retained rather than LOW because an
      // unrecognised level is an unknown state, and this path must never
      // manufacture reassurance.
      return 'HIGH';
  }
}

/** Display label. Previously printed the literal "UNKNOWN" for MEDIUM. */
export function getRiskLevelLabel(level: RiskLevel): string {
  switch (level) {
    case 'LOW':
      return 'LOW';
    case 'MEDIUM':
      return 'MEDIUM';
    case 'HIGH':
      return 'HIGH';
    case 'CRITICAL':
      return 'CRITICAL';
    default:
      return 'UNKNOWN';
  }
}

/** Unknown tradeability falls back to UNVERIFIED, the non-committal value. */
export function mapTradeability(tradeability: string): Tradeability {
  switch (tradeability) {
    case 'VERIFIED':
      return 'VERIFIED';
    case 'BLOCKED_BY_CONTRACT':
      return 'BLOCKED_BY_CONTRACT';
    default:
      return 'UNVERIFIED';
  }
}
