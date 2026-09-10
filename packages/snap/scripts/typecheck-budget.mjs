#!/usr/bin/env node
/**
 * Phase 6C.1 — a typecheck ERROR-COUNT gate.
 *
 * WHY THIS EXISTS, stated plainly because the reasoning failure is the point.
 *
 * `tsc --noEmit` fails on this package at baseline: `97ca14a`, which
 * byte-reproduces published 1.1.3, carries 8 errors — all cosmetic JSX typing
 * complaints in index.tsx. `mm-snap build` does not typecheck, so nothing ever
 * caught them.
 *
 * From that true observation the previous phase drew the wrong conclusion:
 * "tsc is not the gate". It then shipped a certified bundle containing
 *
 *     {analysis.intelObservations.map((obs, _index) => (
 *       <Text key={`intel-${String(index)}`}>          // `index` is undeclared
 *
 * a free variable that does not exist under SES. Every scan returning intel —
 * which is effectively every real token, including a confirmed honeypot —
 * threw ReferenceError before rendering anything. tsc had reported it as
 * `TS2552: Cannot find name 'index'` the whole time, buried among the 8.
 *
 * A pass/fail gate was impossible without first fixing 8 pre-existing errors.
 * A COUNT gate was always possible and would have caught it on the commit that
 * introduced it. Lower BASELINE as errors are genuinely fixed; never raise it.
 */
import { execFileSync } from 'child_process';

const BASELINE = 8;

let output = '';
try {
  output = execFileSync('npx', ['tsc', '--noEmit'], { cwd: process.cwd(), stdio: 'pipe' }).toString();
} catch (err) {
  output = `${err.stdout ?? ''}${err.stderr ?? ''}`;
}

const errors = output.split('\n').filter((l) => /error TS\d+/u.test(l));
const count = errors.length;

if (count > BASELINE) {
  console.error(`TYPECHECK BUDGET EXCEEDED: ${count} errors, baseline is ${BASELINE}.`);
  console.error('New type errors were introduced. The listing below includes the pre-existing ones.');
  for (const line of errors) console.error(`  ${line}`);
  process.exit(1);
}

if (count < BASELINE) {
  console.log(
    `typecheck budget: ${count} errors (baseline ${BASELINE}). ` +
      `Errors were fixed — lower BASELINE in scripts/typecheck-budget.mjs to ${count} to lock it in.`,
  );
  process.exit(0);
}

console.log(`typecheck budget: ${count} errors, at baseline (${BASELINE}). No new type errors.`);
