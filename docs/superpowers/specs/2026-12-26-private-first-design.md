# Easy Pro Lite — private-first, small-friend-group design (candidate)

Approved user intent 2026-12-26: one nickname on fresh install; no compulsory login; preserve He/Yu existing direct switching and data; new friends in other gyms can record without the map; setup only for voluntary backup or training buddy.

## Decisions
- Local-first single record model, personal cloud identity optional, buddy grant independent; never infer remote identity/authorization from a nickname, device or legacy room possession.
- Fresh virgin storage gets one local profile ID and nickname, optional existing backup recovery; old app state is never overwritten or re-enrolled by the UI.
- New installations start generic rather than tied to actual gym stations; mapped mode optional. Unchanged existing devices keep behavior.
- Hide old room setup for unconnected users; keep existing configured legacy cloud and direct profile cycle untouched during candidate testing. No production migration or revocation before owners and grants independently verified, raw history reconciled, substitute transport proven, native upgrade verified.
- Private cloud backup authenticates only when opted in. Server derives owner; snapshot revision compare-and-swap, idempotency, no silent overwrite, no unauthorized user data. First release may expose conflict/recovery instead of pretending seamless multi-device merge.
- Old formal account and local record scope cannot be weakened. Partner record remains authorized and actor/recipient distinguished. No arbitrary profile ID claim, no new grant by matching names.
- Cloud backup is not automatic migration of public legacy data. No production data reads/writes, no new paid services. Candidate remains non-published until verified.

## Compatibility migration choice
Preserve the existing pair document and incremental protocol behind a verified
per-room membership gate instead of splitting or renaming historical profiles.
Each existing person must independently prove the account and consent to their
existing sharing scope. The local protected marker selects only an authenticated
transport; it is not evidence of permission. The legacy local append, history,
map, default person and one-tap toggle do not change. A malformed marker or
failed identity verification blocks remote sync only. The old open route must
be fenced server-side at separately approved cutover; hiding controls alone is
not protection. Any legacy history without trustworthy actor information
retains its original attribution, never fabricate creator identity. For the
pair's eventual separation, first reconcile private copies and permissions.

## Validation and release
All candidate releases are built via non-deploying preflight branch. Browser
simulation is not proof of signed Android installation; production legacy
route remains unchanged. A hosted synthetic backup test does not establish
membership or authorization for real users. Full snapshot backup detects
multi-device conflicting revisions and retains both copies, rather than claiming
automatic conflict-free incremental merge.
