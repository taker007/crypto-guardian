import { renderTxWarning } from '../src/warningDialog';

/**
 * Phase 6C — the transaction panel must not contradict itself.
 *
 * Two defects found by adversarial review, both in the automatic path:
 *
 *  - enforceRiskLevelAlignment tested `title` only, while overriding title,
 *    summary AND recommendation on a mismatch. A response with severity HIGH
 *    and summary "No major risks were detected." rendered that sentence under
 *    the high-risk marker — and the reassuring sentence is the one people read.
 *  - extractTokenLine required a trailing "(SYMBOL)" group. Without it the
 *    function returned null AND the caller still filtered that detail out of
 *    the bullet list, so the identity of the contract being signed against
 *    disappeared, uncounted.
 */
describe('transaction panel', () => {
  it('REGRESSION: a Token: line without a (SYMBOL) group is still shown', () => {
    const rendered = JSON.stringify(
      renderTxWarning(
        {
          riskLevel: 'LOW',
          title: 'No Significant Risk Detected',
          summary: 'Nothing notable.',
          details: ['Token: 0xabc0000000000000000000000000000000000001', 'Something else'],
          recommendation: 'Proceed with normal care.',
        },
        null,
      ),
    );
    expect(rendered).toContain('0xabc0000000000000000000000000000000000001');
  });

  it('CONTROL: the well-formed Token: line still renders in its normal form', () => {
    const rendered = JSON.stringify(
      renderTxWarning(
        {
          riskLevel: 'LOW',
          title: 'No Significant Risk Detected',
          summary: 'Nothing notable.',
          details: ['Token: Wrapped Ether (WETH)'],
          recommendation: 'Proceed with normal care.',
        },
        null,
      ),
    );
    expect(rendered).toContain('Wrapped Ether (WETH)');
  });

  it('discloses truncated details rather than dropping them silently', () => {
    const rendered = JSON.stringify(
      renderTxWarning(
        {
          riskLevel: 'HIGH',
          title: 'Transaction Risk',
          summary: 'Several concerns.',
          details: ['Detail one', 'Detail two', 'Detail three', 'Detail four'],
          recommendation: 'Do not proceed.',
        },
        null,
      ),
    );
    expect(rendered).toMatch(/further detail/u);
  });
});

import { simulateTransaction } from '../src/simulationClient';

describe('risk-level alignment across every field it overrides', () => {
  const ORIGINAL_FETCH = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = ORIGINAL_FETCH;
  });

  function respondWith(message: Record<string, unknown>) {
    (globalThis as Record<string, unknown>).fetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, message }),
    }));
  }

  it('REGRESSION: a reassuring SUMMARY cannot sit under a high-risk verdict', async () => {
    // The guard used to inspect `title` only. A backend response with a
    // correct alarming title and a contradictory summary passed straight
    // through, and the summary is the sentence users act on.
    respondWith({
      severity: 'HIGH',
      title: 'Transaction Risk',
      summary: 'No major risks were detected.',
      details: [],
      recommendation: 'Proceed.',
    });
    const result = await simulateTransaction({
      chainId: 'eth',
      from: '0x1',
      to: '0x2',
      data: '0x',
      value: '0x0',
    });
    expect(result?.message.summary).not.toMatch(/no major risks were detected/iu);
  });

  it('REGRESSION: a reassuring RECOMMENDATION cannot sit under a high-risk verdict', async () => {
    respondWith({
      severity: 'HIGH',
      title: 'Transaction Risk',
      summary: 'Several concerns were found.',
      details: [],
      recommendation: 'This appears safe to proceed.',
    });
    const result = await simulateTransaction({
      chainId: 'eth',
      from: '0x1',
      to: '0x2',
      data: '0x',
      value: '0x0',
    });
    expect(result?.message.recommendation).not.toMatch(/appears safe/iu);
  });

  it('CONTROL: a consistent high-risk message is passed through unchanged', async () => {
    respondWith({
      severity: 'HIGH',
      title: 'Transaction Risk',
      summary: 'This contract can prevent you from selling.',
      details: ['Detail'],
      recommendation: 'Do not proceed.',
    });
    const result = await simulateTransaction({
      chainId: 'eth',
      from: '0x1',
      to: '0x2',
      data: '0x',
      value: '0x0',
    });
    expect(result?.message.summary).toBe('This contract can prevent you from selling.');
  });
});

describe('transaction simulator contract', () => {
  const ORIGINAL_FETCH = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = ORIGINAL_FETCH;
  });

  /**
   * The simulator lives in snap-platform
   * (packages/api/src/services/compliantWarnings.ts) and its complete severity
   * vocabulary is HIGH | MEDIUM | LOW | INFO. An adversarial review recorded
   * this endpoint as unreadable and therefore treated the whole
   * transaction-insight panel as resting on an unverified contract. It is
   * readable — in snap-platform rather than crypto-intel — so the contract is
   * pinned here rather than assumed.
   */
  it.each([
    ['HIGH', 'HIGH'],
    ['MEDIUM', 'MEDIUM'],
    ['LOW', 'LOW'],
    ['INFO', 'LOW'],
  ])('backend severity %s maps to risk level %s', async (severity, expected) => {
    (globalThis as Record<string, unknown>).fetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        message: {
          severity,
          title: 'Analysis Complete',
          summary: 'Details follow.',
          details: [],
          recommendation: 'Review before proceeding.',
        },
      }),
    }));
    const result = await simulateTransaction({
      chainId: 'eth',
      from: '0x1',
      to: '0x2',
      data: '0x',
      value: '0x0',
    });
    expect(result?.message.riskLevel).toBe(expected);
  });

  it('an unrecognised severity becomes UNKNOWN and is forced to the generic panel', async () => {
    // The residual must not resolve to LOW: inventing reassurance about a
    // transaction we could not grade is the failure this release removes.
    (globalThis as Record<string, unknown>).fetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        message: {
          severity: 'SOME_FUTURE_SEVERITY',
          title: 'No Significant Risk Detected',
          summary: 'Nothing found.',
          details: [],
          recommendation: 'Proceed.',
        },
      }),
    }));
    const result = await simulateTransaction({
      chainId: 'eth',
      from: '0x1',
      to: '0x2',
      data: '0x',
      value: '0x0',
    });
    expect(result?.message.riskLevel).not.toBe('LOW');
    // enforceRiskLevelAlignment replaces the reassuring copy for UNKNOWN.
    expect(result?.message.summary).not.toBe('Nothing found.');
  });
});
