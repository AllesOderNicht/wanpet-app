# Washi v2 原生 UI 实现与验收记录

日期：2026-11-01（Asia/Shanghai）。

**状态：本地实现、最终自动检查及 28 个批准编号的原生截图已完成；最终本地视觉和覆盖交互复核通过，边界见 design-qa.md。本文不是“28 页已全部 1:1 通过”的声明。** 当前逐页证据见 [原生截图索引](/Users/xiamujiadesanhuamao/Desktop/my_code/wanchong/wanpet-app/.impeccable/review/washi-v2/INDEX.md)；最终视觉结论由根目录 [design-qa.md](/Users/xiamujiadesanhuamao/Desktop/my_code/wanchong/wanpet-app/design-qa.md) 记录。

## 已确认范围

用户已批准 [28 张独立页面／交互状态稿](/Users/xiamujiadesanhuamao/.codex/visualizations/2026/10/31/01a1910e-ef20-7c81-a5c1-1cb68a4ed1e7/washi-v2-pages-20261101/GALLERY.md)，随后授权按图进行 1:1 原生还原，并要求视觉对齐、细节交互、轻动效和精致感；字体与图标参考 [Doodle](https://doodle.oreoui.com/)。视觉规则以用户上传的 `washi-storybook-v2.0.0.zip` 为准，未安装覆盖项目旧 Skill。

实现继续使用现有 React Native + Godot App、页面路由和 Session 行为。首页仅室内，保留左上环境时间、右侧设置／聊天／状态和“小屋／相册／行囊”三槽导航。功能页继续使用真实原生文字、输入、按钮、页签、滚动和状态数据，未把整屏设计图盖在可点击界面上。

本轮改动集中于 RN 公共视觉、页面排版、聊天组件与素材／室内场景引用；原有服务端与存档规则不作为这次视觉重构的新增成果。库存、旅行、领取、收藏及账号操作仍沿用现有 Session／服务端契约，客户端不按设计稿制造余额、奖励或已领取结果。

## 实现落点

| 范围 | 实现 |
| --- | --- |
| 公共页面与控件 | [shared.tsx](/Users/xiamujiadesanhuamao/Desktop/my_code/wanchong/wanpet-app/apps/mobile/src/screens/shared.tsx)：象牙纸、可可墨、鼠尾草绿／雾蓝／桃色；default／form／compact／status 标题变体；原生 Action、表单、明信片与空态。 |
| 纸面材质 | [WashiSurface.tsx](/Users/xiamujiadesanhuamao/Desktop/my_code/wanchong/wanpet-app/apps/mobile/src/components/washi/WashiSurface.tsx)：真实纸纹 Image 层和轻薄色面；正文、数字、焦点与点击区域独立存在。 |
| 室内与导航 | [AppShell.tsx](/Users/xiamujiadesanhuamao/Desktop/my_code/wanchong/wanpet-app/apps/mobile/src/AppShell.tsx)、[GlassSurface.tsx](/Users/xiamujiadesanhuamao/Desktop/my_code/wanchong/wanpet-app/apps/mobile/src/components/GlassSurface.tsx)：沿用入口位置，原“Glass”兼容组件换成哑光纸面，未新增四槽导航。Godot 继续呈现宠物与原有生活状态。 |
| 功能页 | [Pages.tsx](/Users/xiamujiadesanhuamao/Desktop/my_code/wanchong/wanpet-app/apps/mobile/src/screens/Pages.tsx)、[CatLifePage.tsx](/Users/xiamujiadesanhuamao/Desktop/my_code/wanchong/wanpet-app/apps/mobile/src/screens/CatLifePage.tsx)、[PetProfilePage.tsx](/Users/xiamujiadesanhuamao/Desktop/my_code/wanchong/wanpet-app/apps/mobile/src/screens/PetProfilePage.tsx)、[CompanionPages.tsx](/Users/xiamujiadesanhuamao/Desktop/my_code/wanchong/wanpet-app/apps/mobile/src/screens/CompanionPages.tsx)：账号、行囊、旅行、相册、状态、画像、环境与记录的真实控件及状态。 |
| 聊天 | [ChatPage.tsx](/Users/xiamujiadesanhuamao/Desktop/my_code/wanchong/wanpet-app/apps/mobile/src/screens/ChatPage.tsx)、[Images.tsx](/Users/xiamujiadesanhuamao/Desktop/my_code/wanchong/wanpet-app/apps/mobile/src/screens/Images.tsx)与 chat 组件：用户气泡、宠物左侧正文、输入上方猫头与爪、附件、绘图、录音、更多菜单、记忆及成图操作。 |

公共按钮提供约 100ms 按下、140ms 恢复、最多 1% 缩放的轻反馈；应用／系统减少动态时恢复即时状态。动作要能中断，焦点、禁用和忙碌状态不依赖动画表达。小号轮廓操作保持 44pt，紧凑文字链接通过附加命中区维持 44pt 目标。本地键盘展开、长草稿、附件／绘图切换、真实录音及取消已有原生截图／AX 补证；连续动画、前后台与实体机体验仍不能由静态图替代。

## 字体、图标与素材

- 中文沿用原生已打包的 `LXGWWenKai-Regular`，调整标题、正文和操作层级，字体许可保留在项目字体目录。Doodle 站使用的 Schoolbell 是 Latin 手写字体，本轮作为气质参考，没有用缺少中文覆盖的字体替换中文正文。
- 引入官方 `@oreo-design/doodle-icons` 0.3.0 的 27 个免费静态 SVG，保留原始几何；用 AppKit 输出透明 PNG 供原生 Image tintColor 使用，未增加 Web 图标组件依赖。作者 Nicole Tang，MIT 许可与 SHA 记录见 [Doodle SOURCE](/Users/xiamujiadesanhuamao/Desktop/my_code/wanchong/wanpet-app/assets/ui/doodle/SOURCE.json)、[LICENSE](/Users/xiamujiadesanhuamao/Desktop/my_code/wanchong/wanpet-app/assets/ui/doodle/LICENSE)；上游为 [oreo-design/doodle-icons](https://github.com/oreo-design/doodle-icons)。未复制其持续沸腾抖动到高频控件。
- 新纸纹、行囊、食物、水壶、聊天猫头、三张风景及透明蓝色姓名水彩、旅行背包和信封共 11 张 UI 素材由 builtin image_gen 生成，独立于可编辑文字和控制层；提示词／参考图／来源见 [Washi SOURCE](/Users/xiamujiadesanhuamao/Desktop/my_code/wanchong/wanpet-app/assets/ui/washi-v2/SOURCE.json)。
- 室内背景与原有家具／宠物使用独立层，场景来源及校验登记在 [Godot manifest](/Users/xiamujiadesanhuamao/Desktop/my_code/wanchong/wanpet-app/assets/godot/manifest.json)。新增运行时资源为背景 1 张、Washi UI 11 张、Doodle PNG 27 张，共 39 项；运行时清单现为 116 项，已补入 [runtime-files.json](/Users/xiamujiadesanhuamao/Desktop/my_code/wanchong/wanpet-app/assets/runtime-files.json)。

## 相册入口与详情回归

已修复生成明信片只显示图片、不能进入详情的入口回归：有生成图和等待生成的卡片都能打开对应 theme。相册按 theme 合并，每个 theme 只显示一项，按首张全宽、后续双列排列；封面采用横向比例，避免缩略卡与标题被固定底部遮挡，数量来自服务端库存；详情仅展示该 theme 最新一张，避免同主题重复长列。新增组件回归测试覆盖生成卡进入详情，17 原生截图已从该入口捕获，fixture 当前有林间来信 ×1、溪边的午后 ×2，以对应截图为准。

## 数据语义与当前证据限制

健康栏保留在 UI 中，但现有服务端协议没有健康值，当前显示“还没记录”。不能将精力、饥饿或设计稿中的 85% 伪装成真实健康数据；接通健康值需要另行协议／业务工作。

本地截图使用隔离合成 fixture，实际昵称为团团、天气未知或未同步、日志与部分记录为空。它们与批准图中的示例内容不同；只可比较对应的数据状态和布局规则，不能宣称已完成有事件日志、已授权杭州晴天、阅读姿势或其他尚未捕获状态的同态验收。库存、时间、记忆数量与旅行时长同样以当前状态为准。

当前已有 33 张原生 PNG，28/28 个批准编号都有对应截图（04 使用 `04-home-bubble.png`），另 5 张为输入／空态／键盘／录音取消补证。25 已通过真实原生录音捕获，AX 包含“取消录音、2s、完成录音、正在录音”；取消后的 AX 恢复“语音输入”，此前瞬时空白已补齐。01／02 经本地 fixture 退出、登录切换捕获，随后恢复账号。截图存在性与最终验收结论分开记录，详见索引。

最终复核确认：12 倒计时与底部操作、06 聊天按钮完整外框均在首屏可见；11/13 已接入独立透明水彩背包与信封，并补拍16空态与15/17/28冷启动截图。

## 验证记录

| 检查 | 已有证据 | 当前结论 |
| --- | --- | --- |
| RN 类型检查 | 主代理本轮最终运行已通过，包含最后的明信片分组调整。 | PASS；不替代原生视觉验收。 |
| RN 组件测试 | 主代理本轮最终运行 81/81 通过，包含生成明信片详情入口回归。 | PASS；不等同真实模型、生产 HTTP 或实体机测试。 |
| JS bundle | 主代理本轮最终 iOS、Android 双 bundle 均退出 0，各收集 87 项资源。 | PASS；不代表两端视觉均已验收。 |
| iOS 原生 | 独立 QA 原生 App 已本地构建成功；当前 33 张 1170×2532 模拟器截图覆盖 28 个批准编号。 | 本地关键流程及录音取消已补证；逐页结论见 design-qa，不是实体机验收。 |
| Android 原生 | 使用 JBR 的本地原生构建已成功。 | 构建不替代 Android 页面、触摸、键盘与视觉验收。 |
| 新资源独立核对 | 本轮复核新增 39 项存在／已登记，运行时总计 116 项；38 项 Godot manifest SHA、54 个 Doodle SVG／PNG SHA 通过，11 张 Washi PNG 及来源登记齐全。 | PASS；这是资源存在／内容校验，不是页面视觉通过。 |
| `check-assets` 完整门禁 | 脚本要求运行时资源已被 Git 跟踪；新素材当前尚未提交／暂存，会在 tracked 检查失败。 | **未判通过。** 未改脚本，也未通过 git add 绕过此限制。 |
| 最终逐页设计 QA | [design-qa.md](/Users/xiamujiadesanhuamao/Desktop/my_code/wanchong/wanpet-app/design-qa.md) 由主代理维护，批准编号截图已齐。 | 截图齐全与自动检查通过不等同所有页面已 1:1 通过；本轮最终未发现遗留 P0/P1/P2；动态数据和实体机边界见该报告。 |

未推送、未部署、未修改远端数据库，也未完成实体机、真实定位／天气、付费生图／语音模型或生产链路验收。当前工作区已有的其他改动保持原状，不以这次 UI 记录宣称工作区干净。
