# Training buddy 1.0.49 release review: ten batches

The batches count distinct cases actually run, not the number of agents or number of speculative code changes. All examples and accounts in tests are synthetic. Production release remains gated until genuine isolated hosted Auth/API verification and live migration preflight.

| Batch | Count | Cases | Result |
|---|---:|---|---|
| 1: Identity |10|AUTH-01–10: anonymous denial (grant, user, me, refresh and malformed marker), accurate 404 / schema cache, inactive rejection, lease switch|10/10 after correction|
| 2: Offline & sync |10|SYNC-01–10: malformed pause, explicit resume, legacy device flags, pause race, loss of ACK, wrong owner ACK, concurrent submit, coalesced pull, out-of-order page|10/10 after correction|
| 3: Local scope|10|SC01–10: snapshot readback, corrupt/raw recovery, cross-account scope, export, hostile envelope, nested ownership, stale import, restore race, old room activation|10/10 after correction|
| 4: Migration|10|MG01–10: exact ID case, registry integrity and races, provenance, historical plan dependencies, duplicate custom movement, tombstones, credentials, login races and binding changes|10/10 after correction|
| 5: Permissions|10|SEC01–10: actual fixture and verified deployed comment body, semantic drift, swallowed statement, wrong owner, invoker, search path, STRICT, parallel-safe drift, extra trigger|10/10 real PostgreSQL-compatible tests|
| 6: Training metrics|10|TR01–10: both metrics missing, intentional zero, fractional, invalid token, modes, per-side, timed/distance, dates, equipment, duplicate submit|10/10|
| 7: Mobile entry|10|MB01–10: 320px, dark, keyboard, history back, step clamp, long press, mode hides stale weight, custom action, pending Escape/block, identical retry|10/10 real Chromium|
| 8: Alternating training|10|No unauthorized shortcut; own save unchanged; explicit own→buddy; no personal metric copy; lost ACK; buddy→own; same-action ACK reuse; Escape; changed action blank; multiple peers no guess|10/10 real Chromium; one additional isolation assertion also passed|
| 9: First use|10|4 UI assertions (explicit disconnect, unknown config, unavailable action, ordinary login), real mobile 320/375/430, disk failure, corrupt config review, local login no network|10/10 (Vitest + Chromium)|
| 10: Genuine hosted Auth and release|10|Fresh isolated Supabase actual account A/B/C, numeric auth, invite/accept, privacy, native precision/idempotency, revoke/regrant, API gates, exact live deploy verification|Pending: cannot mark complete until actual evidence|

Additional tests are not counted twice: verified local SQL concurrency, controller stale-scope after session change, credential-key injection across backups, explicit regrant reopen. Final exact integration suite and build are recorded separately. Existing seven skipped tests do not count as passes. No real account credentials or user data in this repository.

## Product change

The normal save button still works exactly as before. If exactly one verified buddy is available, a secondary named action saves your set and opens their set editor using only the same action/station/day. Weight, reps and note are never copied from your set; a previous acknowledged same-buddy set may prefill its own metrics. Return to your own next set only after the buddy ACK. Multiple buddies still require explicit selection. Old sync can be explicitly stopped from the buddy entry without losing on-device records; unknown configuration remains a review path. Existing account binding allows a fresh private profile without automatically claiming old data.

### Late product refinement: opt-in, invisible to established local users

Existing single-profile guest stays without a training-person pill. Existing multi-profile local users retain the original top-right tap-to-cycle, no modal or sign-in, unchanged local records and legacy sync. Only Settings adds the `训练搭子` entry, with truthful local collaboration status for established multi-profile users. Independent remote account mode is separately opt-in, never automatically disconnected or migrated. After verified formal account scope, the picker and alternating-record shortcut become available. A user without an existing numeric account can explicitly register inside Settings using the existing server-side account-number contract (no SMS; at least eight password characters). No new remote grant is inferred from local names. Foreground-only updates and in-flight identity coalescing reduce redundant requests without caching permissions by identity.
