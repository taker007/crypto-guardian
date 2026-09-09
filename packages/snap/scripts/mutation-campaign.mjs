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
    from: "    if (raw.reportStatus === 'POOL_ID_UNRESOLVED') {",
    to: '    if (false) {',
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
];

let killed = 0;
let survived = 0;
const rows = [];

for (const m of MUTANTS) {
  const path = join(SRC, m.file);
  const original = readFileSync(path, 'utf8');
  if (!original.includes(m.from)) {
    rows.push(`${m.id}  ERROR      anchor not found in ${m.file}`);
    survived += 1;
    continue;
  }
  writeFileSync(path, original.replace(m.from, m.to));

  let red = false;
  try {
    execSync(`npx jest ${m.test} --silent`, { cwd: SRC, stdio: 'pipe' });
  } catch {
    red = true;
  }
  writeFileSync(path, original);

  const want = m.expectSurvive ? !red : red;
  if (want) {
    killed += 1;
    rows.push(
      `${m.id}  ${m.expectSurvive ? 'NO-OP OK ' : 'KILLED   '}  ${m.defect}  [${m.test}]`,
    );
  } else {
    survived += 1;
    rows.push(`${m.id}  SURVIVED   ${m.defect}  [${m.test}]  <-- CONTROL IS DECORATIVE`);
  }
}

console.log(rows.join('\n'));
console.log(`\nkilled/expected: ${killed}/${MUTANTS.length}   survived: ${survived}`);
process.exit(survived === 0 ? 0 : 1);
