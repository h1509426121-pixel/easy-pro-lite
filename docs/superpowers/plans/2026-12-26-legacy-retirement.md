# Legacy retirement implementation plan

**Goal:** remove obsolete branding, map styles, helpers, and misleading old setup instructions; preserve established pair usage and future friend isolation.

**Scope:** candidate 1.0.54 only; no change to current production data, active portrait map, actual mascot, daily training workflows, existing stored sync settings, or history. Existing local or already configured legacy users keep their current room and manual/background sync. Remove inaccessible room-join/rejoin controls from runtime and the compiled built-in identifier; never imply this revokes old public RPC access. For legacy sync, use common descriptive status rather than identify a particular old room from embedded secrets. Protected pair migration is an isolated, separately reviewed database/client preparation with real identity and consent prerequisites; no production cutover until approved and verified. Keep old data recovery and compatibility.

- [ ] Test that fresh local and old configured contexts cannot create/rejoin a legacy room, disconnect leaves local rows and prevents future sync, and store source does not include a built-in room ID.
- [ ] Remove unused join actions and built-in identifier, preserving existing sync requests and stored configuration. Update tests of the removed interfaces to test protected actual behavior. Keep privacy failure/incident and import tests.
- [ ] Remove proven dead styles/helpers and label old map fixture outside production source; maintain current runtime behavior and meaningful test coverage.
- [ ] Mark historical documents superseded, record current product truth, unify visible app brand only.
- [ ] Use isolated synthetic DB to prove targeted authenticated legacy room access and fencing; separate execution prerequisites and keep production untouched. No sensitive real record or identity reads for readiness.
- [ ] Merge independent patches in candidate; verify full suite, browser tests, manifest, no legacy room ID/build artefacts. Do not overstate completion of production migration.
