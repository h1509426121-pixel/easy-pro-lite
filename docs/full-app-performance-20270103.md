# v1.2.21 — full-application responsiveness pass

Baseline: v1.2.20 (upstream 06d97080). No backend migration, real data writes, permission changes or Phase 2.

## Reproduced and fixed
- Cold launch: checkpoint integrity protection was repeatedly serializing the same large archive for equality checks. Compare ordered key/raw-value strings directly while retaining both SHA-256 verification steps, exact previous snapshot shape, double current-byte checks, writer lease and recovery guard. Regression detects eight archive serializations reduced to two and rejects tampering, changed current content, storage failure, wrong build or stale writer.
- Training recording, history, map: order timestamps once instead of repeatedly parsing them during sort. Preserve legacy order and tie-breaker; avoid building load-context keys for nonmatching action/owner/mode. New test: 400 records previously invoked Date.parse 5363 times, now no more than 402; all ordering assertions preserved.
- Profile opening/switching: do not parse an entire archive to answer “is a marked trial guest?” when the required marker does not exist. Actual marked-guest identity checks unchanged.
- Statistics: reuse exactly equivalent complete/activity counts. Historical estimator indexes health, sports and sessions by day instead of scanning the entire archive once per day; preserve raw row order, classification and counts. Reuse one explicit-zone hour formatter per timezone.
- History screen: advanced existing disclosures load and compute only after the user opens them. Calendar and records display independently of health archive; confirmation/reversal, profile isolation, error notice and full evidence retained. No extra tap to see standard training records.
- Body/action analysis: read only necessary indexed health kinds rather than all raw samples or unrelated stores; preserve data scope and full import/export. Body history retains all rows and accessible controls but supporting browsers skip offscreen layout/paint. Stable chart point references avoid repeat SVG measurement; chip slider geometry recalculates only for meaningful choice changes/resize.
- Recovery opening from v1.2.20 retains its existing exact advice/optimized indexed cues. No change to recovery threshold/weighting, historical estimator classification rules, sync or persisted record data.

## Real-browser evidence
4x throttled Chromium, isolated synthetic records, both mapped and generic profiles, 470 and 1598 stored training sets, 180 body measures. tests/app-performance-browser.py measures cold/warm boot, profile switch, recording form/weight/advanced/save, search, week plan, map/personal equipment, data, history/month selection, body detail/oldest-row scroll, muscle recovery, nutrition, health, export and settings. 70 interactions completed against each build. Timing includes actual browser interaction and frame settling; individual measurements vary. Mapped large-history example: history entry 1552 → 431 ms, data tab 668 → 411 ms, body detail 786 → 558 ms, oldest body row scroll 499 → 388 ms, settings 492 → 298 ms. Not every route was faster in every single run; do not treat noisy one-off timings as a blanket percentage. This does not establish real Android hardware timing.

40,000 heart-rate samples and a body-comp record: actual combined body metrics 2633 ms before / 223 ms after in separate isolated browser runs (same displayed values). History validates no full raw archive read before advanced disclosure, and all classifications are unchanged after disclosure; that deeper calculation can still take about 3 s for this unusually large archive on throttled Chromium. The direct synthetic history test also verifies confirmation, reversal, profile isolation and exact raw training-set preservation.

## Gates
- 203 test files, 1861 passed, 8 existing skips, zero failures in final full suite; official release-mode build and 10-file OTA manifest.
- Real-body detail/restore/edit flow, recovery rounds, deep UI one-case (702 checks, 0 issues), and lazy history confirmation/reversal pass.
- New history-analysis-on-demand-browser.py in production CI; heavyweight performance profiling remains an isolated local benchmark.
- Storage/profile authorization and existing account/shared regression remain enabled in production CI. No real handset receipt/production paired account is claimed.

Rollback: revert this release commit and re-run full tests, build, publish with a higher monotonically numbered OTA version. No database rollback.
