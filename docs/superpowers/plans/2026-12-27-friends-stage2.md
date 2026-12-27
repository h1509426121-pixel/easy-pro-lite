# Friend trial follow-up and phase two implementation plan

> **For agentic workers:** work independently, write failing tests before code, verify actual isolated browser paths, commit each numbered task separately. Do not push to public/main or modify production/real data. The only deployment authorized here is the private existing browser trial; source snapshots remain private.

**Baseline:** exact source of the deployed private Stage 1 (recovered revision ceafeef). Integration branch `feat/stage2-integration`; `FRIEND_TRIAL_STAGE2_ENABLED` must require both trial flags. No new server migration or permission changes without separate explicit approval. Test synthetic data only.

1. Session-aware prior set in `SetSheet`/Today, explicit same movement/equipment/mode; preserve across untagged same active training, never guess old unknown-machine history. Regression: 20kg/side×10 hack then plus and quick repeat. Separate commit.
2. Weight pending copy `先存次数，重量后补` only when true. Other incomplete fields clear. Separate commit.
3. >4h unfinished marker, timestamp on genuine activity, immediate reopen no reminder, 4h boundary test. Separate commit.
4. Exact private test site CORS allowlist: current origin + existing allowed origin, no wildcard. Await user's specific approval. No scope changes, test preflight + real synthetic login restore; never change production.
5. Register/login with local guest data asks whether to bring records. Archive originals, exact ID merge, no duplicate or overwrite, verified retry/recovery. Password reset through existing verified recovery method. Fail closed if server cannot safely merge existing nonempty account. Separate commit(s).
6. Audit unified catalog 104, approved aliases and distinct load histories, concise copy and encouragement. No change historical data. Individual tests.
7. Account identity vs recording target; top right only switches authorized recording target under Stage2; protected legacy unaffected. Separate commit.
8. Mutual invite code with explicit authorization, limited read projection and author-only mutation. Implement client and permission-safe draft SQL/contract, local tests; no deployed permission/schema changes before confirmation. Do not misrepresent unverified backend as functional.
9. Optional gym map from recorded machine contexts, no compulsory map; build safe cloud restore through existing supported storage or prepare gated migration separately. Existing maps unchanged.
10. Stage2 settings only account/backup, buddies, my gym, appearance, help/feedback. Reuse existing visuals and flows; don't remove capabilities necessary for local legacy. User-facing labels, no technical words.
11. Synthetic-only migration dry-run reports exact IDs/counts/data and rollback; no real data or active migration. Read-only real backup if user later uploads and confirms. APK separately signed debug build, distinct trial application ID, restricted SDK license pending explicit approval if needed.

Verification: baseline full suite flag-off, trial Stage2 build staging-only CSP, prior Stage1/Stage2 UI matrix+new scenarios, actual local storage data equality, separately note real staging/true-device limitations. Save source and each verified private-browser update durably. Never enable unverified buddy permissions during testing; keep prior test version rollback.
