# Finding: free-scan quota architecture and its customer impact

Measured against production crypto-intel `bd4f6b6` on 2026-09-09, over the
droplet loopback, using synthetic User-Agent identities so no customer quota
was consumed. Source references are to `/home/tjones/crypto-intel`.

## 1. What the architecture actually is

Two phases, not one. An independent review reported anonymous users are
"permanently blocked" after ten scans. **That is disproven.**

| phase | allowance | Redis key | TTL | response header |
|---|---|---|---|---|
| 1 | 10 scans | `scan:lifetime:anon:<32-hex>` | **none — never resets** | `X-RateLimit-Phase: lifetime` |
| 2 | 2 per day, indefinitely | `scan:daily:anon:<32-hex>:<YYYY-MM-DD>` | 86400s | `X-RateLimit-Phase: daily` |
| 3 | blocked for that day | — | — | 429 `SCAN_LIMIT_REACHED` |

Constants: `FREE_LIFETIME_LIMIT = 10`, `FREE_DAILY_LIMIT = 2`,
`DAILY_WINDOW_SECONDS = 86400` (`scanRateLimiter.ts:71-73`). Decision path
`scanRateLimiter.ts:637-683`.

Measured, one synthetic identity:

```
req 8   phase=lifetime  remainingLifetime=2
req 9   phase=lifetime  remainingLifetime=1
req 10  phase=lifetime  remainingLifetime=0  remainingDaily=2
req 11  phase=daily     remainingDaily=1
req 12  phase=daily     remainingDaily=0
req 13  429 SCAN_LIMIT_REACHED  upgradeRequired=true
```

So the customer is **degraded to two scans a day, not cut off.** That is a
materially different impact and it changes the disposition.

## 2. Identity

`buildAnonymousId` (`scanRateLimiter.ts:90-106`):
`HMAC-SHA256(ANON_SALT, "<normalised IP>|<lowercased User-Agent>")`, truncated
to 32 hex characters. No raw IP is stored in the key. The code documents
"different UA = different identity (by design)".

Consequences, none of them hypothetical:

- **NAT collision.** Everyone behind one public IP running the same
  MetaMask/browser build shares a single bucket. A Snap's User-Agent varies far
  less than a browser's, so an office, a household or a mobile carrier CGNAT
  range can exhaust one another's allowance. This is the sharp edge of the
  design.
- **Trivially resettable.** Changing the User-Agent mints a fresh identity with
  a fresh 10-scan pool. The anti-abuse property is weak by construction; it is
  also the only escape hatch from a NAT collision.
- **Not cross-device**, by design.

## 3. Rejected requests consume quota — measured

The limiter is mounted ahead of all validation:
`router.post("/", scanResponseHardening(), scanRateLimiter(), handler)`
(`scan.ts:1342`), and phase 1 increments unconditionally
(`scanRateLimiter.ts:640`).

Measured on a fresh synthetic identity, alternating a valid scan with a
rejected one:

| probe | result | `totalScans` after |
|---|---|---|
| valid token | 200 | 1 |
| **invalid address** | 400 | — |
| valid token | 200 | **3** |
| **EOA (non-contract)** | 400 | — |
| valid token | 200 | **5** |
| **unsupported chain** | 400 | — |
| valid token | 200 | **7** |

Each rejected request consumed one of the ten. The 400 body carries **no
`usage` block**, so the customer is never told. Pasting a wallet address
instead of a token contract — the single most common user error, and the exact
case the H1 hotfix exists to handle gracefully — silently costs a free scan.

By the same ordering, a backend failure, a provider timeout and any
handler-side 503 also consume one, because the increment has already happened
before the handler runs.

## 4. Paying customers

PRO and ELITE bypass the quota entirely (`scanRateLimiter.ts:565-566`) — **but
only when a tier can be resolved**, which requires an `x-wallet-address` header
(Tier 1) or a `cg_session` cookie (Tier 2/3), `scanRateLimiter.ts:440-497`.

**The Snap sends neither.** `backend.ts` posts exactly `{token, chainId}` with
only a `Content-Type` header — deliberately, since that is the B-2 identity
separation and the basis of the "no account address is sent to /api/scan"
privacy property.

Therefore **a paying PRO customer using the Snap is served as anonymous FREE**:
10 lifetime scans, then 2/day. They are not permanently blocked, but they do
not get what they paid for, and the pre-6C Snap told them they had "used their
available free scans".

## 5. Is it documented as intended policy?

The *mechanism* is documented in code comments. The *customer-facing policy* —
10 lifetime then 2/day, keyed to IP+UA, consumed by failed requests, not
honoured for Snap users with paid plans — is not stated in the Directory
listing, the README, `/snap-guide`, or the pricing page. Customers cannot
discover any of it.

## 6. What 1.1.4 does and does not change

**Does:**
- A Redis outage (`SERVICE_UNAVAILABLE`) and the gateway's 60-second IP limit
  (`RATE_LIMITED`) no longer render as "You have used your available free
  scans". They are `kind: 'rate-limited'` and say so.
- The quota screen no longer implies a dead end — it states that free scans
  return daily.
- The quota screen explains that the Snap cannot see a paid plan because it
  does not send the wallet address.

**Does not, and cannot from inside the Snap:**
- A PRO customer is still served as FREE. Fixing it needs an identity the Snap
  deliberately does not send. Any fix is a platform decision with a privacy
  trade-off, and belongs to the CEO, not to this candidate.
- Rejected requests still consume quota. The fix is to move the increment
  after validation, or to refund on non-200 — a crypto-intel change, outside
  this candidate's authorised scope.

## 7. Three further findings from independent re-review

Confirmed by Team D against source; I have not re-measured 3 or 4 live.

**7.1 Outages bill the customer a scan, not just rejections.** Both
`ANALYSIS_UNAVAILABLE` 503s (`scan.ts:1534`, `:2400`) sit *inside* the handler,
downstream of the increment. So the Snap shows "Analysis Unavailable — this
does not indicate a problem with the token" while silently spending one of ten.
A user who hits a provider blip five times has lost half their lifetime
allowance to our outage. This compounds §3 and is the same two-line ordering
fix.

**7.2 Shared-bucket false exhaustion — unfixable at the Snap boundary.** When
another customer behind the same public IP and User-Agent has spent the ten,
the 429 is byte-identical to a genuine paywall: `SCAN_LIMIT_REACHED`,
`upgradeRequired: true`, `remainingLifetime: 0`. It IS truthfully exhausted —
just not by this user. The disambiguation added in 1.1.4 cannot catch it,
because there is nothing on the wire to catch. Impact is concentrated on IPv4:
on carrier CGNAT a collision is a near-certainty, so the tenth Snap user on
that carrier can be refused on their first ever scan. IPv6 /64 subscribers and
home IPv4 are effectively safe. Ten scans is a per-household allowance being
enforced per-carrier.

**7.3 `ANON_ID_SECRET` drift silently re-creates the Phase 6B outage.** The
gateway mints a signed anonymous id and crypto-intel verifies it
(`scanRateLimiter.ts:522-531`). If the two services' secrets diverge,
verification fails and the request falls through to crypto-intel's own
`buildAnonymousId(req)`. Over the loopback hop `req.ip` is always `127.0.0.1`
and the User-Agent is undici's default `node`, because crypto-intel does not
set `trust proxy` — so **every user on the platform collapses into the single
bucket `HMAC("127.0.0.1|node")`**. That is exactly the identity collapse that
produced 99.7% 429s in Phase 6B, re-armed by a config drift, and it degrades
with nothing but a `console.warn` and an `anon_id_signature_invalid` counter.
This is the highest-severity item in this document. It is a platform item, not
a Snap item, and it wants an alert on that counter plus a deploy-time assertion
that both services derive the same secret.

**7.4 The "lifetime" counter is not a lifetime.** The identity is an HMAC over
`ipua|<ip>|<user-agent>`, so any User-Agent change yields a fresh 10-scan pool.
Benignly, every browser auto-update silently grants every Snap user ten more
scans. Adversarially, the signed-anon-id design exists to stop a client
rotating its identifier to defeat free-tier limits — signing prevents forgery,
but the input is the client's own User-Agent, so rotating that achieves the
same thing. Free-tier limits should not be treated as revenue protection until
this is addressed. Not exercised against production, deliberately.

## 8. Recommendation

Neither remaining item is caused by 1.1.4, and 1.1.4 does not misrepresent
either one to the customer any more. They are platform defects that should be
scheduled, with the quota-burn-on-rejection item first: it is a small, bounded
change in `scanRateLimiter.ts` and it directly wastes the allowance of users
who did nothing wrong.
