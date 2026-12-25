# 训练搭子：V2 双向授权候选（未部署）

本候选适用于 gym-map / rebuild/opengym-base 的既有正式 V2 账户模型。保留既有手机号数字账号身份、会话校验、记录投递和 owner-only 拉取，不创建匿名身份、不使用旧共享房间、不按姓名或本机档案猜身份。

## 新 UI 与权限

- 输入对方完整数字账号，通过已经存在的账号解析服务获得内部登录邮箱，使用精确查找，主动发起「互相帮记」申请。无公共搜索列表。不展示未同意对方的姓名、邮箱或 UUID。
- 被邀请账号在自己的已登录会话中看到发起者昵称，并明确同意一次；在这之前不会增加任何权限。明确接受后，在同一服务器事务里新增两个现有方向的 `partner_grants(subject_id,recorder_id)`（主人、代记人）。已有的一方向权限保留；互授升级也需要对方确认。
- `easy_v2_partners` 原接口继续显示实际授权方向；两边均允许才叫互相帮记。记录写入继续走原 `easy_v2_partner_record_push` 的 can_record 检查。它不是查看另一个人的历史、身体或健康数据的权限。
- 一键解除只删当前双方两个方向的授权，取消这对双方所有未决新申请和已部署的旧数字账号链接申请；不影响其他关系，已收到的训练记录保留。旧状态确认重试不能回填已经撤销的权限。
- 互相申请独立存储，不会被旧客户端误认成旧申请。**必须紧接应用 `easy_v2_mutual_legacy_fence.sql`**：新解除在持有双方账号锁时，对双方当前通用邀请码记录精确「该 token hash + 此接受者」拒绝；仅旧通用码确认函数增加这一检查，其签名、授权、返回值与其他旧 API 不变。解除前的通用码不能再被此搭子使用，也不会误废给第三人的未用邀请码。新发的通用码仍需双方分别主动发码/确认，属于新的一方向授权；新版 UI 不主动提供旧长码入口。

## API 契约

均为已有 V2 Auth JWT（含现有有效 session 与 activated account），POST `/rest/v1/rpc/<name>`，返回 JSONB。客户端不要以返回的昵称、手机号、邮箱或 UUID 代替登录身份。

| 函数名 | 参数 | 返回 |
|---|---|---|
| `easy_v2_mutual_request` | `p_email` (text, 由既有数字账号解析器所得，不在界面显示) | `{owner_id,request_id,status,direction,expires_at,reused}`。pending 有 request_id，direction incoming/outgoing；already_mutual/not_found/rate_limited 的其余可空。重复或反方向申请只返回同一 pending，绝不是自动接受。 |
| `easy_v2_mutual_request_existing` | `p_partner` (uuid) | 同上；仅当当前账号与此 UUID 已有至少一方向真实授权时可调用，不可把它当作 UUID 搜索。 |
| `easy_v2_mutual_list` | 无 | `{owner_id,requests:[{request_id,direction,other_id,other_name,created_at,expires_at}]}`。只列自己收/发的有效 pending；incoming 显示发起人的 UUID/昵称，outgoing 的 other_id=null、other_name=""。 |
| `easy_v2_mutual_respond` | `p_request` (uuid), `p_accept` (boolean) | `{owner_id,request_id,status}`。status accepted/declined/cancelled/revoked/stale，只有接收方可执行。stale 表示授权发生变化、请求已过期或旧授权撤销，需重新发起并明确同意，不自动重试确认。 |
| `easy_v2_mutual_cancel` | `p_request` (uuid) | `{owner_id,request_id,status:'cancelled'}`，发起人撤回自己的 pending。 |
| `easy_v2_mutual_unlink` | `p_partner` (uuid) | `{owner_id,partner_id,revoked,cancelled}`，revoked 为删除授权数量（0–2），cancelled 为作废该对双方未决申请数。 |

发起限制：每身份20次/小时（错误查询也计入）、每天10个新申请、同一时间至多5条有效发出/收到请求；申请7天失效。速限数据不做账户身份或授权判断，供后续运营按需清理，不对客户端开放。没有公开查询其他账户能力；已有账号解析器的存在性枚举仍需独立评估。

## 数据库安全与并发

- 新 `easy_mutual_private` 不在暴露 schema 列表，私有表均开启 RLS，没有普通客户端表访问权限。六个公开函数仅为 SECURITY INVOKER 包装器，只授权 authenticated；内部 definer 操作固定空 search_path 并调用既有 `easy_private.caller_ready()`。未改变现有 easy_private schema 授权。
- 复用现有 V2 账号锁顺序，按两个 UUID 固定排序取账号行锁，互相申请、确认、解除及旧记录投递的锁相容。速限表不加账户 FK，避免互相首次申请时因不同调用者顺序获取 KEY SHARE 锁后再升级造成死锁。与账户表有关的互相申请行 FKs 在取得账号锁后才写。
- 每个 pending 记录发起时两方向授权位图、相关审计版本；确认时重新验证。旧授权删除、旧邀请确认、账户停用/恢复、申请过期时拒绝利用旧 consent 重建关系。已接受状态的重复响应只返回当前状态，绝不再次 INSERT。
- 现有 audit 记录真实接受者 actor、实际被接受发起者 target 及实际解除动作；新请求表保留请求人/接受人明确同意来源。不会冒充另一账号、不会记录假接受。
- 通用码拒绝表开启 RLS，完全私有，随原通用码删除/轮换自动级联清理；无需猜测 TTL 或发码时间。新解除只接受 READ COMMITTED（或等价 READ UNCOMMITTED）；原 token 行无值变更的物理更新防止旧快照通过，即使旧接受调用使用 REPEATABLE READ。其他 V2 API 与历史数据不改。未应用任何生产 SQL、账号授权、旧数据或 Auth 设置；仅此候选明确增加旧 accept 的精确拒绝检查。

## 两个原有账号的初始化

已经由既有 legacy_profile_claims 核对的两个不同账号可以定向提供「互相帮记」申请入口；这个 metadata 只说明稳定身份归属，并非授权本身。禁止根据用户显示姓名自动配对，也禁止因为曾经共同使用旧共享空间推断两位都同意。若两位实际上互相同意，把他们两个稳定账号通过新流程完成**一次申请、一方明确接受**就会得到双向持续授权。普通成员账号不是管理员权限，不可通过前端直接 self-grant 或代表另一账号给自己授权。第三方现有关系全部不改。

## 本地验收与上线

```sh
npm --prefix tests/mutual-buddy-db ci
npm --prefix tests/mutual-buddy-db test
# 可选独立本机 PostgreSQL 多连接竞态验收（根目录依赖已固定）
npm --prefix tests/mutual-buddy-db ci
node tests/mutual-buddy-db/concurrency.mjs
```

测试运行固定版 PGlite（本机 PostgreSQL WASM），复用仓库真实既有账户授权隔离演练 fixture，并应用已有 staged 的 partner link/records SQL。测试使用纯合成身份、会话及训练记录，不连接真实服务。验证 pending 默认拒绝、会话/角色、接收人确认、双向原子授权、一方向升级、陌生 UUID、旧撤销后的失效、拒绝/撤回、解除双方及旧待决链接、幂等、速限、第三方授权和旧函数定义不变。补充迁移验证旧通用码不能回填双方关系、无关第三人仍可接受、新鲜通用码明确新同意、受保护表权限和其他旧函数不变。另外使用仓库既有固定版 embedded-postgres 在本机真实 PostgreSQL 19、三个独立连接验证七个场景：双向同时申请、接受并发解除、解除先锁住时在途投递拒绝、先成功投递记录保留、旧码在途接受并发解除拒绝、旧 REPEATABLE READ 快照无法越过拒绝记录、旧快照解除 fail-closed。未验证真实托管 JWT、PostgREST 和真实设备现场。

上线前需经授权在隔离 PostgreSQL/托管预演环境配置：依次应用基础 `easy_v2_mutual_buddy.sql` 和 `easy_v2_mutual_legacy_fence.sql`，核实真实部署版本/函数签名、private schema 不暴露、API grant 和 advisors、真实双方 V2 登录及双向提交/撤销的多连接竞态、旧 UI 兼容与真正的双方一次性明确同意。补充迁移严格比对现有旧 accept 函数定义（忽略空白）、同一可信 owner 和 invite 表无额外用户触发器；不符则整体中止，由维护者重新核对，禁止为了通过而删除检查。两个脚本仅是候选，不是已执行迁移。一次性事务遇到已有对象冲突时整体中止，不可盲目重复执行。

官方参考：[Supabase 数据库函数权限](https://supabase.com/docs/guides/database/functions) · [RLS 安全](https://supabase.com/docs/guides/database/postgres/row-level-security) · [Data API](https://supabase.com/docs/guides/api/securing-your-api).
