# Easy Pro Lite private-first Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** First-run nickname, generic training, streamlined settings, private backup candidate, preserve old user records and flow.

**Architecture:** Existing StoreProvider remains local source of truth; opt-in account scope stays owner-only. Private cloud snapshots use authenticated CAS/receipts; backups and partner grants independent and legacy paths not silently migrated.

**Tech Stack:** React19/Vite, localStorage, Supabase Postgres/Auth, Vitest, Chromium.

**Spec:** docs/superpowers/specs/2026-12-26-private-first-design.md

## Global Constraints
- No production DB changes or real private records.
- Existing profile IDs, direct switch, cloud and history untouched.
- No invented auth guarantees; no automatic trust by name or room.
- Candidate only; real Android and verified paired migration gate release.

## Review Focus
- Missing/corrupt stores, interrupted onboarding or failed local save
- New friend same nickname, preexisting data before opting in, unknown account
- Generic no-equipment and historical station records
- Concurrent backups, lost acknowledgments, wrong principal, revoked sessions
- Old APK fallback and first-screen markReady; real fresh install not simulated

## Tasks
- [ ] 01 fresh nickname gate before init, TDD virgin/legacy/recovery cases.
- [ ] 02 settings simplification: legacy connected scope preserved, no new public room or arbitrary configuration entry; focused tests.
- [ ] 03 generic gym mode: no forced station mapping for fresh friend, mapped opt-in; test previous behavior and history.
- [ ] 04 authenticated per-owner backup server CAS/receipt contract in isolated DB; no production apply.
- [ ] 05 smoke/browser release tests updated for first-run gate; old fixtures must stay unchanged.
- [ ] 06 private snapshot client codec and CAS behavior; no false success; TDD.
- [ ] 07 conservative local single-profile adoption/recovery design + validation; no remote legacy claims.
- [ ] 08 offline prior verified session strategy; no insecure local auth, no remote bypass.
- [ ] 09 independent integration and regression, no feature release if contract or security unresolved.
- [ ] 10 stage/production migration and APK acceptance remain gated on verified enrolled identities, data reconciliation and signing.
