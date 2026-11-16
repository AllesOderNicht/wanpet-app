# 原生模拟器预览与验收记录

2026-10-31。本目录记录[持续生活重构](../README.md)的 RN / Godot 手机表面；[表面简报](../../../.impeccable/surfaces/companion-life.md)保存方向与当前构建规则。这里的图片是实际原生截图，不是网页重绘或生成概念图。

## 采集条件

- iOS：iPhone 16e / iOS 26.2 Simulator，1170×2532；使用 Xcode 本地签名 Debug 包，完成合成账号登录与安全会话持久化检查。
- Android：独立 ARM64 Android 36.1 QA 模拟器，1080×2400；完整构建、安装和原生登录页启动通过。当前自动化不能连接该独立模拟器窗口，登录后流程未完成视觉验收；其他 ABI 未计为通过。
- 两端 QA bundle ID 为 `com.wanpetmobile.companion.qa`，保留原有安装。嵌入场景为 Godot 4.5.1；图片按冷启动采集，普通页面导航保持场景。
- 账号及生活叙事来自独立本地 PostgreSQL 的合成数据。“天气显示测试”是雨天 fixture，未获取真实天气或位置；系统定位请求被拒绝。
- 新表达使用交付包 `materials/expressions/calico-shy-tail-keypose.png`，经 mock 生图供应商走真实 PNG 处理、哈希绑定人工审阅、发布、私有缓存与显示链路。它是一张静态持续姿势，不证明正式生图质量或连续动画。

## 截图与证据矩阵

图片位于项目 `.impeccable/review/`。仓库 `.gitignore` 忽略该目录的 PNG 和视频；下列相对链接指向本地证据，克隆代码不会自动取得这些图片。

| 场景 | 实际截图 | 能证明的范围 |
| --- | --- | --- |
| 首页 / 内置看书 | [phone-ios-home.png](../../../.impeccable/review/phone-ios-home.png) | 中性天气图标、HH:mm 与 0–24 条；桌边接触、座椅承重及身体遮挡。 |
| 新静态表达 / 返回首页 | [phone-ios-dynamic-home.png](../../../.impeccable/review/phone-ios-dynamic-home.png) | 交付姿势在既有阁楼显示，合成雨天；也是日记底部点击后的首页，导航行为另有原生 AX 观察。 |
| 大字号首页 | [phone-ios-home-large-dark.png](../../../.impeccable/review/phone-ios-home-large-dark.png) | Accessibility Large 下完整单行 08:54、0–24 刻度及右侧间距。 |
| 初始城市授权 | [phone-ios-environment.png](../../../.impeccable/review/phone-ios-environment.png) | 尚未同步城市、数据说明及主动授权入口。 |
| 拒绝定位 | [phone-ios-location-denied.png](../../../.impeccable/review/phone-ios-location-denied.png) | 拒绝后的应用内提示与继续显示的时间；不证明授权成功后的地名解析。 |
| 大字号环境页 | [phone-ios-environment-large-dark.png](../../../.impeccable/review/phone-ios-environment-large-dark.png) | 正文位于滚动顶部，底部动作固定；深色系统设置下仍沿用浅纸主题。 |
| 只读画像 | [phone-ios-profile.png](../../../.impeccable/review/phone-ios-profile.png) | 名字、性格说明及“在聊天里认识它”入口，没有直接编辑表单。 |
| 重点记忆 | [phone-ios-memories.png](../../../.impeccable/review/phone-ios-memories.png) | 待核对旧记忆与对话保存事实分开标注；纠正 / 忘记入口填入聊天草稿。 |
| 日记 / 生成状态 | [phone-ios-journal.png](../../../.impeccable/review/phone-ios-journal.png) | 本地事件、静态表达“已加入动作库”状态和底部“回到小屋”。 |
| v3 状态页 | [phone-ios-status.png](../../../.impeccable/review/phone-ios-status.png) | 新日记入口保留；此图是首屏，旧历史空态的移除同时由源码条件及原生 AX 观察支持。 |
| Android 原生启动 | [phone-android-login.png](../../../.impeccable/review/phone-android-login.png) | 已安装 QA 包的登录页；仅启动证据。 |

大字号两张截图使用 Accessibility Large 与深色系统设定，采集后恢复浅色 / Large。深色设定不代表已实现独立深色主题。

## 三项修正与审阅结论

[初审](finish-review.md)的 disposition 为 **fix**；[修正输入与 AX 观察](../../../.impeccable/review/companion-verdict-input.md)和[定向复核](verdict-pass.md)关闭以下三项：

| 问题 | 最终结果与实现依据 |
| --- | --- |
| F1 大字号时钟拆行 | [EnvironmentBar](../../../apps/mobile/src/components/EnvironmentBar.tsx)以系统 `fontScale` 和屏宽适配宽度，时间列伸缩，HH:mm 保持单行并按需适配；保留系统缩放与完整无障碍读数。 |
| F2 “回到小屋”实际返回状态 | [AppShell](../../../apps/mobile/src/AppShell.tsx)给日记传入 `close={()=>open('home')}`；点击后 AX 与首页截图一致。 |
| F3 v3 状态仍显示旧历史空态 | [CatLifePage](../../../apps/mobile/src/screens/CatLifePage.tsx)仅在 `life?.version!==3` 渲染旧 memories；v3 保留新日记入口，AX 确认旧空提示消失。 |

最终 disposition 为 **ship，仅关闭 F1–F3**。复核未列出剩余问题或观察到的引入回归；它没有扩大为第二轮全界面审计。原生目标不运行 HTML/CSS detector。

## 验证与未覆盖范围

[verification.json](../verification.json)记录本轮结果：46 项移动 session 测试、60 项 Jest、最终移动类型检查、iOS / Android production JS bundle，以及两端上述原生构建通过；完整工程检查以该文件为准，本索引未重新运行这些检查。

Metro 热刷新在嵌入式 Godot 销毁阶段可能退出应用，本轮用冷启动完成 QA；该开发问题没有被宣称修复，也没有证据归因于历史基线。仅编译成功的未签名 iOS 包不计作登录验收。

未覆盖真实聊天 / JEV、真实天气、授权成功后的城市解析、付费生图或视频、物理 iPhone / Android、线上多实例负载或生产灰度。Android 登录后视觉仍待补验。本轮没有远程 SQL、提交、推送或部署；视频供应商、外观切换、独立新宠入口及动态背景道具未在本切片实现。
