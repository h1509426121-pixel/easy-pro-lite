# Unified account implementation plan
1. Unique normalized account name + password registration/login, authoritative mapping, failure/retry, legacy compatibility. Separate candidate Edge/SQL, test invalid/collision/identity/old numeric.
2. V4 per-record owner sync protocol, compare-and-set, bounded paging, durable journal, restore/merge, conflict preservation; run synthetic DB and JS tests, concurrency and auth.
3. Host boot routes: explicit new entry marker after submission, verify remote on every new-device login, persist initial profile only after confirmed empty; use verified owner scope, sync through StoreProvider commit, stop on auth/session changes. Test no guest fallback and old routes.
4. UI: one entry, choice page unchanged visually, right account pill, concise buddy/backup/settings; retain native update, do not degrade existing pair or safety confirmation.
5. Merge isolated changes, verify complete unit/hosted browser and staged API; if blockers remain keep old production feature gated, report. Any release must be exact tested tree and manifest verified.
