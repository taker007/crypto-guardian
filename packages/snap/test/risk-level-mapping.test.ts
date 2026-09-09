import { mapRiskLevel, getRiskLevelLabel } from '../src/riskLevel';

/**
 * Phase 6C — the MEDIUM verdict must survive the Snap boundary.
 *
 * The H1 hotfix changed the inconclusive-sell-simulation verdict from HIGH to
 * MEDIUM so that "we could not find out" would stop reading as "the answer is
 * bad". That fix was undone here, twice over, and neither had a test:
 *
 *   RiskLevel        = 'LOW' | 'HIGH' | 'CRITICAL'   — no MEDIUM at all
 *   mapRiskLevel     — no `case 'MEDIUM'`, so `default:` returned HIGH
 *   getRiskLevelLabel — no `case 'MEDIUM'`, so it printed "UNKNOWN"
 *
 * So a backend that had been carefully taught not to accuse a token had its
 * verdict re-escalated by its own client.
 */
describe('risk level mapping', () => {
  it('REGRESSION: MEDIUM stays MEDIUM and is not escalated to HIGH', () => {
    expect(mapRiskLevel('MEDIUM')).toBe('MEDIUM');
    expect(mapRiskLevel('MEDIUM')).not.toBe('HIGH');
  });

  it('REGRESSION: MEDIUM is labelled MEDIUM, not UNKNOWN', () => {
    expect(getRiskLevelLabel('MEDIUM')).toBe('MEDIUM');
  });

  it('CONTROL: the other levels are unchanged', () => {
    expect(mapRiskLevel('LOW')).toBe('LOW');
    expect(mapRiskLevel('HIGH')).toBe('HIGH');
    expect(mapRiskLevel('CRITICAL')).toBe('CRITICAL');
    expect(getRiskLevelLabel('LOW')).toBe('LOW');
    expect(getRiskLevelLabel('CRITICAL')).toBe('CRITICAL');
  });

  it('an unrecognised level does not become reassurance', () => {
    // backend.ts rejects non-verdict levels before this is reached, so this is
    // a residual. It must not resolve downward: inventing LOW would tell
    // someone an unassessed token is safe.
    expect(mapRiskLevel('WAT')).not.toBe('LOW');
  });
});
