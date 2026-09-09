// =============================================================================
// CRYPTO GUARDIAN — SIGNAL TAXONOMY
// =============================================================================
// Phase 6C. Replaces the lookup-table-with-silent-drop in intelMapper.
//
// WHY THIS IS NOT A LOOKUP TABLE.
//
// The shipped Snap (1.1.1 and 1.1.3, byte-identical in coverage) carried a
// 16-entry table and did this:
//
//     for (const flag of intel.riskFlags.slice(0, 5)) {
//       const mapping = FLAG_MAP[flag];
//       if (mapping) { observations.push(mapping[COPY_MODE]); }
//     }
//
// Three defects compound there, and the third is a safety defect:
//
//   1. `.slice(0, 5)` runs BEFORE the lookup, so five unrecognised codes
//      consume the whole budget and a recognised code at index 5 is never
//      looked up at all.
//   2. `if (mapping)` with no else drops unrecognised codes silently — while
//      the summary line counts the FULL array, so the number and the bullets
//      disagree.
//   3. There is no severity ordering anywhere on either side. The backend
//      emits in provider-accumulation order (scan.ts:2011 passes the array
//      through unsorted); the Snap consumes in that order.
//
// Together those meant EVERY confirmed-malicious code the backend can emit —
// HONEYPOT, CANNOT_SELL_ALL, SELF_DESTRUCT, KNOWN_SCAM, THREAT_DB_FLAGGED,
// ELITE_LIQUIDITY_CRITICAL, ELITE_DEV_DUMP, ELITE_TREASURY_DRAIN,
// KNOWN_SCAM_TOKEN, all weight 90 — rendered as nothing, while HONEYPOT_RISK
// (a heuristic the backend deliberately downgrades to MARKET_RISK) rendered
// as a honeypot warning.
//
// WHY A LIST CAN NEVER FIX IT. The vocabulary is open and vendor-controlled:
// rugcheckService.normalizeRiskName() uppercases RugCheck's free-text label
// into a brand-new code with no change on our side, so
// "Top 10 holders high ownership" becomes TOP_10_HOLDERS_HIGH_OWNERSHIP.
// Worse, sanitizeProviderNames() (helpers.ts:52, applied to the whole body at
// scan.ts:2364) rewrites strings MID-IDENTIFIER after scoring. Verified by
// executing the real regex against codes that actually exist in the backend
// (an earlier version of this comment cited RUGCHECK_HIGH_RISK and
// BIRDEYE_LOW_SCORE, which do not exist anywhere in crypto-intel — the
// arithmetic was right and the example was invented, which is exactly the
// kind of evidence this project does not accept):
//
//     HIGH_RUGCHECK_RISK      ->  "HIGH_intelligence provider_RISK"
//     MODERATE_RUGCHECK_RISK  ->  "MODERATE_intelligence provider_RISK"
//
// (solanaSellability.ts:228,230). Observed live on a production response:
// contractIntel.verificationSource came back as "intelligence provider_v2".
//
// So the Snap cannot assume it will recognise a code, and cannot even assume
// the code it receives is the code the backend emitted.
//
// THE CONTRACT THIS MODULE IMPLEMENTS INSTEAD:
//
//   (a) Every code renders SOMETHING. An unrecognised code is humanised from
//       its own text, never discarded. Coverage is structural, not enumerated.
//   (b) Severity is assigned, then the list is sorted, and only then is it
//       truncated. Nothing outranked by a critical finding can crowd it out.
//   (c) Operational diagnostics are not security findings. `_FALLBACK…`,
//       NO_DATA_AVAILABLE and friends mean "a provider did not answer". Under
//       Rule A they must not render as evidence of risk in either direction —
//       they degrade the coverage statement instead.
//   (d) The CRITICAL set below is checked against the backend's own
//       SIGNAL_CATEGORY_MAP by test/taxonomy.contract.test.ts, via a
//       COMMITTED SNAPSHOT of that map. Two honest limits, since an earlier
//       version of this comment overstated it:
//         - the snapshot check always runs and is real, but it compares this
//           file against a snapshot, not against a live crypto-intel;
//         - the drift check that regenerates the snapshot only runs where
//           crypto-intel is actually present, which is NOT the default in this
//           checkout layout. `yarn taxonomy:check` is the release gate: it
//           requires the backend repo and exits non-zero if it is missing.
// =============================================================================

/** Ranked. Higher renders first and survives truncation. */
export enum Severity {
  Critical = 40,
  High = 30,
  Medium = 20,
  Low = 10,
  /** Recognised, but carries no risk meaning on its own. */
  Informational = 5,
}

export type SignalKind = 'security' | 'diagnostic' | 'empty';

export interface ClassifiedSignal {
  /** The code exactly as received from the backend. */
  code: string;
  kind: SignalKind;
  severity: Severity;
  /** Customer-facing text. Never empty for a security signal. */
  text: string;
  /** True when the text was derived from the code rather than curated. */
  derived: boolean;
}

/**
 * Codes the backend classifies MALICIOUS_CRITICAL (risk-tiers.ts
 * SIGNAL_CATEGORY_MAP, weight 90) and can actually emit on the /api/scan path.
 * Enforced against that map by the contract test — do not edit by guesswork.
 */
const CRITICAL: Record<string, string> = {
  HONEYPOT: 'Confirmed honeypot — you may be unable to sell',
  // HONEYPOT_DETECTED and MALICIOUS were absent from the first cut of this
  // table and were caught by test/taxonomy.contract.test.ts reading the
  // backend's own SIGNAL_CATEGORY_MAP. Left as evidence that the contract
  // test detects exactly the drift that produced the original defect.
  HONEYPOT_DETECTED: 'Confirmed honeypot — you may be unable to sell',
  MALICIOUS: 'Flagged as malicious',
  CANNOT_SELL_ALL: 'Contract prevents selling your full balance',
  SELF_DESTRUCT: 'Contract can destroy itself',
  KNOWN_SCAM: 'Reported as a known scam',
  KNOWN_SCAM_TOKEN: 'Reported as a known scam token',
  THREAT_DB_FLAGGED: 'Flagged in a threat database',
  ELITE_LIQUIDITY_CRITICAL: 'Liquidity is critically low',
  ELITE_DEV_DUMP: 'Developer wallet is dumping supply',
  ELITE_TREASURY_DRAIN: 'Project treasury is being drained',
  MALICIOUS_ADDRESS: 'Address is flagged as malicious',
  BLACKLISTED: 'Address is blacklisted',
  PHISHING: 'Associated with phishing activity',
  STEALING_ATTACK: 'Associated with theft activity',
  FINANCIAL_CRIME: 'Associated with financial crime',
  DARKWEB: 'Associated with darkweb activity',
  SANCTIONED: 'Address appears on a sanctions list',
};

/** Owner/permission powers over your funds. Backend CONTROL_RISK, weight 45. */
const HIGH: Record<string, string> = {
  OWNER_CAN_CHANGE_BALANCE: 'Owner can change your balance',
  HIDDEN_OWNER: 'Contract has a hidden owner',
  CAN_TAKE_BACK_OWNERSHIP: 'Ownership can be reclaimed by the deployer',
  BLACKLIST: 'Contract can blacklist wallets',
  CLOSED_SOURCE: 'Contract source code is not published',
  MODIFIABLE_TAX: 'Trading tax can be changed at any time',
  EXTERNAL_CALL: 'Contract makes external calls',
  MINT_AUTHORITY_PRESENT: 'Owner can create more tokens at any time',
  FREEZE_AUTHORITY_PRESENT: 'Owner can freeze your tokens',
  HAS_MINT_AUTHORITY: 'Owner can create more tokens at any time',
  HAS_FREEZE_AUTHORITY: 'Owner can freeze your tokens',
  DELAYED_RUG_CAPABILITY: 'Contract retains the ability to rug later',
  PVM_LIQUIDITY_DRAINING: 'Liquidity is draining',
};

/** Market conditions and reputational signals. Backend MARKET_RISK, weight 25. */
const MEDIUM: Record<string, string> = {
  // See the note above DIAGNOSTIC_EXACT. A reported risk with no label.
  // Ranked Medium to match the backend, which scores an unregistered code as
  // MARKET_RISK (risk-tiers.ts:231).
  UNKNOWN_DANGER: 'A risk was reported but not described',
  UNKNOWN_WARNING: 'A warning was reported but not described',
  // Operational, but genuinely relevant and NOT an accusation. honeypot.is
  // could not complete a sell simulation (honeypotIsService.ts:147). The
  // backend keeps it MARKET_RISK while annotating it "inconclusive, not
  // malicious" (risk-tiers.ts:44). Left unmapped it humanised to the bare
  // words "Simulation failed", which reads as a finding against the token.
  // honeypotIsService.ts:147 fires on honeypot.is's generic !simulationSuccess,
  // not specifically a sell. The earlier wording narrowed it beyond the evidence.
  SIMULATION_FAILED: 'A trade simulation could not be completed — tradeability is unconfirmed',
  // PVM = Project Viability Module, WMM = Website Monitoring Module. These
  // are INTERNAL module names. Humanised generically they produced customer
  // text like "Pvm socials dead" and "Wmm domain parked", which is jargon a
  // MetaMask reviewer would see first.
  PVM_WEBSITE_DOWN: 'The project website is not responding',
  // projectViability.ts:383-386 asserts no channels were FOUND or reachable —
  // not that known channels went quiet. The earlier wording implied channels exist.
  PVM_SOCIALS_DEAD: 'No working project website or social channels could be found',
  PVM_PRICE_CRASHED: 'The price has crashed',
  PVM_VOLUME_COLLAPSED: 'Trading volume has collapsed',
  PVM_TX_DEAD: 'Almost no transactions are happening',
  WMM_DOMAIN_PARKED: 'The project domain is parked, not a real site',
  WMM_DOMAIN_EXPIRED: 'The project domain has expired',
  WMM_WEBSITE_OFFLINE: 'The project website is offline',
  WMM_WEBSITE_INVALID: 'The project website address is not valid',
  // Backend category is MARKET_RISK, though with a weight override of 40
  // (risk-tiers.ts:245) that places it above other market signals. Ranked
  // Medium here to match the CATEGORY, because the Snap must not disagree
  // with the risk engine about severity; the override affects scoring, which
  // is the backend's job, not the rendering order, which is this module's.
  LP_NOT_LOCKED: 'Liquidity is not locked and can be withdrawn',
  HONEYPOT_RISK: 'Honeypot indicators present (not confirmed)',
  HIGH_TAX: 'Very high fees when buying or selling',
  HIGH_BUY_TAX: 'Very high fee when buying',
  HIGH_SELL_TAX: 'Very high fee when selling',
  LOW_LIQUIDITY: 'Low liquidity backing this token',
  EXTREMELY_LOW_LIQUIDITY: 'Almost no liquidity backing this token',
  EXTREME_HOLDER_CONCENTRATION: 'A tiny number of wallets control most tokens',
  HIGH_HOLDER_CONCENTRATION: 'A few wallets hold most of the supply',
  VERY_FEW_HOLDERS: 'Almost nobody holds this token',
  SUSPICIOUS_CONTRACT: 'Contract has suspicious characteristics',
  AUDIT_HIGH_RISK: 'A third-party audit scored this high risk',
  FDV_LIQUIDITY_MISMATCH: 'Valuation is far larger than its liquidity',
  SUSPICIOUS_BUY_SELL_RATIO: 'Buying and selling activity look imbalanced',
  PRICE_DUMPING: 'Price is falling sharply',
  NO_TRADING_VOLUME: 'No recent trading volume',
  VERY_FEW_TRANSACTIONS: 'Very few transactions recorded',
  VERY_NEW_TOKEN: 'Token was created very recently',
  KNOWN_THREAT: 'Matches a known threat pattern',
};

const LOW: Record<string, string> = {
  // Backend classifies these INFORMATIONAL (weight 5). They are listed
  // explicitly so the ELITE_ prefix family below cannot escalate them: the
  // family exists to catch codes we have not seen, not to overrule the
  // backend on codes it has already classified. Caught by the
  // never-exceed-backend-severity assertion in the contract test.
  ELITE_SMART_MONEY_EXIT: 'Smart-money wallets have exited this token',
  ELITE_SOCIAL_ABANDONED: 'Project social channels look abandoned',
  NEW_TOKEN: 'Token is new',
  FEW_HOLDERS: 'Relatively few holders',
  MUTABLE_METADATA: 'Token metadata can still be changed',
};

const INFORMATIONAL: Record<string, string> = {
  TOKEN_2022: 'Uses the Token-2022 program, which adds extra features',
  // DeBank wallet-profile signals. These are NEUTRAL OR POSITIVE facts about
  // a creator wallet, not risks — `SMART_MONEY` and `WHALE_WALLET` in
  // particular would read as accusations if humanised into a risk bullet.
  // They are currently unreachable (the DeBank call is gated on
  // `options.creatorAddress`, which no `analyzeFast` call site passes), but
  // they are one wiring change away from being live, and neither the backend
  // registry nor the old Snap table would have stopped them scoring as risk.
  SMART_MONEY: 'Creator wallet is associated with experienced traders',
  WHALE_WALLET: 'Creator wallet holds a large portfolio',
  MULTI_CHAIN_ACTIVE: 'Creator wallet is active on several chains',
  HIGH_TOKEN_DIVERSITY: 'Creator wallet holds a wide range of tokens',
  LOW_VALUE_WALLET: 'Creator wallet holds a small portfolio',
};

/**
 * Prefix families. The backend mints codes within these families faster than
 * any table can track them, so a family is ranked as a whole and the specific
 * code is humanised. Ordered longest-prefix-first.
 */
// Severities here match the backend's own SIGNAL_CATEGORY_MAP for the
// registered members of each family, and the contract test asserts that this
// module never ranks a code HIGHER than the backend does. An earlier cut had
// DEPLOYER_ and LP_ at High while the backend classifies them MARKET_RISK,
// and ELITE_ at Critical including ELITE_SMART_MONEY_EXIT, which the backend
// classifies INFORMATIONAL. Both were silent disagreements with the risk
// engine, in the direction of over-accusation.
const FAMILIES: { prefix: string; severity: Severity }[] = [
  // Medium, NOT Critical. The five ELITE_ codes that genuinely are
  // MALICIOUS_CRITICAL are curated by name above and are unaffected. The
  // family default governs codes the backend has NOT registered, and its
  // own default for an unregistered code is MARKET_RISK
  // (risk-tiers.ts:231) — so a Critical family default meant any future
  // ELITE_* code out-ranked the risk engine on arrival. The ceiling
  // assertion could not catch it, because it can only range over codes the
  // snapshot already contains. Found by adversarial review with the probe
  // `ELITE_FUTURE_SIGNAL`.
  { prefix: 'ELITE_', severity: Severity.Medium },
  { prefix: 'DEPLOYER_', severity: Severity.Medium },
  { prefix: 'LP_', severity: Severity.Medium },
  { prefix: 'LAUNCH_', severity: Severity.Medium },
  { prefix: 'PVM_', severity: Severity.Medium },
  { prefix: 'WMM_', severity: Severity.Medium },
];

/**
 * Operational diagnostics — a provider did not answer. NOT security findings.
 *
 * `_FALLBACK: ${reason}` interpolates a caught exception message
 * (goplusService.ts:348), so provider error text reaches this field verbatim.
 * Rendering it as a risk bullet would be exactly the H1 defect: an outage
 * displayed as evidence. Rendering it as *absence* of risk is the same
 * fabrication inverted. It degrades coverage instead.
 */
const DIAGNOSTIC_EXACT = new Set(['NO_DATA_AVAILABLE', '_FALLBACK_DATA_UNAVAILABLE']);

// NOT diagnostics — corrected after adversarial review, which was right.
//
// UNKNOWN_DANGER and UNKNOWN_WARNING look like "we don't know", and the first
// cut of this module put them in the set above. They are the opposite.
// rugcheckService.ts:80-84 emits them when RugCheck DID respond and DID report
// a risk, and only the `name` field was empty:
//
//     if (level === 'danger') {
//       riskFlags.push(this.normalizeRiskName(r.name || 'UNKNOWN_DANGER'));
//     } else if (level === 'warn') {
//       riskFlags.push(this.normalizeRiskName(r.name || 'UNKNOWN_WARNING'));
//     }
//
// The finding is real; only its label is missing. Classifying it as an outage
// erased a danger-level result AND replaced it with a false claim that a
// provider had not answered — Rule A violated in the reassuring direction,
// which is the worse one. They are curated below instead.

function isDiagnostic(code: string): boolean {
  return code.startsWith('_FALLBACK') || DIAGNOSTIC_EXACT.has(code);
}

/**
 * Turn any code into readable text: TOP_10_HOLDERS_HIGH_OWNERSHIP becomes
 * "Top 10 holders high ownership".
 *
 * Must tolerate sanitiser damage. helpers.ts rewrites vendor tokens in place,
 * so a real received value is "intelligence provider_HIGH_RISK" — underscores
 * AND spaces, mixed case. Both separators are normalised.
 */
export function humanizeCode(code: string): string {
  const words = code
    .replace(/[_\s]+/gu, ' ')
    .trim()
    .toLowerCase();
  if (words.length === 0) {
    return '';
  }
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * Classify one code. Total: every input yields a ClassifiedSignal, so no
 * caller can silently drop one.
 */
export function classifySignal(code: string): ClassifiedSignal {
  const trimmed = typeof code === 'string' ? code.trim() : '';

  if (trimmed.length === 0) {
    // An empty entry is not a provider outage. Routing it to 'diagnostic'
    // made `riskFlags: ['']` render "1 data source didn't respond", inventing
    // an outage from nothing. It is dropped by classifyAll instead — it
    // carries no information in either direction.
    return { code, kind: 'empty', severity: Severity.Informational, text: '', derived: true };
  }

  if (isDiagnostic(trimmed)) {
    // Deliberately NOT given customer text here. The caller reports these as
    // reduced coverage, never as a bullet.
    return { code: trimmed, kind: 'diagnostic', severity: Severity.Informational, text: '', derived: true };
  }

  const upper = trimmed.toUpperCase();
  const tiers: [Record<string, string>, Severity][] = [
    [CRITICAL, Severity.Critical],
    [HIGH, Severity.High],
    [MEDIUM, Severity.Medium],
    [LOW, Severity.Low],
    [INFORMATIONAL, Severity.Informational],
  ];
  for (const [table, severity] of tiers) {
    const text = table[upper];
    if (text !== undefined) {
      return { code: trimmed, kind: 'security', severity, text, derived: false };
    }
  }

  for (const family of FAMILIES) {
    if (upper.startsWith(family.prefix)) {
      return {
        code: trimmed,
        kind: 'security',
        severity: family.severity,
        text: humanizeCode(trimmed),
        derived: true,
      };
    }
  }

  // Unrecognised. Rendered, not dropped. Ranked at Medium — the backend's own
  // fail-open default for an unregistered code is MARKET_RISK
  // (risk-tiers.ts:231), so this matches how the backend scored it, and it is
  // low enough that it cannot displace a genuine Critical.
  return {
    code: trimmed,
    kind: 'security',
    severity: Severity.Medium,
    text: humanizeCode(trimmed),
    derived: true,
  };
}

/**
 * Classify, de-duplicate, and order a raw backend array.
 *
 * Ordering is severity-descending and STABLE within a severity, so equal-rank
 * signals keep backend order and the output is deterministic for a given
 * input — which is what makes the rendering matrix reproducible.
 *
 * Truncation is the caller's job and must happen on the RESULT of this
 * function, never on the input.
 */
export function classifyAll(codes: readonly string[]): {
  signals: ClassifiedSignal[];
  diagnostics: ClassifiedSignal[];
  /** Entries that were not strings at all. Should always be 0 in production. */
  malformed: number;
} {
  const signals: ClassifiedSignal[] = [];
  const diagnostics: ClassifiedSignal[] = [];
  const seen = new Set<string>();
  let malformed = 0;

  for (const raw of codes ?? []) {
    if (typeof raw !== 'string') {
      // Not reachable from a well-formed backend response; recorded rather
      // than pretended about, because the contract this module advertises is
      // "no CODE is silently discarded" and a non-string is not a code.
      malformed += 1;
      continue;
    }
    const classified = classifySignal(raw);
    if (classified.kind === 'empty') {
      continue;
    }
    if (classified.kind === 'diagnostic') {
      diagnostics.push(classified);
      continue;
    }
    // De-duplicate on rendered text: several providers emit synonyms for the
    // same fact (MINT_AUTHORITY_PRESENT / HAS_MINT_AUTHORITY), and showing it
    // twice reads as two separate problems.
    const key = classified.text.toLowerCase();
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    signals.push(classified);
  }

  signals.sort((a, b) => b.severity - a.severity);
  return { signals, diagnostics, malformed };
}
