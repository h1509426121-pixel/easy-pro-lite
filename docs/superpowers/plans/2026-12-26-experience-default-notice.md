# Experience reporting default initialization

> Use test-first work, separate core and UI changes, then merge and verify exact candidate.

**Goal:** Remove an extra sharing-permission action while preserving transparent disclosure, user controls and the normal record workflow.

**Architecture:** Existing metrics module tracks separate automatic default generation and explicit choice; UI can initialize only when its real notice is visible. No backend schema, payload, app account or training changes.

**Spec:** docs/superpowers/specs/2026-12-26-experience-feedback-design.md

## Tasks
1. Core (`src/core/experienceMetrics.js`, `tests/experience-metrics.test.js`): failing tests for unset/no notice, visible notice without extra click, prior counts discarded, durable explicit stop, concurrent auto-init/stop, and old pending requests. Implement `markUsageNoticeShown(): boolean` and explicit choice dominance. Run targeted tests.
2. UI (`src/components/FreshOnboarding.jsx`, `src/components/ExperiencePanel.jsx`, `src/pages/SettingsDrawer.jsx`, related unit/browser checks): failing tests for actual visible notice and no extra onboarding action; preserve no writes before a successful user flow; settings/About context allows independent initialization; concise opt-out/status copy. No new main-screen UI. Tests include old pair, fresh user, restore, and feedback retry.
3. Integration: inspect diff for unchanged transport and training data, run full suite and build, run all hosted non-production CI checks; hold release if any fails. Production changes require separate authorization.
