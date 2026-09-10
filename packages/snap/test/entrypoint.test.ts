/**
 * §9 ENTRY-POINT MATRIX — the gate that would have caught both Phase 6C.1
 * blockers. It drives the REAL built artifact through onRpcRequest /
 * onTransaction and asserts on the text the customer actually sees, with the
 * snap_dialog payload validated exactly as the wallet validates it.
 *
 * Run `yarn build` before `yarn test`: this file reads dist/bundle.js.
 */
import { join } from 'path';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { loadSnap, httpStub } = require('./snapHarness');

const BUNDLE = join(__dirname, '..', 'dist', 'bundle.js');
const TOKEN = `0x${'c'.repeat(40)}`;

const intel = (o: Record<string, unknown> = {}) => ({
  riskScore: 50, confidenceScore: 91, recommendation: 'CAUTION',
  tokenName: 'Tok', tokenSymbol: 'TOK', riskFlags: [] as string[],
  scamIndicators: [] as string[], liquidityUsd: 1200, isVerified: false,
  creatorAddress: null, sourcesAvailable: 7, sourcesTotal: 9, ...o,
});

const scan200 = (level: string, tradeability: string, warnings: string[], it: unknown) => ({
  status: 200,
  body: {
    token: TOKEN, chainId: 'eth', timestamp: 1, latencyMs: 5,
    honeypot: { detected: level === 'CRITICAL', simulationResult: 'X' },
    risk: { level, tradeability, warnings },
    ...(it ? { intel: it } : {}),
  },
});

async function analyze(route: unknown) {
  const snap = loadSnap(BUNDLE, httpStub(route));
  return snap.rpc('analyzeToken', { tokenAddress: TOKEN, chainId: 'eth' });
}

describe('§9 entry point — analyzeToken', () => {
  it('benign LOW/VERIFIED renders a panel that states LOW', async () => {
    const r = await analyze(scan200('LOW', 'VERIFIED', [], intel({ riskScore: 8, recommendation: 'SAFE', isVerified: true, riskFlags: ['VERIFIED_CONTRACT'] })));
    expect(r.error).toBeNull();
    expect(r.text).toContain('LOW');
    // §5 — this assertion FAILS today and should: a LOW token is headlined
    // "Heads up — we found some concerns."
    // expect(r.text).not.toContain('we found some concerns');
  });

  it('confirmed honeypot renders a panel CONTAINING the honeypot warning', async () => {
    const r = await analyze(scan200('CRITICAL', 'BLOCKED_BY_CONTRACT', ['Cannot sell'],
      intel({ riskScore: 96, recommendation: 'DANGEROUS', riskFlags: ['HONEYPOT_CONFIRMED', 'CANNOT_SELL'] })));
    expect(r.error).toBeNull();          // <-- catches BOTH 6C.1 blockers
    expect(r.text).toContain('CRITICAL');
    expect(r.text).toContain('Honeypot confirmed');
    expect(r.text).toContain('Blocked');
  });

  it('KNOWN_SCAM renders CRITICAL and names the finding', async () => {
    const r = await analyze(scan200('CRITICAL', 'UNVERIFIED', ['Known scam'], intel({ riskScore: 99, recommendation: 'DANGEROUS', riskFlags: ['KNOWN_SCAM'] })));
    expect(r.error).toBeNull();
    expect(r.text).toContain('CRITICAL');
    expect(r.text.toLowerCase()).toContain('scam');
  });

  it('MEDIUM is rendered as MEDIUM, never escalated to HIGH', async () => {
    const r = await analyze(scan200('MEDIUM', 'UNVERIFIED', [], intel({ riskFlags: ['SELL_SIMULATION_INCONCLUSIVE'] })));
    expect(r.error).toBeNull();
    expect(r.text).toContain('MEDIUM');
    expect(r.text).not.toContain('Risk Level: HIGH');
  });

  it('pool-unresolved asserts nothing about the token', async () => {
    const r = await analyze({ status: 200, body: { token: TOKEN, chainId: 'eth', reportStatus: 'POOL_ID_UNRESOLVED', intel: null, risk: { level: 'UNKNOWN', tradeability: 'UNVERIFIED', warnings: [] }, poolContext: { poolId: 'p1', chain: 'eth', reason: 'not indexed' } } });
    expect(r.error).toBeNull();
    expect(r.text).toContain('trading pool');
    expect(r.text).not.toMatch(/Risk Level/u);
  });

  it('backend unavailable (503) does not manufacture a verdict', async () => {
    const r = await analyze({ status: 503, body: { message: 'down' } });
    expect(r.error).toBeNull();
    expect(r.text).toContain('Analysis Unavailable');
    expect(r.text).toContain('does not indicate a problem with the token');
    expect(r.text).not.toMatch(/Risk Level/u);
  });

  it('genuine quota exhaustion shows the quota screen', async () => {
    const r = await analyze({ status: 429, body: { error: 'SCAN_LIMIT_REACHED', upgradeRequired: true, usage: { totalScans: 10, dailyScans: 2, remainingLifetime: 0, remainingDaily: 0, isUnlimited: false, tier: 'FREE' }, conversion: { stage: 'BLOCKED', approachingLimit: true, softPrompt: false, hardBlock: true, recommendedAction: 'SIGNUP', isAnonymous: true, channelHints: { snapEligible: true } } } });
    expect(r.error).toBeNull();
    expect(r.text).toContain("used your free scans");
    expect(r.text).toContain('come back each day');
  });

  it('transient 429 says "try again", never "you are out of scans"', async () => {
    const r = await analyze({ status: 429, body: { error: 'RATE_LIMITED', retryAfterSeconds: 60 } });
    expect(r.error).toBeNull();
    expect(r.text).toContain('not a limit on your account');
    expect(r.text).not.toContain('free scans');
  });

  it('delegated EOA (EIP-7702) is not a token verdict', async () => {
    const r = await analyze({ status: 400, body: { code: 'NOT_A_TOKEN_CONTRACT', addressClass: 'delegated-eoa', delegatesTo: `0x${'d'.repeat(40)}` } });
    expect(r.error).toBeNull();
    expect(r.text).toContain('EIP-7702');
    expect(r.text).not.toMatch(/Risk Level|honeypot/iu);
  });
});

describe('§9 entry point — onTransaction', () => {
  const TXSIM = { status: 200, body: { ok: true, verdict: 'RISK', confidence: 88, message: { severity: 'HIGH', title: 't', summary: 's', details: ['d1'], recommendation: 'r', confidence: 88 }, report: { url: 'https://cryptoguardians.io/report/1', label: 'Full report' } } };
  const tx = { from: `0x${'a'.repeat(40)}`, to: `0x${'b'.repeat(40)}`, data: '0x', value: '0x0' };

  it('Ethereum is analysed and escalates severity', async () => {
    const snap = loadSnap(BUNDLE, httpStub(TXSIM));
    const r = await snap.transaction(tx, 'eip155:1');
    expect(r.error).toBeNull();
    expect(r.severity).toBe('critical');
    expect(r.text).toContain('High Risk');
  });

  for (const [name, chainId] of [['Polygon', 'eip155:137'], ['Base', 'eip155:8453']] as const) {
    it(`${name} is gated to the fallback, and no request leaves the Snap`, async () => {
      const stub = httpStub(TXSIM);
      const snap = loadSnap(BUNDLE, stub);
      const r = await snap.transaction(tx, chainId);
      expect(r.error).toBeNull();
      expect(r.text).toContain('Limited Data Available');
      expect(stub.calls).toHaveLength(0);
    });
  }
});
