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
