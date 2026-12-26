# Experience feedback implementation plan

> The reporting initialization/choice tasks below were revised by `2026-12-26-experience-default-notice.md`; see that plan and updated spec for final behavior.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox syntax for tracking.

**Goal:** One low-friction feedback entry and optional coarse weekly experience summaries.
**Architecture:** Existing Settings subview; core isolated local counters and fixed project write-only HTTP transport; two isolated Supabase tables with strict constraints.
**Tech Stack:** React, Vite, Vitest, Supabase/Postgres, PGlite SQL fixtures.
**Spec:** docs/superpowers/specs/2026-12-26-experience-feedback-design.md

## Global constraints
No new required action, login, visible training UI changes, health metrics, account identifiers, third-party SDK, or production data mutation. Consent separate from local counting. Separate fixed-size tables, retention/intake controls, return=minimal. Review fail-closed for failed local storage, lost ack/retry, cross-tab consent change, malformed fields, network timeout and anonymous access.

- [ ] SQL: implement append-only `easy_lite_feedback` and `easy_lite_usage_reports` plus real PGlite role/constraint tests. Verify staging with synthetic rows only; never production.
- [ ] Metrics: `recordUsage`, `readUsageSharing`, `setUsageSharing`, `flushUsageReports` in `src/core/experienceMetrics.js`; test consent, bounded data, immutable IDs, malformed storage, retry, revoke; no raw training data.
- [ ] UI: `SettingsDrawer` plus `ExperiencePanel`, optional input, clear recipient/consent, existing design, retry state; no training navigation changes.
- [ ] Transport: `src/core/experienceTransport.js` `sendFeedback({category,message})`, `sendUsageReport(report, {signal})`; tests for exact whitelisted payload, fixed destination, ack/failed network, report UUID and dedup.
- [ ] Root integration: instrument non-sensitive screen switches and set sheet opened/completed/cancel/retry counts and coarse elapsed time/action count. No global click capture or synchronous network. Flush only on explicit sharing, in background; no repeated requests. Test even when storage/network denied, review current legacy UI. Add new DB tests to candidate/deploy preflight; run full unit tests/build, hosted browser regressions, check stage permission and admin read. Candidate branch only.
