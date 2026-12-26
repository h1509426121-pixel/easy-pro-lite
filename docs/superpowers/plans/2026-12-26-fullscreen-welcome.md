# Fullscreen Welcome Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans. Steps use checkbox syntax.

**Goal:** Apply approved full-screen 03 and ship as 1.0.55 only after regression checks.
**Architecture:** Isolated React change plus existing CSS variables; keep plan and recovery state, defer visible disclosure to existing choice step.
**Tech Stack:** React/Vite/Vitest/Playwright.
**Spec:** docs/superpowers/specs/2026-12-26-fullscreen-welcome-design.md

## Global constraints
No new dependency, font, persistent schema, backend change, forced login, or existing-user UI changes.

## Review focus
- First screen is only brand, prompt, input, action; no footer or data writes.
- Plan choice visible notice precedes opt-out-sensitive usage initialization; hidden/offscreen notice does not initialize.
- Recovery accessible from plan choice before profile write and returns to same draft.
- Small/short screens and keyboard keep focus and button reachable; same visual theme.
- Existing two profiles and record/backup/sync behavior preserved.

## Task 1
- [ ] Write failing static regression and update Playwright acceptance for new visual and route.
- [ ] Implement welcome layout using existing typography/button variables; preserve input validation/IME.
- [ ] Keep notice and restore on precommit plan/recovery screen.
- [ ] Verify full unit/build, hosted first-launch/keyboard/recovery and legacy paths.
- [ ] Publish exact tested commit; verify live manifest and resource hashes.
