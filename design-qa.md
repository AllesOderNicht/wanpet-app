# 登录与注册纸卡 · 2026-12-01

验收范围为丸宠原生 App 的两个账号入口。左图为用户选定的登录或注册面，右图为同一状态的模拟器截图。对照图按相同宽度等比缩放，保留设备系统栏和真实屏幕高度。

- [iPhone 16e 与定稿对照](docs/previews/auth-cards/ios.jpg)，iOS 26.2，390 × 844 点，截图为 1170 × 2532 像素。
- [Android 与定稿对照](docs/previews/auth-cards/android.jpg)，API 36.1，截图为 1080 × 2400 像素。
- [美术来源和切片清单](apps/mobile/src/assets/auth/source.json)记录了双屏定稿的 SHA-256、两个 602 × 1228 画板的裁切位置及每个资源的校验值。

默认字号下，对照小熊猫、纸边、标题、表单横线、笔刷按钮和切面入口。iPhone 截图等比缩至画板宽度并对齐纸卡后，五组元素各自的纵向偏差均在 1 个原稿像素以内。系统安全区决定整张纸卡的纵向留白。SVG 笔刷和图层边缘经过原生抗锯齿与缩放，未达到逐像素一致。

首轮 iOS 截图顶部出现 React Native 调试横幅。待横幅消失后重新采集两面，最终对照采用未修图的应用截图。大字号布局改用可伸展的纸卡中段，完整保留小熊猫和下边缘，短屏翻面后回到页首。

iOS 使用独立本地服务和临时 PostgreSQL 数据库完成注册，再使用同一账号登录，两次都进入「迎接我的幼宠」。默认字号输入密码后，登录按钮底部位于屏幕第 489 点，键盘从第 509 点开始。辅助功能大字号下也实际点按了键盘上方的「创建账号」。Android 实测了双向翻面、邮箱保留、密码清空及软键盘的输入焦点顺序。

**本轮视觉验收 final result: passed。** 验收设备为模拟器。物理设备与线上环境未参与本轮验证。

# Washi v2 原生 UI 验收 · 2026-11-01

本轮目标：在现有 React Native + Godot App 中还原已批准的 28 张页面与交互稿，保留室内主页和原有入口，使用最新 Washi v2 色彩、纸面、水彩素材与 Doodle 图标参考。

**当前结论：本地原生 UI 与本节列明的交互验收通过；最终比较未发现遗留 P0/P1/P2。** 本轮的状态只由本节记录；文末 2026-10-18 的 passed 是历史首页验收。

## 证据与比较方法

- 视觉源：用户确认的 `washi-v2-pages-20261101` 28 张原稿；逐页链接见 `.impeccable/review/washi-v2/INDEX.md`。
- 实现：独立 QA App `com.wanpetmobile.chatui.qa`，iPhone 16e / iOS 26.2，原生截屏 1170×2532，逻辑视口 390×844 / 3x。源稿宽度约853，按宽390等比归一化，不拉伸。真实系统安全区与源稿绘制状态栏略有不同。
- `.impeccable/review/washi-v2/comparisons/` 将 source/native 放在同一张比较图；manifest 记录源尺寸、缩放、原图哈希和捕获时间。原始截图保留。
- 使用隔离本地数据库和合成 agent/生图/语音服务。昵称、库存、天气、时间、消息与收藏来自该账号真实响应，未在视图伪造稿中示例值。原生输入、滚动、按钮和图片查看均由 RN 控件处理。

## 发现、修正与复测

| 级别 | 页面 | 修正 | 复测证据 |
| --- | --- | --- | --- |
| P1 | 09/10 | 高分辨率布包原图撑破布局；为图片设置显式宽高，保持物品和计数可见。 | 09/10 PNG 与 AX；实际选择、出发已跑通。 |
| P1 | 12 | 风景图按原始图片高度布局，隐藏正文与归来时间；限定明信片比例，并收紧旅行路线与正文间距。 | 最新12截图包含倒计时和两项底部操作。 |
| P1 | 15/17 | 生成明信片替换相册内容后无法进入详情；补 theme 选择，按 theme 合并，详情展示最新一张及真实累计数量。 | 实际点击相册进入17；新增组件回归测试。 |
| P1 | 11/13 | 空态曾以小图标替代水彩主体；补原创透明背包和信封插画，并恢复居中的内容比例。 | 最新11/13 PNG。 |
| P2 | 06 | 纵向空白累积，聊天按钮被固定底部裁切；仅压缩状态页头部、段落间距和标题额外留白，主要操作维持44pt。 | 最新06 PNG / AX：聊天按钮全框及返回均完整可见。 |
| P2 | 05/07/08 | 返回箭头与副标题基线、资料标题位置有偏差；调整 compact 返回对齐，资料标题和副标题居中，姓名改为透明蓝洗色。 | 最新05/07/08 PNG。 |
| P2 | 23/26/27 | 菜单偏宽偏低，记忆标题与首项间距过大；收窄菜单并补尖角、分隔线，压缩记忆页空白。 | 最新23/26/27 PNG 与 AX。 |
| P2 | 功能页边缘 | 半透明材质外露底层房间；为功能页安全区补实色纸面底，再叠纸纹。 | 最终01/02/18/19/20/21 PNG。 |
| P2 | 16 | 页签出现大面积矩形选中底、空态偏上；改为下划线，并调整空态内容居中。 | 最新16 PNG。 |

最终复核记录：28 张 source/native 比较板已更新；15 的首张全宽与后续双列、17 单层卡片、28 默认紧凑输入均已确认。15/17 的开发 LogBox 遮挡已通过关闭提示重拍清除；未改图片来掩盖遮挡。11/13 插画的光学边界与原稿略有差异，列为 P3，不影响主体、文案与点击区域。

## 五项视觉核对

1. **字体与排版**：中文使用已打包、具备完整中文覆盖的 LXGWWenKai；Doodle 的 Schoolbell 作为手写气质参考。标题、正文、输入与小字分层，原生文字仍可选择、朗读和缩放。生成稿中的字形不是可提取字体，未将其整屏烘焙。
2. **间距与布局**：核对页头、返回、物品卡、固定底部、室内导航与键盘避让。默认字号下关键操作与说明保持可读；较长服务端内容和辅助字体仍通过滚动容纳。06/12的首屏裁切经两轮收紧后补图。
3. **颜色与材质**：象牙纸色、可可墨色、鼠尾草主操作、淡桃和淡蓝辅色保持统一；选中、禁用、忙碌与错误有原生状态表达。关闭了旧玻璃材质的反光表现。
4. **图像与图标**：室内背景保留家具和宠物的独立层与交互坐标；11张 UI 素材为原创生成并保留来源/提示词/alpha/SHA。图标使用官方 Doodle 静态几何，许可随资源保留。明信片封面按卡片比例裁切，查看原图保留完整内容。
5. **文案与内容**：固定按钮/导航按已批准内容落地；昵称、记录数量、时间、天气、图像与宠物姿态随服务端状态变化。健康协议尚未提供，显示“还没记录”，不以口渴或假数值替代。

重点区域包括：行囊边界与选择计数、状态页末项按钮、旅行倒计时、聊天输入框上缘宠物与按钮、菜单锚点、资料洗色边缘、明信片比例及页签/底部安全区。

## 交互与验证边界

- 已操作：fixture 登录/退出恢复、登录/注册切换、密码页返回、状态/资料/日志、行囊选择/出发/归来/领取、相册页签/详情、聊天附件与更多菜单、记忆返回、中文两行绘图草稿、真实模拟器录音及取消、成图定位。未提交改密码、删除记忆或删除对话。
- 25录音 AX 记录“取消录音、2s、完成录音、正在录音”，取消后恢复“语音输入”。绘图输入与录音保留草稿；默认成图另以空草稿紧凑输入补拍。
- 已实现按钮100/140ms轻反馈、菜单180ms、气泡淡入及减少动态路径；原生截图不作为连续动画或实体机触感通过的替代证据。
- 自动验证：移动端10套81项组件测试、类型检查、双端JS打包、iOS和Android原生调试构建、Godot桥接/生活/场景校验通过。原生构建和JS打包是不同证据。
- 资源校验：runtime116项存在、Washi11张SHA、Godot38项SHA通过；Doodle来源/许可和54份SVG/PNG哈希记录保留。新文件尚未Git暂存，依赖tracked检查的完整资源门禁未判通过。
- 实体机、Android视觉/触摸、真实天气定位、付费生成模型与生产服务未在本轮验收；健康协议接入属于后端未完成项。

final result: passed (本地原生UI与覆盖交互；数据/实体机边界见上文)

---

以下保留2026-10-18历史记录，与本轮结论分开。

# 正式首页接入验收 · 2026-10-18

Scope: selected engawa home with the user-requested 24-frame sprite, native routes and local backend integration. This does not certify award-level design, pixel-identical character redraws or a finished redesign of the older walking rooms.

Source visual truth: design/2026-10-18-ui-study/01-engawa.png, 853×1844; animated character asset: assets/godot/engawa/cat-idle-24.png, 1536×1024, 24 frames.

Native Godot rendering, no browser chrome. Main comparison at390×844; source art is proportionally scaled without stretching. The24-frame character is a separately redrawn asset and is not subject to the obsolete pixel-error claim from the earlier shader version.

## Findings and fixes

- P1: selected home was previously isolated from production. Fixed by mounting EngawaHome in main.gd; bag, collection, courtyard, activity, trip and settings routes now work.
- P1: focused menu text became white on pale paper. Fixed theme focus/hover/pressed colors; rerendered menu.png and repeated pointer checks.
- P2: away status covered illustration with a flat rectangle. Fixed using an edited watercolor subtitle region plus native calligraphic text. Verified away.png; cat is absent.
- P2: small-screen menu target shrank below44 points. Fixed minimum logical hit area without resizing art. Small-screen assertion and screenshot passed.

## Fidelity surfaces

- Typography: source home lettering retained; native menu and content use readable dark text. Secondary headings use Songti with named fallbacks. Other platforms' fallback appearance is not yet verified.
- Spacing/layout: source home composition retained without old page chrome. Secondary content scrolls; fixed navigation remains visible. Original image and home screenshot reviewed at matching proportions.
- Colors: source home unretinted; native paper, green ink and warm terracotta controls. Menu focus now readable.
- Image quality: 24-frame transparent cat, no deformation shader. Checked full source sheet and in-engine rest/raised-tail poses. Original artwork textures are not reproduced pixel-for-pixel by generated animation. Reused bento/bottle and postcard images retain provenance.
- Copy/content: existing test-travel semantics and backend authority are preserved; no fake currency or reward data added. Away caption agrees with server state.

Focused regions inspected: cat and paws, menu focus text, away subtitle, bottom home entrances. Main screen and bag/collection inspected in full; small-home composition inspected separately.

## Interaction evidence

75 Godot regression checks passed. 34 real local-backend graphical acceptance checks passed, including authenticated storage, departure, arrival, claim, duplicate claim and relogin.16 viewport-pointer checks passed, including real UI event targeting of home entrances/menu/return, offline recovery visibility, server-state display and small-screen hit area. Native import/export logs contain no script/shader errors. macOS debug package built.

## Follow-up scope

The existing room scenery remains unchanged. Walking now uses24frames per direction; direction hysteresis, stride-phase continuity and actual-speed playback are retained. Offset-room navigation was corrected and passed17 graphical movement checks plus80 regressions. See design/2026-10-18-ui-study/walk24/README.md. Life actions now also use 24 frames: eat12fps, pet10fps and sleep8fps. Native playback/interaction passed14 checks; latest regression passed80 checks and viewport-pointer flow passed17 checks including outside-menu dismissal. See design/2026-10-18-ui-study/life24/README.md. iOS, notarization, publication and cross-platform type/accessibility verification remain outside this local integration acceptance. No claim that the full long-running design objective is complete.

No unresolved P0/P1/P2 issues in this home-integration gate after the above fixes.

final result: passed


Secondary-page follow-up: compact return header, readable muted/primary text, semantic bag selection and postcard presentation. 25 actual viewport-pointer checks passed at 390×844 and 320×568 logical sizes. See design/2026-10-18-ui-study/SECONDARY.md for contrast measurements and screenshots.
