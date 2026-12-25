# Lite-native 训练搭子投递候选（不部署）

**复用现存 V2 账号和授权。** 不启用匿名 Auth，不新建身份、邀请、关系表，不修改现存账号、关系、旧记录表、函数或授权。仅在已核实 `easy_private.accounts(user_id)`、`partner_grants(subject_id,recorder_id)`、`caller_ready()`、`can_record(uuid,uuid)` 真实契约及锁一致性后，另行经批准应用一次性追加 SQL。私有 schema 不得在 Data API 暴露。

旧 gym-map 训练动作/组的数据结构与 Lite 不同：避免有限的动作映射与单位猜测。新的私有 append-only 表 `easy_private.lite_partner_entries` 仅接收 Lite 本身的九个训练字段。旧 `easy_v2_partner_record_push/pull`、旧共享 room API 保持不变；两种历史不会自动转换或混用。

## RPC 与字段

- `easy_v2_lite_partner_submit(p_owner uuid,p_client_id text,p_set jsonb)` → `{owner_id,entry_id,duplicate}`，由现有 V2 账号会话和实际单向代记授权决定，不能给自己/陌生人投递。同一拥有者、代记账号、客户端ID只能绑定一个完全相同的 JSONB 负载；内容差异拒绝，不覆盖。不相同的帮记人可使用相同本地客户端ID，互不冲突。
- `easy_v2_lite_partner_pull(p_after text default '0',p_limit integer default 100)` → `{owner_id,records:[{cursor,entry_id,created_by,received_at,payload}],server_cursor}`。只能由本人经过认证取回自己的收件；helper 不可取主人历史，RPC 没有 owner 参数。游标为 [0, 9223372036854775807] 的规范十进制字符串，limit 1–200；无数据仍回显当前游标。entry_id 是 `lite-partner:` + UUID；收到时间（以及 payload.createdAt / updatedAt）为相同的 UTC 毫秒 ISO 时间。payload 含九个训练字段与服务器生成的 id/createdAt/updatedAt，绝不接收或返回本地 profileId。

九个字段都必须存在，拒绝任何额外、归属、健康、同步或编辑字段。day 必须有效公历日期（0001–9999 年 YYYY-MM-DD），movementId 非空字符串≤160字，movementName/equipmentId 字符串≤100字，可为空且不是旧版数字 ID。mode 只支持 total, plates, dumbbell, assisted, bar, body。weight 为 null 或有限非负 JS double 范围，reps 为 null 或非负 JS 安全整数，两者至少一种不为空，bar/body 的 weight 必须 null。perSide 布尔值；note 字符串≤1000字符、只允许 CR/LF/tab 作为控制字符；其余文本不允许控制字符。p_set JSONB 数据量≤8192 字节，客户端ID非空≤128字符且不含控制字符；服务器原样保存九个字段。秒/米/每侧逻辑依据 Lite 原生动作/设置，不由服务器猜单位。每个方向过去 24h ≤500 个新组，精确重复不增额度。

正常投递持有按 user_id 固定顺序排列的已有 V2 两个 account 行锁，锁前后复查 caller_ready/can_record；该锁必须和实际授权撤销/解绑/停用函数相容，同时保证同一主人所有 seq 分配与提交顺序一致。停止授权后不能新投递（包括被撤销后重复提交）；已经提交的历史收件保留。所有新增表/序列不给普通角色直接读写；仅 public 两个有身份/权限检查的 SECURITY DEFINER RPC 给 authenticated 执行，空 search_path，内部验证函数无客户端执行权。**不放宽 easy_private schema 的现有 USAGE 权限**。

## 验收与现有账户

以服务端验证的 V2 UID 对应 Lite 恰好一个本机接收档案，首次需要本人明确确认。不能从昵称自动确认归属或授权；双向授权须由两个账户持有人分别明确同意。停止/切换账号或丢失绑定时完全阻止收发；本机无法识别动作/器械、缺失档案、墓碑、保存失败时安全保留待处理原件，不推进未确认记录的游标。绝不自动把记录/身体健康数据转发给旧共享口令房间。

隔离 PGlite SQL 测试（不引入应用运行依赖）：

```sh
npm --prefix tests/lite-v2-db ci
npm --prefix tests/lite-v2-db test
```

此测试构造与现有 V2 账号/grant/RPC 接口一致的最小合成 SQL 夹具，模拟 auth.uid/session；并非真实生产签发 JWT、PostgREST 或多会话并发。必须在获准的隔离环境验证既有真实账号登录、RPC、RLS、安全审查、并发和安卓后才启用正式前端。真实账户/生产数据不参与测试。若回滚仅发布前向功能关闭并冻结新投递，保留旧和新收件；禁止未经备份/审批 DROP 数据表。

参考：gym-map source f9621b02de94 的 `scripts/sql/easy_v2_partner_records.sql`、`scripts/sql/easy_v2_partner_link.sql` 及原账号 foundation（旧 main 的 `tests/isolated/sql/account-foundation.sql`），最终以实际部署签名、安全审计和批准的测试为准。
