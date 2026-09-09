# Website Snap reactivation plan

**STATUS: PREPARED, NOT EXECUTED.** The Website Snap entry points remain
withdrawn. Nothing here has been applied.

## Where things stand

Phase 6B withdrew the customer-facing entry points via
`packages/web/src/config/snapAvailability.ts`, default-off in committed source.
The Snap implementation was left intact; only the entry points are hidden, and
**detection was deliberately not gated** so customers already running 1.1.1 are
still recognised and credited.

The withdrawal reason was a version mismatch of our own making: MetaMask's
registry allowlists **1.1.1**, while the Website asks for **`^1.1.3`**
(ProtectionContext) and exact **`1.1.3`** (via `/api/config`). `^1.1.3` does not
satisfy `1.1.1`, so install and update both failed.

## The sequencing trap

**Publishing 1.1.4 does not fix this, and reactivating on a `^1.1.4` pin would
reproduce the outage exactly.**

MetaMask's registry lookup is keyed on `{version, checksum, permissions}`. The
allowlist entry is pinned to a specific `source.shasum`, so a newly published
version is *not* allowlisted until MetaMask approves it — and
`endowment:network-access` plus `endowment:rpc` are both protected permissions,
so allowlisting is mandatory. Until approval lands, the registry still serves
1.1.1, and any pin above it fails the same way.

The failure is silent from the customer's side: the CTA appears, the install
throws, and it reads as our product being broken.

## Order of operations

Each step gated on the previous one actually being observed, not assumed.

1. **CEO authorizes publication** of the certified candidate.
2. **Publish 1.1.4 to npm.** Verify the published tarball's manifest
   `source.shasum` matches the certified build before going further.
3. **Submit 1.1.4 for allowlisting**, with the corrected Directory listing text
   (see `SUBMISSION-PACKAGE-1.1.4.md` §3 — the current listing states that no
   personal data is transmitted, which is not accurate).
4. **Wait for approval, and confirm it against the registry itself** —
   `https://acl.execution.metamask.io/latest/registry.json` must list 1.1.4 with
   the matching checksum. A GitHub merge or a submission acknowledgement is not
   proof; the registry is.
5. **Only then** correct the Website pins to whatever the registry actually
   serves, set `VITE_SNAP_ENABLED=1`, and rebuild.
6. **Verify in a real browser before announcing**: install from the Website CTA
   on a clean profile, confirm the version reported by `wallet_getSnaps`
   matches, and confirm an existing 1.1.1 user is still detected and credited.

## Deploy hazard specific to this change

`deploy.sh` computes `WEB_CHANGED` from `git diff -- packages/web/ packages/shared/`,
and nginx serves the gitignored `packages/web/dist/`. A flag that lives only in
the shell environment produces no diff, so the web build is **skipped**, the old
bundle keeps serving, and the deploy reports success. The reactivation change
must therefore land as a committed source change under `packages/web/`, and the
built bundle must be confirmed to contain it before the change is announced.

## Rollback

Set `VITE_SNAP_ENABLED` back to off in committed source and redeploy. Because
detection is version-agnostic and ungated, rolling back the entry points does
not de-credit any customer who installed successfully.
