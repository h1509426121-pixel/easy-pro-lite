# Training choice implementation plan
Goal: implement approved 03 using existing welcome CSS and preserve all behavior.
- Add static component contract tests plus browser matrix layout checks; verify red.
- Share welcome brand/layout for second page with accessible action cards and top navigation; keep no analytics initialization in onboarding.
- Update UI selectors and telemetry smoke to assert no activation until actual Settings notice. Test restore/back draft, narrow and dark, choose/skip and old pair unchanged.
- Bump version 1.0.56 and add isolated candidate branch to preflight; run local tests/build, hosted 7-job checks; only deploy exact passed commit.
