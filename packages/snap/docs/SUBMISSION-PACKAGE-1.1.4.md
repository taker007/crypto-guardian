# MetaMask Snap Directory — submission package, Crypto Guardian 1.1.4

**STATUS: PREPARED, NOT SUBMITTED.** Nothing in this document has been sent to
MetaMask, published to npm, or applied to the live Directory listing. It
requires explicit CEO authorization before any of that happens.

---

## 1. What changed since 1.1.3, in reviewer terms

| | 1.1.3 (published) | 1.1.4 (candidate) |
|---|---|---|
| Risk codes rendered | 11 of ~66 known; **0 of 17 confirmed-malicious** | all known codes, plus unrecognised ones humanised |
| Unknown code | silently discarded | rendered |
| Ordering | backend accumulation order | severity-ranked before truncation |
| `risk.level: MEDIUM` | rendered as HIGH | rendered as MEDIUM |
| `risk.level: UNKNOWN` | rendered as HIGH | no verdict shown |
| Pool address (HTTP 200, `POOL_ID_UNRESOLVED`) | rendered as HIGH | "That's a trading pool, not a token" |
| Non-Ethereum transaction | simulated against Ethereum, verdict shown | no verdict; transaction data not sent |
| Provider outage (`_FALLBACK: …`) | reached the customer array | reported as reduced coverage |
| Backend URL | `process.env.NODE_ENV` ternary, private LAN IP in the non-prod arm | single literal |
| Tests | 27 pass, 2 fail, 1 suite never executed | 155 pass, 8 suites, 13 mutants killed |

`initialPermissions` are **byte-identical** to 1.1.3, so no new permission is
requested and no re-consent prompt appears. A version-change confirmation
still appears, as it does for any Snap update.

## 2. Permissions, and why each is needed

| permission | protected? | why |
|---|---|---|
| `snap_dialog` | no | render the risk panel |
| `endowment:transaction-insight` | no | the `onTransaction` handler |
| `endowment:rpc` (`dapps: true`) | **yes** | lets a website request a token scan |
| `endowment:network-access` | **yes** | reach the analysis backend |

Two independent allowlist triggers; dropping one does not remove the
requirement.

**Open recommendation, NOT applied in this candidate:** narrow
`endowment:rpc` to `allowedOrigins: ["https://cryptoguardians.io"]` and drop
`dapps: true`. Today any website the user has connected can invoke
`simulateTransaction` with an arbitrary `from` address, `analyzeToken` with
any token, and the dialog methods. Narrowing removes that surface at no
allowlist cost — but it **changes `initialPermissions`**, so the update would
show a permission diff. That is a product decision, deliberately left to the
CEO rather than taken here.

## 3. Data disclosure — REQUIRED CORRECTIONS

The current Directory listing states:

> "Only the minimum information required to analyze on-chain risk is sent
> (such as a token or contract identifier). No personal data, wallet secrets,
> or transaction signing payloads are transmitted."

**That is not accurate and must be corrected before resubmission.** On every
Ethereum-mainnet transaction, the Snap sends the pending transaction's
**sending account address (`from`)**, destination, call data and value to
`https://cryptoguardians.io/api/tx/simulate`. An Ethereum address is personal
data under GDPR/CCPA. This is unchanged in 1.1.4 — see §4 for why.

Proposed replacement text:

> **Data sent.** Crypto Guardian analyses transactions on a backend service at
> cryptoguardians.io. When MetaMask shows you a transaction confirmation on
> Ethereum Mainnet, the Snap automatically sends that pending transaction's
> sending account address, destination address, call data and value to that
> service, which forwards them to an Ethereum RPC provider in order to simulate
> the transaction. On other networks the Snap sends nothing and shows no
> analysis. When a website asks the Snap to scan a token, only the token
> address and chain are sent — no account address. No signatures, private keys,
> seed phrases, balances, cookies or authentication headers are ever
> transmitted, and the Snap stores nothing on your device. Your IP address and
> browser user-agent reach our servers with any web request and are used, in
> hashed form, to count free scans and prevent abuse.
> Full privacy policy: https://cryptoguardians.io/privacy

The listing also describes the Snap as user-triggered ("When triggered…"). It
fires **automatically** on every mainnet transaction. That must be stated.

## 4. The `from` address — a decision NOT taken here

An independent review recommended replacing the user's `from` with a fixed
probe address, on the grounds that `eth_call` does not require the true
sender.

**I disagree, and have not made that change.** Simulating from a probe address
changes what is being simulated. A honeypot that blocks specific addresses —
via a blacklist, an allowlist, or a per-holder transfer restriction — behaves
correctly for a probe and traps the actual user. Sell-restriction detection
from the user's own context is a substantial part of what this product
claims to do, and silently weakening it to improve a privacy disclosure would
be trading a real safety property for a documentation problem.

The defensible position is: **keep the behaviour, disclose it accurately, and
bound the retention.** Specifically —

- correct the listing, README, `/snap-guide` and privacy policy (§3, and the
  privacy policy currently has no "transaction data" collection category at
  all);
- name the RPC provider as a sub-processor that receives the wallet address;
- bound `tx_sim_metrics` retention and store `from_addr` as an HMAC
  (`packages/api/src/utils/wallet-ref.ts` already implements exactly this and
  is simply never called on that route);
- remove `?wallet=<address>` from the deep-report link
  (`txSim.ts:326,332`), which today puts the full address into the browser URL
  bar and history.

Those are snap-platform changes, outside this candidate. They are release
blockers for the *listing*, not for the Snap artifact.

## 5. Repository / documentation blockers

- `origin/main` currently **cannot build** — commit `b38eac2` introduced
  `process.env.SNAP_BACKEND_OVERRIDE`, which is not declared in
  `snap.config.ts`, so it survives into the bundle and fails SES evaluation.
  The Directory's "Knowledge base" link resolves to `main`. Repoint it at a
  reviewed tag, and do not ship from `main`.
- The npm README shipped in both 1.1.1 and 1.1.3 documents only 2 of the 4
  permissions and omits the entire transaction path. A corrected README exists
  on `main` and was never republished. The 1.1.4 tarball must carry it.
- `compliance-report.json` records `"networkAccess": "PASS"` while listing only
  `/api/scan` — `/api/tx/simulate` does not appear. Its privacy-policy check
  asserts only that `/privacy` returned HTTP 200; the site is an SPA with a
  catch-all, so every path returns 200. Regenerate with a content assertion.

## 6. Pre-submission checklist

- [ ] CEO authorizes publication
- [ ] Directory listing text corrected (§3)
- [ ] README republished with all four permissions (§5)
- [ ] Privacy policy gains a transaction-data category and a retention row (§4)
- [ ] Compliance artifacts regenerated (§5)
- [ ] `origin/main` repointed or the Knowledge-base link moved to a tag (§5)
- [ ] Decision recorded on narrowing `endowment:rpc` (§2)
- [ ] `npm publish` from the certified commit; verify the published shasum
      matches the manifest before requesting allowlisting
