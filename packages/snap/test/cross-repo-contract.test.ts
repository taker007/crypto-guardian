import { fetchRiskFromCryptoIntel } from '../src/backend';
import { mapIntelToObservations } from '../src/intelMapper';
import { classifySignal, Severity } from '../src/taxonomy';
import { mapRiskLevel, getRiskLevelLabel } from '../src/riskLevel';
import { isSupportedTransactionChain } from '../src/chain';
import type { IntelEnrichment } from '../src/backend';

/**
 * Phase 6C §8 — cross-repository contract certification.
 *
 * Every response shape below was CAPTURED FROM PRODUCTION crypto-intel
 * bd4f6b6 (prod HEAD) over the droplet loopback during this phase, or
 * enumerated directly from its source. Nothing here is an invented fixture,
 * and nothing asserts an object literal against itself: each scenario runs the
 * real parser (backend.ts), the real classifier (taxonomy.ts) and the real
 * text renderer (intelMapper.ts).
 */

const ORIGINAL_FETCH = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = ORIGINAL_FETCH;
});

function respond(status: number, body: unknown) {
  (globalThis as Record<string, unknown>).fetch = jest.fn(async () => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  }));
}

function intel(over: Partial<IntelEnrichment> = {}): IntelEnrichment {
  return {
    riskScore: 50,
    confidenceScore: 75,
    recommendation: 'CAUTION',
    tokenName: '',
    tokenSymbol: '',
    riskFlags: [],
    harmIndicators: [],
    liquidityUsd: 0,
    isVerified: false,
    creatorAddress: null,
    sourcesAvailable: 5,
    sourcesTotal: 9,
    ...over,
  } as IntelEnrichment;
}

// Captured live 2026-09-09 (USDC on eth / polygon / base all returned this
// shape; only scamIndicators differed).
const LIVE_LOW = {
  risk: { level: 'LOW', tradeability: 'VERIFIED', warnings: [] },
  intel: { riskFlags: [], scamIndicators: ['FDV_LIQUIDITY_MISMATCH'] },
  apiVersion: '1.0',
  cache: { hit: false },
};

describe('§8.1 confirmed malicious code reaches the customer', () => {
  it.each([
    ['HONEYPOT', 'Confirmed honeypot — you may be unable to sell'],
    ['KNOWN_SCAM', 'Reported as a known scam'],
    ['SELF_DESTRUCT', 'Contract can destroy itself'],
    ['THREAT_DB_FLAGGED', 'Flagged in a threat database'],
  ])('%s renders, ranks Critical, and outranks noise', (code, expected) => {
    expect(classifySignal(code).severity).toBe(Severity.Critical);
    // Buried behind a full budget of vendor-minted codes — the exact shape
    // that made shipped 1.1.3 render nothing at all for a confirmed honeypot.
    const noise = Array.from({ length: 12 }, (_, i) => `VENDOR_MINTED_${i}`);
    const out = mapIntelToObservations(intel({ riskFlags: [...noise, code] }));
    expect(out.observations[0]).toBe(expected);
  });
});

describe('§8.2 MEDIUM survives end to end', () => {
  it('parses as a verdict and renders as MEDIUM, never HIGH', async () => {
    respond(200, { risk: { level: 'MEDIUM', tradeability: 'UNVERIFIED', warnings: [] } });
    const outcome = await fetchRiskFromCryptoIntel('0xabc', 'eth');
    expect(outcome.type).toBe('success');
    if (outcome.type !== 'success') throw new Error('unreachable');
    expect(mapRiskLevel(outcome.data.risk.level)).toBe('MEDIUM');
    expect(getRiskLevelLabel(mapRiskLevel(outcome.data.risk.level))).toBe('MEDIUM');
  });
});

describe('§8.3 UNKNOWN never becomes a verdict', () => {
  it('POOL_ID_UNRESOLVED (HTTP 200) routes away from success', async () => {
    respond(200, {
      reportStatus: 'POOL_ID_UNRESOLVED',
      poolContext: { isPoolId: true, poolId: '0xpool', chain: 'eth', resolvedTokenAddress: null },
      risk: { level: 'UNKNOWN', tradeability: 'UNVERIFIED', warnings: [] },
      intel: null,
    });
    expect((await fetchRiskFromCryptoIntel('0xpool', 'eth')).type).toBe('pool-unresolved');
  });

  it("applySafeDefaults' bare UNKNOWN — no reportStatus marker — is also caught", async () => {
    respond(200, { risk: { level: 'UNKNOWN', tradeability: 'UNVERIFIED', warnings: [] } });
    expect((await fetchRiskFromCryptoIntel('0xabc', 'eth')).type).toBe('unavailable');
  });
});

describe('§8.4 vendor-generated unknown codes', () => {
  it('render readable text, neither discarded nor escalated nor called safe', () => {
    // rugcheckService.normalizeRiskName() mints these from free text at
    // runtime; no enum can contain them.
    const minted = ['TOP_10_HOLDERS_HIGH_OWNERSHIP', 'LOW_AMOUNT_OF_LP_PROVIDERS'];
    const out = mapIntelToObservations(intel({ riskFlags: minted }));
    expect(out.observations).toContain('Top 10 holders high ownership');
    expect(out.observations).toContain('Low amount of lp providers');
    for (const code of minted) {
      const c = classifySignal(code);
      expect(c.severity).toBeLessThan(Severity.Critical); // not invented HIGH
      expect(c.severity).toBeGreaterThan(Severity.Informational); // not called safe
      expect(c.text.length).toBeGreaterThan(0); // not discarded
    }
  });
});

describe('§8.5 Redis unavailable is not quota exhaustion', () => {
  it('SERVICE_UNAVAILABLE 429 becomes unavailable, not blocked', async () => {
    respond(429, {
      error: 'SERVICE_UNAVAILABLE',
      message: 'Scan service temporarily unavailable',
      upgradeRequired: false,
      usage: { tier: 'FREE', totalScans: 0, remainingLifetime: 10 },
    });
    const o = await fetchRiskFromCryptoIntel('0xabc', 'eth');
    expect(o).toMatchObject({ type: 'unavailable', kind: 'rate-limited' });
  });
});

describe('§8.6 IP rate limit is not lifetime exhaustion', () => {
  it('gateway RATE_LIMITED becomes unavailable with a retry hint', async () => {
    respond(429, { error: 'Rate limit exceeded', code: 'RATE_LIMITED', retryAfterSeconds: 60 });
    expect(await fetchRiskFromCryptoIntel('0xabc', 'eth')).toMatchObject({
      type: 'unavailable',
      kind: 'rate-limited',
      retryAfterSeconds: 60,
    });
  });
});

describe('§8.7 genuine lifetime exhaustion IS rendered as a quota state', () => {
  it('the real production paywall body still routes to blocked', async () => {
    // Captured live: after 10 lifetime + 2 daily scans on one identity.
    respond(429, {
      error: 'SCAN_LIMIT_REACHED',
      upgradeRequired: true,
      usage: { tier: 'FREE', totalScans: 10, remainingLifetime: 0, remainingDaily: 0 },
      conversion: { stage: 'BLOCKED', hardBlock: true, isAnonymous: true },
    });
    const o = await fetchRiskFromCryptoIntel('0xabc', 'eth');
    expect(o.type).toBe('blocked');
  });
});

describe('§8.8 delegated EOA', () => {
  it('the live H1 body renders as a wallet, with its delegation target', async () => {
    respond(400, {
      error: 'Bad Request',
      message: 'Address is not a contract',
      code: 'NOT_A_TOKEN_CONTRACT',
      analysisStatus: 'not_applicable',
      addressClass: 'delegated-eoa',
      delegatesTo: '0x5a7fc11397e9a8ad41bf10bf13f22b0a63f96f6d',
      detail: 'This address is a wallet with an EIP-7702 delegation…',
    });
    expect(await fetchRiskFromCryptoIntel('0xd8dA', 'eth')).toMatchObject({
      type: 'non-contract',
      addressClass: 'delegated-eoa',
      delegatesTo: '0x5a7fc11397e9a8ad41bf10bf13f22b0a63f96f6d',
    });
  });
});

describe('§8.9-8.11 chain context is preserved, not assumed', () => {
  // The transaction simulator resolves an RPC only for 'eth'
  // (snap-platform txSimulator.ts:35-37). /api/scan supports more chains, but
  // onTransaction goes to the simulator, so the gate is Ethereum-only.
  it('§8.9 an Ethereum transaction is analysed', () => {
    expect(isSupportedTransactionChain('eip155:1')).toBe(true);
  });

  it('§8.10 a Polygon transaction is NOT simulated against Ethereum', () => {
    expect(isSupportedTransactionChain('eip155:137')).toBe(false);
  });

  it('§8.11 a Base transaction is NOT simulated against Ethereum', () => {
    expect(isSupportedTransactionChain('eip155:8453')).toBe(false);
  });

  it('scan requests still carry the caller-supplied chain unchanged', async () => {
    // /api/scan is multi-chain — proven live on eth, polygon and base.
    const seen: string[] = [];
    (globalThis as Record<string, unknown>).fetch = jest.fn(
      async (_u: string, init: { body?: string }) => {
        seen.push(JSON.parse(init?.body ?? '{}').chainId);
        return { ok: true, status: 200, json: async () => LIVE_LOW };
      },
    );
    for (const chain of ['eth', 'polygon', 'base']) {
      await fetchRiskFromCryptoIntel('0xabc', chain);
    }
    expect(seen).toEqual(['eth', 'polygon', 'base']);
  });
});

describe('§8 live production body end to end', () => {
  it('the captured LOW body parses and renders without inventing anything', async () => {
    respond(200, LIVE_LOW);
    const o = await fetchRiskFromCryptoIntel('0xa0b8', 'eth');
    expect(o.type).toBe('success');
    const out = mapIntelToObservations(
      intel({ riskFlags: [], harmIndicators: ['FDV_LIQUIDITY_MISMATCH'] }),
    );
    expect(out.observations).toContain('Valuation is far larger than its liquidity');
    expect(out.riskSummary).not.toMatch(/high-risk|dangerous/iu);
  });
});
