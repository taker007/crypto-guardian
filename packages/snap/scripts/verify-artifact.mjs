#!/usr/bin/env node
/**
 * Release gate: the COMMITTED manifest must describe the COMMITTED source.
 *
 * This exists because it went wrong. During Phase 6C a commit landed whose
 * `source.shasum` was computed from an earlier build — later source edits were
 * committed without rebuilding, so the manifest described a bundle that no
 * longer existed. `mm-snap build` silently repairs the field in the working
 * tree and prints a warning, so nothing failed and nothing was noticed until a
 * clean-room build from `git archive` produced a different value.
 *
 * MetaMask validates the shasum against the published bundle. A stale one is
 * an allowlisting failure, and the registry entry is keyed on it.
 *
 * Run from packages/snap. Exits non-zero if the manifest was not current.
 */
import { execFileSync } from 'child_process';
import { readFileSync } from 'fs';

const read = () => JSON.parse(readFileSync('snap.manifest.json', 'utf8'));

const committed = JSON.parse(
  execFileSync('git', ['show', 'HEAD:packages/snap/snap.manifest.json'], {
    cwd: '../..',
    stdio: 'pipe',
  }).toString(),
);

execFileSync('npx', ['mm-snap', 'build'], { stdio: 'pipe' });
const built = read();

const problems = [];
if (committed.source.shasum !== built.source.shasum) {
  problems.push(
    `shasum stale: committed ${committed.source.shasum}, source builds to ${built.source.shasum}`,
  );
}
if (committed.version !== built.version) {
  problems.push(`version mismatch: committed ${committed.version}, built ${built.version}`);
}
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
if (pkg.version !== built.version) {
  problems.push(`package.json ${pkg.version} != manifest ${built.version}`);
}

if (problems.length > 0) {
  console.error('ARTIFACT NOT CURRENT:');
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(`artifact current: v${built.version} shasum ${built.source.shasum}`);
