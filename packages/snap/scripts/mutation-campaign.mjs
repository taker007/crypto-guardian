#!/usr/bin/env node
/**
 * Phase 6C §21 — mutation controls.
 *
 * A passing test proves nothing until you have watched it fail. Each mutant
 * below reintroduces one specific defect this candidate fixes; the named test
 * MUST turn red. A SURVIVING mutant means that control is decorative.
 */
import { readFileSync, writeFileSync } from 'fs';
import { execSync } from 'child_process';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..');

const MUTANTS = [
  {
    // NEGATIVE CONTROL for the harness itself. A semantically inert edit must
    // NOT be reported as killed — otherwise every "KILLED" below could just be
    // the suite being flaky, and the campaign would prove nothing.
    id: 'M0',
    defect: 'HARNESS CONTROL — semantically inert edit, must SURVIVE',
    file: 'src/intelMapper.ts',
    from: 'const shown = signals.slice(0, MAX_SIGNALS);',
    to: 'const shown = signals.slice(0, MAX_SIGNALS); void 0;',
    expectSurvive: true,
    test: 'test/intelMapper.test.ts',
  },
  {
    id: 'M1',
    defect: 'truncate BEFORE classify (the original .slice(0,5) placement)',
    file: 'src/intelMapper.ts',
    from: `  const { signals, diagnostics } = classifyAll([
    ...(intel.riskFlags ?? []),
    ...(intel.harmIndicators ?? []),
  ]);`,
    to: `  const { signals, diagnostics } = classifyAll(
    [...(intel.riskFlags ?? []), ...(intel.harmIndicators ?? [])].slice(0, 5),
  );`,
    test: 'test/taxonomy.contract.test.ts',
  },
  {
    id: 'M2',
    defect: 'unknown codes silently dropped (the shipped `if (mapping)` behaviour)',
    file: 'src/taxonomy.ts',
    from: "  // Unrecognised. Rendered, not dropped.",
    to: "  return { code: trimmed, kind: 'diagnostic', severity: Severity.Informational, text: '', derived: true };\n  // Unrecognised. Rendered, not dropped.",
    test: 'test/intelMapper.test.ts',
  },
  {
    id: 'M3',
    defect: 'no severity ordering (consume in backend accumulation order)',
    file: 'src/taxonomy.ts',
    from: '  signals.sort((a, b) => b.severity - a.severity);',
    to: '  // mutated: ordering removed',
    test: 'test/taxonomy.contract.test.ts',
  },
  {
    id: 'M4',
    defect: 'provider outage rendered as a security finding (Rule A violation)',
    file: 'src/taxonomy.ts',
    from: "  return code.startsWith('_FALLBACK') || DIAGNOSTIC_EXACT.has(code);",
    to: '  return false;',
    test: 'test/intelMapper.test.ts',
  },
  {
    id: 'M5',
    defect: "risk.level 'UNKNOWN' coerced into a verdict",
    file: 'src/backend.ts',
    from: '    if (!VERDICT_LEVELS.has(String(raw.risk.level))) {',
    to: '    if (false) {',
    test: 'test/failure-semantics.test.ts',
  },
  {
    id: 'M6',
    defect: 'POOL_ID_UNRESOLVED routed to the success path (HTTP 200 = verdict)',
    file: 'src/backend.ts',
    // NOTE: `if (false) {` was the original mutation here and it was a FALSE
    // KILL — the unreachable block's `const ctx` made ts-jest fail to compile,
    // so the suite never ran and no assertion fired. The old harness counted
    // that as a kill. This form is type-valid and genuinely removes the
    // routing.
    from: "    if (raw.reportStatus === 'POOL_ID_UNRESOLVED') {",
    to: "    if (raw.reportStatus === 'THIS_VALUE_NEVER_OCCURS') {",
    test: 'test/failure-semantics.test.ts',
  },
  {
    id: 'M7',
    defect: 'a confirmed honeypot is not ranked critical',
    file: 'src/taxonomy.ts',
    from: "  HONEYPOT: 'Confirmed honeypot — you may be unable to sell',",
    to: '',
    test: 'test/taxonomy.contract.test.ts',
  },
  {
    id: 'M8',
    defect: 'private LAN address restored as the backend URL',
    file: 'src/config.ts',
    from: "export const API_BASE_URL = 'https://cryptoguardians.io';",
    to: "export const API_BASE_URL = 'http://192.168.20.60:4006';",
    test: 'test/outbound-privacy.test.ts',
  },
  {
    id: 'M9',
    defect: 'budget overflow hidden instead of disclosed',
    file: 'src/intelMapper.ts',
    from: '  if (hidden > 0) {',
    to: '  if (false) {',
    test: 'test/intelMapper.test.ts',
  },
  {
    id: 'M10',
    defect: 'MEDIUM re-escalated to HIGH (undoing the H1 hotfix)',
    file: 'src/riskLevel.ts',
    from: "    case 'MEDIUM':\n      return 'MEDIUM';",
    to: "    case 'MEDIUM':\n      return 'HIGH';",
    test: 'test/risk-level-mapping.test.ts',
  },
  {
    id: 'M11',
    defect: 'the wallet address is quietly added to the /api/scan body',
    file: 'src/backend.ts',
    from: 'body: JSON.stringify({ token: tokenAddress, chainId }),',
    to: "body: JSON.stringify({ token: tokenAddress, chainId, holder: '0xdeadbeef' }),",
    test: 'test/outbound-privacy.test.ts',
  },
  {
    id: 'M12',
    defect: 'chain gate removed — every EVM chain analysed as Ethereum',
    file: 'src/chain.ts',
    from: "  return SUPPORTED_EIP155_REFERENCES.has(parts[1] as string);",
    to: '  return true;',
    test: 'test/chain-gate.test.ts',
  },
  {
    id: 'M13',
    defect: 'a reported danger with no label treated as a provider outage',
    file: 'src/taxonomy.ts',
    from: "const DIAGNOSTIC_EXACT = new Set(['NO_DATA_AVAILABLE', '_FALLBACK_DATA_UNAVAILABLE']);",
    to: "const DIAGNOSTIC_EXACT = new Set(['NO_DATA_AVAILABLE', '_FALLBACK_DATA_UNAVAILABLE', 'UNKNOWN_DANGER', 'UNKNOWN_WARNING']);",
    test: 'test/taxonomy.contract.test.ts',
  },
  {
    id: 'M14',
    defect: 'every 429 treated as a paywall (outage rendered as billing state)',
    file: 'src/backend.ts',
    from: '      const isTransient =',
    to: '      const isTransient = false && ',
    test: 'test/failure-semantics.test.ts',
  },
  {
    id: 'M15',
    defect: 'internal module acronyms (PVM/WMM) shown to customers',
    file: 'src/taxonomy.ts',
    from: "  PVM_WEBSITE_DOWN: 'The project website is not responding',",
    to: '',
    test: 'test/taxonomy.contract.test.ts',
  },
  {
    id: 'M16',
    defect: 'severity ceiling removed — Snap out-ranks the backend risk engine',
    file: 'src/taxonomy.ts',
    from: "  { prefix: 'DEPLOYER_', severity: Severity.Medium },",
    to: "  { prefix: 'DEPLOYER_', severity: Severity.Critical },",
    test: 'test/taxonomy.contract.test.ts',
  },
  {
    id: 'M17',
    defect: 'an empty risk-flag entry fabricates a provider outage',
    file: 'src/taxonomy.ts',
    from: "    return { code, kind: 'empty', severity: Severity.Informational, text: '', derived: true };",
    to: "    return { code, kind: 'diagnostic', severity: Severity.Informational, text: '', derived: true };",
    test: 'test/taxonomy.contract.test.ts',
  },
  {
    id: 'M18',
    defect: 'customer copy makes an unqualified "we never send your wallet" claim',
    file: 'src/copy.ts',
    from: '"If you have a paid plan, sign in at cryptoguardians.io — token scans are sent without any account identifier, so this scan could not be matched to your subscription.",',
    to: '"If you have a paid plan, sign in at cryptoguardians.io — the Snap does not send your wallet address, so it cannot see your subscription.",',
    test: 'test/quota-copy.test.ts',
  },
  {
    id: 'M19',
    defect: 'an infrastructure 429 defaults to "you have used your free scans"',
    file: 'src/backend.ts',
    from: '      if (!isGenuineQuota) {',
    to: '      if (false) {',
    test: 'test/failure-semantics.test.ts',
  },
  {
    id: 'M20',
    defect: 'a future ELITE_ code arrives ranked Critical, out-ranking the backend',
    file: 'src/taxonomy.ts',
    from: "  { prefix: 'ELITE_', severity: Severity.Medium },",
    to: "  { prefix: 'ELITE_', severity: Severity.Critical },",
    test: 'test/taxonomy.contract.test.ts',
  },
  {
    id: 'M21',
    defect: 'informational facts counted as risk indicators in the summary',
    file: 'src/intelMapper.ts',
    from: '  const risky = signals.filter((signal) => signal.severity > Severity.Informational);',
    to: '  const risky = signals;',
    test: 'test/intelMapper.test.ts',
  },
  {
    id: 'M22',
    defect: 'a Token: line without a (SYMBOL) group is silently dropped',
    file: 'src/warningDialog.tsx',
    from: "  return tokenDetail.startsWith('Token Involved:') ? tokenDetail : `Token Involved: ${tokenDetail.replace(/^Token:\\s*/u, '')}`;",
    to: '  return null;',
    test: 'test/display-alignment.test.ts',
  },
];

// An interrupted campaign previously left a mutant in the working tree —
// `holder: '0xdeadbeef'` injected into every /api/scan request body. It was
// never committed, and test/outbound-privacy.test.ts caught it, but a
// mutation harness that can leave the source poisoned is itself a hazard.
const inFlight = new Map();
function restoreAll() {
  for (const [file, contents] of inFlight) {
    try {
      writeFileSync(file, contents);
    } catch {
      /* best effort */
    }
  }
  inFlight.clear();
}
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(sig, () => {
    restoreAll();
    process.exit(130);
  });
}
process.on('uncaughtException', (err) => {
  restoreAll();
  throw err;
});

let killed = 0;
let survived = 0;
let invalid = 0;
const rows = [];

/** Run a jest file. Returns {pass, assertionFailures, suiteFailedToRun}. */
function runTest(testPath) {
  try {
    const out = execSync(`npx jest ${testPath} 2>&1`, { cwd: SRC, stdio: 'pipe' }).toString();
    return { pass: true, assertionFailures: 0, suiteFailedToRun: false, out };
  } catch (err) {
    const out = `${err.stdout ?? ''}${err.stderr ?? ''}`;
    // Jest prints "  ● <suite> › <test>" for a failed assertion, and
    // "  ● Test suite failed to run" when it could not even compile/load.
    const lines = out.split('\n').filter((l) => l.trimStart().startsWith('●'));
    const suiteFailedToRun = lines.some((l) => l.includes('Test suite failed to run'));
    const assertionFailures = lines.filter(
      (l) => !l.includes('Test suite failed to run') && !l.includes('Console'),
    ).length;
    return { pass: false, assertionFailures, suiteFailedToRun, out };
  }
}

for (const m of MUTANTS) {
  const path = join(SRC, m.file);
  const original = readFileSync(path, 'utf8');

  if (!original.includes(m.from)) {
    rows.push(`${m.id}  INVALID    anchor not found in ${m.file} — mutant did not apply`);
    invalid += 1;
    continue;
  }

  // (1) The test must be GREEN before the mutation. Otherwise a later red
  //     result proves nothing about the mutant.
  const before = runTest(m.test);
  if (!before.pass) {
    rows.push(`${m.id}  INVALID    ${m.test} was already failing before mutation`);
    invalid += 1;
    continue;
  }

  inFlight.set(path, original);
  writeFileSync(path, original.replace(m.from, m.to));
  const after = runTest(m.test);
  const restored = readFileSync(path, 'utf8');
  writeFileSync(path, original);
  inFlight.delete(path);
  if (restored !== original.replace(m.from, m.to)) {
    rows.push(`${m.id}  INVALID    mutated file was modified by the test run`);
    invalid += 1;
    continue;
  }

  if (m.expectSurvive) {
    if (after.pass) {
      killed += 1;
      rows.push(`${m.id}  NO-OP OK   ${m.defect}  [${m.test}]`);
    } else {
      survived += 1;
      rows.push(`${m.id}  BAD        inert edit reported a failure — harness is unreliable`);
    }
    continue;
  }

  // (2) A kill must be an ASSERTION failure, not a suite that failed to build.
  if (after.pass) {
    survived += 1;
    rows.push(`${m.id}  SURVIVED   ${m.defect}  [${m.test}]  <-- CONTROL IS DECORATIVE`);
  } else if (after.assertionFailures === 0 && after.suiteFailedToRun) {
    survived += 1;
    rows.push(
      `${m.id}  NOT-A-KILL ${m.defect}  [${m.test}]  <-- suite failed to BUILD, no assertion fired`,
    );
  } else {
    killed += 1;
    rows.push(
      `${m.id}  KILLED     ${m.defect}  [${m.test}]  (${after.assertionFailures} assertion failure(s))`,
    );
  }
}

console.log(rows.join('\n'));
console.log(
  `\nkilled: ${killed}/${MUTANTS.length}   survived: ${survived}   invalid: ${invalid}`,
);
process.exit(survived === 0 && invalid === 0 ? 0 : 1);
