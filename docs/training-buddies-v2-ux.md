# Easy Pro Lite — 训练搭子交互设计（数值账号 + 双方一次确认）
UX proposal only, after user requested new design rather than adapting previously-unused V2 account interface. Existing V2 authentication and grants reused; mutual feature requires verified new server contract. No production modifications.

## Design
Keep three main tabs. No social page, second account system, QR, email, or code. Existing top-right training-person pill is the one entry. It currently cycles profiles in Chrome.jsx; with feature enabled make it a real list sheet, visible even when only one local profile. Feature disabled preserves original behavior. Existing local profiles/shared mode remain intact unless explicit consent.

### 1. Everyday selector (Sheet)
Header: 选择训练人
Group 本机训练人: names, current check, existing local switch by stable profile ID.
Group 训练搭子: accepted peer name + primary compact 帮记. Opens pinned record sheet, does not switch global local training profile or navigate to peer history. Pending invitations show small badge/count in group header. 添加训练搭子 opens management subsection/same sheet, not new main tab. If no peer, one add row. No social placeholders. Existing Sheet/list-group styling, >=44px tap targets, full-width groups, no fixed-width layout.

### 2. Login only on first add
Account form: 11位数字账号, 密码, 登录. Helper: 使用原 Easy Pro 账号，无需短信验证码。本机训练不受影响。
- Numeric keyboard, normalize spaces/hyphens; exactly 11 digits. Login accepts old short passwords. Never store/echo raw password or internal email. No silent register.
- Verify V2 easy-phone-auth resolve and password sign-in + easy_v2_me, matching auth.uid. No anonymous signup.
- Status: 正在登录… / 账号或密码不正确 / 网络连接失败，请重试 / 登录已过期，请重新登录. Never treat network failure as new user or expose backend English.
- Restore known verified device session without duplicate login. If account changed mid-request, discard stale response.
- One-time binding: 确认你的训练人; verified account identity; exact local profile rows name + counts + current marker. Preselect only exact server legacy_profile_id match; explicit 确认绑定. Exact uid↔profileId one-to-one, never nickname inference. If absent, 新建独立训练人 explicit. Binding isn't permission to migrate/upload existing records. Reload same uid/binding no repeat prompt; deletion/restore invalidates missing exact profile, not automatic remap.
- Isolation prerequisite: private account documents must never enter legacy room-connected document. Lite existing StoreContext sends entire document to old room. Separate local account partition keyed verified uid safest; if unimplemented block private receipt and show "旧共享仍在使用，账户记录需独立保存" with explicit safe setup action. Don't force old 既有训练人 shared users off or silently copy histories. Login mustn't itself migrate/connect/disconnect/share or read unrelated local data.

### 3. Mutual invitation once
Management label 训练搭子.
Disclosure: 成为搭子后，你们可以互相帮记训练组，看不到对方的训练历史和身体、健康数据。随时关闭。
One input 对方数字账号 (11 digits), button 发送邀请, disabled until valid/while busy. No code/QR/internal email. A's send gives A explicit consent. Avoid exposing account existence more than API permits.
Outgoing: 已发出 · 等待确认, 撤回. Never optimistic accepted status.
Incoming: [对方名称]邀请你成为训练搭子 (masked last4 only if contract supplies it safely to distinguish names), disclosure, primary 同意, secondary 拒绝.
B accepting explicitly is B consent. Server atomically installs BOTH record-only directions for exact UIDs, never based on names. Only after confirmed response show 已互相授权; both see direct 帮记.
Refresh on entry/visible/online, low-frequency poll. No repeat session authorization dialogs.
Existing one-way V2 grants remain unchanged: 仅你可帮记 / 仅对方可帮记, offer 邀请互相帮记. No automatic expansion even 既有训练人. Verified existing mutual relationships need no repeated consent. Old shared room itself proves no grants.

### 4. Record / close
Accepted row primary 帮记 launches PartnerRecordSheet. Header 帮 [对方名] 记一组. Actor pinned to verified uid/bound owner, target pinned exact peer UID. Never switch local selected profile, expose peer history, body/health/plan, or send local profile IDs.
Movement picker, weight/count, 提交一组. On ACK: 已提交, 再记一组. Stable idempotency ID before first send; durable pending under exact actor+target. Offline "已保存，联网后发出" only if verified persistence; uncertain reply "待确认本组" same ID/payload; definitive 401/403/revocation -> disabled 授权已失效, don't retry new ID. Existing V2 exId may be openGym identifier: explicit movement crosswalk or preserve unmapped raw, never guess weight/conversion/identity.
Management row name + 已互相授权, button 关闭. Adjacent text 关闭后双方不能再代记，已有记录不受影响。 One explicit click closes, no redundant modal. Distinct from record action. Verify response before 已关闭. On failure show truthful state. Close by either blocks both and preserves prior records/unrelated pairs. Re-enable only new invite/acceptance.
Always show record target name. Browser/Android back/Escape closes picker then record sheet to selector, focus restored; no in-flight data discard.

## Components
- Chrome.jsx: onOpenTraineeSelector via App layer stack when flag enabled; legacy nextProfile unchanged feature-off.
- TraineeSelector.jsx: local row selector, buddy summary/direct buttons, existing Sheet/list rows.
- TrainingBuddyPanel.jsx: verified account login, one-time binding, one-field invite, incoming/outgoing, close.
- PartnerProvider.jsx: verified V2 UID, scoped durable binding, gateway capability states, list refresh; not anonymous.
- PartnerRecordSheet.jsx: proven form/picker/metrics with V2 mutual client. No peer profile in normal store.
- SettingsDrawer.jsx: existing sync unchanged; sign-out/binding status accessible from profile management, no competing buddy flow.
V2 direction: can_record_for = I can record for peer; can_record_for_me = peer can record for me. Old numeric-account link is directional owner→helper, NOT mutual; cannot silently repurpose without server-side transaction. Existing auth/grants reused. Mutual capability must be verified. Missing RPC = service unavailable, never fallback anonymity.

## Regression acceptance
Synthetic browser/isolated DB only, no production writes:
1. Feature off old app unchanged, no partner auth/network.
2. Enabled with one/many local profiles working selector, local switches/back/focus preserved.
3. Login existing 11-digit credentials, short old passwords, bad password/timeout truthful, no anonymous auth/register. Known account+binding reload no prompts; switch clears stale state and drafts cannot cross UID.
4. Exact ID profile binding, duplicate name no automatic mapping, stale deletion/back cancels. No room migration/disconnect on login/bind. Failure preserves doc. Old shared 既有训练人 intact.
5. A sends, B has not consented: no new direction. B sees exact sender and accepts once atomically. Both see direct 帮记, future sessions no repeats. Reject/cancel/expiry safe. Duplicate invite idempotent, old one-way not silently expanded.
6. A/B record exact peer; helper local doc unchanged, receiver partition only. No peer history/body/health read and no out-of-scope write. Wrong UID/profile/forged peer rejected.
7. Close from either blocks both directions and preserves acknowledged records/unrelated grants. Stale modal catches terminal revoke, no retry. Reconnect fresh consent.
8. Durable exact ID+payload retry on lost ACK/offline/reload/quota/account switch; no duplicate or fake success.
9. 320/375/430 widths x dark/light; >=44px actions, no overflow; numeric keyboard; nested Back/Escape+focus and Android back emulation; synthetic screenshots only.

Implementation boundary: use the new mutual APIs and dedicated native-Lite inbox instead of the original one-way or full-app record APIs. The latter remain optional compatibility only. Production opening is gated off pending actual authenticated REST and physical-device tests.
