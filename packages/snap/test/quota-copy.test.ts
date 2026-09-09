import { getCopy, COPY_MODE } from '../src/copy';

/**
 * Phase 6C §6 — the quota screen must be truthful.
 *
 * Measured against production crypto-intel bd4f6b6:
 *
 *   req 1..10  X-RateLimit-Phase: lifetime   (scan:lifetime:<id>, NO TTL)
 *   req 11,12  X-RateLimit-Phase: daily      (scan:daily:<id>:<date>, 86400s)
 *   req 13     429 SCAN_LIMIT_REACHED, upgradeRequired: true
 *
 * So exhaustion is NOT permanent — an independent review reported it as
 * "blocked forever", and that is disproven. The screen must not imply a dead
 * end, and must not tell a paying customer they are out of free scans without
 * explaining why the Snap cannot see their subscription.
 */
describe('quota copy', () => {
  it('every copy mode defines the quota keys', () => {
    // The first cut added them to `formal` only, while the shipped default is
    // `plain` — they would have rendered as undefined for every real user.
    const c = getCopy();
    expect(typeof c.blockedDailyResumes).toBe('string');
    expect(typeof c.blockedPaidHint).toBe('string');
    expect(c.blockedDailyResumes.length).toBeGreaterThan(0);
    expect(c.blockedPaidHint.length).toBeGreaterThan(0);
  });

  it('does not imply the customer is permanently out of scans', () => {
    expect(getCopy().blockedDailyResumes).toMatch(/each day|daily/iu);
  });

  it('explains why a paid plan is invisible to the Snap', () => {
    // PRO/ELITE bypass the quota (scanRateLimiter.ts:565-566), but only when a
    // tier resolves from a wallet header or session cookie. The Snap sends
    // neither — deliberately, per B-2 identity separation — so a paying
    // customer is served as anonymous FREE.
    const hint = getCopy().blockedPaidHint;
    expect(hint).toMatch(/wallet address/iu);
    expect(hint).toMatch(/sign in|cryptoguardians\.io/iu);
  });

  it('COPY_MODE is a known mode', () => {
    expect(['formal', 'plain']).toContain(COPY_MODE);
  });
});
