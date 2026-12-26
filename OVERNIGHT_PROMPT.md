# Easy Pro — 夜间强模型接力长提示词（阶段 1 收尾 + 阶段 2 + 阶段 3 闭环）

> [!WARNING]
> **历史档案 / 已被取代（仅供回溯，不是现行开发指令）。** 这份早期提示词保留当时的设计和验收记录，其中默认档案、导航、旧云同步、功能边界及发布步骤已过时。请以根目录 [README.md](README.md) 的现行产品规则及当前源码为准；不要执行下文的旧指令、恢复已删除功能或据此宣称发布验收完成。

> 你现在接手的是全新项目 `C:\Users\Administrator\Projects\easy-pro-new`（Git `main` 分支）。
> 前一棒已完成脚手架、`src/data/`、`src/core/` 全部 9 个核心模块与 `tests/` 下 7 个测试文件（71 项测试全绿）。
> **请务必先读 `SPEC_AND_PROMPT.md` 和 `src/core/*.js` 的现有接口，直接复用已经测通的 `core/` 与 `data/`，不要推翻重来。**

---

## 核心铁律（违背任何一条算失败）
1. **严格白名单**：严禁写小米同步、饮食/饮水/营养、组间休息倒计时、CSV 导出、热身/正式组区分、手表适配、恢复打分、年度回顾、多语言、以及复杂 `sw.js` Service Worker 看门狗。
2. **严禁破坏或泄露**：`ref-assets/training-schema1-2026-12-14.json` 只允许在测试中读取，**绝对不允许打包进 `dist/` 或提交到 Git**；`supabase` 新脚本**绝对不能修改或删除原有的 `public.gym_items` 和 `easy_private.*` 旧表**。
3. **代码克制**：React + Vite，零重型 UI 框架；文件保持清晰精简。
4. **手机端 5 条交互底线**：地图手势与页面滚动隔离；弹起键盘不遮挡保存按钮；系统返回键先关当前弹层/抽屉；每次保存即时 `localStorage` 落盘校验；绝不编造数据。

---

## 阶段一收尾：完成状态层与全部 UI 页面（步骤 4–9）

请复用 `src/core/`（`schema.js`、`store.js`、`movements.js`、`setReference.js`、`growth.js`、`stats.js`、`plans.js`、`equipment.js`、`date.js`）实现以下模块：

1. **状态与 Hooks**
   - `src/state/StoreContext.jsx`：启动时调用 `loadDevice` + `loadDocument`（首次无数据时调用 `newDeviceDocument()`，保证朋友安装打开只有干净的「我」）；每次操作通过 `saveDocument` 同步落盘并做回读校验；启动时调用 `snapshotDocument`；展示损坏回退提示条（若有）。
   - `src/hooks/useLayerStack.js`：打开设置抽屉、记组面板、替换器械弹窗、其它运动弹窗、身体录入弹窗、器械详情时写入 `history.pushState`，监听 `popstate` 逐层关闭最上层。
   - `src/hooks/useKeyboardInset.js`：监听 `window.visualViewport` 变化，手机弹出软键盘时动态调整底部弹层位置/内边距，保证「保存」按钮始终可见且不被遮挡。

2. **全局壳与 3 个主页面 + 设置抽屉**
   - `src/components/Chrome.jsx`：顶部展示当前训练人头像/名字（一键快速切人，若有多人如 `何`/`玉` 一点即切）+ 同步状态小标识 + 右上角「设置」按钮；底部固定 3 个主 Tab：**`训练`**、**`地图`**、**`数据`**。
   - `src/pages/TrainingPage.jsx`（顶部切换 **`今日`** / **`每周`**）：
     - `TodayView.jsx`：
       - 列出当前人今日周计划动作及已完成组数（通过 `plans.js` 的 `dayPlan`）；支持「自由加练」选任意动作开记。
       - **📍 定位小图标**：每个计划动作旁配明显 📍 按钮，调用 `resolveEquipmentForMove` 定位后立即切到「地图」页、选中并居中高亮该器械、展开详情卡片。
       - **器材被占一键替换**：在动作卡片或记组面板提供「换器械」按钮，打开 `ReplaceSheet.jsx` 展示 `alternatives()` 返回的候选列表（同动作 > 同部位 > 同肌群，带编码与该人上次重量），选中后切换当前记组器械（可选记住今日替换偏好 `device.subs`）。
       - 底部保留 **「记其它运动」**入口（打开 `SportSheet.jsx`，支持 8 种预设与自定义名称、时长、备注），并展示当天已记的其它运动列表（可改可删）。
     - `SetSheet.jsx`（记组与修改）：
       - **不区分热身组和正式组**，全部一视同仁。
       - 严格调用 `setReference`：界面明示并自动预填**上次第 N 组**（`aligned`）的重量与次数（如：`上次第 1 组：40 kg × 12 次` 或 `上次共 3 组，沿用第 3 组`），输入时实时显示 `compareToAligned` 差值（`+2.5 kg` / `+2 次`）。
       - 若当前选定器械下无历史但 `unmarked` 存在，展示一行只读提示「未标器械旧记录参考：…」。
       - 支持 6 种计重方式切换（`total`/`plates`/`dumbbell`/`assisted`/`bar`/`body`）、计时、每侧、备注、日期切换（补录），以及修改/删除当天或历史某一组。
     - `WeekPlanView.jsx`：
       - 支持**多套周计划方案管理与随意切换**：顶部下拉或弹窗可一键切换当前生效方案、从内置模板（`he`/`yu`/`balanced`/`blank`/`confirmedJointWeek`）新建方案、重命名或删除方案。
       - 周一至周日支持点击某天直接编辑标题、设为自由日、增删改动作与目标组数，保存后立即同步到「今日训练」。
   - `src/pages/MapPage.jsx`：
     - 手机默认**竖屏示意模式**（`390×592` `portraitMap.js`），顶部提供一键切换 **真实平面图模式**（内联 `src/assets/floorplan.svg`）。
     - 地图视口 `touch-action: none` 自管单指平移 + 双指缩放（带放大/缩小/复位按钮），绝不与外层页面滚动冲突。
     - 支持按部位筛选（`equipmentCategories`）与关键字搜索（名称/编码/肌群）；点击器械弹出详情卡（显示编码、位置、动作要点、该人上次记录），提供「开始记组」（若该器械支持多个动作如综合架，先让用户点选具体动作）和「设为当前替换器械」。
   - `src/pages/DataPage.jsx`：
     - **坚持度总览**：直接调用 `weekStats` 和 `totalStats`，醒目展示 **本周训练天数 / 组数**、**累计训练周数 / 天数 / 组数**。
     - **近期进步**：调用 `growthSummary` 展示近 30 天同条件进步清单；点击任意动作弹窗展示 `LineChart.jsx` 原生 SVG 折线图（调用 `movementSeries`，包含未标器械历史点并标明「未标器械」）。
     - **训练历史**：调用 `historyDays` 按日期倒序展开每天的器械组与其它运动，支持点击修改或删除。
     - **身体指标（手动）**：表单（日期 + 体重 kg + 体脂率 % + 骨骼肌量 kg + 胸围 cm + 腰围 cm + 臀围 cm）+ 切换指标的原生 SVG 趋势折线图 + 历史记录列表（可删改）。
   - `src/pages/SettingsDrawer.jsx`：
     - 档案管理（新增、重命名、删除含二次确认并提示将清除的组数、设置「本机默认进入人」）。
     - **JSON 导入导出**：导入前用 `summarize` 预览档案数和组数，提供「先导出当前备份」按钮，二次确认替换本机数据（调用 `importBackup`）；导出生成 `easy-pro-backup-YYYY-MM-DD.json`。
     - **云备份配置入口**（见阶段二）。
     - 浅色 / 深色 / 跟随系统主题切换、当前版本号。
   - `src/styles.css`：干净克制的移动端设计（360px–430px 竖屏无横向溢出、44px+ 按钮热区、浅/深双主题）。

---

## 阶段二：极简按条增量云备份（写全代码 + 独立 SQL + 单测）

1. **云端数据库 SQL（只写文件，不操作生产库）**：
   - 新建 `supabase/easy_lite_sync.sql`，设计一张完全独立的新表（如 `public.easy_lite_items`）及两个极简 RPC（`easy_lite_pull`、`easy_lite_push`），**绝不动旧表 `public.gym_items` 和 `easy_private.*`**。
   - 房间隔离：通过客户端用户自设口令的 SHA-256 哈希作为 `room_key`（设置中不填口令 = 不联网、纯本机，朋友用绝不串台；你和阿玉填同一个私密口令后本地记住，打开软件即用）。
2. **前端同步模块 `src/core/cloudSync.js` + `tests/cloudSync.test.js`**：
   - **按条增量推送与拉取**（`profile`、`movement`、`set`、`sport`、`body`、`scheme` 以及 `_tombstones` 删除墓碑），**严禁写整份大文档客户端合并逻辑**。
   - **时间比较规则**：对于历史导入记录中 `updatedAt` 为旧版 UUID / 32 位哈希的不透明值，只要新写入的都是 ISO 时间戳，**任何 ISO 时间戳一律视为新于旧非 ISO 值**；同为 ISO 时时间新的胜出；旧值仅在两者完全相同时视为一致。
   - 写完 `tests/cloudSync.test.js` 验证：双设备同时记「何」与「玉」互不覆盖、墓碑删除同步生效、旧哈希不会被错误当作比 ISO 新。

---

## 阶段三：独立发布与极薄安卓 APK 自动升级准备

1. **GitHub Pages 自动部署**：新增 `.github/workflows/deploy-pages.yml`，推送到新仓库 `main` 后自动执行 `npm test` + `npm run build` 并部署 `dist/`。
2. **极薄安卓 APK 壳工程（无 `sw.js`）**：
   - 新增 `android-shell/`（Cordova `config.xml`、`MainActivity.java`、`README.md`），全新包名 `io.github.h1509426121pixel.easypro.lite`，应用名 `Easy Pro`，品牌图标只使用现有小人 IP：直接复制 `public/icons/app-icon.png` 为 `icon.png`，开屏继续使用 `public/icons/mascot-completed.png` 生成的安全边距插图。不要恢复旧品牌图标；训练导航的哑铃只是功能图标，保留。
   - 加载新仓库对应的 GitHub Pages 线上地址，实现前端推新后手机打开自动升级；**严禁添加 `sw.js` 多版本缓存看门狗**。
   - 新增 `.github/workflows/build-android.yml` 支持一键手动/发版打 APK。

---

## 强制自检闭环（全部跑通才能结束输出报告）

在结束任务前，你必须亲自执行以下全部检查，并修掉发现的任何问题：
1. 运行 `npm test`：所有单元测试（含原有的 71 项 + 你新增的 `cloudSync`、组件/状态测试）全部通过。
2. 运行 `npm run build`：构建成功，并检查 `dist/` 目录**绝不包含** `training-schema1-2026-12-14.json` 或任何个人训练记录字符串（如 `170` 条真实组内容）。
3. **真实无头浏览器端到端检查**（启动 `npx vite preview --port 4199 --host 127.0.0.1`，用 Playwright 或系统已有无头浏览器检查 `360×780` 与 `390×844` 竖屏页面）：
   - 确认零 console error / uncaught pageerror、零横向滚动溢出；
   - 验证首次打开是干净「我」档案；
   - 验证导入 `ref-assets/training-schema1-2026-12-14.json` 后，「何」显示 170 组、「玉」显示 165 组，且默认自动配有 `he` / `yu` 周计划；
   - 验证点击今日动作旁 📍 跳转地图并高亮、点击换器械弹出候选、打开记组显示第 N 组对齐上次第 N 组并成功保存、切周计划、记其它运动、记体重三围体脂骨骼肌、在数据页看到本周与累计周/天/组及进步。
4. 最后用简洁中文提交验收报告，列明：
   - 新增/修改文件清单
   - `npm test`、`npm run build` 与浏览器真实交互测试的实际输出结果
   - 阶段二 SQL 上线与阶段三新建 GitHub 仓库的 3 步操作指引（先不要把私人记录提交到 Git，也不擅自推送远程仓库）。
