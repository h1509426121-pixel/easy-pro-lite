# v1.2.20 — whole-app UI consistency and recovery entry

Baseline: official v1.2.19, upstream be8d504. All runtime tests use isolated synthetic records; no production data, schema, account or sharing permissions were changed.

## Implementation
- Recovery entry: use indexed, profile-scoped recovery/health subsets rather than loading the whole health archive; reuse timezone formatter. Keep full health import/export and recovery model semantics; preserve load errors and identity boundaries. Targeted equivalence tests compare reports. Synthetic 423 sets + 40,000 irrelevant heart-rate records, Chromium 4x CPU throttle: baseline approximately 4.04s to visible recovery panel; integrated candidate approximately 0.50s, same recovery advice. This is not a real-phone latency claim.
- Daily nutrition and rare recovery muscle mapping use the existing shared choice sheet, rather than native select with different Android appearance. Selection, existing values, and profile ownership are tested.
- Training: one shared segmented RIR control, numeric inputs follow typography tokens, aligned replacement and picker lists.
- Plan: flat menu/preview list, weekdays and summary aligned; expandable action details and bounded copy preview preserve full contents.
- Map: shared selection style and glyphs; search wraps tool buttons when space is insufficient, keeping full search text visible; equipment guide/parameters and nested disclosure arrows aligned. No equipment movement or map geometry changes.
- Data: shared spacing; existing record and body semantics unchanged.
- Settings: common close glyph, 44px profile actions, shared copy preview/disclosure, consistent feedback padding. Preserve safety and restore warnings.
- No feature or database migration, no historical record mutation, no Phase 2. Warm white/yellow, existing bottom tabs, offline behavior and personal data boundaries retained.

## Regression coverage
- All 202 Vitest files; 1856 passed, 8 existing skips, 0 failures in the final build, including the map adjustment.
- Actual isolated browser: 6 widths 320/360/375/390/414/430, dark/light and enlarged text. Deep UI audit: 210 screenshots, 4211 checks and 0 issues. Visits training/profile/date/record/advanced/weight/action picker/search/sport/week plan/import/preview/personal map/selection/settings/profile management/backup/feedback/mapped map/equipment detail/guide/parameters/data/body/history/month. Older local-two-profile fixture does not offer account login; independent synthetic legacy account mode checks verified credential and sync flow rather than pretending to test a production account.
- Secondary-design matrix 1296 assertions with no failures, nutrition 7 viewport variants plus offline persistence, restore and isolation; independent account nutrition sync verifies opt-in, lost ACK, fresh device pull, merged offline changes and no training cloud modification. Recovery browser rounds 3–5 and follow-up verify actual nested navigation, data failures, isolation, cold illness, resume, action mapping, and export.
- Browser simulation is not real Android/iOS or He/Yu production receipt verification. CI uses the existing release gate plus one deep audit scenario. Screenshots and synthetic backups are not committed or packaged.

Rollback: revert the entire release commit (including the recovery optimization), restore the former UI source, run tests, and publish a new monotonically numbered OTA. No database rollback needed.
