import { fetchRiskFromCryptoIntel } from '../src/backend';
import { simulateTransaction } from '../src/simulationClient';

/**
 * Phase 6C — what this Snap actually transmits.
 *
 * REPLACES tests/snap-1.1.3.test.js, which is deleted. That file was not a
 * test suite in any operative sense:
 *
 *   - It used node:test/`assert` and was never picked up by `yarn test`;
 *     jest reported "Your test suite must contain at least one test." So none
 *     of its 57 assertions had executed in any CI run.
 *   - Several were tautologies — `assert.strictEqual(2000, 2000)`,
 *     `assert.ok(true)`, and the pattern `const x = false; assert(x === false)`.
 *   - One of those tautologies, `snapSendsWallet`, asserted something FALSE
 *     about the product: simulationClient.ts sends `tx.from` — the signing
 *     account — to the backend on every transaction MetaMask renders insight
 *     for. A reviewer reading that file would be misled.
 *
 * These tests capture the real request bodies. They are written to FAIL if the
 * outbound surface changes, in either direction — so the privacy disclosure
 * and the code can be checked against each other rather than asserted.
 */

type Captured = { url: string; body: Record<string, unknown> };

/** Asserts exactly one call was made and returns it, defeating noUncheckedIndexedAccess. */
function only(calls: Captured[]): Captured {
  expect(calls).toHaveLength(1);
  return calls[0] as Captured;
}

function captureFetch(response: unknown, status = 200): { calls: Captured[] } {
  const calls: Captured[] = [];
  (globalThis as Record<string, unknown>).fetch = jest.fn(
    async (url: string, init: { body?: string }) => {
      calls.push({ url: String(url), body: JSON.parse(init?.body ?? '{}') });
      return {
        ok: status >= 200 && status < 300,
        status,
        json: async () => response,
      };
    },
  );
  return { calls };
}

const ORIGINAL_FETCH = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = ORIGINAL_FETCH;
});

describe('outbound surface · /api/scan', () => {
  it('sends the token and chain, and NO wallet or identity of any kind', () => {
    const { calls } = captureFetch({ risk: { level: 'LOW', tradeability: 'VERIFIED', warnings: [] } });
    return fetchRiskFromCryptoIntel('0xdead', 'eth').then(() => {
      const call = only(calls);
      expect(Object.keys(call.body).sort()).toEqual(['chainId', 'token']);
      const serialized = JSON.stringify(call.body);
      expect(serialized).not.toMatch(/wallet|holder|from|address|account/iu);
    });
  });
});

describe('outbound surface · /api/tx/simulate', () => {
  it('DOES send the user account address — the shipped claim to the contrary is false', async () => {
    // This is the test tests/snap-1.1.3.test.js should have been. It asserts
    // the TRUE behaviour, so that any change to it is a deliberate, visible
    // decision rather than a silent one — and so the public disclosure can be
    // checked against a fact instead of an intention.
    const { calls } = captureFetch({ success: true, riskLevel: 'LOW' });
    await simulateTransaction({
      chainId: 'eth',
      from: '0x1111111111111111111111111111111111111111',
      to: '0x2222222222222222222222222222222222222222',
      data: '0xa9059cbb',
      value: '0x0',
    });

    const call = only(calls);
    expect(call.body.from).toBe('0x1111111111111111111111111111111111111111');
    expect(Object.keys(call.body).sort()).toEqual([
      'chainId',
      'data',
      'from',
      'to',
      'value',
    ]);
  });

  it('sends no authentication header, cookie or client identifier', async () => {
    const seen: Record<string, unknown>[] = [];
    (globalThis as Record<string, unknown>).fetch = jest.fn(
      async (_url: string, init: { headers?: Record<string, unknown> }) => {
        seen.push(init?.headers ?? {});
        return { ok: true, status: 200, json: async () => ({ success: true }) };
      },
    );
    await simulateTransaction({
      chainId: 'eth',
      from: '0x1111111111111111111111111111111111111111',
      to: '0x2222222222222222222222222222222222222222',
      data: '0x',
      value: '0x0',
    });
    expect(Object.keys(seen[0] as Record<string, unknown>)).toEqual(['Content-Type']);
  });
});

describe('outbound surface · no third host', () => {
  it('every request goes to cryptoguardians.io', async () => {
    const { calls } = captureFetch({ risk: { level: 'LOW', tradeability: 'VERIFIED', warnings: [] } });
    await fetchRiskFromCryptoIntel('0xdead', 'eth');
    await simulateTransaction({
      chainId: 'eth',
      from: '0x1',
      to: '0x2',
      data: '0x',
      value: '0x0',
    });
    for (const call of calls) {
      expect(call.url).toMatch(/^https:\/\/cryptoguardians\.io\//u);
    }
  });
});
