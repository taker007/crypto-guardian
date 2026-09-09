// =============================================================================
// CRYPTO GUARDIAN - ENVIRONMENT CONFIGURATION
// =============================================================================
// One constant, resolved at author time. There is deliberately no environment
// read here, and no non-production branch.
//
// HISTORY, because both previous shapes failed in different ways:
//
//   1. Until Phase 6C this file was a ternary on `process.env.NODE_ENV`, with
//      `http://192.168.20.60:4006` as the non-production arm. The published
//      bundle was clean — the bundler inlines NODE_ENV and eliminates the dead
//      arm — but a private LAN address remained in the source a MetaMask
//      Directory reviewer reads, and the artifact's correctness depended on an
//      env var being set at build time rather than on the code.
//
//   2. Commit b38eac2 tried to remove it by adding
//      `process.env.SNAP_BACKEND_OVERRIDE`. That variable is NOT declared in
//      snap.config.ts, so the bundler did not inline it and the read survived
//      into the bundle. SES has no `process`, so the Snap failed to evaluate:
//      "SES_UNCAUGHT_EXCEPTION: TypeError: Cannot read properties of undefined
//      (reading 'env')". That commit is on origin/main, which is why main
//      currently cannot ship at all.
//
// A literal has neither failure mode. To point a local build at a local
// backend, change this line in a working copy and do not commit it.
// =============================================================================

export const API_BASE_URL = 'https://cryptoguardians.io';

export const SCAN_API_URL = `${API_BASE_URL}/api/scan`;
export const TX_SIM_API_URL = `${API_BASE_URL}/api/tx/simulate`;
