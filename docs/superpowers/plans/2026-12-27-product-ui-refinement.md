# Product UI refinement Implementation Plan

> Execute in independent candidate; tests and real screenshots each round.
**Goal:** consistent brand, clear next action and feedback without new learning.
**Architecture:** shared tokens + scoped component refinements; pure derived generic stats and exact edit route; no schema changes.
**Tech Stack:** React/Vite, CSS, Vitest, Python Playwright.
**Spec:** docs/superpowers/specs/2026-12-27-product-ui-refinement.md

## Global Constraints
No production publish/database modification, no sample overwrite, preserve 1.0.57 accounts and old pair, navigation order, history exact identity.
## Tasks
- [ ] P2–4 onboarding and weekly plan wording, initial next action, restoration.
- [ ] P5–6/11–13/15 Today, free mode, recording and movement selector. Semantic tests and generic scoped layout.
- [ ] P7–8/14–15 Data, history, complete vs pending, edit same row. Isolated regression tests.
- [ ] P9–10 settings and map entry, backups, generic preview and existing map compatibility.
- [ ] Shared tokens and long text: contrast, scale, accessible actions.
- [ ] Baseline and after round actual browser screenshot comparisons with synthetic fixtures; 320/375/430 light/dark, old pair, large records; safe external routes.
- [ ] Review changes and run complete test suites + browser matrices; independently cross-check leftovers.
- [ ] Deliver screenshot comparison and checklist with real device/approval/attachment limitations; no release without full acceptance.
