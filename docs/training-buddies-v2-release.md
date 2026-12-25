# 训练搭子：候选发布与验收（未上线）

## 本轮产品决定

- 正式 Lite 线上底座为 1.0.48（main `e7162ae9cf9365d2b54053c3fb555e5d1faf53a0`，公网 OTA `e8229813bae0ddb1`，11/11 SHA256 资源核对通过）。不更改旧 Android 包名、原训练档案或原签名要求。
- 用户没有真正长期使用早期 Easy Pro 的搭子功能，故仅复用既有 V2 正式账号、身份声明、服务器已有的双方向授权表；不复用其旧版交互或需要把 Lite 动作转换为旧 openGym 动作的记录格式。无需创建匿名身份或扫码/口令/邮箱分享。新界面从训练页右上角训练人选择器进入，添加数字账号、确认一次、帮记、关闭。
- 旧账户关系可能与本机档案不同；只认可已核验的稳定账户身份及真实授权。不得按姓名持续自动授权或解除别人的既有关系。初次配对必须由两位账户持有人分别明确同意；可在安全上线后提供专门配对建议。

## 代码分层

1. `src/core/accountPartnerV2.js`：旧正式数字账号登录、认证期间的 durable lease、验证每一次请求的身份与响应 owner；开发开关关闭时不发请求。
2. `src/core/accountScope.js`：单个正式账户的本机训练库，账号切换冻结旧作用域；禁止任何旧同步房间激活，保留原本的匿名/旧共享训练库；只按服务器已证实的历史档案 ID 经一次明确核对复制自己的数据。未匹配的旧记录原件保留，不自动认领、覆盖、上传。账户备份同一属主且只填补缺失数据；恢复前持久暂停同步。
3. `scripts/sql/easy_v2_mutual_buddy.sql`：新双向邀请/确认/解除 API；现存单向授权不擅自升级。一次确认后两方向授权原子生效；陌生账号默认无授权、无公开账号列表。
4. `supabase/easy_v2_lite_partner.sql`：复用 V2 正式身份及双向授权，独立 Lite 原生投递和 owner-only 收件箱。全部九个 Lite 训练字段无损，不让搭子读取训练历史、身体数据、健康数据或任意修改历史。旧完整版不会自动收到 Lite 原生记录；迁移旧完整版是独立人工审核操作。
5. `src/core/partnerNativeCodec.js` / `formalPartnerTransport.js`：85 个预置动作和原生计量口径往返核对，未知/冲突数据留存原件；断网或未确认回执先保存原 ID，绝不自动重发已撤销授权。收件保存 + 核对后才推进十进制字符串游标，尊重本机删除标记和已编辑组。
6. 训练人选择器与代记页面复用 Lite 的视觉组件；普通本机模式仍保留 1.0.48 的流程。正式账号模式禁止旧房间、跨账户档案和普通导入覆盖。测试/实验功能通过 `VITE_EASY_ACCOUNT_PARTNER_V2=true` 构建，两个正式构建工作流显式固定 false。

## 试验与上线闸门

| 阶段 | 必须验证 |
|---|---|
| 1 · 稳定底座 | 线上真实 manifest 和所有 SHA-256，无覆盖安装签名差异。 |
| 2 · SQL 合同 | 正式 schema 签名、RLS/GRANT、private schema 不暴露、SECURITY DEFINER 验证实际账户与 active；生产 SQL 尚未执行。 |
| 3 · 账户与同意 | 两个真实隔离账号登录并与确切本机档案归属核对；两位账户持有人分别同意一次，不能仅因姓名、旧公开房间或管理员猜测授权。 |
| 4 · 权限竞态 | A/B/C 同名、拒绝、撤回、过期、关闭、重复回执，真实 PostgreSQL 多连接锁等待、撤销/投递与顺序游标。 |
| 5 · 记录体验 | 85 动作、6 计重方式、计时/距离、低网速/回执丢失、刷新、原件保全、浅深色、320/375/430px。 |
| 6 · 账号隔离 | 单账号历史与设备设置、待确认与收件分库；旧共享资料不会自动上传，退出、换号、恢复失败不展示错误账户。 |
| 7 · 真实后端 | 在授权的隔离完整 Supabase 环境用真正 Auth JWT、PostgREST、真实双会话验证新 RPC。PGlite/本地 PostgreSQL/假 REST 不等同于真实 hosted Auth。 |
| 8 · 旧共享退出 | 对现有待迁移账号的 Lite 记录逐项确认归属、对账并备份；使用旧版本仍可通过原共享接口访问原旧空间，必须在安全迁移完成并确认所有旧客户端之后才退役原共享入口，否则不能宣称旧历史全私有。不得擅自切断旧设备或删除数据。 |
| 9 · 真机 | 同包同签 >1.0.48 进行独立设备覆盖安装、弱网、恢复、前后台、OTA 回退、两个实际账号双向帮记；不允许卸载用户现有应用试验。 |
| 10 · 上线与回滚 | 前述闸门和用户确认通过之后才开启工作流旗标并发布递增正式版本。失败则前向发布关闭入口，不删除数据、待确认记录、账户或已提交历史。 |

## 本地可重复命令

```sh
npm ci
npm test
npm --prefix tests/mutual-buddy-db ci
npm --prefix tests/mutual-buddy-db test
npm --prefix tests/mutual-buddy-db run test:concurrency
node tests/mutual-buddy-db/lite-native-concurrency.mjs
npm --prefix tests/lite-v2-db ci
npm --prefix tests/lite-v2-db test
VITE_EASY_ACCOUNT_PARTNER_V2=true npm run build
CHROMIUM_PATH=/path/to/chromium python tests/ux-formal-buddies-flow.py
npm run build
CHROME_BIN=/path/to/chromium node scripts/smoke-dist.mjs dist
```

真实 PostgreSQL 使用纯合成身份、localhost；浏览器测试网络全部拦截，无生产登录、注册、训练资料上传或权限修改。正式功能仍关闭，现有 1.0.48 保持可用。当前缺的是真实 Supabase Auth/PostgREST 隔离和 Android 实机验收、双方同意及安全迁移。不能把候选或局部 mock 成功写成正式上线。
