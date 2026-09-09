import { fetchRiskFromCryptoIntel } from '../src/backend';

/**
 * Phase 6C — failure semantics at the Snap boundary.
 *
 * Every case here is a shape the CryptoGuardians backend can actually return,
 * quoted from crypto-intel source. The governing rule is Rule A, carried
 * across the repository boundary:
 *
 *   an operational failure must never become a security verdict —
 *   and must not become a clean bill of health either.
 *
 * Both directions matter. Rendering an outage as HIGH accuses a token on no
 * evidence; rendering it as LOW tells someone it is safe to buy on no
 * evidence, which is worse.
 */

const OK_BODY = {
  risk: { level: 'LOW', tradeability: 'VERIFIED', warnings: [] },
};

function mockResponse(status: number, body: unknown) {
  (globalThis as Record<string, unknown>).fetch = jest.fn(async () => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  }));
}

const ORIGINAL_FETCH = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = ORIGINAL_FETCH;
});

describe('failure semantics · HTTP 200 is not a synonym for "verdict available"', () => {
  it('REGRESSION: POOL_ID_UNRESOLVED is not a HIGH verdict', async () => {
    // crypto-intel scan.ts:1403-1415 returns HTTP 200 with risk.level 'UNKNOWN'
    // for a pool address it cannot resolve. Both shipped Snap versions routed
    // on `response.ok`, took the success branch, and mapRiskLevel's `default:`
    // turned 'UNKNOWN' into HIGH — accusing an address the backend explicitly
    // declined to assess. This is the same 200-means-success defect H1 removed
    // from the catch-all handler, in a branch H1 did not touch.
    mockResponse(200, {
      reportStatus: 'POOL_ID_UNRESOLVED',
      poolContext: { isPoolId: true, poolId: '0xpool', chain: 'eth', resolvedTokenAddress: null },
      risk: { level: 'UNKNOWN', tradeability: 'UNVERIFIED', warnings: [] },
      intel: null,
    });
    const outcome = await fetchRiskFromCryptoIntel('0xpool', 'eth');
    expect(outcome.type).toBe('pool-unresolved');
    expect(outcome.type).not.toBe('success');
  });

  it("REGRESSION: risk.level 'UNKNOWN' is never coerced into a severity", async () => {
    mockResponse(200, { risk: { level: 'UNKNOWN', tradeability: 'UNVERIFIED', warnings: [] } });
    const outcome = await fetchRiskFromCryptoIntel('0xabc', 'eth');
    expect(outcome.type).toBe('unavailable');
  });

  it('an unrecognised reportStatus cannot reach the success path', async () => {
    // Forward guard: the next backend status must not repeat POOL_ID_UNRESOLVED.
    mockResponse(200, {
      reportStatus: 'SOME_FUTURE_STATE',
      risk: { level: 'LOW', tradeability: 'VERIFIED', warnings: [] },
    });
    expect((await fetchRiskFromCryptoIntel('0xabc', 'eth')).type).toBe('unavailable');
  });

  it('CONTROL: a genuine verdict still succeeds', async () => {
    mockResponse(200, OK_BODY);
    expect((await fetchRiskFromCryptoIntel('0xabc', 'eth')).type).toBe('success');
  });

  it('CONTROL: MEDIUM is a real verdict and must not be rejected', async () => {
    // H1 introduced MEDIUM precisely for the inconclusive case. If this ever
    // routes to 'unavailable', the hotfix is lost a third way.
    mockResponse(200, { risk: { level: 'MEDIUM', tradeability: 'UNVERIFIED', warnings: [] } });
    expect((await fetchRiskFromCryptoIntel('0xabc', 'eth')).type).toBe('success');
  });
});

describe('failure semantics · Rule B, an EOA is not a token contract', () => {
  it('a delegated EOA is reported as a wallet, with its delegation target', async () => {
    // The exact production shape from the H1 incident.
    mockResponse(400, {
      error: 'Bad Request',
      message: 'Address is not a contract',
      code: 'NOT_A_TOKEN_CONTRACT',
      analysisStatus: 'not_applicable',
      addressClass: 'delegated-eoa',
      delegatesTo: '0x5a7fc11397e9a8ad41bf10bf13f22b0a63f96f6d',
      detail: 'This address is a wallet with an EIP-7702 delegation.',
    });
    const outcome = await fetchRiskFromCryptoIntel('0xd8dA', 'eth');
    expect(outcome).toMatchObject({
      type: 'non-contract',
      addressClass: 'delegated-eoa',
      delegatesTo: '0x5a7fc11397e9a8ad41bf10bf13f22b0a63f96f6d',
    });
  });

  it('keys on the machine-readable code, not only the English string', async () => {
    // scan.ts:1546 currently pins the wording *because* 1.1.3 matched on it.
    // Keying on `code` is what frees the backend to reword the message.
    mockResponse(400, {
      code: 'NOT_A_TOKEN_CONTRACT',
      message: 'This address is a wallet, not a token contract',
      addressClass: 'eoa',
    });
    expect((await fetchRiskFromCryptoIntel('0x1', 'eth')).type).toBe('non-contract');
  });

  it('still understands a pre-H1 backend that sends only the message', async () => {
    // A Snap in the field outlives the backend it was built against.
    mockResponse(400, { message: 'Address is not a contract' });
    const outcome = await fetchRiskFromCryptoIntel('0x1', 'eth');
    expect(outcome).toMatchObject({ type: 'non-contract', addressClass: 'unknown' });
  });

  it('a malformed request is the CALLER\'s problem, never the token\'s', async () => {
    mockResponse(400, { message: 'Invalid token address' });
    expect((await fetchRiskFromCryptoIntel('nonsense', 'eth')).type).toBe('invalid-input');
  });
});

describe('failure semantics · Rule A, an outage is not a verdict', () => {
  it('503 ANALYSIS_UNAVAILABLE renders as unavailable, not as risk', async () => {
    mockResponse(503, {
      error: 'Service Unavailable',
      code: 'ANALYSIS_UNAVAILABLE',
      message: 'Analysis could not be completed at this time.',
      analysisStatus: 'unavailable',
    });
    const outcome = await fetchRiskFromCryptoIntel('0xabc', 'eth');
    expect(outcome.type).toBe('unavailable');
  });

  it('502 INTEL_UPSTREAM_UNAVAILABLE from the gateway is handled on purpose', async () => {
    // Emitted by snap-platform intelProxyShim.ts:155-163, a status the
    // backend itself never produces.
    mockResponse(502, { code: 'INTEL_UPSTREAM_UNAVAILABLE' });
    expect((await fetchRiskFromCryptoIntel('0xabc', 'eth')).type).toBe('unavailable');
  });

  it('an unreadable body is an outage, not an empty verdict', async () => {
    (globalThis as Record<string, unknown>).fetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => {
        throw new Error('invalid json');
      },
    }));
    expect((await fetchRiskFromCryptoIntel('0xabc', 'eth')).type).toBe('unavailable');
  });

  it('a 200 with no risk block is an outage, not a clean result', async () => {
    mockResponse(200, { intel: null });
    expect((await fetchRiskFromCryptoIntel('0xabc', 'eth')).type).toBe('unavailable');
  });

  it('a network failure is an outage', async () => {
    (globalThis as Record<string, unknown>).fetch = jest.fn(async () => {
      throw new Error('ECONNREFUSED');
    });
    const outcome = await fetchRiskFromCryptoIntel('0xabc', 'eth');
    expect(outcome).toMatchObject({ type: 'unavailable', kind: 'network' });
  });

  it('NO failure path ever produces a success outcome', async () => {
    // The single assertion that matters most: enumerate every failure shape
    // and prove none of them can be read as an analysis result.
    const failures: [number, unknown][] = [
      [500, {}],
      [502, { code: 'INTEL_UPSTREAM_UNAVAILABLE' }],
      [503, { code: 'ANALYSIS_UNAVAILABLE' }],
      [504, {}],
      [200, { intel: null }],
      [200, { risk: { level: 'UNKNOWN' } }],
      [200, { reportStatus: 'POOL_ID_UNRESOLVED', risk: { level: 'UNKNOWN' } }],
      [400, { message: 'Address is not a contract' }],
      [400, { message: 'bad input' }],
    ];
    for (const [status, body] of failures) {
      mockResponse(status, body);
      const outcome = await fetchRiskFromCryptoIntel('0xabc', 'eth');
      expect(outcome.type).not.toBe('success');
    }
  });

  it('429 is a quota state, distinct from an outage', async () => {
    mockResponse(429, { usage: { tier: 'FREE' }, conversion: { stage: 'BLOCKED' } });
    expect((await fetchRiskFromCryptoIntel('0xabc', 'eth')).type).toBe('blocked');
  });
});
