import { mapIntelToObservations, buildIntelReportUrl } from '../src/intelMapper';
import type { IntelEnrichment } from '../src/backend';

// COPY_MODE is 'plain' in copy.ts — tests run against plain mode by default.
// Formal-mode tests use jest.mock to override.

function makeIntel(overrides: Partial<IntelEnrichment> = {}): IntelEnrichment {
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
    sourceNames: ['goplus', 'dexscreener', 'blockExplorer', 'coingecko', 'birdeye'],
    reportStatus: 'READY',
    ...overrides,
  };
}

describe('mapIntelToObservations', () => {
  // 1. Empty intel — no flags, no name, no liquidity
  it('returns empty observations for intel with no flags, no name, no liquidity', () => {
    const result = mapIntelToObservations(makeIntel());
    expect(result.observations).toEqual([]);
  });

  // 2. Token name/symbol
  it('includes token name and symbol when present', () => {
    const result = mapIntelToObservations(
      makeIntel({ tokenName: 'Wrapped Ether', tokenSymbol: 'WETH' }),
    );
    expect(result.observations).toContain('Token: Wrapped Ether (WETH)');
  });

  // 3. Verified contract
  it('includes verified line when isVerified is true', () => {
    const result = mapIntelToObservations(makeIntel({ isVerified: true }));
    expect(result.observations).toContain('Contract code: Publicly verified');
  });

  // 4. Liquidity formatting — thousands
  it('formats liquidity as $K for thousands', () => {
    const result = mapIntelToObservations(makeIntel({ liquidityUsd: 45_000 }));
    expect(result.observations).toContain('Liquidity: $45K');
  });

  // 5. Liquidity formatting — millions
  it('formats liquidity as $M for millions', () => {
    const result = mapIntelToObservations(makeIntel({ liquidityUsd: 2_500_000 }));
    expect(result.observations).toContain('Liquidity: $2.5M');
  });

  // 6. Liquidity formatting — small amounts (under 1K)
  it('formats liquidity as raw dollars for small amounts', () => {
    const result = mapIntelToObservations(makeIntel({ liquidityUsd: 500 }));
    expect(result.observations).toContain('Liquidity: $500');
  });

  // ===========================================================================
  // Tests 7-12 below REPLACE assertions that pinned the pre-6C behaviour.
  // Each old assertion is named with the defect it was holding in place, so
  // this edit can be audited rather than taken on trust.
  // ===========================================================================

  // 7. HONEYPOT_RISK — text corrected.
  // WAS: expect(...).toContain('This token may trap your funds')
  // That is the copy for a CONFIRMED honeypot. HONEYPOT_RISK is a heuristic
  // that the backend deliberately classifies MARKET_RISK, *not* malicious
  // (risk-tiers.ts:41), precisely because it is not confirmed. Meanwhile the
  // confirmed code — HONEYPOT, weight 90 — was not in the table at all, so
  // the Snap showed the strong wording for the weak signal and nothing for
  // the strong one.
  it('renders HONEYPOT_RISK as an unconfirmed indicator', () => {
    const result = mapIntelToObservations(makeIntel({ riskFlags: ['HONEYPOT_RISK'] }));
    expect(result.observations).toContain('Honeypot indicators present (not confirmed)');
  });

  it('renders the CONFIRMED honeypot code, which the old table omitted entirely', () => {
    const result = mapIntelToObservations(makeIntel({ riskFlags: ['HONEYPOT'] }));
    expect(result.observations).toContain('Confirmed honeypot — you may be unable to sell');
  });

  // 8/9. Budget — one ranked budget replaces two blind ones.
  // WAS: 'caps risk flag observations at 5' / 'caps harm indicator observations
  // at 3', both slicing the RAW array before lookup. Note the old fixture was
  // itself built from PROXY_CONTRACT / UNVERIFIED_SOURCE /
  // OWNERSHIP_NOT_RENOUNCED — three codes the backend cannot emit — so the
  // test proved the table matched itself, not the backend.
  it('truncates AFTER ranking, and never hides a critical behind unknown codes', () => {
    const result = mapIntelToObservations(
      makeIntel({
        riskFlags: [
          // Eight unrecognised codes first — exactly the shape RugCheck mints.
          // Under the old code these consumed the whole budget of 5 and the
          // HONEYPOT below was never even looked up.
          'TOP_10_HOLDERS_HIGH_OWNERSHIP',
          'LOW_AMOUNT_OF_LP_PROVIDERS',
          'SINGLE_HOLDER_OWNERSHIP',
          'COPYCAT_TOKEN',
          'MUTABLE_ARBITRARY_FIELD',
          'SOME_FUTURE_CODE_A',
          'SOME_FUTURE_CODE_B',
          'SOME_FUTURE_CODE_C',
          'HONEYPOT',
        ],
      }),
    );
    expect(result.observations[0]).toBe('Confirmed honeypot — you may be unable to sell');
  });

  it('discloses the overflow instead of silently dropping it', () => {
    const many = Array.from({ length: 14 }, (_, i) => `SYNTHETIC_CODE_${i}`);
    const result = mapIntelToObservations(makeIntel({ riskFlags: many }));
    expect(result.observations.some((o) => /more warning/u.test(o))).toBe(true);
  });

  // 10. THE DEFECT ITSELF.
  // WAS: it('skips unknown flags without error') with
  //        expect(result.observations).toHaveLength(1)
  // for the input ['TOTALLY_UNKNOWN_FLAG', 'HONEYPOT_RISK'] — i.e. the suite
  // asserted that an unrecognised code MUST vanish. Since the backend's
  // vocabulary is open (rugcheckService.normalizeRiskName mints codes from a
  // vendor's free text) and the response sanitizer rewrites codes
  // mid-identifier, "unrecognised" is the normal case, not the exception.
  it('REGRESSION: an unrecognised code is rendered, not dropped', () => {
    const result = mapIntelToObservations(
      makeIntel({ riskFlags: ['TOTALLY_UNKNOWN_FLAG', 'HONEYPOT_RISK'] }),
    );
    expect(result.observations).toHaveLength(2);
    expect(result.observations).toContain('Totally unknown flag');
  });

  it('REGRESSION: a sanitizer-mangled code still renders readable text', () => {
    // helpers.ts rewrites vendor tokens inside identifiers after scoring, so
    // this is a value the Snap genuinely receives on the wire.
    const result = mapIntelToObservations(
      makeIntel({ riskFlags: ['intelligence provider_HIGH_RISK'] }),
    );
    expect(result.observations).toContain('Intelligence provider high risk');
  });

  // 11. Ordering — was insertion order, now severity order.
  // WAS: expected observations[0]===LOW_LIQUIDITY, [1]===LP_NOT_LOCKED purely
  // because that was the input order. The old comment claimed "most important
  // first", which neither side implemented.
  it('orders by severity, not by the order the backend happened to accumulate', () => {
    // Codes chosen so the three backend categories are distinct:
    // TOKEN_2022 = INFORMATIONAL, LOW_LIQUIDITY = MARKET_RISK,
    // HIDDEN_OWNER = CONTROL_RISK, KNOWN_SCAM = MALICIOUS_CRITICAL.
    // Input order is deliberately the exact reverse of severity order.
    const result = mapIntelToObservations(
      makeIntel({ riskFlags: ['TOKEN_2022', 'LOW_LIQUIDITY', 'HIDDEN_OWNER', 'KNOWN_SCAM'] }),
    );
    expect(result.observations[0]).toBe('Reported as a known scam');
    expect(result.observations[1]).toBe('Contract has a hidden owner');
    expect(result.observations[2]).toBe('Low liquidity backing this token');
    expect(result.observations[3]).toBe('Uses the Token-2022 program, which adds extra features');
  });

  // 12. Both arrays are still consumed.
  it('includes flags from both riskFlags and harmIndicators sections', () => {
    const result = mapIntelToObservations(
      makeIntel({ riskFlags: ['HONEYPOT_RISK'], harmIndicators: ['HIGH_TAX'] }),
    );
    expect(result.observations).toContain('Honeypot indicators present (not confirmed)');
    expect(result.observations).toContain('Very high fees when buying or selling');
    expect(result.observations).toHaveLength(2);
  });

  it('de-duplicates provider synonyms for the same fact', () => {
    // MINT_AUTHORITY_PRESENT (Birdeye/RugCheck) and HAS_MINT_AUTHORITY
    // (Solscan) are the same fact. Two bullets read as two problems.
    const result = mapIntelToObservations(
      makeIntel({ riskFlags: ['MINT_AUTHORITY_PRESENT', 'HAS_MINT_AUTHORITY'] }),
    );
    expect(result.observations).toHaveLength(1);
  });

  // Rule A at the rendering layer.
  it('RULE A: a provider outage is reported as reduced coverage, not as a finding', () => {
    const result = mapIntelToObservations(
      makeIntel({ riskFlags: ['_FALLBACK: connect ETIMEDOUT 1.2.3.4:443', 'NO_DATA_AVAILABLE'] }),
    );
    // It must not become a risk bullet...
    expect(result.observations.some((o) => /ETIMEDOUT/u.test(o))).toBe(false);
    expect(result.observations.some((o) => /fallback/iu.test(o))).toBe(false);
    // ...and it must not vanish either, which would render an outage as a
    // clean bill of health.
    expect(result.observations.some((o) => /incomplete/u.test(o))).toBe(true);
  });

  it('RULE A: raw provider exception text never reaches the customer', () => {
    const result = mapIntelToObservations(
      makeIntel({ riskFlags: ['_FALLBACK: getaddrinfo ENOTFOUND api.internal.example'] }),
    );
    expect(JSON.stringify(result)).not.toContain('api.internal.example');
  });

  // 13. Returns riskSummary for DANGEROUS recommendation
  it('returns appropriate risk summary for DANGEROUS recommendation', () => {
    const result = mapIntelToObservations(
      makeIntel({ recommendation: 'DANGEROUS', riskScore: 85, riskFlags: ['HONEYPOT_RISK', 'LOW_LIQUIDITY'] }),
    );
    expect(result.riskSummary).toContain('warning signs');
    expect(result.riskSummary).toContain('2 risk indicators');
  });

  // 14. Returns riskSummary for CAUTION recommendation
  it('returns appropriate risk summary for CAUTION recommendation', () => {
    const result = mapIntelToObservations(
      makeIntel({ recommendation: 'CAUTION', riskScore: 45, riskFlags: ['LOW_LIQUIDITY'] }),
    );
    expect(result.riskSummary).toContain('some risk indicators');
  });

  // 15. Returns riskSummary for SAFE recommendation
  it('returns appropriate risk summary for SAFE recommendation', () => {
    const result = mapIntelToObservations(
      makeIntel({ recommendation: 'SAFE', riskScore: 10, riskFlags: [] }),
    );
    expect(result.riskSummary).toContain('No major risk indicators');
  });

  // 16. Returns confidenceExplanation
  it('returns confidence explanation with source count', () => {
    const result = mapIntelToObservations(
      makeIntel({ confidenceScore: 87, sourcesAvailable: 7 }),
    );
    expect(result.confidenceExplanation).toBe('Confidence: 87% based on 7 intelligence sources.');
  });

  // 17. Singular source in confidence explanation
  it('uses singular form for 1 source', () => {
    const result = mapIntelToObservations(
      makeIntel({ confidenceScore: 30, sourcesAvailable: 1 }),
    );
    expect(result.confidenceExplanation).toBe('Confidence: 30% based on 1 intelligence source.');
  });
});

describe('buildIntelReportUrl', () => {
  it('builds correct URL with default chain', () => {
    const url = buildIntelReportUrl('0xABC123');
    expect(url).toBe('https://cryptoguardians.io/intel/eth/0xABC123');
  });

  it('builds correct URL with specified chain', () => {
    const url = buildIntelReportUrl('0xDEF456', 'sol');
    expect(url).toBe('https://cryptoguardians.io/intel/sol/0xDEF456');
  });
});

// Formal mode tests — override COPY_MODE
describe('mapIntelToObservations (formal mode)', () => {
  beforeEach(() => {
    jest.resetModules();
  });

  it('renders HONEYPOT_RISK in formal mode', async () => {
    jest.doMock('../src/copy', () => ({
      COPY_MODE: 'formal',
    }));
    const { mapIntelToObservations: mapFormal } = await import('../src/intelMapper');
    const result = mapFormal(makeIntel({ riskFlags: ['HONEYPOT_RISK'] }));
    expect(result.observations).toContain('Honeypot indicators present (not confirmed)');
  });

  it('uses formal token identity line', async () => {
    jest.doMock('../src/copy', () => ({
      COPY_MODE: 'formal',
    }));
    const { mapIntelToObservations: mapFormal } = await import('../src/intelMapper');
    const result = mapFormal(
      makeIntel({ tokenName: 'Wrapped Ether', tokenSymbol: 'WETH' }),
    );
    expect(result.observations).toContain('Token identified: Wrapped Ether (WETH)');
  });

  it('uses formal liquidity line', async () => {
    jest.doMock('../src/copy', () => ({
      COPY_MODE: 'formal',
    }));
    const { mapIntelToObservations: mapFormal } = await import('../src/intelMapper');
    const result = mapFormal(makeIntel({ liquidityUsd: 45_000 }));
    expect(result.observations).toContain('Liquidity pool depth: $45K');
  });
});

describe('mapIntelToObservations · counting', () => {
  it('REGRESSION: informational facts are not counted as risk indicators', () => {
    // TOKEN_2022 is live today (birdeyeService.ts:185) and merely says the
    // token uses a newer program. The DeBank wallet-profile codes are neutral
    // or positive outright. Counting them made the summary frame false even
    // where every individual bullet was accurate.
    const result = mapIntelToObservations(
      makeIntel({ riskScore: 40, riskFlags: ['TOKEN_2022', 'SMART_MONEY', 'WHALE_WALLET'] }),
    );
    // The bullets still render — nothing is dropped...
    expect(result.observations.length).toBeGreaterThanOrEqual(3);
    // ...but they are not described as risk indicators.
    expect(result.riskSummary).not.toMatch(/3 (risk indicators|found|flags)/u);
  });

  it('CONTROL: genuine risk signals ARE counted', () => {
    const result = mapIntelToObservations(
      makeIntel({ riskScore: 40, riskFlags: ['LOW_LIQUIDITY', 'HIGH_TAX'] }),
    );
    expect(result.riskSummary).toMatch(/2/u);
  });

  it('REGRESSION: a summary never claims "no high-severity" above a High bullet', () => {
    // Reachable on a TRUSTED ASSET: risk-tiers.ts:375 suppresses CONTROL_RISK
    // from SCORING while the flags still ship, so USDC on Solana scores SAFE
    // while carrying mint and freeze authority — both Severity.High.
    const result = mapIntelToObservations(
      makeIntel({
        riskScore: 20,
        recommendation: 'SAFE',
        riskFlags: ['MINT_AUTHORITY_PRESENT', 'FREEZE_AUTHORITY_PRESENT'],
      }),
    );
    expect(result.riskSummary).not.toMatch(/no high-severity|nothing severe/iu);
  });
});
