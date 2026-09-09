import { execFileSync } from 'child_process';
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';

import { mapIntelToObservations } from '../src/intelMapper';
import { classifySignal, classifyAll, Severity, humanizeCode } from '../src/taxonomy';
import type { IntelEnrichment } from '../src/backend';

/**
 * Phase 6C §17/§19 — the cross-repository taxonomy contract.
 *
 * This is the test that did not exist. Before it, the Snap's 16-entry lookup
 * table and the backend's ~78-code vocabulary could drift indefinitely and
 * nothing would go red: no shared package, no schema, no generated client, and
 * the one existing test asserted that unrecognised codes SHOULD be discarded.
 *
 * It is deliberately NOT a second hand-maintained list. It reads the backend's
 * own source (via scripts/extract-backend-taxonomy.mjs) and holds the Snap to
 * what it finds there. Two properties make that sound:
 *
 *   - The snapshot is committed, so this suite always executes and produces
 *     real evidence even where crypto-intel is not checked out. It never
 *     degrades to SKIPPED, because a skipped test is not evidence.
 *   - Where crypto-intel IS present, the snapshot is regenerated and compared,
 *     so a backend change that outdates it fails here rather than in the field.
 */

type Snapshot = {
  registryCodes: string[];
  categories: Record<string, string>;
  maliciousCritical: string[];
  emittedLiterals: string[];
};

const SNAPSHOT_PATH = join(__dirname, 'backend-taxonomy.json');
const snapshot: Snapshot = JSON.parse(readFileSync(SNAPSHOT_PATH, 'utf8'));

const CRYPTO_INTEL =
  process.env.CRYPTO_INTEL_PATH ?? join(__dirname, '..', '..', '..', '..', 'crypto-intel');

function intel(overrides: Partial<IntelEnrichment> = {}): IntelEnrichment {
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
    sourceNames: [],
    reportStatus: 'READY',
    ...overrides,
  };
}

describe('taxonomy contract · the snapshot is real', () => {
  it('contains a substantial vocabulary, not an empty extraction', () => {
    // Guards against the extractor silently matching nothing and every
    // coverage assertion below passing vacuously over an empty array.
    expect(snapshot.emittedLiterals.length).toBeGreaterThan(50);
    expect(snapshot.maliciousCritical.length).toBeGreaterThan(10);
    expect(snapshot.registryCodes).toContain('HONEYPOT');
  });
});

describe('taxonomy contract · every backend code renders something', () => {
  // The whole point of the rewrite: coverage is structural. A code the Snap
  // has never seen must still produce a line.
  it.each(snapshot.emittedLiterals)('%s renders non-empty customer text', (code) => {
    const classified = classifySignal(code);
    if (classified.kind === 'diagnostic') {
      // Diagnostics are excluded from findings BY DESIGN (Rule A) and are
      // reported as reduced coverage instead. Asserted separately below.
      return;
    }
    expect(classified.text.length).toBeGreaterThan(0);

    const result = mapIntelToObservations(intel({ riskFlags: [code] }));
    expect(result.observations).toContain(classified.text);
  });
});

describe('taxonomy contract · severity agrees with the backend', () => {
  // THE DRIFT GUARD. If crypto-intel registers a new MALICIOUS_CRITICAL code
  // that taxonomy.ts does not rank Critical, this fails — which is precisely
  // the failure nothing produced before.
  it.each(snapshot.maliciousCritical)(
    '%s is ranked Critical by the Snap, as the backend classifies it',
    (code) => {
      expect(classifySignal(code).severity).toBe(Severity.Critical);
    },
  );

  it('never ranks a code HIGHER than the backend does', () => {
    // THE GENERAL GUARD. The specific assertion above catches under-ranking;
    // this catches over-ranking, which is the same failure inverted and just
    // as dishonest — asserting more than the evidence supports.
    //
    // It caught a real one: the ELITE_ prefix family ranked
    // ELITE_SMART_MONEY_EXIT as Critical, while the backend classifies it
    // INFORMATIONAL at weight 5.
    const CEILING: Record<string, number> = {
      MALICIOUS_CRITICAL: Severity.Critical,
      CONTROL_RISK: Severity.High,
      MARKET_RISK: Severity.Medium,
      INFORMATIONAL: Severity.Low,
    };
    const overRanked: string[] = [];
    for (const [code, category] of Object.entries(snapshot.categories)) {
      const ceiling = CEILING[category];
      if (ceiling === undefined) continue;
      const actual = classifySignal(code);
      if (actual.kind === 'diagnostic') continue;
      if (actual.severity > ceiling) {
        overRanked.push(`${code}: backend ${category}, snap ${actual.severity} > ${ceiling}`);
      }
    }
    expect(overRanked).toEqual([]);
  });

  it('does NOT rank a deliberately-downgraded code as critical', () => {
    // Negative control. The backend downgrades these on purpose:
    // HONEYPOT_RISK is a heuristic, SIMULATION_FAILED is inconclusive
    // (risk-tiers.ts:41,44). If the Snap escalated them it would be
    // fabricating exactly the verdict H1 removed.
    expect(snapshot.categories.HONEYPOT_RISK).toBe('MARKET_RISK');
    expect(snapshot.categories.SIMULATION_FAILED).toBe('MARKET_RISK');
    expect(classifySignal('HONEYPOT_RISK').severity).toBeLessThan(Severity.Critical);
    expect(classifySignal('SIMULATION_FAILED').severity).toBeLessThan(Severity.Critical);
  });
});

describe('taxonomy contract · no critical finding can be crowded out', () => {
  it('a critical survives a full budget of unrecognised codes', () => {
    const noise = Array.from({ length: 30 }, (_, i) => `UNSEEN_VENDOR_CODE_${i}`);
    for (const critical of snapshot.maliciousCritical) {
      const result = mapIntelToObservations(intel({ riskFlags: [...noise, critical] }));
      const text = classifySignal(critical).text;
      expect(result.observations).toContain(text);
    }
  });

  it('ranking is total and stable, so rendering is reproducible', () => {
    const codes = ['LOW_LIQUIDITY', 'HONEYPOT', 'TOKEN_2022', 'HIDDEN_OWNER', 'MYSTERY_CODE'];
    const a = classifyAll(codes).signals.map((s) => s.code);
    const b = classifyAll(codes).signals.map((s) => s.code);
    expect(a).toEqual(b);
    expect(a[0]).toBe('HONEYPOT');
  });
});

describe('taxonomy contract · Rule A at the boundary', () => {
  it('diagnostics are never security findings, in either direction', () => {
    for (const d of [
      '_FALLBACK: connect ETIMEDOUT',
      '_FALLBACK_DATA_UNAVAILABLE',
      'NO_DATA_AVAILABLE',
    ]) {
      expect(classifySignal(d).kind).toBe('diagnostic');
    }
    const result = mapIntelToObservations(
      intel({ riskFlags: ['_FALLBACK: boom', 'NO_DATA_AVAILABLE'] }),
    );
    // Not a finding...
    expect(result.observations.some((o) => /boom|fallback/iu.test(o))).toBe(false);
    // ...but not silence either.
    expect(result.observations.some((o) => /incomplete/u.test(o))).toBe(true);
  });
});

describe('taxonomy contract · a missing label is not a missing answer', () => {
  // REGRESSION. The first cut of taxonomy.ts classified these as provider
  // outages because the names look like "we don't know". They are the
  // opposite: rugcheckService.ts:80-84 emits them when RugCheck DID answer
  // and DID report a risk, and only `r.name` was empty. Treating them as
  // outages erased a danger-level finding and replaced it with a false claim
  // that a provider had not responded — Rule A violated in the reassuring
  // direction. The test that used to live here asserted the defect.
  it.each(['UNKNOWN_DANGER', 'UNKNOWN_WARNING'])('%s is a real finding, not an outage', (code) => {
    const c = classifySignal(code);
    expect(c.kind).toBe('security');
    expect(c.text.length).toBeGreaterThan(0);
    const result = mapIntelToObservations(intel({ riskFlags: [code] }));
    expect(result.observations).toContain(c.text);
    // And it must NOT claim a source failed to respond.
    expect(result.observations.some((o) => /didn't respond|did not respond|incomplete/u.test(o))).toBe(
      false,
    );
  });

  it('SIMULATION_FAILED states uncertainty without accusing the token', () => {
    // The backend keeps this MARKET_RISK while annotating it "inconclusive,
    // not malicious" (risk-tiers.ts:44). Unmapped, it humanised to the bare
    // words "Simulation failed", which reads as a finding against the token.
    const text = classifySignal('SIMULATION_FAILED').text;
    expect(text).not.toBe('Simulation failed');
    expect(text).toMatch(/could not be completed/u);
  });

  it('internal module acronyms never reach the customer', () => {
    // PVM = Project Viability Module, WMM = Website Monitoring Module.
    for (const code of [
      'PVM_WEBSITE_DOWN',
      'PVM_SOCIALS_DEAD',
      'PVM_PRICE_CRASHED',
      'PVM_VOLUME_COLLAPSED',
      'PVM_TX_DEAD',
      'WMM_DOMAIN_PARKED',
      'WMM_DOMAIN_EXPIRED',
      'WMM_WEBSITE_OFFLINE',
      'WMM_WEBSITE_INVALID',
    ]) {
      const c = classifySignal(code);
      expect(c.derived).toBe(false);
      expect(c.text).not.toMatch(/\b(pvm|wmm)\b/iu);
    }
  });

  it('an empty entry does not invent an outage', () => {
    const result = mapIntelToObservations(intel({ riskFlags: [''] }));
    expect(result.observations).toEqual([]);
  });
});

describe('taxonomy contract · the open set', () => {
  it('renders RugCheck-minted codes the backend cannot enumerate', () => {
    // Produced by rugcheckService.normalizeRiskName() from vendor free text.
    const minted = {
      TOP_10_HOLDERS_HIGH_OWNERSHIP: 'Top 10 holders high ownership',
      LOW_AMOUNT_OF_LP_PROVIDERS: 'Low amount of lp providers',
      SINGLE_HOLDER_OWNERSHIP: 'Single holder ownership',
    };
    for (const [code, expected] of Object.entries(minted)) {
      expect(humanizeCode(code)).toBe(expected);
      expect(mapIntelToObservations(intel({ riskFlags: [code] })).observations).toContain(expected);
    }
  });

  it('renders codes damaged by the response sanitizer', () => {
    // helpers.ts rewrites vendor names inside identifiers, after scoring.
    expect(humanizeCode('intelligence provider_HIGH_RISK')).toBe('Intelligence provider high risk');
  });
});

describe('taxonomy contract · snapshot is current with crypto-intel', () => {
  const available = existsSync(join(CRYPTO_INTEL, 'src', 'services', 'risk-tiers.ts'));

  it('regenerates identically where the backend repo is present', () => {
    if (!available) {
      // Not a skip: the assertions above already ran against the committed
      // snapshot, so this suite still produced evidence. This case only means
      // drift detection is unavailable here, and it is stated rather than
      // hidden behind a green tick.
      console.warn(
        `[taxonomy contract] crypto-intel not at ${CRYPTO_INTEL}; drift check not performed. ` +
          'Coverage assertions still ran against the committed snapshot.',
      );
      expect(snapshot.emittedLiterals.length).toBeGreaterThan(50);
      return;
    }
    const before = readFileSync(SNAPSHOT_PATH, 'utf8');
    execFileSync(
      process.execPath,
      [join(__dirname, '..', 'scripts', 'extract-backend-taxonomy.mjs'), CRYPTO_INTEL],
      { stdio: 'pipe' },
    );
    const after = readFileSync(SNAPSHOT_PATH, 'utf8');
    // The backend commit is informational: crypto-intel moving does not by
    // itself mean the VOCABULARY drifted, and failing on every unrelated
    // backend commit would train people to ignore this test.
    const norm = (s: string) => {
      const parsed = JSON.parse(s);
      delete parsed.generatedFromCommit;
      delete parsed.generatedFrom;
      return parsed;
    };
    expect(norm(after)).toEqual(norm(before));
  });
});

describe('taxonomy contract · prefix families cannot out-rank the backend', () => {
  it('REGRESSION: a FUTURE ELITE_ code does not arrive as Critical', () => {
    // The ceiling assertion above ranges over the committed snapshot, so it
    // can only constrain codes the backend has already registered. Prefix
    // families exist precisely for codes it has not — and ELITE_ defaulted to
    // Critical, two tiers above the backend's own default for an unregistered
    // code (MARKET_RISK, risk-tiers.ts:231).
    expect(classifySignal('ELITE_FUTURE_SIGNAL').severity).toBeLessThan(Severity.Critical);
  });

  it('CONTROL: the ELITE_ codes that ARE malicious-critical stay Critical', () => {
    for (const code of ['ELITE_LIQUIDITY_CRITICAL', 'ELITE_DEV_DUMP', 'ELITE_TREASURY_DRAIN']) {
      expect(classifySignal(code).severity).toBe(Severity.Critical);
    }
  });

  it('no prefix family defaults above the backend default for unregistered codes', () => {
    // MARKET_RISK == Severity.Medium. A family default above that is the Snap
    // silently disagreeing with the risk engine about codes neither has seen.
    for (const prefix of ['ELITE_', 'DEPLOYER_', 'LP_', 'LAUNCH_', 'PVM_', 'WMM_']) {
      const probe = `${prefix}UNSEEN_PROBE_CODE`;
      expect({ probe, severity: classifySignal(probe).severity }).toEqual({
        probe,
        severity: Severity.Medium,
      });
    }
  });
});
