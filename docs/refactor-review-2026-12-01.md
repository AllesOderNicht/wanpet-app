# 丸宠功能清单逐项重构评审

2026-12-01 · 当前工作树 · 102 项功能，12 个类别

最先值得处理的是五条会改变玩家数据、隐私或费用状态的路径。优先把它们写成可失败的回归用例。最清楚的结构优化是收敛重复的账号行锁、去掉旅行出发事务里多余的一次全量快照，以及让各端复用同一份已确定的规则。旧客户端与正式移动端仍共享资源和兼容接口，应单独评估退役。

## 范围与已确认的决定

- 以 [功能清单](feature-inventory.json) 的 ID 和顺序逐项对应到当前实现。清单标注的 HEAD 是 `9eabd39`，当前是 `main@f647cb3`，本评审包含盘点时工作树里的未提交源码。清单列出的 289 个文件全部存在。按路径、NUL 和文件哈希重算的摘要为 `2fc314b9080a763bfaad6ac97e56897cf86796da4b65dab7219c8ddc00d4f87b`，清单记录的摘要以 `a4a7e1ad` 开头。
- **已确认的退役边界**。独立 Godot 和旧 Web 进入退役候选。先核实共享依赖、存档接续和实际使用，再决定是否移除。嵌入 RN 的 Godot 小屋属于正式 App。
- **已确认的变更流程**。先用新回归用例确认行为偏差，再用独立修复提交纠正。等价重构另做提交。对仍待复现的场景，以首个失败断言作为进入修复的依据。
- **已接受的家园动作邀请**。正在做相同活动就继续原来的那一次，保留结束时间和已消耗的食水。换成另一项此刻可做的活动就立即开始。以开始新活动的时刻为准，旧活动已到期则结算一次完成，仍在进行则按中断结算。各项活动沿用自己的开始条件、消耗和效果。例如阅读结束时接受喝水邀请，无论后台先结算阅读还是处理邀请时才结算，都只记一次阅读、扣一份水，当前活动变为喝水。
- **判定依据**。采用仓库的 [开发约定](../AGENTS.md)、[术语表](../CONTEXT.md)、[旅行授权](adr/0006-companion-decisions-and-travel-consent.md)、[永久告别](adr/0007-finite-pet-life.md) 和 [生活事件](adr/0008-generated-life-events.md)。服务端持有经济与存档权威，外部输入需要运行时验形。锁外推理前、持锁提交时两次核验有不同作用。报告中的重构建议尚未改变现有契约。

## 优先复现的五个场景

| 优先顺序 | 触发条件与后果 | 首个验收断言 |
| --- | --- | --- |
| 1 · 多图上传换号 | 聊天和出生共用草稿。首张上传等待期间切换账号，循环仍会调用下一张的上传方法。每次调用重新取得当前令牌，上一账号选择的照片可能随新账号请求发出。 | 用假图片和两个模拟会话，在首张挂起时换号。旧批次对新会话发出的上传数应为零，新会话自己的上传仍可进行。见 `mobile.chat-ui`。 |
| 2 · 到期动作被替换 | 阅读在 Jev 锁外推理期间自然结束，替换旧动作时仍传入 interrupted。用 45 秒阅读动作实测，结束后 1 毫秒两种结算得到的阅读次数分别为 1 和 0。 | 服务级测试固定时钟，在截止前、恰好截止、截止后提交新动作，检查计数、唯一效果账本及完成手记。见 `room.actions`。 |
| 3 · 旅行中断后的明信片账项 | 明信片已发给供应商，原进程退出且没有回执。若领取先于死亡结算，领取会把任务取消，随后恢复只扫描 submitted。预留金额可能持续停在 reserved。 | 对调领取和死亡结算的次序，都应得到空奖励、一份领取账本及一笔待对账的费用。已有用例覆盖先结算死亡的次序。见 `trip.claim`。 |
| 4 · 告别后仍启动收费绘制 | 旧静态姿势任务从排队到预占费用只核对外观。若排队后离世，仍可能调用供应商，直到最终人工审核才拒绝发布。 | 使用供应商替身，令宠物在排队后、预占前离世，断言无预占、无外呼。另验已提交请求仍能对账。见 `image.held-pose`。 |
| 5 · 告别后写入聊天表情 | 表情选择可以关联已完成的聊天轮次。晚到结果提交时检查外观、轮次及当前宠物，但缺少存活检查。 | 完成聊天后延迟返回选择结果，期间结算告别，断言表情修订号不再增加，历史对话仍可查看。见 `chat.faces`。 |

初次评审时，第 2 项有纯函数级运行证据，其余四项由调用与状态更新顺序推导。后续第 1 项已用组件回归复现并修复，见本地提交 `68d595b`。第 2 项也已用 PostgreSQL 回归复现并修复，见本地提交 `693a351`。用例覆盖阅读先到期、邀请先提交和重复邀请喝水。第 3 项已在 PostgreSQL 复现并修复，见本地提交 `afc1d8f`。领取与离世结算以任一次序发生，已提交明信片的费用都转为待确认。历史数据迁移已在隔离库验证，迟到回执使用供应商替身验收。第 4、5 项仍待专门复现。

## 等价重构的候选切片

| 切片 | 可采用的设计 | 保持的边界与验收 |
| --- | --- | --- |
| 账号锁与旅行出发 | 复用单一事务内账号行锁函数。将“选当前宠物”提成纯选择规则。限制出发前的查询列，只在构造响应时读取完整快照。 | HTTP 和聊天继续共用 `startTripIn`，各自保留回执和授权。比较出发前后的响应、扣库存次数、锁内查询次数，验证旧单宠存档与歧义存档。 |
| 移动端操作回执 | 对“已确认、明确拒绝、结果未知”使用小型分类函数。在各操作适配层保留业务错误、成功响应验形及持久化格式。 | 同账号同操作以原键重放。账号切换、断线、响应不可解析、已在磁盘存放的历史回执分别验证。 |
| 生命阶段、状态结束与日期 | 美术提示词使用现有 `lifeStage` 和阶段标签。动作规则用显式的结束原因、截止时刻与纯判定函数，共用事务内的效果写入。 | 十二个月逐一比对。保留死亡同刻与旅行同刻的不同优先级；已获旅行奖励即使在告别后仍按历史归来时刻评估。 |
| 协议与平台适配 | 在已存在的 contracts、wire 与原生桥适配层统一同义基础校验。用带判别字段的类型约束 RN 发给 Godot 的命令。 | 各端保持运行时验证；资源归属、版本、旧壳缺少原生能力仍由相应入口检查。 |
| API、worker 与测试装配 | 共用服务构造函数，在装配处选供应商和测试时钟。只对已有差异的实现使用策略或适配器。 | 生命周期通道并行、正式事务内的数据库时钟、后台开关、原生 HTTP 测试夹具分别回归。 |
| SSE、相册和资产清理 | 在确认热点前记录查询次数、空闲轮询次数与积压量。先处理已有明确终态却持续刷新的入口。 | 变化检测或降低轮询频率后，测首个可见增量、重连完整性、相册就绪刷新和旧文件清理，记录前后对照。 |

建议每个切片都能独立回滚。涉及行为差异时，先保留失败证据和独立修复提交，再逐步移动共享逻辑。涉及数据库结构、公开协议或退役的变更，需基于相应功能条目的兼容条件另行决策。

## 本次验证

| 项目 | 结果 |
| --- | --- |
| 清单映射 | 校验 102 个不同 ID、原始顺序、12 个分类和逐项源码行号。 |
| 工程与类型 | Node 24.14.1 下 `check:scaffold` 通过，19 个必需文件及清单有效。根 `typecheck` 通过。 |
| 本地自动化 | 后端单元 112/112、移动 Session 84/84、移动 Jest 225/225（15 套）、旧 Web 12/12，共 433 项通过。 |
| 局部行为 | 用内存替身检查同一已授权城市在关闭天气且无缓存时的投影。环境接口得到 `disabled`，家园使用的投影得到 `unavailable`。阅读结束的纯函数差异见前表。 |
| 未在本轮执行 | PostgreSQL 集成、Godot 引擎、原生打包、模拟器／真机、年度观测和外部模型调用。本次未取得线上装机量、账号分布或供应商账单。历史验收见[既有回归记录](regression-2026-11-26.md)。 |

## 逐项评审

优先级按功能条目的首要建议统计。P1 表示应先复现的用户数据、隐私或费用问题。P2 表示存在具体规则分叉、结构成本或回归缺口。P3 表示可在维护相应模块时局部整理。保留表示当前实现边界有依据。这些数字按功能计数，多项功能可能共用一个修复。

本次共有 **5 项 P1、55 项 P2、19 项 P3、23 项保留**。旧入口另见[退役依赖与存档影响](#legacy-review)。

| 类别 | 条目数 | P1 | P2 | P3 | 保留 |
| --- | ---: | ---: | ---: | ---: | ---: |
| [账号与存档](#category-1) | 5 | 0 | 3 | 0 | 2 |
| [旅行与收藏](#category-2) | 4 | 1 | 1 | 1 | 1 |
| [出生、成长与告别](#category-3) | 10 | 0 | 5 | 4 | 1 |
| [生活事件与世界](#category-4) | 7 | 0 | 5 | 1 | 1 |
| [日常生活与环境](#category-5) | 10 | 1 | 4 | 3 | 2 |
| [聊天与记忆](#category-6) | 13 | 1 | 9 | 2 | 1 |
| [图片、表达与明信片](#category-7) | 6 | 1 | 5 | 0 | 0 |
| [移动端界面与平台](#category-8) | 11 | 1 | 7 | 1 | 2 |
| [Godot 场景与旧客户端](#category-9) | 7 | 0 | 3 | 1 | 3 |
| [工程、构建与运维](#category-10) | 18 | 0 | 12 | 5 | 1 |
| [界面组件与独立预览](#category-11) | 6 | 0 | 1 | 1 | 4 |
| [代码边界与策划记录](#category-12) | 5 | 0 | 0 | 0 | 5 |

<a id="category-1"></a>

### 账号与存档

**邮箱注册** · `account.register` · 保留

注册入口统一规范化邮箱、校验密码，账户和首个会话已在同一事务创建，重复邮箱由数据库兜底。 保留输入校验函数和事务边界。

**回归点**　重复规范化邮箱并发注册只成功一次，同名不同邮箱允许。

**定位**　[apps/server/src/app.module.ts:42](../apps/server/src/app.module.ts#L42) · [apps/server/src/security.ts:16](../apps/server/src/security.ts#L16) · [apps/server/src/service.ts:24](../apps/server/src/service.ts#L24)

**密码登录与持久会话** · `account.session` · P2

currentSession 先查有效会话，再读账号并用 findUniqueOrThrow 重读会话。在 PostgreSQL 默认读已提交隔离下，中间完成的退出可能令最后一次读取变成 500。 用一次按身份和到期时间筛选、联查账号的会话读取构造响应。空结果映射原有 401。

**回归点**　并发读会话和退出只出现有效快照或 401。覆盖永久与旧限时会话。

**定位**　[apps/server/src/service.ts:64](../apps/server/src/service.ts#L64) · [apps/server/src/service.ts:68](../apps/server/src/service.ts#L68) · [apps/server/src/errors.ts:15](../apps/server/src/errors.ts#L15)

**退出与修改密码** · `account.password` · 保留

改密在锁外计算慢哈希，拿锁后比较原哈希并撤销所有会话。退出只撤销当前会话。两种撤销范围各有调用语义。 保留哈希复核和不同撤销范围。账号锁复用见 account.mutation。

**回归点**　两会话同时改密只能成功一次。退出一台设备保留另一台会话。

**定位**　[apps/server/src/service.ts:77](../apps/server/src/service.ts#L77) · [apps/server/src/service.ts:84](../apps/server/src/service.ts#L84) · [apps/server/src/service.ts:92](../apps/server/src/service.ts#L92)

**旧版开档与存档快照** · `account.snapshot` · P2

快照、聊天、出生和生命服务各自实现「选中宠物或旧档唯一宠物」。歧义时分别抛内部异常、未开档或专有业务错误。 给当前宠物选择编写纯函数，返回选中、无宠物或歧义。由各适配层保留现有对外错误，是否统一错误单独决策。

**回归点**　覆盖无宠物、唯一旧宠、明确选中和多宠歧义。历史旅程归属独立验证。

**定位**　[apps/server/src/service.ts:104](../apps/server/src/service.ts#L104) · [apps/server/src/chat-service.ts:51](../apps/server/src/chat-service.ts#L51) · [apps/server/src/pet-birth.ts:48](../apps/server/src/pet-birth.ts#L48) · [apps/server/src/pet-lifetime.ts:75](../apps/server/src/pet-lifetime.ts#L75)

**事务幂等与请求校验** · `account.mutation` · P2

接口写入有统一幂等事务，但 GameService、CompanionService 和聊天旅行工具各自写 Account 的 FOR UPDATE SQL。 仅统一账号行锁原语和锁顺序。保留 API 回执、工具回执各自的 scope 和事务。

**回归点**　并发重复键一次写入、同键异参冲突、事务失败可重试、锁内撤销会话。

**定位**　[apps/server/src/service.ts:36](../apps/server/src/service.ts#L36) · [apps/server/src/service.ts:120](../apps/server/src/service.ts#L120) · [apps/server/src/companion-service.ts:26](../apps/server/src/companion-service.ts#L26) · [apps/server/src/chat-travel.ts:87](../apps/server/src/chat-travel.ts#L87)


<a id="category-2"></a>

### 旅行与收藏

**行囊校验与开始旅行** · `trip.start` · P2

出发为取宠物调用全量 snapshotIn（读取库存、收藏、旅程等），随后再次按 ID 查宠物，返回响应时再构造全量快照，均在账号锁内。 初次查询只取当前宠物 ID 和 speciesId，最终响应保留一次全量快照。HTTP 和聊天继续共用 startTripIn。

**回归点**　比较出发事务查询次数。过期 revision、扣物失败回滚、并发出发只有一次扣账。

**定位**　[apps/server/src/service.ts:167](../apps/server/src/service.ts#L167) · [apps/server/src/service.ts:177](../apps/server/src/service.ts#L177) · [apps/server/src/service.ts:186](../apps/server/src/service.ts#L186) · [apps/server/src/service.ts:189](../apps/server/src/service.ts#L189)

**归来状态与领取时间** · `trip.return` · 保留

归来展示取数据库当前时刻，奖励资格取归来那一刻的生存状态。用当前行动资格代替历史判断会拒发已挣得的奖励。 保留历史时点查询和当前行动判断的独立含义。

**回归点**　归来早于死亡、同刻、晚于死亡三种次序。生前归来可在离世后领取。

**定位**　[apps/server/src/service.ts:198](../apps/server/src/service.ts#L198) · [apps/server/src/service.ts:206](../apps/server/src/service.ts#L206) · [apps/server/src/pet-lifetime.ts:37](../apps/server/src/pet-lifetime.ts#L37) · [apps/server/src/travel.ts:54](../apps/server/src/travel.ts#L54)

**旅行领奖与收藏入账** · `trip.claim` · P1

中断旅程先领取会直接取消明信片。若提交后的生图进程已退出，随后死亡结算和超时恢复都只扫 submitted 任务，可使该次费用一直停在 reserved。现有用例先结算死亡再领取。 统一中断旅程的事务内处理，取消任务时标明未确认费用。保留冻结领取响应和唯一账本。

**回归点**　模拟提交后进程退出，分别先领取和先结算死亡，再次领取。两种次序都应无奖励、任务已取消、账项 uncertain。

**定位**　[apps/server/src/service.ts:206](../apps/server/src/service.ts#L206) · [apps/server/src/pet-lifetime.ts:110](../apps/server/src/pet-lifetime.ts#L110) · [apps/server/src/image-service.ts:315](../apps/server/src/image-service.ts#L315) · [apps/server/test/pet-lifetime.integration.test.ts:142](../apps/server/test/pet-lifetime.integration.test.ts#L142)

**聊天提议和确认出发** · `trip.chat` · P3

聊天已复用正式出发事务。入队序号与上一用户轮次回执保障「下一条肯定回复」，是聊天独有的授权条件。工具内另写了账号锁 SQL。 把锁调用改用已有方法，保留轮次回执、授权检查和出发事务。

**回归点**　插入并删除中间用户消息不能恢复旧提议，宠物主动消息不占用确认机会。

**定位**　[apps/server/src/chat-travel.ts:43](../apps/server/src/chat-travel.ts#L43) · [apps/server/src/chat-travel.ts:87](../apps/server/src/chat-travel.ts#L87) · [apps/server/src/chat-travel.ts:116](../apps/server/src/chat-travel.ts#L116) · [apps/server/src/chat-travel.ts:120](../apps/server/src/chat-travel.ts#L120)


<a id="category-3"></a>

### 出生、成长与告别

**图文出生与断点接续** · `life.birth` · P3

服务为「首次受理」和「已有出生」记录 202/200 后丢掉状态，HTTP 一律用固定 202。请求解析、文件复制、事务编排同在 start。 先以 HTTP 合约固定状态。若一律 202，只简化服务的对外边界。将图文输入规范化抽作纯解析，保留受理事务内的引用归属检查。

**回归点**　纯文字、四张图、跨账号引用、并发不同键仍返回同一出生记录。

**定位**　[apps/server/src/pet-birth.ts:57](../apps/server/src/pet-birth.ts#L57) · [apps/server/src/pet-birth.ts:67](../apps/server/src/pet-birth.ts#L67) · [apps/server/src/pet-birth-controller.ts:18](../apps/server/src/pet-birth-controller.ts#L18)

**绘制失败恢复** · `life.birth-retry` · P2

手动重绘、租约过期与逐月重试分别按错误码判定保留哪些步骤、何时重试。结果未知时涉及再次收费，不能与已拒绝混同。 把按月龄、失败原因和尝试次数计算重试决定抽为纯函数。保留人工对账前禁止再次发单。

**回归点**　动作帧无效仅重绘动作，回执未知只查进度，对账后重试沿用原宠物。

**定位**　[apps/server/src/pet-birth.ts:82](../apps/server/src/pet-birth.ts#L82) · [apps/server/src/pet-birth.ts:263](../apps/server/src/pet-birth.ts#L263) · [apps/server/src/pet-birth.ts:287](../apps/server/src/pet-birth.ts#L287) · [apps/server/src/pet-birth-controller.ts:22](../apps/server/src/pet-birth-controller.ts#L22)

**个体画像与透明动画** · `life.motion` · P3

美术提示词手写另一份月龄到阶段的区间梯子。服务端已经有覆盖全部 12 个月的 lifeStage。动画裁切与供应商调用本身已有独立实现。 提示词调用现有 lifeStage，再用阶段到中文的标签表，保留裁切验形和供应商适配器。

**回归点**　逐月提示与生命阶段一致，覆盖第 2/3、6/7、7/8 和 10/11 月的切换。

**定位**　[apps/server/src/pet-art-agent.ts:18](../apps/server/src/pet-art-agent.ts#L18) · [apps/server/src/lifetime-rules.ts:7](../apps/server/src/lifetime-rules.ts#L7) · [apps/server/src/pet-art-frames.ts:75](../apps/server/src/pet-art-frames.ts#L75)

**个体美术预算与对账** · `life.billing` · P2

两个付费流程共用预算预留，但各自写出「上游拒绝 / 结果未知」的账项更新。对账和预留还分别内嵌同一把全局锁常量。 抽出 PetArtCall 的预留、供应商失败分类与核销操作，锁顺序固定为账号后预算。任务发布和复用源图仍由各任务管理。

**回归点**　跨账号并发预算、相同金额重复核销、异金额冲突、回执丢失不二次支付。

**定位**　[apps/server/src/pet-birth.ts:143](../apps/server/src/pet-birth.ts#L143) · [apps/server/src/pet-birth.ts:219](../apps/server/src/pet-birth.ts#L219) · [apps/server/src/pet-birth.ts:242](../apps/server/src/pet-birth.ts#L242) · [apps/server/src/pet-birth.ts:330](../apps/server/src/pet-birth.ts#L330)

**旧档启用生命时钟** · `life.enroll` · P3

LifetimeService.load 同时处理当前宠物、灰度、旧粮碗与性格迁入和结算。只有缺生命档需要后面三项迁入步骤。 将旧档首次迁入提为有名称的操作，继续在同一账号锁事务内。

**回归点**　旧档迁入时钟从启用日算、八字为空、暂停灰度不创建。选中不明确不能迁入。

**定位**　[apps/server/src/pet-lifetime.ts:153](../apps/server/src/pet-lifetime.ts#L153) · [apps/server/src/pet-lifetime.ts:165](../apps/server/src/pet-lifetime.ts#L165) · [apps/server/src/pet-lifetime.ts:170](../apps/server/src/pet-lifetime.ts#L170)

**离线生命时钟与健康饱腹** · `life.clock` · 保留

月历、身体推进已有确定性纯函数。账本、月档和终态由账号锁内的结算代码持久化。 保留规则和写库的边界。离线追赶沿用同一逐小时算法。

**回归点**　逐小时与一次离线补算的身体和账本相等。月末、闰日、原时区周年。

**定位**　[apps/server/src/lifetime-rules.ts:14](../apps/server/src/lifetime-rules.ts#L14) · [apps/server/src/lifetime-rules.ts:36](../apps/server/src/lifetime-rules.ts#L36) · [apps/server/src/pet-lifetime.ts:81](../apps/server/src/pet-lifetime.ts#L81) · [apps/server/test/pet-lifetime.test.ts:17](../apps/server/test/pet-lifetime.test.ts#L17)

**备粮、照护与陪伴觅食** · `life.care` · P2

备粮入口先 load 当前宠物并结算，再调用 stockLifetimeFood，后者又查当前玩家和生命档、尝试结算。事件添粮也调用它。 分出接收已验证玩家和已结算生命档的扣粮写入步骤，事件入口保留资格检查。

**回归点**　并发备粮与事件添粮只按有效库存扣减。离世拒绝。照护与觅食冷却照常。

**定位**　[apps/server/src/pet-lifetime.ts:138](../apps/server/src/pet-lifetime.ts#L138) · [apps/server/src/pet-lifetime.ts:153](../apps/server/src/pet-lifetime.ts#L153) · [apps/server/src/pet-lifetime.ts:198](../apps/server/src/pet-lifetime.ts#L198)

**逐月外观迭代、成长手记与出生画像** · `life.month` · P2

每补一个月都按同一个 petId 再查 accountId。美术输入另外在出图前重读当时仍有效的故事证据，这次读取保障撤回。 把账号 ID 在月循环首次需要时查一次或由持锁调用者传入。保留各月份的有效时点和发布前证据复核。

**回归点**　跨多月补算生成独立月档。迟到素材进入历史、撤回故事不进入新图。

**定位**　[apps/server/src/pet-lifetime.ts:87](../apps/server/src/pet-lifetime.ts#L87) · [apps/server/src/pet-lifetime.ts:90](../apps/server/src/pet-lifetime.ts#L90) · [apps/server/src/pet-birth.ts:180](../apps/server/src/pet-birth.ts#L180) · [apps/server/src/pet-birth.ts:192](../apps/server/src/pet-birth.ts#L192)

**永久告别与纪念档案** · `life.memorial` · P2

终态结算在一段代码里更新事件、动作、聊天、主动表达、图片和账项。明信片取消也出现在领取和图片工作进程里，副作用已经分叉。 将死亡时需要同步完成的操作命名并留在同一事务，优先统一中断明信片的账项处理。

**回归点**　同刻死亡优先，重复终态结算不重复记账，生前已得作品可回看。

**定位**　[apps/server/src/pet-lifetime.ts:104](../apps/server/src/pet-lifetime.ts#L104) · [apps/server/src/life-events.ts:65](../apps/server/src/life-events.ts#L65) · [apps/server/src/service.ts:206](../apps/server/src/service.ts#L206) · [apps/server/src/image-service.ts:166](../apps/server/src/image-service.ts#L166)

**个体素材私有访问与版本绑定** · `life.art-access` · P3

当前图、历史图与定制动作拼接同一私有 URL 前缀。末段 ID 在 gif/poster 表示外观版本，在 motion/still 表示内容版本。 集中构造两类路径并用明确参数名标明版本。下载时继续按版本种类核验账号和宠物。

**回归点**　当前、历史、动作两种格式可读，跨账号和错误版本返回 404。停用历史能力不影响查图。

**定位**　[apps/server/src/pet-birth.ts:101](../apps/server/src/pet-birth.ts#L101) · [apps/server/src/pet-birth.ts:113](../apps/server/src/pet-birth.ts#L113) · [apps/server/src/pet-birth.ts:117](../apps/server/src/pet-birth.ts#L117) · [apps/server/src/pet-birth-controller.ts:35](../apps/server/src/pet-birth-controller.ts#L35)


<a id="category-4"></a>

### 生活事件与世界

**生活事件的候选、创作与续报** · `events.draft` · P2

草稿在调用模型前后复核上下文有必要。草稿方法还负责续卡、绑定资讯、继承聊天证据和更新任务状态。 提取事务内的证据继承和落卡逻辑。保留模型调用前后两次校验。

**回归点**　模型运行中撤回来源或切换宠物，结果作废。续报保留原 24 小时截止。

**定位**　[apps/server/src/life-events.ts:130](../apps/server/src/life-events.ts#L130) · [apps/server/src/life-events.ts:160](../apps/server/src/life-events.ts#L160) · [apps/server/src/life-events.ts:172](../apps/server/src/life-events.ts#L172) · [apps/server/src/life-events.ts:196](../apps/server/src/life-events.ts#L196)

**点选与自由回应** · `events.respond` · P2

自由回应在调用模型前后各复制一段非当前宠物、死亡、收束的分支。后段若漏改会发布过期回应。 共用一个事务内行动资格及收束函数，在拿租约和提交时都调用。保留不同锁和回执。

**回归点**　推理中切换宠物或死亡、来源撤回、重复提交都不能重复应用效果。

**定位**　[apps/server/src/life-events.ts:104](../apps/server/src/life-events.ts#L104) · [apps/server/src/life-events.ts:221](../apps/server/src/life-events.ts#L221) · [apps/server/src/life-events.ts:256](../apps/server/src/life-events.ts#L256)

**无人回应时自治和告别收束** · `events.deadline` · P2

多条路径复制自治回应入参。普通截止按 ≤ 判定，告别收束按 < 判定是同刻死亡优先的业务差异。 提取给已判定到期的卡执行自治的动作。两个时间边界仍由各入口明确。

**回归点**　到期前、同刻和之后分别回应。死亡同刻关闭，多个 worker 只落一次效果。

**定位**　[apps/server/src/life-events.ts:58](../apps/server/src/life-events.ts#L58) · [apps/server/src/life-events.ts:68](../apps/server/src/life-events.ts#L68) · [apps/server/src/life-events.ts:112](../apps/server/src/life-events.ts#L112) · [apps/server/src/life-events.ts:231](../apps/server/src/life-events.ts#L231)

**事件历史分页、实时更新与原生卡片协议** · `events.history` · P2

历史集只查 closed/resolved，但游标只校验账号、宠物和 ID，活跃卡也能充当历史游标，与清单约定不符。SSE 每五秒也重新构造含原生操作的整页快照。 让游标与历史查询共用状态条件。流的性能问题先量每连接查询量，再决定是否只传有变化的卡。

**回归点**　同账号同宠活跃卡 ID 作游标应拒绝，合法跨页无重漏。重连仍补齐快照。

**定位**　[apps/server/src/life-events.ts:96](../apps/server/src/life-events.ts#L96) · [apps/server/src/life-events.ts:99](../apps/server/src/life-events.ts#L99) · [apps/server/src/life-events-controller.ts:68](../apps/server/src/life-events-controller.ts#L68)

**故事记忆与证据撤回** · `events.evidence` · 保留

证据撤回沿依赖递归处理未独立修订的派生记忆。幂等回执重放另按当前撤回状态遮蔽卡片。两者保护不同读路径。 保留传播和展示时复核两层。若移动代码，确保重放也走现行遮蔽逻辑。

**回归点**　多级派生、独立修订、旧卡缺来源、撤回后回放旧回执。

**定位**　[apps/server/src/event-evidence.ts:3](../apps/server/src/event-evidence.ts#L3) · [apps/server/src/event-evidence.ts:19](../apps/server/src/event-evidence.ts#L19) · [apps/server/src/life-events.ts:124](../apps/server/src/life-events.ts#L124) · [apps/server/test/life-events.integration.test.ts:327](../apps/server/test/life-events.integration.test.ts#L327)

**经历塑造性格与时间快照** · `events.temperament` · P3

性格限定三项，proposeTrait 仍接受任意 string，并强断言动态索引一定有值。观察读取与时间点存储已有专门函数。 内部参数收窄为 keyof Temperament，在不可信工具边界转换。保留按有效时间读取。

**回归点**　三天证据、七日上限、边界夹取，同毫秒修改和晚到事件不覆盖后来画像。

**定位**　[apps/server/src/profile-evidence.ts:7](../apps/server/src/profile-evidence.ts#L7) · [apps/server/src/profile-evidence.ts:17](../apps/server/src/profile-evidence.ts#L17) · [apps/server/src/pet-temperament.ts:5](../apps/server/src/pet-temperament.ts#L5) · [apps/server/src/pet-temperament.ts:25](../apps/server/src/pet-temperament.ts#L25)

**关联真实公共资讯** · `world.news` · P2

启动配置验证了编辑源、新闻开关，worker 和上下文查询却分别从 process.env 重读，传入的配置快照不能完整决定运行行为。 把已校验的来源及开关写入 Config 并注入采集和匹配逻辑，保留来源各自的解析。

**回归点**　关闭后既不发网络请求也不提供新闻。注入编辑源可测试，城市撤权后不按位置匹配。

**定位**　[apps/server/src/config.ts:89](../apps/server/src/config.ts#L89) · [apps/server/src/config.ts:96](../apps/server/src/config.ts#L96) · [apps/server/src/pet-world.ts:77](../apps/server/src/pet-world.ts#L77) · [apps/server/src/pet-world.ts:114](../apps/server/src/pet-world.ts#L114) · [apps/server/src/life-worker.ts:40](../apps/server/src/life-worker.ts#L40)


<a id="category-5"></a>

### 日常生活与环境

**v3 日常状态初始化与快照** · `room.protocol` · P2

快照先取得 PetState，再投影生命时钟。若本次读取触发告别，停止动作会递增 PetState.revision，响应仍使用先前读取的 revision。 让告别结算返回最新状态，或在触发告别时重新读取权威行后构造快照。

**回归点**　快照首次发现死亡及随后重复读取时，响应修订号均与库中一致，当前动作为空。

**定位**　[apps/server/src/companion-service.ts:77](../apps/server/src/companion-service.ts#L77) · [apps/server/src/pet-lifetime.ts:104](../apps/server/src/pet-lifetime.ts#L104) · [apps/server/src/life-executor.ts:68](../apps/server/src/life-executor.ts#L68)

**自主活动与设施效果** · `room.actions` · P1

Jev 推理期间旧动作可能自然到期。替换分支只看 active，一律记作 interrupted。已到期的阅读等非吃喝动作会失去完成效果。旅行和自然到期已有不同处理。 在持锁提交时按旧执行的结束时刻统一判定完成或中断，复用效果、台账、手记结算，保留与死亡同刻的特殊规则。

**回归点**　用可控时钟覆盖旧动作在推理返回之前、同刻和之后到期。对已到期的阅读，分别让后台先结算和让聊天邀请先取得锁。两种次序都应记一次阅读、开始一次喝水并扣一份水；重放同一邀请时结果一致。

**定位**　[apps/server/src/companion-service.ts:223](../apps/server/src/companion-service.ts#L223) · [apps/server/src/life-executor.ts:45](../apps/server/src/life-executor.ts#L45) · [apps/server/src/life-executor.ts:62](../apps/server/src/life-executor.ts#L62)

**粮碗、水碗和猫砂照料** · `room.care` · P2

旧照料和 v3 照料各写一次库存有条件扣减和玩家版本推进，生命备粮再次实现近似流程。旧协议与生命投影的效果不同。 抽取事务内扣指定份数库存粮的操作，各调用方继续决定备粮、食盆和错误语义。

**回归点**　验证两版重放各自幂等。一份库存并发使用、食盆已满或份数不足时，全笔状态一致。

**定位**　[apps/server/src/cat-life-service.ts:68](../apps/server/src/cat-life-service.ts#L68) · [apps/server/src/companion-service.ts:110](../apps/server/src/companion-service.ts#L110) · [apps/server/src/pet-lifetime.ts:143](../apps/server/src/pet-lifetime.ts#L143)

**Jev 选择行为、情绪和保持** · `room.decide` · P2

候选构造、跨十余项条件的提交校验、五类结果的事务副作用都在同一服务中。锁外推理与锁内重新核验有独立意义。 先提取带明确输入的候选构造、版本比对及动作提交函数。保留推理前后事务边界和各结果写入顺序。

**回归点**　推理期间修改记忆、环境或当前宠物，晚到结果需 stale_rejected。合法保持、情绪、动作各只提交一次。

**定位**　[apps/server/src/companion-service.ts:149](../apps/server/src/companion-service.ts#L149) · [apps/server/src/companion-service.ts:196](../apps/server/src/companion-service.ts#L196) · [apps/server/src/companion-service.ts:206](../apps/server/src/companion-service.ts#L206)

**持久化 10–30 分钟调度** · `room.schedule` · P3

领取租约时 nextDecisionAt 已有默认 20 分钟与 10–30 上下限，提交模型结果时又手写同一套算式。 复用同一个纯函数计算兜底与成功调度时刻，仍分别从领取时刻和提交时刻起算。

**回归点**　回归模型合法间隔、非法或未知结果取 20 分钟，以及多 worker 崩溃恢复。

**定位**　[apps/server/src/behavior-scheduler.ts:6](../apps/server/src/behavior-scheduler.ts#L6) · [apps/server/src/behavior-scheduler.ts:40](../apps/server/src/behavior-scheduler.ts#L40) · [apps/server/src/companion-service.ts:249](../apps/server/src/companion-service.ts#L249)

**近期生活手记与渲染诊断回执** · `room.journal` · P3

手记查询用 traceWindow，清理直接用 172800000。手记窗口和可续期的诊断轨迹实际是两种期限。 为手记查询和清理共用一个手记期限，单独保留可延长的轨迹期限和回执接收期限。

**回归点**　48 小时边界处读与清理一致。迟到回执仍受 30 分钟限制且不能结算活动。

**定位**　[apps/server/src/companion-service.ts:23](../apps/server/src/companion-service.ts#L23) · [apps/server/src/companion-service.ts:258](../apps/server/src/companion-service.ts#L258) · [apps/server/src/behavior-scheduler.ts:58](../apps/server/src/behavior-scheduler.ts#L58)

**宠物画像与旧版直接编辑** · `room.profile` · P3

同一 PetProfile 行在旧档读取和 v3 快照中分别手写展示映射。v3 使用 voice as gentle 和 temperament as any，削弱类型检查。 在已有画像模块集中构造 PetProfileView，沿用既有缺省画像和协议写入门槛。

**回归点**　逐一验证三种语气、无画像旧档、性格复制和 v3 激活后禁止旧表单写入。

**定位**　[apps/server/src/cat-life-service.ts:28](../apps/server/src/cat-life-service.ts#L28) · [apps/server/src/companion-service.ts:79](../apps/server/src/companion-service.ts#L79) · [apps/server/src/pet-profile.ts:1](../apps/server/src/pet-profile.ts#L1)

**城市授权、时区与撤回** · `world.city` · 保留

保存城市仅持久化粗粒度网格并在事务中推进授权版本，异步预报返回后再读取偏好，用以处理另一台设备撤回授权。 保留获取前与返回后的校验。共享天气展示时复用这层并发语义。

**回归点**　两台设备并发换城市或撤回时，晚到预报不恢复旧授权，不返回旧城数据。

**定位**　[apps/server/src/environment.ts:68](../apps/server/src/environment.ts#L68) · [apps/server/src/environment.ts:84](../apps/server/src/environment.ts#L84) · [apps/server/src/environment.ts:108](../apps/server/src/environment.ts#L108)

**天气缓存与日夜表现** · `world.weather` · P2

家园先调用环境快照却丢弃结果，事务中再使用无运行状态参数的 environmentView。已授权且天气关闭时，环境接口可说 disabled，家园会说 unavailable 或 ready。 由环境服务提供同一套视图投影，可在家园事务内使用最新偏好、缓存和开关/退避状态。

**回归点**　对两个入口比较关闭、故障且有旧缓存、撤权中、恢复成功的 weatherStatus 和城市数据。

**定位**　[apps/server/src/companion-service.ts:74](../apps/server/src/companion-service.ts#L74) · [apps/server/src/companion-service.ts:89](../apps/server/src/companion-service.ts#L89) · [apps/server/src/environment.ts:60](../apps/server/src/environment.ts#L60)

**旧 v1/v2 动作、离线模拟及客户端事件** · `room.legacy` · 保留

旧动作在锁外推理前、事务写入前都检查协议退役，可以挡住推理期间升级到 v3 的晚到请求。 保留双阶段检查、旧到达与完成事件，兼容期仅共用纯规则或仓储操作。

**回归点**　运行旧请求执行中过渡 v3、同意图重复到达、未到设施中断和在途返回用例。

**定位**　[apps/server/src/cat-life-service.ts:90](../apps/server/src/cat-life-service.ts#L90) · [apps/server/src/cat-life-service.ts:104](../apps/server/src/cat-life-service.ts#L104) · [apps/server/test/pet-care.integration.test.ts:141](../apps/server/test/pet-care.integration.test.ts#L141)


<a id="category-6"></a>

### 聊天与记忆

**主动提问、独白与内心 OS** · `chat.proactive` · P2

候选、入队、发布三处重复判断聊天忙碌和安静期，并逐步叠加轮次修订校验。重复时点必要，规则容易漂移。 把共同的聊天资格、上下文相等判定提为纯谓词，保留每一阶段独有的租约、新鲜度与任务数量检查。

**回归点**　主人恰在推理时发言、安静期满前后、过时任务重启，只发布正确的一条主动消息。

**定位**　[apps/server/src/companion-service.ts:160](../apps/server/src/companion-service.ts#L160) · [apps/server/src/companion-service.ts:214](../apps/server/src/companion-service.ts#L214) · [apps/server/src/utterances.ts:62](../apps/server/src/utterances.ts#L62)

**首页最新表达和已读同步** · `chat.bubble` · 保留

服务端回执按消息 ID 条件清空最新气泡，移动端持久化回执并按同一键重试，两侧解决不同问题。 保留条件更新、修订号和持久重试。

**回归点**　两台设备阅读不同气泡，旧回执重放或断网重启均不得隐藏新消息。

**定位**　[apps/server/src/utterances.ts:45](../apps/server/src/utterances.ts#L45) · [apps/mobile/src/session/Session.ts:329](../apps/mobile/src/session/Session.ts#L329) · [apps/mobile/test/utterances.test.ts:35](../apps/mobile/test/utterances.test.ts#L35)

**重点记忆保存、检索与隔离** · `memory.selected` · P2

按 scope 检索先查全部可见范围最近 100 条，再在内存按 scope 过滤，较早的同范围匹配项会被无关数据挤出。 先校验 scope，再把范围传给数据库，限定过滤后才排序和取 100 条。

**回归点**　构造超过 100 条跨范围匹配记录，仍能找到目标 scope 的旧记录，并保持授权和 legacy 过滤。

**定位**　[apps/server/src/important-memory.ts:31](../apps/server/src/important-memory.ts#L31) · [apps/server/src/important-memory.ts:56](../apps/server/src/important-memory.ts#L56)

**查看、纠正、删除与清空记忆** · `memory.control` · P2

事件记忆 REST 和聊天工具各自做记忆更新、撤回证据和推进修订。两者的来源权限和原对话抑制条件不同。 在原事务中共用改删后撤证和推进游标的步骤，入口分别验证可编辑来源、revision 与聊天授权。

**回归点**　从两个入口分别修改、删除事件记忆，派生关系被撤回，历史事件仍可看。普通记忆的直接 API 仍拒绝。

**定位**　[apps/server/src/chat-service.ts:193](../apps/server/src/chat-service.ts#L193) · [apps/server/src/important-memory.ts:119](../apps/server/src/important-memory.ts#L119) · [apps/server/src/event-evidence.ts:19](../apps/server/src/event-evidence.ts#L19)

**聊天改名与主人称呼** · `memory.names` · P2

rename_pet 修改已有名字时直接更新记忆。通用 update_memory 同时抑制旧来源并撤回依赖证据。对已用作证据的名字，两条入口的派生关系状态可能不同。 将已有名字的修正走共同的记忆替换路径，保留明确命名确认及账号称呼、宠物名的不同作用域。

**回归点**　先用名字记忆作为关系证据，再分别用两种工具改名，对比旧来源、关系、主人称呼、展示名和玩家 revision。

**定位**　[apps/server/src/important-memory.ts:77](../apps/server/src/important-memory.ts#L77) · [apps/server/src/important-memory.ts:120](../apps/server/src/important-memory.ts#L120) · [apps/server/src/event-evidence.ts:31](../apps/server/src/event-evidence.ts#L31)

**有证据的关系网络** · `memory.relations` · P3

关系写入连同实体解析、证据归属和替换版本都夹在记忆工具长分支中，读取和关系谓词已归属 relations 模块。 将原事务中的实体解析与关系更正移入现有关系模块，保留显式实体 ID 与证据过滤。

**回归点**　同名不同实体不合并。更正旧 revision、使用其他宠物实体、撤回来源后读取均按现有约束处理。

**定位**　[apps/server/src/important-memory.ts:133](../apps/server/src/important-memory.ts#L133) · [apps/server/src/important-memory.ts:144](../apps/server/src/important-memory.ts#L144) · [apps/server/src/relations.ts:4](../apps/server/src/relations.ts#L4)

**文本和图文对话及轮次历史** · `chat.turn` · P2

聊天房间重写当前宠物查找并加载该玩家全部宠物。分页游标只校验同账号的轮次，未确认该轮次属于当前房间。 复用当前宠物选择规则，将分页游标限定为本房间的可见轮次。

**回归点**　旧单宠且无 activePetId、历史同账号多宠、同秒多条消息翻页时，游标不得跳到另一只宠物的时间点。

**定位**　[apps/server/src/chat-service.ts:49](../apps/server/src/chat-service.ts#L49) · [apps/server/src/chat-service.ts:63](../apps/server/src/chat-service.ts#L63) · [apps/server/src/pet-lifetime.ts:74](../apps/server/src/pet-lifetime.ts#L74)

**受限聊天工具和模型代理** · `chat.tools` · P2

工具名白名单、发送给模型的 schema 与按字符串分发的处理分支需要同步维护，类型上缺少处理器穷尽检查。 使允许的工具名形成类型化集合，对处理器做完备性检查。保留代理对模型返回的工具调用独立校验。

**回归点**　全部 18 个声明都有处理器，未知名、意外工具调用和只输出文本的主动模式均继续拒绝。

**定位**　[apps/server/src/pet-model-proxy.ts:5](../apps/server/src/pet-model-proxy.ts#L5) · [apps/server/src/pet-agent.ts:68](../apps/server/src/pet-agent.ts#L68) · [apps/server/src/chat-service.ts:238](../apps/server/src/chat-service.ts#L238)

**增量直推、重连与逐字显示** · `chat.sse` · P2

每条连接约每 200 毫秒重读完整 streamState，含事务、会话、图片及表情装配。即使无状态变化，多连接也重复读库。 先测每连接每秒查询量。若为热点，改为轻量变化探测或同轮状态共读，仍独立校验各连接权限并保留跨进程回读。

**回归点**　对比空闲查询量与首字延迟。同 cursor 终态、异进程更新、重连、撤销会话和图片收尾都应可见。

**定位**　[apps/server/src/chat-stream.ts:16](../apps/server/src/chat-stream.ts#L16) · [apps/server/src/chat-stream.ts:168](../apps/server/src/chat-stream.ts#L168) · [apps/server/src/chat-service.ts:80](../apps/server/src/chat-service.ts#L80)

**停止、失败重试和删除轮次** · `chat.control` · P2

旧数据同账号拥有多个宠物时，删除入口按账号取得目标轮次，却按当前宠物的房间清理图片、推进 epoch 和取消在途对话，可能影响无关房间。 以目标轮次所属 petId 获取并锁定房间。若产品只允许当前房间操作，应先拒绝跨房间请求。

**回归点**　参考已有多宠旧档 fixture，删除旧轮次或拒绝该请求时，新房间 epoch、图片和在途回复都保持原值。

**定位**　[apps/server/src/chat-service.ts:131](../apps/server/src/chat-service.ts#L131) · [apps/server/src/chat-service.ts:153](../apps/server/src/chat-service.ts#L153) · [apps/server/src/chat-service.ts:159](../apps/server/src/chat-service.ts#L159) · [apps/server/test/pet-lifetime.integration.test.ts:83](../apps/server/test/pet-lifetime.integration.test.ts#L83)

**聊天表情选择、旧协议兼容与管理** · `chat.faces` · P1

表情选择允许关联已完成的聊天轮次，核对当前宠物但未核对存活。聊天先完成、宠物随后离世时，晚到选择仍可能提交新表情。旧素材任务已有 petCanAct 检查。 在选择前和持锁发布前复用活体当前宠校验，保留归属、attempt、外观和会话检查。

**回归点**　模拟轮次已完成、选择被延迟、此时离世。旧任务应作废且不改变表情修订，历史表情仍可读。

**定位**　[apps/server/src/chat-expression-decisions.ts:23](../apps/server/src/chat-expression-decisions.ts#L23) · [apps/server/src/chat-expression-decisions.ts:124](../apps/server/src/chat-expression-decisions.ts#L124) · [apps/server/src/chat-expressions.ts:49](../apps/server/src/chat-expressions.ts#L49) · [apps/server/src/pet-lifetime.ts:108](../apps/server/src/pet-lifetime.ts#L108)

**录音转写与编辑后发送** · `chat.speech` · P2

每 15 秒清空所有超过 15 分钟的转写文本，where 未排除已为空的行，历史任务越多，重复 UPDATE 越多。 只更新未清空文字的过期记录，保留原清空和取消语义。

**回归点**　创建过期、空文本与新任务，重复清理时第二次影响行数为零，转写成功仍需主人确认后发送。

**定位**　[apps/server/src/speech-service.ts:42](../apps/server/src/speech-service.ts#L42) · [apps/server/src/speech-service.ts:73](../apps/server/src/speech-service.ts#L73) · [apps/server/test/chat.integration.test.ts:187](../apps/server/test/chat.integration.test.ts#L187)

**旧向量记忆工具链** · `memory.legacy` · P3

在线 ChatService 注入 CatLifeService 而未使用。Mem0Gateway 只在销毁时 close。独立向量库验收脚本确实调用重建等操作。 移除在线聊天构造器的无用依赖和测试桩，保留独立旧工具与历史数据。退役整条工具链另行决定。

**回归点**　正常聊天不启动向量子进程。兼容脚本仍能独立构建，当前聊天继续只写重点记忆。

**定位**　[apps/server/src/app.module.ts:143](../apps/server/src/app.module.ts#L143) · [apps/server/src/chat-service.ts:41](../apps/server/src/chat-service.ts#L41) · [apps/server/src/chat-service.ts:47](../apps/server/src/chat-service.ts#L47) · [scripts/check-pet-memory.mjs:11](../scripts/check-pet-memory.mjs#L11)


<a id="category-7"></a>

### 图片、表达与明信片

**私有图片上传、预览、撤销和系统相册** · `image.media` · P2

每次清理都重新枚举、尝试删除所有历史软删除文件，并把全部有效素材 ID 读入内存后扫描目录，资源量越大每轮固定成本越高。 让删除队列分批且可重试，仅对未完成的物理清理做工作。孤儿对账与日常清理分开运行。

**回归点**　文件已删、两份文件只删一半、进程中断和上传未提交时均能恢复。以大目录比较每轮扫描量。

**定位**　[apps/server/src/image-service.ts:332](../apps/server/src/image-service.ts#L332) · [apps/server/src/image-store.ts:47](../apps/server/src/image-store.ts#L47)

**聊天画图、改图、创作提议和主动赠图** · `image.chat-generate` · P2

模型提示中计算 giftEligible 未排除明确生图请求，工具执行时会排除。同一轮可能被告知可主动赠图又被拒绝。 共用纯函数计算明确请求和赠图候选。当日额度仍在事务内以唯一键作最终裁决。

**回归点**　纯文本明确画图、附图但未请求、随机阈值、同日再次赠图四种情形，提示与工具的静态资格一致。

**定位**　[apps/server/src/chat-service.ts:284](../apps/server/src/chat-service.ts#L284) · [apps/server/src/image-service.ts:141](../apps/server/src/image-service.ts#L141)

**生图后台队列、预算和异常恢复** · `image.queue` · P2

任务提交用数据库时间。保存退避、滞留回收与到期扫描分别用应用进程时钟。多实例或加速业务时钟时，同一任务的到期判断会偏移。 任务持久化时间和 due/stranded 查询采用同一业务时钟。HTTP 超时及本地清理节奏仍使用经过时间。

**回归点**　模拟数据库与进程时钟有偏差，验证已提交不误入 unknown、保存退避按期重试且不重复买图。

**定位**　[apps/server/src/image-service.ts:307](../apps/server/src/image-service.ts#L307) · [apps/server/src/image-service.ts:315](../apps/server/src/image-service.ts#L315) · [apps/server/src/image-service.ts:322](../apps/server/src/image-service.ts#L322) · [apps/server/src/image-service.ts:256](../apps/server/src/image-service.ts#L256)

**明信片共享图库和个体画面** · `image.postcards` · P2

图库预选、生成失败回退与最终资产写入分别判断 individual: 前缀和账号范围。前两处重复外观、目的地、主题和风格组合。 将图库键及其归属选择封装成一个纯函数。领取资格仍在下载入口独立验证。

**回归点**　默认三花可跨账号复用，个体素材隔离且领取后才可读。预选和失败回退返回同一匹配范围。

**定位**　[apps/server/src/postcard-images.ts:8](../apps/server/src/postcard-images.ts#L8) · [apps/server/src/image-service.ts:213](../apps/server/src/image-service.ts#L213) · [apps/server/src/image-service.ts:297](../apps/server/src/image-service.ts#L297)

**可复用静态姿势制作与审核** · `image.held-pose` · P1

旧静态姿势的付费预占与供应商调用前只比对外观，没有活体当前宠检查。若入队后离世，仍可能产生费用，最后审核才拒绝。 在持锁领取并预占预算前核验 petCanAct，对死亡或非当前宠确定终态。已发出的请求按原账本结算。

**回归点**　旧外观宠物排队后告别或换宠，provider 调用和预占均为零。已发出后告别仍可正确对账。

**定位**　[apps/server/src/generation-workflow.ts:84](../apps/server/src/generation-workflow.ts#L84) · [apps/server/src/generation-workflow.ts:111](../apps/server/src/generation-workflow.ts#L111) · [apps/server/src/generation-workflow.ts:183](../apps/server/src/generation-workflow.ts#L183) · [apps/server/src/pet-birth.ts:312](../apps/server/src/pet-birth.ts#L312)

**个体定制动作及聊天表情** · `image.personal-motion` · P2

个体动作在 GenerationWorkflow 识别、在 PetBirthService.actionTick 执行。后者同时管出生、成长和定制制作。它已有领取与发布两次校验和独立美术预算。 按 individual-motion-v1 提取专用执行器，共享现有图帧和账本逻辑，保持与静态姿势人工审核的区别。

**回归点**　外观更替或告别时晚到素材不发布。已返回图的本地加工可以恢复，不重复扣费。GIF、静帧及动作清单均匹配原外观。

**定位**　[apps/server/src/generation-workflow.ts:46](../apps/server/src/generation-workflow.ts#L46) · [apps/server/src/pet-birth.ts:302](../apps/server/src/pet-birth.ts#L302) · [apps/server/src/pet-birth.ts:346](../apps/server/src/pet-birth.ts#L346)


<a id="category-8"></a>

### 移动端界面与平台

**登录、读档和首屏启动交接** · `mobile.entry` · P2

读档、出生、纪念、私人立绘和首帧等待由两套布尔判断控制启动遮罩和下面的页面。引擎另有物理像素匹配、超时和迟到帧恢复。 从 Home 提取纯函数，统一算出启动页面及遮罩条件，保留引擎对实际呈现的确认和原生单次交接。

**回归点**　覆盖恢复失败、无存档、旧账号迟到回调、原图未到和首帧超时后恢复。

**定位**　[apps/mobile/src/AppShell.tsx:313](../apps/mobile/src/AppShell.tsx#L313) · [apps/mobile/src/AppShell.tsx:325](../apps/mobile/src/AppShell.tsx#L325) · [apps/mobile/src/game/GameSurface.tsx:19](../apps/mobile/src/game/GameSurface.tsx#L19) · [apps/mobile/__tests__/App.test.tsx:344](../apps/mobile/__tests__/App.test.tsx#L344)

**室内家园、四入口导航与体征** · `mobile.home` · P2

路由名分别写在 screens 与 PageName，底栏、抽屉和纪念页可访问性又各自维护名字。聊天是底栏入口却需独立栈行为，不能简化成统一 tab 切换。 由一份有类型的路由表派生页面名、展示方式和底栏规则，保留聊天跳转与旧 door/auth 指令的既有语义。

**回归点**　四个入口往返、系统返回、滚动/草稿保留、纪念页只读，Godot 宿主保持挂载。

**定位**　[apps/mobile/src/AppShell.tsx:50](../apps/mobile/src/AppShell.tsx#L50) · [apps/mobile/src/AppShell.tsx:63](../apps/mobile/src/AppShell.tsx#L63) · [apps/mobile/src/AppShell.tsx:259](../apps/mobile/src/AppShell.tsx#L259) · [apps/mobile/src/screens/Pages.tsx:17](../apps/mobile/src/screens/Pages.tsx#L17)

**动效、显示与账号设置** · `mobile.preferences` · P2

根组件和多个子组件分别订阅系统减少动态。根组件在异步初值返回时直接覆盖状态，现有 hook 则保护已收到的新事件，两者可能短时不一致。 复用一处系统偏好订阅及其竞态保护，再组合用户持久偏好。保留无 Provider 的独立组件能力。

**回归点**　初值延迟时插入系统切换、偏好写入失败、前后台切换和历史 preferences-v1 缺字段。

**定位**　[apps/mobile/src/AppShell.tsx:202](../apps/mobile/src/AppShell.tsx#L202) · [apps/mobile/src/AppShell.tsx:206](../apps/mobile/src/AppShell.tsx#L206) · [apps/mobile/src/components/useMotionPreference.ts:10](../apps/mobile/src/components/useMotionPreference.ts#L10) · [apps/mobile/src/AppShell.tsx:344](../apps/mobile/src/AppShell.tsx#L344)

**安全凭据、快照验形与操作回执** · `mobile.recover` · P2

旅行、环境、生命及聊天各自判断何时清除本地回执。环境路径会把 HTTP 4xx 的 INVALID_RESPONSE 视为明确拒绝，旅行/生命/聊天则保留。出生暂停和天气关闭另有明确特例。 提取确认、明确拒绝、结果未知的纯分类函数。保留各自成功验形、已有磁盘键/格式和服务端业务特例。

**回归点**　同一组异常响应对比各路径，覆盖格式损坏的 4xx、401、429、超时、切号、崩溃后原键重放。

**定位**　[apps/mobile/src/session/Session.ts:245](../apps/mobile/src/session/Session.ts#L245) · [apps/mobile/src/session/Session.ts:430](../apps/mobile/src/session/Session.ts#L430) · [apps/mobile/src/session/Session.ts:474](../apps/mobile/src/session/Session.ts#L474) · [apps/mobile/src/session/Session.ts:728](../apps/mobile/src/session/Session.ts#L728)

**双端原生 HTTP、SSE 和校验素材缓存** · `mobile.native` · P2

桥接接口将资源缓存定义为可选，createSession 与 loadContent 均判断能力存在，但 nativePlatform 总返回一个函数。缺少 cacheAsset 的旧原生壳仍被判断为支持。 像已有 SSE 和相册桥接一样，在适配层验证原生方法后再暴露可选能力。

**回归点**　模拟模块缺单个方法时能力应为 undefined。双平台原生实现、哈希失败与静态海报回退。

**定位**　[apps/mobile/src/session/platform.ts:34](../apps/mobile/src/session/platform.ts#L34) · [apps/mobile/src/session/platform.ts:50](../apps/mobile/src/session/platform.ts#L50) · [apps/mobile/src/session/platform.ts:57](../apps/mobile/src/session/platform.ts#L57) · [apps/mobile/src/session/Session.ts:405](../apps/mobile/src/session/Session.ts#L405)

**移动行囊、旅行计时和归来结果** · `mobile.travel` · P3

行囊再次列出目录中的两种测试物品。旅行页面在无旅程或已可领取时也永久按秒重渲染，直到组件卸载。 在目录中明确允许装入行囊的物品及顺序。只在可见且旅行中的页面启动倒计时。

**回归点**　库存不足/离线禁止出发、回到前台重算、倒计时到零仍须等待服务端 READY_TO_CLAIM。

**定位**　[apps/mobile/src/screens/Pages.tsx:160](../apps/mobile/src/screens/Pages.tsx#L160) · [apps/mobile/src/screens/shared.tsx:110](../apps/mobile/src/screens/shared.tsx#L110) · [apps/mobile/src/screens/Pages.tsx:273](../apps/mobile/src/screens/Pages.tsx#L273) · [apps/mobile/src/session/Session.ts:93](../apps/mobile/src/session/Session.ts#L93)

**移动旅行信箱与全屏原图** · `mobile.album` · P2

列表在前台打开时每次请求结束 1 秒后再拉，即使全部图片已完成。详情已经按所选图片是否制作中停止轮询。 依据页面焦点和待制作状态决定刷新频率，进入/领取后重读首页，保留分页游标、拼接与去重逻辑。

**回归点**　稳定列表空闲请求数、制作完成更新、领取后出现新卡、已翻页时新卡插入与回前台刷新。

**定位**　[apps/mobile/src/screens/useTravelPostcards.ts:39](../apps/mobile/src/screens/useTravelPostcards.ts#L39) · [apps/mobile/src/screens/useTravelPostcards.ts:50](../apps/mobile/src/screens/useTravelPostcards.ts#L50) · [apps/mobile/src/screens/TravelMailbox.tsx:95](../apps/mobile/src/screens/TravelMailbox.tsx#L95) · [apps/mobile/src/screens/TravelMailbox.tsx:157](../apps/mobile/src/screens/TravelMailbox.tsx#L157)

**聊天输入、历史、附件与消息交互** · `mobile.chat-ui` · P1

聊天与出生共用的多图上传先发请求、后检查页面身份。切换账号时，旧批次的首张结束后仍会提交下一张，可能使用新账号的凭据发送私人图片。 把整批上传绑定到发起会话，在每张发送前检查身份与页面有效性。失效即结束批次，并限制旧任务只能释放自己的锁。

**回归点**　首张请求等待期间切换账号或离开出生页，断言旧批次后续请求数为零，新账号可单独上传。

**定位**　[apps/mobile/src/screens/Images.tsx:62](../apps/mobile/src/screens/Images.tsx#L62) · [apps/mobile/src/screens/Images.tsx:74](../apps/mobile/src/screens/Images.tsx#L74) · [apps/mobile/src/screens/ChatPage.tsx:89](../apps/mobile/src/screens/ChatPage.tsx#L89) · [apps/mobile/src/screens/BirthPage.tsx:29](../apps/mobile/src/screens/BirthPage.tsx#L29) · [apps/mobile/src/session/Session.ts:699](../apps/mobile/src/session/Session.ts#L699) · [apps/mobile/src/session/Session.ts:68](../apps/mobile/src/session/Session.ts#L68)

**位置、麦克风、拍照与相册的原生授权交接** · `mobile.device-permissions` · P2

定位在适配层处理 Android 授权，录音却由聊天页面直接请求权限。桥接无条件包装录音方法，导致页面的可选能力检查无法识别实际缺失的方法。 将录音能力探测、Android 请求授权与原生错误归一放回 PlatformBridge。相册选择保留系统选择器语义。

**回归点**　缺少录音方法时隐藏入口，拒绝后仍能打字，批准后只启动一次，切后台清理，定位拒绝可重试。

**定位**　[apps/mobile/src/session/platform.ts:64](../apps/mobile/src/session/platform.ts#L64) · [apps/mobile/src/screens/ChatPage.tsx:211](../apps/mobile/src/screens/ChatPage.tsx#L211) · [apps/mobile/src/screens/ChatPage.tsx:214](../apps/mobile/src/screens/ChatPage.tsx#L214) · [apps/mobile/src/screens/Images.tsx:70](../apps/mobile/src/screens/Images.tsx#L70)

**流式 Markdown、可选文字和对话无障碍操作** · `mobile.chat-markdown` · 保留

Markdown 解析计算可见字符范围，逐字展示按字素分组。长链接的 URL 长度不应消耗展示配额。两个阶段已有不同职责及测试。 保留 AST 与播放位置的分层，后续性能优化先测长段落增量到达时的解析耗时。

**回归点**　长链接、组合字符、历史文本回收、收到修正后的可见前缀与屏幕阅读器链接。

**定位**　[apps/mobile/src/components/chat/ChatMessageText.tsx:18](../apps/mobile/src/components/chat/ChatMessageText.tsx#L18) · [apps/mobile/src/components/chat/ChatMessageText.tsx:80](../apps/mobile/src/components/chat/ChatMessageText.tsx#L80) · [apps/mobile/src/components/chat/usePacedReply.ts:15](../apps/mobile/src/components/chat/usePacedReply.ts#L15) · [apps/mobile/__tests__/ChatMessageText.test.tsx:154](../apps/mobile/__tests__/ChatMessageText.test.tsx#L154)

**聊天与旅行图片原图查看、缩放和保存状态** · `mobile.image-viewer` · 保留

聊天与旅行已经复用 ImageViewer。相册写入由调用方设置 download，保存回调按账号、图片与可见性隔离，缩放单列为 ZoomImage。 延续现有复用点，不为旅行另建查看器。保持当前调用方各自控制下载入口。

**回归点**　横竖屏和边界缩放、重复保存只发一次、授权失败后重试、切号丢弃晚到反馈。

**定位**　[apps/mobile/src/components/chat/ImageViewer.tsx:12](../apps/mobile/src/components/chat/ImageViewer.tsx#L12) · [apps/mobile/src/components/chat/ImageViewer.tsx:19](../apps/mobile/src/components/chat/ImageViewer.tsx#L19) · [apps/mobile/src/screens/TravelMailbox.tsx:52](../apps/mobile/src/screens/TravelMailbox.tsx#L52) · [apps/mobile/__tests__/Images.test.tsx:175](../apps/mobile/__tests__/Images.test.tsx#L175)


<a id="category-9"></a>

### Godot 场景与旧客户端

**嵌入式分层小屋与原生桥接** · `godot.rn` · P2

发送命令为 Record<string,unknown>，命令名/字段拼写得等到 GDScript dispatch 才能发现。返回方向对五类事件的验形集中在一个长表达式中。 把 RN 发送端收束为带 type 的联合类型，按事件种类拆小验形函数。保留 Godot 对跨桥 JSON 的运行时检查。

**回归点**　双端对照同一套命令与事件样例，覆盖拒绝未知类型、物理像素首帧、旧房间消息和前后台。

**定位**　[apps/mobile/src/game/engine.ts:29](../apps/mobile/src/game/engine.ts#L29) · [apps/mobile/src/game/engine.ts:36](../apps/mobile/src/game/engine.ts#L36) · [apps/mobile/src/game/GameSurface.tsx:49](../apps/mobile/src/game/GameSurface.tsx#L49) · [apps/godot/scripts/rn_scene.gd:41](../apps/godot/scripts/rn_scene.gd#L41)

**动作落位、外观换帧和静态回退** · `godot.versions` · P2

直接摆放和重置都由 CatLife 跨节点改宠物速度、待走路状态、可见性并调用 _set_state。取消已有移动与摆姿的规则散在两个脚本。 给 Pet 增加一个语义明确的直接摆姿方法，集中清理移动状态。保留外观版本比对、帧哈希验证和静态回退。

**回归点**　旧移动意图不会产生 arrived、吃饭与睡觉落位、旧月外观拒绝，动态帧失败保留当前形象。

**定位**　[apps/godot/scripts/cat_life.gd:49](../apps/godot/scripts/cat_life.gd#L49) · [apps/godot/scripts/cat_life.gd:99](../apps/godot/scripts/cat_life.gd#L99) · [apps/godot/scripts/pet.gd:90](../apps/godot/scripts/pet.gd#L90) · [apps/godot/scripts/cat_life.gd:150](../apps/godot/scripts/cat_life.gd#L150)

**数据驱动场景、遮挡、碰撞与互动** · `godot.rooms` · 保留

房间与设施已有 JSON 描述、独立验形与统一渲染入口。室内和庭院分别定义遮挡、互动点和导航区域，文件相似不代表布局可互换。 保持场景配置与渲染分离，后续添加房间继续复用验形及场景测试。

**回归点**　各房间定义、导航可达、层级遮挡、热点与门口目标，以及独立客户端与嵌入式的实际布局。

**定位**　[apps/godot/scripts/game_data.gd:54](../apps/godot/scripts/game_data.gd#L54) · [apps/godot/scripts/game_data.gd:129](../apps/godot/scripts/game_data.gd#L129) · [apps/godot/scripts/room.gd:20](../apps/godot/scripts/room.gd#L20) · [apps/godot/tests/check.gd:145](../apps/godot/tests/check.gd#L145)

**多方向移动、休息过渡和暖房演出** · `godot.animations` · 保留

起卧过渡已集中在开始/结束方法，需同时考虑排队走路、下一活动、缺少动作片和少动效。抽成每个姿势一个类会分散这些转移条件。 优先通过上一项的摆姿入口隔离嵌入模式，保留旧宠物本地走路与过渡。

**回归点**　起身中再走、卧倒时收到新活动、缺过渡片及减少动态。保持旧版动作时序。

**定位**　[apps/godot/scripts/pet.gd:203](../apps/godot/scripts/pet.gd#L203) · [apps/godot/scripts/pet.gd:224](../apps/godot/scripts/pet.gd#L224) · [apps/godot/scripts/pet.gd:233](../apps/godot/scripts/pet.gd#L233) · [apps/godot/tests/transitions.gd:10](../apps/godot/tests/transitions.gd#L10)

**独立 Godot 旧账号及旅行客户端** · `godot.legacy-app` · P2

独立 Godot 用 username 注册和登录，当前后端要求 email。清单已有此分叉，场景验收不能证明当前认证链路可用。 列入退役候选。先核对旧无邮箱账号及设备回执接续，再决定是否停止分发或移除独立壳。共享的 RN 场景和服务端存档接口另行列明。

**回归点**　按选定边界跑注册、登录、重登与恢复回执，独立场景回归继续保留。

**定位**　[apps/godot/scripts/game_session.gd:111](../apps/godot/scripts/game_session.gd#L111) · [apps/godot/scripts/wire.gd:10](../apps/godot/scripts/wire.gd#L10) · [apps/server/src/app.module.ts:45](../apps/server/src/app.module.ts#L45) · [apps/server/src/app.module.ts:51](../apps/server/src/app.module.ts#L51)

**旧 Web 小屋、散步与行囊预览** · `web.preview` · 保留

历史 Pixi 预览本地记录页面和行囊状态，动作推进已拆成可测试纯函数。与后端权威旅行共享状态机将混淆演示稿的本地操作。 列入退役候选。先核对预览分发渠道、素材消费者及剩余审稿用途，保留可恢复版本供移除决定使用。

**回归点**　加载原始素材、房间切换、减少动态、行囊预览。验证历史预览构建。

**定位**　[apps/client/src/main.tsx:30](../apps/client/src/main.tsx#L30) · [apps/client/src/pets/PetStage.tsx:15](../apps/client/src/pets/PetStage.tsx#L15) · [apps/client/src/pets/model.ts:94](../apps/client/src/pets/model.ts#L94) · [apps/client/test/pet.test.mjs:11](../apps/client/test/pet.test.mjs#L11)

**旧 Web 宠物素材包导入** · `web.import` · P3

纹理键可指向相同文件，导入循环逐纹理建立 Object URL 再按文件名覆盖。覆盖掉的 URL 后续无法被 dispose 撤销。 退役评估期间记录这处对象 URL 泄漏。如果仍有使用者，按唯一文件名共享 URL 并在退出时释放。

**回归点**　两个纹理引用同图时统计创建与回收次数，再覆盖中途解码失败与替换宠物。

**定位**　[apps/client/src/pets/model.ts:53](../apps/client/src/pets/model.ts#L53) · [apps/client/src/pets/load.ts:44](../apps/client/src/pets/load.ts#L44) · [apps/client/src/pets/load.ts:52](../apps/client/src/pets/load.ts#L52)


<a id="category-10"></a>

### 工程、构建与运维

**API 入口、请求保护与就绪探针** · `ops.http` · P2

大请求鉴权按中间件路径匹配，大小上限却用含查询串的 originalUrl 全串相等判断。同一媒体或语音路径带查询参数会被按普通请求限制为 16 KiB。 统一按路由路径选取上限，维持媒体鉴权发生在解析大请求体之前。

**回归点**　带与不带查询参数的同一合法请求按相同上限处理。各上限边界、拒绝码及鉴权顺序独立断言。

**定位**　[apps/server/src/bootstrap.ts:28](../apps/server/src/bootstrap.ts#L28) · [apps/server/src/bootstrap.ts:33](../apps/server/src/bootstrap.ts#L33) · [apps/server/test/integration.test.ts:40](../apps/server/test/integration.test.ts#L40)

**数据库迁移、完整性和最小权限定档** · `ops.db` · P2

64 个模型均有授权条目。清理 BehaviorRun 用 UPDATE 擦除轨迹，授权样板还给了 DELETE。CI 用初始化数据库的同一账户运行迁移和集成用例。就绪检查另存一份迁移名清单。 先用受限运行角色走代表性写入，再评估收窄 BehaviorRun 权限。比较迁移目录与就绪清单，发现新增迁移遗漏。

**回归点**　受限角色可创建事件证据、清轨迹、删中间图，不能任意删除行为记录。缺迁移时 ready 返回 503。

**定位**　[ops/grant-runtime.sql:20](../ops/grant-runtime.sql#L20) · [apps/server/src/behavior-scheduler.ts:56](../apps/server/src/behavior-scheduler.ts#L56) · [apps/server/src/database.ts:5](../apps/server/src/database.ts#L5) · [apps/server/src/service.ts:228](../apps/server/src/service.ts#L228) · [.github/workflows/backend.yml:36](../.github/workflows/backend.yml#L36)

**独立后台处理、开关与灰度** · `ops.worker` · P2

API 与 worker 分别组装 Companion、生命事件、主动表达和生成服务，供应商、开关组合需要改两次。worker 的并行通道让生命时钟能在慢推理期间继续运行。 提取共用构造函数，分别保留 HTTP 进程和 worker 启停、信号处理及通道调度。

**回归点**　同一配置生成等价依赖。慢生图不会阻塞生命推进。关闭新事件仍能收束旧卡。

**定位**　[apps/server/src/app.module.ts:132](../apps/server/src/app.module.ts#L132) · [apps/server/src/life-worker.ts:22](../apps/server/src/life-worker.ts#L22) · [apps/server/src/life-worker.ts:31](../apps/server/src/life-worker.ts#L31)

**部署和代理样板** · `ops.deploy` · P2

两个 systemd 样板有不同工作目录、可写目录，而默认媒体路径从进程工作目录解析。照样板启动时，两进程可能无法访问同一份新素材。实际部署覆盖值未知。 在部署样板为两服务声明同一绝对媒体路径和所需文件权限，保留不同的启动命令与 HTTP 代理配置。

**回归点**　用同一测试素材验证 API 写入后 worker 可读、worker 产物可经 API 读取。

**定位**　[ops/wanpet-dev.service:9](../ops/wanpet-dev.service#L9) · [ops/wanpet-life-worker.service:8](../ops/wanpet-life-worker.service#L8) · [ops/wanpet-life-worker.service:16](../ops/wanpet-life-worker.service#L16) · [apps/server/src/config.ts:126](../apps/server/src/config.ts#L126)

**运行轨迹、素材审核和费用指标** · `ops.observe` · P3

审核与对账命令重复构造相同的服务依赖。生成记录与个体美术调用使用不同的账项标识、金额上限和对账入口。 只复用 CLI 的服务构造。保留按账本区分的命令、成本上限及审核哈希。

**回归点**　已有回执重复对账、错哈希审核、过期轨迹及只读费用报表。

**定位**　[scripts/companion-operator.mjs:19](../scripts/companion-operator.mjs#L19) · [scripts/companion-operator.mjs:23](../scripts/companion-operator.mjs#L23) · [scripts/companion-operator.mjs:35](../scripts/companion-operator.mjs#L35) · [ops/pet-life-metrics.sql:23](../ops/pet-life-metrics.sql#L23)

**共享公开协议与运行时验形** · `ops.contracts` · P2

同为服务端 UUID，日常快照允许任意 36 位小写十六进制或连字符组合，聊天和生图限定分段，生命协议还允许大写。类型检查覆盖不了差异。 确认协议所接受的 UUID 后复用小型运行时校验器。宠物路径归属、版本绑定、事件卡操作白名单保留在各自协议层。

**回归点**　用正常、历史大小写、错误分段、错误资源归属的示例跑四类协议。

**定位**　[apps/mobile/src/session/chat-wire.ts:5](../apps/mobile/src/session/chat-wire.ts#L5) · [apps/mobile/src/session/companion-wire.ts:6](../apps/mobile/src/session/companion-wire.ts#L6) · [apps/mobile/src/session/lifetime-wire.ts:5](../apps/mobile/src/session/lifetime-wire.ts#L5) · [apps/mobile/src/session/image-wire.ts:3](../apps/mobile/src/session/image-wire.ts#L3)

**移动 Godot 资源打包、原生交付与 Metro** · `ops.mobile-build` · P2

移动场景反复向固定暂存目录复制当前白名单，导出使用 all_resources。移出白名单的旧资源如果还留在目录中，增量包可能区别于干净构建。APK 核对的是导出目录与包内文件。 在独立的干净暂存目录准备当前导出，或按实际清单清理遗留源文件。引擎导入缓存与源资源分别处理。

**回归点**　先构建含某素材的版本，再从清单移除，对比增量构建与干净构建的资源集合及内容。

**定位**　[scripts/prepare-rn-game.mjs:8](../scripts/prepare-rn-game.mjs#L8) · [scripts/prepare-rn-game.mjs:47](../scripts/prepare-rn-game.mjs#L47) · [scripts/build-rn-game.mjs:9](../scripts/build-rn-game.mjs#L9) · [scripts/check-rn-apk.py:23](../scripts/check-rn-apk.py#L23)

**本地自动测试与 CI 门禁** · `ops.qa` · P2

现有 workflow 运行后端单元、数据库集成及 Godot 4.7.2 检查。RN 会话和 Jest 已有本地命令，但目前不在这份 CI 中。根 typecheck 已覆盖 RN。 把已有移动测试命令接入 CI，独立设置嵌入引擎的桥接回归。旧客户端的门禁按退役评估调整。

**回归点**　改动 Session 或桥接协议时，对应测试应在 PR 返回结果。

**定位**　[.github/workflows/backend.yml:34](../.github/workflows/backend.yml#L34) · [.github/workflows/backend.yml:47](../.github/workflows/backend.yml#L47) · [package.json:40](../package.json#L40) · [apps/mobile/package.json:9](../apps/mobile/package.json#L9)

**模型、HTTP 和预览验收脚本** · `ops.smoke` · P3

两个模型冒烟脚本自行读取密钥、默认模型和地址来构造同一 Agent。脚本中的合成输入和工具结果各自有意义。 仅共享构造测试 Agent 的配置读取和输出脱敏，保留每个能力的断言和显式运行入口。

**回归点**　用本地替身验证自定义模型和地址在两个入口均生效。

**定位**　[scripts/check-pet-chat-model.mjs:4](../scripts/check-pet-chat-model.mjs#L4) · [scripts/check-pet-images-model.mjs:31](../scripts/check-pet-images-model.mjs#L31) · [apps/server/src/config.ts:51](../apps/server/src/config.ts#L51)

**制作视频、图集、透明帧与资源来源校验** · `ops.art-tools` · P3

三条图集流水线重复缩放帧、写哈希与来源记录，行走分图集和生活动作的布局、落脚点各有要求。 提取可独测的帧缩放、校验与来源记录函数，各动作策略继续决定排版和锚点。

**回归点**　用既有小帧序列比对帧数、时长、锚点、透明度和来源字段。

**定位**　[scripts/pack-video-runtime.py:21](../scripts/pack-video-runtime.py#L21) · [scripts/pack-video-life.py:13](../scripts/pack-video-life.py#L13) · [scripts/pack-video-transitions.py:12](../scripts/pack-video-transitions.py#L12)

**八小时推进宠物一年的隔离观测** · `ops.life-year-clock` · P2

年度观测和 Xcode fixture 都直接替换已编译模块导出的 databaseNow，依赖 CommonJS 绑定和独立进程的导入顺序。正式逻辑用数据库 clock_timestamp 避免锁等待后计时过早。 在测试装配处提供显式时钟入口，保留正式事务内从 PostgreSQL 取时的语义。

**回归点**　同样的跨月、周年和锁等待样例，在测试时钟与正式数据库时钟下各验证相应约束。

**定位**　[scripts/life-year/live.cjs:61](../scripts/life-year/live.cjs#L61) · [scripts/life-year/live.cjs:67](../scripts/life-year/live.cjs#L67) · [apps/mobile/test/xcode/fixture.cjs:30](../apps/mobile/test/xcode/fixture.cjs#L30) · [apps/server/src/database.ts:11](../apps/server/src/database.ts#L11)

**上海历史天气与地震资讯回放** · `ops.life-year-world` · P2

资讯回放先自增内存游标，再逐项 upsert。若写库期间出错，同进程下次调用会从下一条继续，漏记这一条。 该档案事件处理成功后再推进游标。保留稳定来源 ID，并确保重试不会重复写入有效观测。

**回归点**　本地替身让第一次写入失败，第二次仍处理同一原始事件，成功后再读下一条。

**定位**　[scripts/life-year/world.cjs:56](../scripts/life-year/world.cjs#L56) · [scripts/life-year/world.cjs:59](../scripts/life-year/world.cjs#L59) · [scripts/life-year/world.cjs:63](../scripts/life-year/world.cjs#L63)

**年度观测时间线与生命档案导出** · `ops.life-year-record` · P3

审计与导出各自读取 JSONL。审计舍去尾部未完成的一行，导出对每行直接 JSON.parse，边写边读取时行为不同。 共用逐行读取函数，明确跟踪中的运行和已封存运行各用什么完整性策略。

**回归点**　完整末行、未写完的尾行、文件中间损坏三种输入，审计与导出有明确结果。

**定位**　[scripts/life-year/audit.cjs:12](../scripts/life-year/audit.cjs#L12) · [scripts/life-year/export-lives.cjs:15](../scripts/life-year/export-lives.cjs#L15) · [scripts/life-year/record.cjs:15](../scripts/life-year/record.cjs#L15)

**年度观测的外部请求记录、费用估算与实账** · `ops.life-year-cost` · P3

费用报告和离线审计分别实现 8 位十进制定点换算。前者按币种汇总，后者只取 USD。TokenHub 缺 usage 已单独标识。 提取金额解析纯函数，在两个消费者保留各自的币种过滤和缺回执计数。

**回归点**　混合币种、零值、8 位小数、缺 usage 和缺实账时，核对两份报告。

**定位**　[scripts/life-year/providers.cjs:117](../scripts/life-year/providers.cjs#L117) · [scripts/life-year/audit.cjs:47](../scripts/life-year/audit.cjs#L47)

**iOS 原生端到端回归与结果包** · `ops.xcode-e2e` · P2

Xcode 的测试服务直接改写时钟导出、聊天 agent 和 Jev 方法。内部成员重命名可能让夹具与生产装配失配。真实 HTTP、数据库和原生 UI 是这条链的验收价值。 优先复用年度观测的时钟注入切片，给模型与选择器使用显式测试装配，保留专属数据库、模拟器标识和结果包。

**回归点**　同一套 XCTest 验证出生、原生 SSE、断线与纪念。确认测试控制入口只存在于 fixture。

**定位**　[apps/mobile/test/xcode/fixture.cjs:30](../apps/mobile/test/xcode/fixture.cjs#L30) · [apps/mobile/test/xcode/fixture.cjs:44](../apps/mobile/test/xcode/fixture.cjs#L44) · [apps/mobile/test/xcode/fixture.cjs:49](../apps/mobile/test/xcode/fixture.cjs#L49) · [apps/mobile/test/xcode/run.sh:69](../apps/mobile/test/xcode/run.sh#L69)

**聊天流端到端时序诊断** · `ops.chat-stream-diagnostics` · 保留

服务端记录模型、数据库与 SSE 时间点，原生记录各自收流与落盘。有关执行阶段和线程的差异，跨语言实现有必要。 保留各端适配和上限，只共享可对照的脱敏事件样例及 trace 关联约定。

**回归点**　两端校验相同匿名 trace、数值字段、文件上限和轮转。诊断日志中不出现聊天正文。

**定位**　[apps/server/src/chat-stream-timing.ts:12](../apps/server/src/chat-stream-timing.ts#L12) · [apps/mobile/ios/WanpetMobile/WanpetChatStream.mm:31](../apps/mobile/ios/WanpetMobile/WanpetChatStream.mm#L31) · [apps/mobile/android/app/src/main/java/com/wanpetmobile/ChatTimingLog.kt:7](../apps/mobile/android/app/src/main/java/com/wanpetmobile/ChatTimingLog.kt#L7)

**双端发行配置、隐私清单和签名边界** · `ops.native-release-scope` · P2

Android 的 release 当前也引用 debug signingConfig。能产出 release 构建不能作为已完成发行签名的判断。 将本地 QA 构建与正式签名输入分开，等发版方案确认再在发布任务里校验签名身份。

**回归点**　保留 Debug/QA 安装体验，发版制品用预期签名验证，隐私清单随包检查。

**定位**　[apps/mobile/android/app/build.gradle:101](../apps/mobile/android/app/build.gradle#L101) · [apps/mobile/android/app/build.gradle:116](../apps/mobile/android/app/build.gradle#L116) · [apps/mobile/android/app/src/debug/AndroidManifest.xml:6](../apps/mobile/android/app/src/debug/AndroidManifest.xml#L6)

**运行配置校验与供应商开关** · `ops.runtime-options` · P2

loadConfig(env) 已校验 PET_NEWS_ENABLED，但没有将结果交给 worker。worker 又从进程环境读取。注入的配置与实际启动的通道可不一致。 将已解析的新闻开关加入配置对象，由 worker 直接消费。保持现有缺省启用语义和非法值报错。

**回归点**　显式 true、false、缺省与非法值覆盖到实际是否注册 news 通道。

**定位**　[apps/server/src/config.ts:21](../apps/server/src/config.ts#L21) · [apps/server/src/config.ts:96](../apps/server/src/config.ts#L96) · [apps/server/src/config.ts:126](../apps/server/src/config.ts#L126) · [apps/server/src/life-worker.ts:40](../apps/server/src/life-worker.ts#L40)


<a id="category-11"></a>

### 界面组件与独立预览

**主题按钮、纸面与交互反馈** · `ui.buttons` · 保留

ThemeButton 已隔离触控、动画与可访问性，WashiSurface 管材质。按压动画同业务执行路径分开，有防重复触发和拖出取消的测试。 保留主题按钮入口，延续角色/主题配置复用。避免把全部纸面和聊天图标强并为一种按钮。

**回归点**　触摸、悬停、键盘焦点、禁用、减少动态和业务回调只执行一次。

**定位**　[apps/mobile/src/components/buttons/ThemeButton.tsx:35](../apps/mobile/src/components/buttons/ThemeButton.tsx#L35) · [apps/mobile/src/components/buttons/ThemeButton.tsx:64](../apps/mobile/src/components/buttons/ThemeButton.tsx#L64) · [apps/mobile/src/components/washi/WashiSurface.tsx:17](../apps/mobile/src/components/washi/WashiSurface.tsx#L17) · [apps/mobile/__tests__/ThemeButton.test.tsx:122](../apps/mobile/__tests__/ThemeButton.test.tsx#L122)

**制作记录和内容产物读取** · `ui.generation-records` · P2

生活手记与制作记录的请求合并在 Promise.all。初次加载任一失败会连正常返回的另一栏也不展示，两个列表都每 5 秒重读直到卸载。 将两个结果分别验形和更新，已有数据各自保留。聚焦且前台时再刷新。

**回归点**　只让制作记录失败时仍展示生活手记，反向也可用。恢复后错误消失，切宠物不出现旧记录。

**定位**　[apps/mobile/src/screens/CompanionPages.tsx:198](../apps/mobile/src/screens/CompanionPages.tsx#L198) · [apps/mobile/src/screens/CompanionPages.tsx:202](../apps/mobile/src/screens/CompanionPages.tsx#L202) · [apps/mobile/src/screens/CompanionPages.tsx:210](../apps/mobile/src/screens/CompanionPages.tsx#L210) · [apps/mobile/__tests__/CompanionPages.test.tsx:109](../apps/mobile/__tests__/CompanionPages.test.tsx#L109)

**庭院门页与预算组件的保留实现** · `ui.retained` · P3

当前路由不挂载 DoorPage，door 会回家。ImageBudget 仅有组件测试调用。EnvironmentBar 文件的天气导出仍由城市页使用。 先确认保留展示的用途，再删或移出这两个未挂载组件及专属测试。按符号核对，保留天气展示及服务端预算接口。

**回归点**　现有路由返回家园，城市页天气仍展示。服务端预算接口及实际调用方通过回归。

**定位**　[apps/mobile/src/screens/Pages.tsx:568](../apps/mobile/src/screens/Pages.tsx#L568) · [apps/mobile/src/AppShell.tsx:132](../apps/mobile/src/AppShell.tsx#L132) · [apps/mobile/src/screens/Images.tsx:47](../apps/mobile/src/screens/Images.tsx#L47) · [apps/mobile/__tests__/Images.test.tsx:98](../apps/mobile/__tests__/Images.test.tsx#L98) · [apps/mobile/src/screens/CompanionPages.tsx:8](../apps/mobile/src/screens/CompanionPages.tsx#L8)

**清晨小家可点原型** · `mock.morning` · 保留

本地样例内存模拟旅行与库存，专供清晨稿交互审阅。它和真实存档行为重复的部分受独立演示要求约束。 维持自包含静态原型和自己的素材校验。不把演示倒计时提取为运行时规则。

**回归点**　直接打开静态站，检查示例旅行和回家、刷新复位、三类动作和减少动态。

**定位**　[design/2026-10-22-morning-ui/app.js:11](../design/2026-10-22-morning-ui/app.js#L11) · [design/2026-10-22-morning-ui/README.md:14](../design/2026-10-22-morning-ui/README.md#L14) · [design/2026-10-22-morning-ui/assets/cat/verify.mjs:12](../design/2026-10-22-morning-ui/assets/cat/verify.mjs#L12)

**奶蓝原型的画板和互动审稿** · `mock.milk-blue` · 保留

画板目录会重载指定样例，旅行故意压缩到六秒，用来审阅布局及状态。同一控件出现在多张画板属于交付内容。 保留本地审稿和运行时源码的边界，只在审稿包自身复用 UI 辅助函数。

**回归点**　从目录定位画板、切换状态、完成六秒旅行及返回信箱。多种宽度和大字号正常。

**定位**　[design/2026-11-20-milk-blue/index.html:9](../design/2026-11-20-milk-blue/index.html#L9) · [design/2026-11-20-milk-blue/app.js:67](../design/2026-11-20-milk-blue/app.js#L67) · [design/2026-11-20-milk-blue/HANDOFF.md:10](../design/2026-11-20-milk-blue/HANDOFF.md#L10)

**美术交付图库和透明素材对照** · `mock.asset-review` · 保留

静态审稿图库与运行资源白名单用途不同。已独立检查该 HTML 的 34 个唯一静态 src 路径，在当前工作树均能解析到文件。 保留独立图库与生产白名单。以素材清单确认商用出处和运行时引用。

**回归点**　深浅背景及小尺寸对照，候选与被替代稿仍可读。替换素材后检查静态链接和运行资源校验。

**定位**　[assets/review/index.html:1](../assets/review/index.html#L1) · [assets/README.md:4](../assets/README.md#L4) · [scripts/check-assets.mjs:12](../scripts/check-assets.mjs#L12)


<a id="category-12"></a>

### 代码边界与策划记录

**H 币、签到、商店与装饰方案** · `scope.currency` · 保留

H 币、签到和商店是策划范围，初始道具是真实存档逻辑，供应商金额是服务成本。三者没有共同的现行钱包事务。 保留初始物品和成本账本的独立语义，本次无需新建钱包、商店或通用账本。

**回归点**　旧档初始物品只发一次，生成费用只进入对应成本报表。

**定位**　[docs/adr/0005-care-and-h-currency.md:15](../docs/adr/0005-care-and-h-currency.md#L15) · [apps/server/src/service.ts:15](../apps/server/src/service.ts#L15) · [ops/pet-life-metrics.sql:23](../ops/pet-life-metrics.sql#L23)

**多宠、繁育与复活边界** · `scope.pet-growth` · 保留

第 7 月属于现有生命阶段。当前宠物指针与旧单宠回退解决历史存档识别。繁育、复活没有现行玩法入口。 保留阶段映射与历史单宠兼容，避免为未来物种或复活创建策略类。

**回归点**　旧档仅有一宠时可读。第 7 月只切换阶段。死亡后可读纪念内容。

**定位**　[docs/adr/0007-finite-pet-life.md:3](../docs/adr/0007-finite-pet-life.md#L3) · [apps/server/src/lifetime-rules.ts:7](../apps/server/src/lifetime-rules.ts#L7) · [apps/server/src/pet-birth.ts:46](../apps/server/src/pet-birth.ts#L46) · [apps/server/prisma/schema.prisma:44](../apps/server/prisma/schema.prisma#L44)

**正式路线、自动出发与旧策划数值** · `scope.trip` · 保留

测试森林路线有固定版本。聊天确认实际复用同一 startTripIn 事务。自发旅行在历史材料与现行授权约定里含义不同。 保留聊天同意与库存事务边界，仅对已有测试路线做等价整理。

**回归点**　非紧接的确认失效，两次确认只扣一次测试行囊。Jev 无旅行授权。

**定位**　[apps/server/src/travel.ts:7](../apps/server/src/travel.ts#L7) · [apps/server/src/chat-travel.ts:116](../apps/server/src/chat-travel.ts#L116) · [apps/server/src/chat-travel.ts:120](../apps/server/src/chat-travel.ts#L120) · [docs/adr/0006-companion-decisions-and-travel-consent.md:5](../docs/adr/0006-companion-decisions-and-travel-consent.md#L5)

**三项体征与生存规则的实现边界** · `scope.vitals` · 保留

健康与饱腹可来自服务端生命时钟，活力仍由房间需求投影。三条进度条外观一致，存档与结算来源不同。 保留展示映射和权威结算的边界，将聊天或旅行扣活力留作独立玩法决策。

**回归点**　生命档、旧档、缺数据的三种展示。离线结算后健康饱腹与服务端一致。

**定位**　[apps/server/src/lifetime-rules.ts:36](../apps/server/src/lifetime-rules.ts#L36) · [packages/contracts/src/index.ts:159](../packages/contracts/src/index.ts#L159) · [apps/mobile/src/components/PetVitals.tsx:18](../apps/mobile/src/components/PetVitals.tsx#L18) · [docs/gameplay-rules-v1.md:13](../docs/gameplay-rules-v1.md#L13)

**旧整点计划与数据兼容** · `scope.hourly` · 保留

10–30 分钟调度已接管新行为。旧 slotId 仍用于清理挂起的历史 run，迁移保留存量关联。 保留历史收尾与表结构。删除旧客户端的决定无法证明这些服务端记录也可删。

**回归点**　新调度不补发旧计划，历史 dispatched 记录仍能转为 unknown 并释放租约。

**定位**　[apps/server/src/behavior-scheduler.ts:31](../apps/server/src/behavior-scheduler.ts#L31) · [apps/server/src/behavior-scheduler.ts:36](../apps/server/src/behavior-scheduler.ts#L36) · [apps/server/prisma/migrations/202611050001_adaptive_life_schedule/migration.sql:7](../apps/server/prisma/migrations/202611050001_adaptive_life_schedule/migration.sql#L7)

<a id="legacy-review"></a>

## 独立 Godot 与旧 Web 的退役影响

**决策状态**　两个旧入口均列为退役候选。以下是当前工作树的静态核查，是否下线、归档或移除仍待决定。

| 入口 | 可达链路 | 退役涉及的数据 |
| --- | --- | --- |
| 独立 Godot 4.7.2 | `dev:godot` 启动独立工程，`project.godot` 加载 `main.tscn → main.gd → GameSession`。默认连本机，可用环境变量切换服务。独立脚本还支持编辑器、回归和 macOS 调试导出。定位 [package.json:15](../package.json#L15)、[scripts/godot.mjs:23](../scripts/godot.mjs#L23)、[apps/godot/project.godot:6](../apps/godot/project.godot#L6)、[apps/godot/scenes/main.tscn:3](../apps/godot/scenes/main.tscn#L3)、[apps/godot/scripts/main.gd:17](../apps/godot/scripts/main.gd#L17)、[apps/godot/scripts/game_session.gd:38](../apps/godot/scripts/game_session.gd#L38)。 | 账号、宠物、背包、旅行、收藏及账本由连接的后端数据库保存。设备另存两项偏好和可能尚未确认的一笔开档、出发或领取。 |
| 旧 Web/Pixi | `dev:legacy`、`build:legacy`、`test:legacy` 单独调用 `@wanpet/client`。HTML 加载 `main.tsx`，后者加载 Pixi 舞台及本地资源包。另有 Capacitor iOS 同步命令与临时 App ID。定位 [package.json:18](../package.json#L18)、[apps/client/package.json:6](../apps/client/package.json#L6)、[apps/client/capacitor.config.ts:5](../apps/client/capacitor.config.ts#L5)、[apps/client/index.html:11](../apps/client/index.html#L11)。 | 页面、行囊和宠物选择保存在 React 状态，自定义资源通过文件选择和临时对象 URL 加载。所查应用源码没有发现持久化存档、服务端账号、库存写入或上传接口。刷新会丢失当前演示会话，原始素材文件仍属于用户。定位 [apps/client/src/main.tsx:31](../apps/client/src/main.tsx#L31)、[apps/client/src/main.tsx:43](../apps/client/src/main.tsx#L43)、[apps/client/src/pets/load.ts:44](../apps/client/src/pets/load.ts#L44)。 |

**旧 Godot 存档与账号能否接续**

- `user://preferences.cfg` 保存 `home.automatic` 和 `home.reduced`。待确认操作保存在 `user://requests/<SHA-256(base_url + ":" + accountId)>.json`，包含账号 ID、操作、请求路径、请求体与幂等键，先写临时文件再重命名。账号令牌、快照和行囊草稿存于进程内存。收到明确结果才清除回执，退出会清掉内存，磁盘回执仍在。删除应用数据目录可能令原键无法找回。仅移除仓库源码不会改写数据库或用户设备。定位 [apps/godot/scripts/main.gd:29](../apps/godot/scripts/main.gd#L29)、[apps/godot/scripts/main.gd:571](../apps/godot/scripts/main.gd#L571)、[apps/godot/scripts/game_session.gd:9](../apps/godot/scripts/game_session.gd#L9)、[apps/godot/scripts/game_session.gd:193](../apps/godot/scripts/game_session.gd#L193)、[apps/godot/scripts/game_session.gd:209](../apps/godot/scripts/game_session.gd#L209)、[apps/godot/scripts/game_session.gd:253](../apps/godot/scripts/game_session.gd#L253)、[apps/godot/scripts/game_session.gd:297](../apps/godot/scripts/game_session.gd#L297)。
- RN 自己的回执以 `JSON.stringify([baseURL, accountId])` 为键，存于 Android 的 `noBackupFilesDir/wanpet-journal` 或 iOS 的 `Application Support/WanpetJournal`。目前没有读取旧 Godot 文件的入口。能以同一账号登录同一服务时，可读回已提交的旅行、背包与收藏。遇到结果未知的回执，应保留原文件并按原账号、原请求和原幂等键核对，不能生成新键重新出发。定位 [apps/mobile/src/session/Session.ts:61](../apps/mobile/src/session/Session.ts#L61)、[apps/mobile/src/session/Session.ts:97](../apps/mobile/src/session/Session.ts#L97)、[apps/mobile/android/app/src/main/java/com/wanpetmobile/WanpetPlatform.kt:167](../apps/mobile/android/app/src/main/java/com/wanpetmobile/WanpetPlatform.kt#L167)、[apps/mobile/ios/WanpetMobile/WanpetPlatform.mm:393](../apps/mobile/ios/WanpetMobile/WanpetPlatform.mm#L393)、[apps/server/src/service.ts:97](../apps/server/src/service.ts#L97)、[apps/server/src/service.ts:126](../apps/server/src/service.ts#L126)。
- 旧客户端发 username/password 并要求有到期时间。当前服务端用邮箱登录，新会话返回空到期时间。历史迁移保留账号，email 列允许为空，旧用户名也允许重名。数据库内仍有存档与用户能否通过 RN 找回该账号是两个独立检查项。目前仓库不能给出有多少真实用户受影响。服务端退出只撤销本会话，修改密码会撤销该账号各会话，各自不会删除玩家及旅行。定位 [apps/godot/scripts/game_session.gd:111](../apps/godot/scripts/game_session.gd#L111)、[apps/godot/scripts/wire.gd:42](../apps/godot/scripts/wire.gd#L42)、[apps/server/src/app.module.ts:45](../apps/server/src/app.module.ts#L45)、[apps/server/prisma/migrations/202610290002_email_persistent_sessions/migration.sql:3](../apps/server/prisma/migrations/202610290002_email_persistent_sessions/migration.sql#L3)、[apps/server/src/service.ts:40](../apps/server/src/service.ts#L40)、[apps/server/src/service.ts:77](../apps/server/src/service.ts#L77)、[docs/backend-api.md:21](../docs/backend-api.md#L21)。

**仍有现行调用的代码与构建材料**

- **服务端**　RN 直接调用注册、登录、退出、改密、读快照、旅行开始与领取。新账号走图文出生，RN 旧版本自身留存的初始化回执仍可重放 `/me/initialize`。RN 另有老生活协议回退和照顾回执恢复。旧壳退役不构成删除这些接口、去掉旧数据分支或清理账本/幂等记录的依据。定位 [apps/mobile/src/session/Session.ts:146](../apps/mobile/src/session/Session.ts#L146)、[apps/mobile/src/session/Session.ts:181](../apps/mobile/src/session/Session.ts#L181)、[apps/mobile/src/session/Session.ts:217](../apps/mobile/src/session/Session.ts#L217)、[apps/mobile/src/session/Session.ts:257](../apps/mobile/src/session/Session.ts#L257)、[apps/mobile/src/session/Session.ts:297](../apps/mobile/src/session/Session.ts#L297)、[apps/mobile/src/session/Session.ts:605](../apps/mobile/src/session/Session.ts#L605)、[apps/server/src/service.ts:185](../apps/server/src/service.ts#L185)。
- **Godot 嵌入资源**　RN 4.5.1 从同一个 `apps/godot` 显式复制 6 个脚本（含 `engawa_home.gd`）、7 个配置（含 `pet.json`、旧室内及庭院）、`rn_scene/room/pet.tscn`、全部 shader 和 6 个测试脚本，再据资源引用和哈希导出 iOS PCK 与 Android 目录。独立入口 `main.tscn/main.gd/game_session.gd/wire.gd` 不在移动端拷贝表。区分打包输入与实际首屏引用，可避免删掉移动构建必读文件。定位 [scripts/prepare-rn-game.mjs:9](../scripts/prepare-rn-game.mjs#L9)、[scripts/prepare-rn-game.mjs:16](../scripts/prepare-rn-game.mjs#L16)、[scripts/prepare-rn-game.mjs:24](../scripts/prepare-rn-game.mjs#L24)、[scripts/build-rn-game.mjs:11](../scripts/build-rn-game.mjs#L11)、[apps/mobile/src/game/engine.ts:15](../apps/mobile/src/game/engine.ts#L15)。
- **工程与 CI**　根 `build` 走 RN，根 `test` 和 CI 仍运行 4.7.2 的 `godot:check`。其中同时有旧账号/独立主场景测试及两种房间、导航、宠物动作测试。脚手架还强制要求独立主场景和 Web 包配置存在。移除候选时要先迁出仍需保留的覆盖，再更新脚本、CI、scaffold、workspace 锁文件与文档。Web 的 Pixi、Capacitor 与素材按实际消费者逐一清点。静态美术交付图库仍直接引用 `assets/exports`，`runtime-files.json` 和 Godot manifest 还被资产校验读取。定位 [package.json:24](../package.json#L24)、[package.json:32](../package.json#L32)、[.github/workflows/backend.yml:40](../.github/workflows/backend.yml#L40)、[scripts/check-scaffold.mjs:6](../scripts/check-scaffold.mjs#L6)、[apps/godot/tests/check.gd:88](../apps/godot/tests/check.gd#L88)、[apps/godot/tests/check.gd:143](../apps/godot/tests/check.gd#L143)、[scripts/check-assets.mjs:12](../scripts/check-assets.mjs#L12)、[assets/review/index.html:1](../assets/review/index.html#L1)。

**退役前需要的外部证据和验收**

1. 在实际分发渠道确认是否仍提供旧安装包或 Web 地址，核对可获得的安装/访问数据、无邮箱旧账号数及是否仍有用户持有未处理回执。Godot 请求用通用端点，源码没有显式客户端版本头。仅统计这些接口的总请求量不足以区分 RN 和独立壳。已有本机调试包及历史调试记录只能证明曾构建。定位 [apps/godot/scripts/game_session.gd:74](../apps/godot/scripts/game_session.gd#L74)、[docs/godot-development.md:72](../docs/godot-development.md#L72)。
2. 两个客户端分开处理。Web 可先冻结分发并保留可恢复的最后版本。有旧存档的 Godot 用户先确认同账号可登录、权威存档可读及未确认操作的处置方式。若确认存在无邮箱账号或未决回执，再按实际需求设计最小恢复流程。
3. 获准移除后，按入口分别提交可回滚变更，保留源码及素材版本索引。在隔离数据上验证旧账号续读、旧 RN 初始化回执及领取重放只入账一次，运行 scaffold、资产校验、RN 单测、4.5.1 场景测试和 iOS/Android 打包。另验历史审稿素材链接、共享场景的入场及动作。此处列的是后续验收，本轮没有执行退役或接触线上存档。
