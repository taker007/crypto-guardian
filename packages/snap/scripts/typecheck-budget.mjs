#!/usr/bin/env node
/**
 * Phase 6C.1 — typecheck regression gate.
 *
 * WHY THIS EXISTS, and why its first version was itself defective.
 *
 * `tsc --noEmit` does not pass on this package and never has. `97ca14a`, which
 * byte-reproduces published 1.1.3, carried 8 errors, and `mm-snap build` does
 * not typecheck — so nothing surfaced them. From that true observation the
 * project drew the wrong conclusion, "tsc is not the gate", and shipped a
 * certified bundle whose primary customer path threw ReferenceError. tsc had
 * been reporting it as TS2552 the whole time.
 *
 * The first version of this gate then made a SECOND mistake, worse than the
 * first: it described all 8 baseline errors as "cosmetic JSX typing
 * complaints". Two of them were not cosmetic. They were
 *
 *     index.tsx: <Text><Bold>{analysis.confidencePercent}%</Bold></Text>
 *     index.tsx: <Text><Bold>{analysis.sourcesUsed} checked</Bold></Text>
 *
 * raw numbers as JSX children. snaps-sdk children accept string | boolean |
 * null and never a number, so `snap_dialog` rejected the whole panel with
 * `invalidParams` — the successful-scan screen, the actual product, could not
 * render. The compiler named the defect twice and the gate pinned it as
 * acceptable baseline. Both are now fixed and the baseline is lowered.
 *
 * The lesson worth keeping: a budget gate must never be read as a claim that
 * the remaining errors are harmless. It only claims they are UNCHANGED.
 *
 * Three properties this version has that the first did not:
 *   1. It fails when tsc could not run. Silence is not zero errors.
 *   2. It compares the MULTISET OF ERROR CODES, not just the count, so eight
 *      errors cannot be swapped for eight different ones.
 *   3. It refuses to pass while the baseline is stale — a drop must be locked
 *      in deliberately, not absorbed.
 */
import { execFileSync } from 'child_process';

/** Locked-in baseline. Lower it when errors are genuinely fixed; never raise it. */
const BASELINE_TOTAL = 6;

/** The exact codes the baseline is made of. A new code fails even at equal count. */
const BASELINE_CODES = { TS2322: 5, TS2379: 1 };

let output = '';
let ranCleanly = true;
try {
  output = execFileSync('npx', ['tsc', '--noEmit'], { cwd: process.cwd(), stdio: 'pipe' }).toString();
} catch (err) {
  output = `${err.stdout ?? ''}${err.stderr ?? ''}`;
  // A non-zero exit is expected while a baseline exists. What is NOT acceptable
  // is tsc failing to run at all — that previously produced "0 errors" and a
  // cheerful pass.
  if (err.code === 'ENOENT') ranCleanly = false;
}

if (!ranCleanly || output.trim() === '') {
  console.error('TYPECHECK GATE COULD NOT RUN: tsc produced no output.');
  console.error('Refusing to report a pass. Silence is not zero errors.');
  process.exit(1);
}

// A config error shrinks the program and hides real errors — never a pass.
for (const fatal of ['TS6053', 'TS18003', 'TS5083', 'TS5057']) {
  if (output.includes(fatal)) {
    console.error(`TYPECHECK GATE INVALID: ${fatal} — tsc did not analyse the intended program.`);
    process.exit(1);
  }
}

const errors = output.split('\n').filter((l) => /error TS\d+/u.test(l));
const total = errors.length;

const codes = {};
for (const line of errors) {
  const code = /error (TS\d+)/u.exec(line)?.[1];
  if (code) codes[code] = (codes[code] ?? 0) + 1;
}

const problems = [];
if (total > BASELINE_TOTAL) {
  problems.push(`count ${total} exceeds baseline ${BASELINE_TOTAL}`);
}
for (const [code, n] of Object.entries(codes)) {
  const allowed = BASELINE_CODES[code] ?? 0;
  if (n > allowed) {
    problems.push(`${code}: ${n} occurrence(s), baseline allows ${allowed}`);
  }
}

if (problems.length > 0) {
  console.error('TYPECHECK BUDGET EXCEEDED:');
  for (const p of problems) console.error(`  - ${p}`);
  console.error('');
  console.error('A NEW type error was introduced. The list below includes pre-existing ones.');
  console.error('Do NOT raise the baseline to make this pass — the last time an error on these');
  console.error('lines was treated as baseline, it was a fatal runtime defect.');
  for (const line of errors) console.error(`  ${line}`);
  process.exit(1);
}

if (total < BASELINE_TOTAL) {
  console.error(
    `TYPECHECK BASELINE STALE: ${total} errors, baseline is ${BASELINE_TOTAL}. ` +
      `Errors were fixed — lower BASELINE_TOTAL to ${total} and update BASELINE_CODES ` +
      `to ${JSON.stringify(codes)} to lock it in.`,
  );
  process.exit(1);
}

console.log(`typecheck budget: ${total} errors, at baseline. Codes ${JSON.stringify(codes)}.`);
console.log('NOTE: this asserts the errors are UNCHANGED, not that they are harmless.');
