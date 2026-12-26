# Easy Pro Lite 产品级 UI 精修（隔离候选）
基线：candidate/account-1.0.57 9aaf224136350487a971ac739be42986b7bb3076，线上 main f44e384c6830f571dc1442bede3a13b1f3c048fc (1.0.56)。不发布，不改生产数据。
## Intent
界面跟随用户已做的选择，记录真实、反馈明确、下一步直接。延续暖白/黄/小人、地图｜训练｜数据，旧双人切换、原记录、设备地图和管理手势。
## Approach
不直接套样稿、不重写组件架构。以 1.0.57 的功能为基础，修改共享令牌及各页面语义和局部布局；统计只改变通用档案展示投影，原始记录和旧档案口径不变，待补原记录可编辑。
## Design
CSS 像素（默认根字号 16）：显示数字 32，页标题28/34，卡标题17/24，动作名16/22，正文15/22，辅助13/20，角标12/18。字号令牌使用 rem 保持可缩放；系统字体，不引新字体。紧距4、图文8、小组12、页边及卡16、模块24、章节32；欢迎页边距24（窄屏20）；旧双人几何保留。卡16、按钮12（大14）、弹层20；主要触控44–48，记组按钮可见36/实际48。文字深色/浅色表面对比度≥4.5:1（常规表面，不含禁用）；暖白和黄色不换。保持既有动画/减弱动画设置，不新增装饰或过渡。
## Safety
新账号持有原用户名、登录、恢复和自动云同步。记录的 ID、日期、所属人、动作、原始值等不写回、不迁移；现有权限/端点既不变更也不接生产数据。候选仅在 synthetic fixtures 验证；密码重置隔离实测仍待 native approval。无正式签名 APK 真机升级证明。
## References
用户上传 17 页 2026-12-27 设计体检：已读取全文；原图/ZIP materialization HTTP 401，另待用户提供，不能声称已经逐图/源码核对。参考 Apple HIG Typography/Accessibility/Layout 及 WCAG 2.2 1.4.3： https://developer.apple.com/design/human-interface-guidelines/typography ; https://developer.apple.com/design/human-interface-guidelines/accessibility ; https://developer.apple.com/design/human-interface-guidelines/layout ; https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum

2026-12-27 02:19 用户最新决定：报告第 06 项（数据与进步）不调整。保持原“近期进步”空状态小人大小和原短文案，不加下一步说明；第 13–14 项有效/待补统计及补录、历史编辑仍实施。以用户最新意图为准。
