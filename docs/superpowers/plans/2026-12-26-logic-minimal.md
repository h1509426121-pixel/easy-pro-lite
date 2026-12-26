# Minimal logic 1.0.52 Implementation Plan
> **For agentic workers:** Use subagent-driven-development, TDD, verified integration.
**Goal:** eliminate misattributed sets and inconsistent day decisions without extra daily interactions.
**Architecture:** add explicit opt-in record intent and stable day state, reuse existing authorization, storage, and backup; migration/fences are fail-closed.
**Tech Stack:** React/Vite, Vitest, existing Supabase contracts and browser checks.
**Spec:** docs/superpowers/specs/2026-12-26-logic-minimal-design.md

## Constraints
- Do not change production or old shared data; no fresh mandatory identity step.
- No new account, complete history grant, QR, forced login, storage rewrite, or unnecessary prompt.
- Preserve legacy data and existing mapped counting; old unmarked records keep compatibility.
- Start with failing tests; focused implementation; complete test command; separate commits; final browser candidate.
## Review focus
1. A same-movement free set must not inflate planned credit; a duplicate same numeric set may be real.
2. Target buddy contexts cannot inherit helper's movement slot or machine; revoked retries cannot create new groups.
3. Switch map visibility, plan, date or person: no reassigning history, context leaks, or lost choices.
4. Failed saves and stale old clients must not erase actual records or new metadata.
5. A large archive/old install still works; no silent first-launch reset or unverified signer.

## Parallel tasks
- [ ] A: Explicit generic plan intent (core/plans, set schema/save, TodayView planned entry and free entry; preserve legacy fallback only for unmarked old records). Test free/planned, mode toggle, edit/date, retry/legacy.
- [ ] B: One authoritative generic day decision projection keyed by owner/date/scheme/slot, retain old device compatibility; only persist safely in user document and opt-in backup if all parsing paths preserve it. Test restore, scope, old writes, no realtime claim.
- [ ] C: Security/idempotency/installation fences: independent focused adversarial tests and only fix verified defects; existing pair untouched, no production access or new permissions.
- [ ] D: Capacity/backup atomicity: verify actual serialized size and remaining safe write/rollback behavior; minimal UX only on concrete errors, no new storage architecture.
- [ ] Integrate, full suite, candidate browsers, review, report exact verified release readiness. No main or production mutation.
