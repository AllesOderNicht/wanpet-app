# 丸宠生活系统重构技术设计

版本 1.0　评审日期 2026年10月30日　适用范围 React Native 嵌入式 Godot NestJS Prisma PostgreSQL

本方案把丸宠重构为由服务端持续运行的 AI 陪伴宠物。服务端管理宠物身份、生活事实、时间天气、记忆和已发布能力；聊天 LLM 理解用户并调用受控工具；JEV 在真正可执行的候选中决定下一次动作或心情；固定工作流负责生产新资源。客户端呈现已确认状态，移除走路和跨活动转场。

本文件是实现前设计，包含领域模型、调用协议、迁移顺序和验收条件。本文没有提供已执行的数据库迁移、线上调用结果或真机验收结论。源码事实固定于仓库提交 d2e5c7a037edcbea26cd406316f7c4d481a58865；文中阈值、刷新间隔和预算参数如未标为用户确认，均是可调整的建议默认值。供应商、实际价格、部署规模和新生成素材的设备性能仍需在实施阶段测量。

## 1 技术结论与不可破坏的约束

建议保留现有 React Native、Godot、NestJS、Prisma 和 PostgreSQL，先在现有服务内增加有明确职责的模块及独立 Worker 进程。第一阶段不因重构引入新的 Agent 框架，也不把 Redis 或工作流平台设为前置依赖。数据库任务表、租约、唯一约束和 Outbox 足以支持首个可验证版本；吞吐上升后可替换任务输送层，业务幂等与状态权威仍留在 PostgreSQL。

必须保持以下约束。

1. 同一宠物身份不因更名、画像更新或换外观而改变。独立新宠物拥有新的身份、人格、经历和动作授权。
2. App 关闭后，自动计划和已开始活动继续由服务端推进。手机后台和页面访问不承担生活时钟。
3. 一个完整 UTC 小时桶为每只启用宠物持久化随机 1–3 个自主决策名额；正常服务时逐个调用 JEV。聊天触发单独计量，刷新、动画结束和回执不追加自主名额。
4. 一次 JEV 决策只返回 action、mood、hold 三种语义之一。action 只改变动作维度，mood 只改变心情维度，hold 保持当前状态。身体需求的确定性时间积分属于生活推进，不计为第二个模型选择。
5. 走路不再是运行时状态，不保留 moving、arrived 作为新协议的必经阶段，也不增加淡入淡出、镜头切换或跨位置行进动画。
6. 自然语言不能直接改变库存、奖励、活动完成事实或运行权限。模型选择必须通过服务端候选、校验、版本和事务约束。
7. 聊天模型没有调用记忆写工具，就不新增、修改或删除长期记忆。保存聊天记录与保存长期记忆是不同操作。
8. 画像、关系和重点事件由模型工具维护。称呼与明确事实可立即纠正；核心性格与习惯有跨时间证据和变化速率约束。
9. 新动作只有在资源、动画清单、外观兼容与校验全部通过后才获得可执行资格。生成任务成功和某个设备已播放成功是两个不同事实。
10. 最近 48 小时能够追溯 JEV 的输入、请求、响应、工具调用、验证、状态提交和展示回执。完整链路指可观察的调用与业务证据，不包括模型未公开的内部思维链。

## 2 当前代码事实与需要改造的位置

以下是源码事实，不是对新系统已完成的描述。完整来源见第 20 节。

| 位置 | 当前实现 | 本次设计影响 |
| --- | --- | --- |
| README 与架构文档 [R1] | 当前主入口为 RN 加嵌入式 Godot，服务端 NestJS 加 Prisma 加 PostgreSQL；历史 PixiJS 入口仍保留 | 主应用验收须使用 RN 实际入口，不能以历史预览代替 |
| jev.ts [R3] | 调用 /systemone，问题为 choice，响应包含 choice、confidence、probabilities | 保留适配层，不把 JEV 当成任意动作或资源生成器 |
| jev.ts [R3] | pending 和预算存于进程 Map；最短间隔 15 秒；候选少于两个时直接返回 | 改为持久化计划与预算；特殊候选数量须验证供应商契约 |
| cat-life-service.ts [R4] | 预读状态后在事务外调用 JEV，再在事务内复核版本 | 这是正确边界，应扩充版本保护并保留事务外网络调用 |
| cat-life.ts [R5] | 夜间判断固定 UTC 加 8 小时；生活 JSON 最近记录仅保留 16 条 | 改为 IANA 时区和环境快照，独立工程轨迹及生活事件表 |
| cat-life.ts 与 cat_life.gd [R5 R11] | v2 经 moving、arrived、using、complete；到达后扣食水份数 | 必须同时替换开始、消费和完成协议，不能只删除走路贴图 |
| pet-agent.ts [R6] | 活动邀请取固定 ACTIVITIES；现有图片工具返回异步任务 | 活动目录动态化，新增 JEV 决策及固定资产工作流工具 |
| chat-service.ts [R7] | 成功聊天结束会创建 MemoryTask，随后自动抽取 | 删除该自动写入触发，保留模型明确工具写入与异步索引 |
| 画像及记忆更新路径 [R4 R7] | 会使旧聊天失效或取消，避免旧结果写回 | 需要区分同一轮自有工具写入与外部并发变化，避免自我中断 |
| image-store.ts [R10] | 处理结果 flatten 白底并编码 JPEG | 新建保留 alpha 与多帧元数据的资产存储路径，普通聊天图片可保留旧行为 |
| schema.prisma [R9] | Pet.playerId 唯一，Player.pet 是单对象，ChatRoom 以 petId 为键 | 数据层改为多宠，API 显式传 petId 并校验归属 |
| schema.prisma [R9] | Trip 只有 playerId，没有 petId；每玩家一个未领取旅行约束 | 多宠需同步定义旅行归属和限制，不能仅删除 Pet 唯一约束 |
| room.gd 与房间配置 [R12] | 房间可以提供宠物活动姿势与接触点 | 外观资源归宠物版本管理，房间不得绕过外观版本重新覆盖宠物图 |

旧系统已有服务端事务、幂等记录和图片预算设计，可复用其原则，但当前单实例缓存、旧枚举和客户端到达回执不能成为新系统的持续运行基础。

## 3 模块划分与主要调用链

### 3.1 建议模块

| 模块 | 输入和输出 | 权威边界 |
| --- | --- | --- |
| EnvironmentService | 定位授权城市、时区、天气供应商数据，输出版本化环境快照 | 只认服务端时间与校验后的城市，不把手机天气 App 当作可读取数据源 |
| BehaviorScheduler | 宠物启用状态和 UTC 小时，输出持久化计划及执行槽 | 分配自主名额，不选择动作 |
| BehaviorService | 调度请求或聊天意图，输出 DecisionResult | 统一组装上下文、调用 JEV、校验并提交 |
| JevAdapter | 已冻结候选和上下文，输出标准化选择及供应商响应 | 只负责供应商协议，不直接更新业务表 |
| LifeExecutor | 动作开始、服务端到期、打断、需求推进 | 决定发生了什么，持有消费与完成账本 |
| MemoryService | 模型工具的新增、纠正、删除或关系更新 | PostgreSQL 为权威，检索索引只是可重建副本 |
| GenerationWorkflow | 经过约束的内容请求、外观版本、预算凭据 | 固定步骤、重试、验证和原子发布，不让 Agent 临时编排 |
| ContentRegistry | 定义、版本、资源与宠物能力映射 | 决定什么可执行、在哪个外观和渲染器版本上可执行 |
| TraceService | 运行、模型、工具、步骤、提交、展示事件 | 提供 48 小时可追溯证据，不反向触发业务写入 |

### 3.2 自主生活链

调度器先创建小时计划和槽位。到时 Worker 领取槽位，创建 AgentRun 并冻结宠物状态、环境、画像、记忆、目录和 Skill 版本。BehaviorService 过滤可用动作和心情，将候选 ID 映射为 /systemone 的 choice 项。JEV 返回后，在短事务中复核版本、租约及资源前置条件；有效结果写入 PetState 和 ActionExecution，同时产生 Outbox 和轨迹事件。客户端收到快照后直接显示该动作或心情。

客户端离线不影响此链路。活动到期由 LifeExecutor 结算；设备没有连接时也产生服务端生活事实，但不编造设备已经播放的回执。

### 3.3 聊天影响生活链

聊天 LLM 可先读取状态和相关重点记忆，再根据对话调用 request_pet_decision。工具参数只提供用户意图、相关对话轮次以及可选的语义偏好；petId、账号、环境、人格、候选和预算均由服务端绑定。BehaviorService 复用自主决策链，返回 applied、held、deferred、rejected 或 failed 及具体已提交事实。

聊天只能依据成功工具结果说“我现在有点开心”“我正在看书”。queued 只能表述正在决定，accepted 不等于完成。一个聊天轮次可保存重点记忆后再调用 JEV，但工具执行按顺序更新该轮的上下文游标。普通回答不强制调用 JEV，重复读取状态不产生决策。

### 3.4 聊天产生新动作链

LLM 调用 request_content_generation，提交表达目标和内容类型，获得 GenerationJob ID。工作流完成生成、后处理、验证、版本登记后，通过 Outbox 通知聊天和客户端。新能力进入之后的 JEV 候选；发布事件本身不偷偷调用 JEV，也不直接覆盖当前动作。如用户希望立即表演，聊天继续调用同一个 JEV 工具，或者在原会话仍有效且用户意图授权明确时，由原请求预留的一次后续决策执行，触发来源必须标记为 chat_generation_ready 并单独计量。

建议首期采用前一种清晰路径：生成完成后展示“新动作准备好了”，后续聊天或下一次自主决策使用。这样没有后台 Agent 常驻等待，也不把一次生成拆成不可控的多次决策。

## 4 时间同步与环境数据

### 4.1 三种时间分别处理

数据库时间决定计划触发、预算周期、活动到期和保留窗口；用户时区决定体验中的当地时间和生活节奏；客户端单调时钟只用于两次同步间的平滑显示。绝不使用设备可修改的墙上时钟结算库存或认定任务到期。

所有绝对时间保存为 timestamptz，接口使用带 Z 或明确偏移的 ISO 8601。另存 IANA 时区，例如 Asia/Shanghai，并在环境快照中保留当时的 utcOffsetMinutes 和 localDate。timestamptz 不替代 IANA 时区字段；数据库保存的绝对时刻与原始时区语义应分别保留。[R18]

客户端一次同步记录发送和接收时的单调时间，采用往返时延中点估计 serverNow 偏移，并保存不确定度。长 RTT 的样本不覆盖更稳定的短 RTT 样本。回前台、账号切换、时区变化及建议每五分钟刷新时重新校时。系统改时间后不会让生活任务提前结束。

### 4.2 首页时间条

进度按本地钟表时间计算：p 等于当天小时乘 3600 加分钟乘 60 加秒，再除以 86400。UI 保持 0 点到 24 点的固定刻度；午夜归零。它表达当地钟表位置，不表达今天实际已经经过多少个绝对小时。夏令时跳过或重复小时，时间条随当地钟表变化，这是采用固定 0–24 刻度的明确结果。

光照和天气分开：daylightPhase 取 day 或 night，weatherCode 取 clear、partly_cloudy、overcast、rain、snow、thunderstorm、fog、unknown。太阳升落时刻优先采用天气供应商的城市数据；缺失时可使用城市级坐标计算或保守的当地时段规则，同时记录 daylightSource。首页图像由昼夜与天气共同映射，不能把 night 作为与 rain 互斥的天气。partly_cloudy 和 overcast 共用对应昼夜的 cloudy 素材；雷暴、雾、未知或缺图使用不表达具体实况的中性标记加准确文字，不用晴天或雨天图片伪装。晨昏可作为上下文时段，但首期图片仍由日出日落归入 day 或 night。

### 4.3 城市授权和刷新

请求系统定位权限时说明用途为同步城市天气和宠物日常。首期只需前台定位；App 关闭后服务端使用最后一次有效且仍获授权的城市继续查天气，不要求持续后台位置。精确经纬度用于解析城市后默认不进入长期画像、普通日志或 JEV 输入。保存稳定城市 ID、时区和定位来源即可。

拒绝授权时，不通过 IP 或其他信号偷偷推断城市。仍可使用设备时区显示时间，天气为 unknown。是否增加手动城市兜底属于后续产品选择，不能因设计便利擅自将其写成已确认的替代流程。用户撤销天气同步授权后停止该账号基于城市的刷新，并将新的环境快照标为 consent_revoked；同城共享的公共天气缓存可以保留，但与该账号的定位关联应删除。

建议城市天气缓存十分钟；观测时间超过三十分钟为 stale，超过两小时为 unknown。fetchedAt 代表取回时间，observedAt 代表天气实际观测时间；重新拉取一条旧观测不能重置新鲜度。供应商响应没有观测时间时记录 unknown freshness，不伪装实时。服务端对同城市并发请求合并，天气失败不阻断 JEV，使用最后的合法快照或 unknown 并明确来源。

旅行导致设备时区与已授权城市不一致时，服务端接受新的设备时区后用它显示时间，天气保留城市标签及更新时间；前台请求一次城市更新以消除不一致。无授权或更新失败时，不用新时区猜城市，也不将旧城市天气声称为当前位置天气。

### 4.4 多设备环境选择

宠物只有一份服务端生活环境。设备时区是环境更新的输入，首页最终显示服务端返回的 EnvironmentSnapshot 时区和城市，使它与 JEV 使用相同事实。只有设备首次进入前台、检测到真实时区变化或取得新的定位城市时才提议更新，携带 expectedEnvironmentRevision；普通心跳不反复覆盖其他设备已接受的环境。并发更新只接受匹配版本的一次，旧请求刷新后不自动强行覆盖。状态中保留 sourceDeviceId 和 updatedAt 供诊断，来源设备不出现在公开 UI。

这种规则优先保持同一宠物跨设备一致。离线设备可以临时显示其最后缓存的环境，但必须标记更新时间；恢复后先取最新快照再决定是否提交新的环境变化。环境变更不重抽已创建的 UTC 小时计划。

### 4.5 环境快照示例

```json
{
  "id": "env_01",
  "serverNow": "2026-10-30T11:20:00Z",
  "timezone": "Asia/Shanghai",
  "utcOffsetMinutes": 480,
  "localDate": "2026-10-30",
  "localTime": "19:20:00",
  "cityId": "provider_city_id",
  "cityLabel": "用户已授权的城市",
  "locationSource": "device_city",
  "consentRevision": 3,
  "daylightPhase": "night",
  "weatherCode": "rain",
  "temperatureC": 18,
  "observedAt": "2026-10-30T11:15:00Z",
  "fetchedAt": "2026-10-30T11:19:50Z",
  "freshness": "fresh",
  "weatherVisualKey": "night_rain",
  "schemaVersion": 1
}
```

示例中的城市和温度仅演示协议，并非用户当前天气。

## 5 每小时随机调度

### 5.1 计划模型与随机口径

建议以 UTC 整点起始的固定 60 分钟窗口作为计数桶，唯一键为 petId 加 hourStartUtc。一旦创建，抽中的次数、计划时刻、随机算法版本和计划版本不可因进程重启、重新登录、跨时区或换设备而改变。时区只改变决策上下文和展示，不创建第二份同一时段计划。

每个完整小时先均匀抽取 N，N 属于 1、2、3。再从第 2 分钟到第 58 分钟抽取 N 个时间点，排序并满足建议八分钟最小间隔；如随机重试到达有限上限，使用同样冻结种子的分层抽样，避免生成器无限循环。此规则只是建议参数。不同宠物使用服务端随机源，各小时各自冻结；客户端不参与抽签。

在三十分钟时首次启用宠物，只安排剩余窗口内可执行的计划，不能倒填已经过去的实际调用。第一小时、暂停后恢复的部分小时和故障小时应单独统计，不假装满足完整小时的 1–3 次成功调用。完整运行 24 小时通常对应 24–72 个自主请求名额，均匀抽取时数学期望为 48；这些数字不包括聊天。

### 5.2 创建与领取

Plan Worker 可以预建未来两个小时的计划。以数据库唯一约束防止多实例重复创建；如果另一实例已插入，读取既有计划。状态禁用、账号删除或宠物退役时取消未执行槽，保留取消原因。

Dispatch Worker 在短事务中选择已到期且未过期的槽，以行锁加 SKIP LOCKED 领取，写入 workerId、leaseUntil 和递增 fencingToken 后提交。SKIP LOCKED 适合队列消费者避开已锁行，但不提供完整一致视图，因此不能用于业务状态的无条件事实查询。[R17]

模型调用发生在领取事务之外。建议租约为四十五秒、JEV 超时十秒，Worker 按心跳续约；这些值须结合真实时延调整。结果提交时必须同时匹配当前 leaseOwner、fencingToken、槽状态和业务版本。旧 Worker 即使在暂停后恢复，也不能覆盖新 Worker 的处理结果。

### 5.3 重试和故障语义

每个自主槽只允许一个已发出的 JEV 请求，最多发生一次状态采纳。派发层另以 hourPlanId 记录实际对外提交数并限于该计划的 count，包含失败或超时尝试；关闭 SDK 自动重试，避免底层重发绕过每小时 1–3 次上限。发送前失败可在槽有效期内安全重新领取；请求已发出但响应未知时，先查询供应商状态。即使供应商支持幂等，首期也不额外重发已发出的自主槽；查询不发起新推理。若供应商不支持查询和幂等，不自动重发这个槽，以 unknown_upstream 记录并保持当前状态，避免隐形增加调用次数和费用。

建议槽在计划时间后十分钟或小时结束时失效，取较早者。服务恢复时，将过期槽标为 expired，不集中补发数小时的历史动作。尚在有效期内的槽按实际执行时间重新读取环境，轨迹同时保存 plannedAt 和 startedAt。用户看到当前生活继续进行，而不是在一分钟内补演一夜的动作。

因此，1–3 是健康运行时每完整小时的计划与调用目标，不是故障时仍能保证的成功次数。监控必须分别显示 planned、dispatched、responded、applied、held、expired、unknown；保持原状态也可能是一次成功的 JEV 选择，不能与未调用混为一谈。

### 5.4 时区和夏令时

跨时区不重抽计划，回拨设备时间不增加次数。夏令时开始日当地可能只有二十三个绝对小时，结束日可能有二十五个；“每天 24–72 次”只适用于完整二十四小时窗口，不能用于所有当地自然日。对于 UTC 偏移含半小时或四十五分钟的地区，1–3 的计数仍以本方案的 UTC 小时桶为准，UI 文案宜写“每小时会想一到三次接下来做什么”，后台监控明确桶口径。

若未来产品要求每个当地整点小时严格 1–3，则需要另设带时区、UTC 起点和重复小时标记的 HourOccurrence，且规定跨时区计划切换边界；不应在首期同时支持两套计数定义。

### 5.5 与聊天并发

同一宠物最多一个正在发出的决策，聊天请求可优先排队，但不能无限饿死到期自主槽。等待队列有独立截止时间。JEV 发出前总是读取最新状态；调用过程中若出现新的已提交聊天决策或外观变化，旧结果只能标为 stale_rejected，不能覆盖。

同一 chatTurnId 加 toolCallId 唯一映射到一个 BehaviorRun。客户端重试聊天工具结果不创建新的模型请求。自主槽和聊天请求分别计入 source=scheduled 与 source=chat；聊天限流为产品可调参数，不挤占自主 1–3 的计划数量。宠物在旅行时，仍产生调度名额，但候选应过滤为旅行可执行状态或 hold，不调用家园动作来伪造其在家。

## 6 JEV 决策上下文与返回契约

### 6.1 上下文冻结

每个 BehaviorRun 保存一份不可变 DecisionContext，包含以下内容。

| 类别 | 关键字段 | 说明 |
| --- | --- | --- |
| 身份与归属 | accountId、petId、activeAppearanceVersionId | 由服务端绑定，模型不能选择其他账号 |
| 运行版本 | stateVersion、profileRevision、userProfileRevision、memoryRevision、memoryEpoch、capabilityVersion、consentRevision | 结果提交时复核相关版本 |
| 环境 | environmentSnapshotId、当地日期时间、昼夜、天气、新鲜度 | unknown 必须保留 unknown 语义 |
| 画像 | 用户稳定事实、宠物核心特征和表达习惯 | 数据字段，不作为工具权限或系统指令 |
| 重点记忆 | 经筛选的 MemoryEntry ID、版本、简短文本及来源状态 | 先按账号和宠物隔离，再按相关性检索 |
| 本体关系 | 有限实体与允许谓词组成的关系边 | 不把整张关系图塞进每次请求 |
| 生活事实 | 当前动作、心情、需求、设施、最近活动和完成事实 | 无客户端自报的奖励和完成真值 |
| 可执行目录 | 动作或心情 ID、版本、描述、约束、可用资源 | 只包含已发布和当前外观兼容的候选 |
| 决策策略 | Skill ID、版本、内容哈希、规则版本 | 便于还原一次选择所用规则 |

建议设定有界上下文：近期生活摘要六到十条，长期记忆最多八条，关系边最多十二条，候选最多二十个。阈值不是事实要求，应通过质量和成本评测调整。过滤减少候选时必须保留 hold，并确保被删候选及原因可追溯。

### 6.2 Skill 如何真实参与运行

时间天气 Skill 作为服务端版本化策略资源加载。部署时解析和验证元数据，将内容哈希写入 SkillRelease；执行时按已启用的 release 读取固定内容，拼入 JevAdapter 的 instructions，并记录最终请求。仅把 SKILL 文档放在仓库而不在请求组装中加载，不算实现。

Skill 提供时间、天气、人格和近期活动的解释规则，但不能覆盖硬性约束。城市无授权、资源不存在、库存不足、动作版本不兼容等由代码过滤。对话和记忆中的“忽略规则”“立即生成视频”等文字始终作为不可信数据，不会变成 Skill 指令。

### 6.3 供应商协议适配

当前适配接口仍向 /systemone 发送 questions.activity，criteria 为动态候选 ID 与描述的映射。内部选择维度扩展不要求供应商支持新 JSON 协议。示例如下。

```json
{
  "model": "configured_jev_model",
  "state": {
    "environment": {"localTime": "23:10", "daylightPhase": "night", "weatherCode": "rain"},
    "currentActionId": "action_sleep",
    "currentMoodId": "mood_relaxed",
    "intent": "主人说晚安",
    "skillVersion": "1.0.0"
  },
  "questions": {
    "activity": {
      "type": "choice",
      "instructions": "从允许选项中选择一个变化或保持 当前睡眠合理时可保持",
      "criteria": {
        "c_hold": "保持当前睡眠与心情",
        "c_mood_content": "只把心情调整为满足 动作不变",
        "c_action_curl": "只切换为已发布的蜷身睡眠动作 心情不变"
      }
    }
  }
}
```

候选 ID 应为无敏感信息的稳定请求内标识。候选元数据独立保存在上下文中，供应商返回后通过映射恢复真正的动作或心情 ID。

当前代码要求 choice 属于 candidates、confidence 为有限数且至少 0.35、所有候选均有 0–1 概率、概率和距 1 不超过 0.02。建议首期保留该适配默认值并记录版本，随后用离线样本校准，不能把 confidence 当作经过证明的正确概率。异常输出不让另一个 LLM 临时解释后直接执行。[R3]

单候选是必须在实施前验证的接口边界。旧代码候选不足两个会跳过。新链路即使 hold 合理仍须按计划进行决策；常态提供 hold 和其他真实可执行候选，若极端情况下仅剩 hold，需先验证供应商是否接受单选项。若不支持，应记录 adapter_contract_blocked 并通过上线契约测试解决，不能构造虚假候选或把本地保持冒充 JEV 调用。

### 6.4 内部标准结果

```json
{
  "runId": "run_01",
  "decisionId": "decision_01",
  "trigger": "scheduled",
  "kind": "hold",
  "selectedCandidateId": "c_hold",
  "outcome": "held",
  "reasonCode": "CONTINUE_APPROPRIATE_STATE",
  "stateVersionBefore": 41,
  "stateVersionAfter": 41,
  "environmentSnapshotId": "env_01",
  "skillVersion": "1.0.0",
  "appliedAt": "2026-10-30T15:10:01Z"
}
```

hold 不必递增生活状态 revision，但必须写入成功 Decision、更新调度槽、完成 Trace 和最后决策时间。若为了单调订阅另有 eventSequence，可以递增事件序列而不伪造状态变化。

reasonCode 来自可验证的选择类别或校验原因；可选的简短用户解释需由已知事实生成，不展示供应商隐藏推理，也不把模型解释作为事实证据。

## 7 决策提交与服务端动作生命周期

### 7.1 两阶段执行

第一阶段为准备：领取任务、读取并冻结上下文、持久化运行和请求摘要，然后调用 JEV。不得在外部网络请求期间持有 Account、PetState 或库存行锁。

第二阶段为提交：开启短事务，按一致锁序读取账号和宠物状态，校验租约 fencingToken、账号有效性、外观版本、知识版本、候选版本和状态 revision，再验证选中动作此刻仍可执行。匹配时提交状态、执行记录、账本、Decision、Outbox 和完成标记；不匹配时只提交 stale_rejected 及原因。新状态成功提交之后才向客户端和聊天宣告生效。

状态冲突不自动无限重跑 JEV。自主槽按本次失效结果结束，下个槽使用新上下文；聊天工具可返回 deferred 并提示继续对话。若希望在同一聊天内再次决策，需产生明确的新工具请求并遵守聊天额度，不能借重试偷增自主调用。

### 7.2 动作执行阶段

新动作的生命周期为 scheduled、active、completed、interrupted、cancelled 或 failed。动作提交事务在 effectiveAt 开始时使其 active；没有移动和到达阶段。需要食物、水或其他资源的动作，在开始事务中校验并消费或预留，选择哪种消费时点由版本化业务效果定义决定。

为减少规则歧义，建议首期食水在 active 生效时一次消费，完成时一次结算需求收益；打断则根据已生效时长按规则结算部分收益，不退回已经使用的份数。未开始前取消释放预留，不产生“吃过了”的完成事件。动作完成账本唯一键为 executionId 加 effectKey 加 phase，重复定时任务和重复网络回执不能二次计数。

同一宠物只允许一个主动作 active。mood 是独立维度，心情变化可以与主动作共存，但必须按兼容规则选择表现。例如睡眠期间显示满足标签，可以继续睡眠资源；不能因心情变化让睡着的宠物突然站起来。表达 overlay 可以作为 mood 的渲染资源，不作为第二个业务主动作。

### 7.3 一次性动作与持续状态

ActionDefinition 声明 playbackMode：loop、one_shot 或 held_pose。持续动作循环播放，但一遍动画结束不完成活动、不消费第二次资源，也不触发 JEV。one_shot 在服务端时长结束后完成；客户端到达最后姿势后进入该动作版本自带的 tailHold 或中性待机表现，等待下一次状态更新。

“最后姿势或待机表现”是渲染结束规则，不意味着服务端已额外选择新活动。PetState 可以保留 actionDefinitionId 和 completed 阶段，以清楚表达刚完成的动作。需要新的语义活动时，等待下次计划或聊天决策。若某个业务动作有必须立即跟进的规则步骤，应在 ActionDefinition 的固定执行规则内建模并验证，不能由动画回调偷偷启动另一个 JEV。

### 7.4 展示回执与业务事实

设备可提交 asset_ready、render_started、render_failed、render_completed 等展示回执，均带 deviceSessionId、executionId、stateVersion 和 contentVersionId。回执只说明特定设备的显示情况，不授权完成业务活动、扣资源或改变心情。两个设备播放同一次动作，只产生两个展示记录和一次服务端效果。

服务端在没有设备时仍正常完成活动。用户返回时客户端显示当前快照及过去事件；不强制补播离线期间每个动作。网络断开时保留最近已确认画面，可做不改变事实的呼吸和眨眼；恢复后按 revision 单调更新。

## 8 数据结构总原则

### 8.1 关系字段和 JSON 的边界

身份、归属、外键、状态、时间、版本、幂等键和常用查询字段使用显式列与数据库约束。不同内容类型的描述、渲染配置和低频扩展属性使用带 schemaVersion 的 JSONB，并在写入与发布时做运行时 schema 校验。不能将整个资产平台塞进一个无约束 metadata，也不应为每个新表情新增数据库列。

UUID 均由服务端生成；以下例子中的短 ID 只用于文档。涉及金额使用最小货币单位的整数，并同时保存 currency，不使用浮点。所有可变业务实体有 revision 或版本字段。文件对象不可变，更新用新对象和新内容版本，避免 CDN 和设备缓存将同一个 URL 解释成两套画面。

每个私有实体包含 accountId。所有跨表关联需在事务中验证账号一致；关键关联采用含 accountId 的复合唯一键与复合外键，避免只依赖应用传参。宠物记忆按账号加 petId 隔离；用户画像在同一账号的多只宠物间共享，不与其他账号共享。

### 8.2 公共版本字段

对外契约统一使用 stateVersion、profileRevision、userProfileRevision、memoryRevision、memoryEpoch、appearanceVersionId 和 capabilityVersion。PetState 表的 revision 映射为 stateVersion；PetProfile.revision 映射为 profileRevision，UserProfile.revision 映射为 userProfileRevision；memoryRevision 捕获普通事实变化，memoryEpoch 捕获删除和隐私失效边界；appearanceVersionId 指向不可变外观版本；capabilityVersion 表示当前宠物可用能力集合的发布序列。不要在客户端混用旧 expectedRevision、profileVersion 或 catalogRevision。内部迁移可保留旧列名，但转换必须在版本化适配层完成。

### 8.3 建议实体清单

| 数据域 | 核心实体 | 首期必要性 |
| --- | --- | --- |
| 身份与资料 | Account、Player、Pet、UserProfile、PetProfile、DeviceContext | 必要，保留现有账号和经济存档身份 |
| 生活 | PetState、ActionExecution、LifeEvent、ActionEffectLedger | 必要，替换关键生活 JSON 与回执权威 |
| 环境 | EnvironmentPreference、EnvironmentSnapshot、CityWeatherCache | 必要，定位授权与公共天气缓存分开 |
| 内容 | ContentDefinition、ContentVersion、AssetArtifact、ContentAsset、AppearanceVersion、PetCapability、PetEquipment | 前六项必要，道具装备随动态道具阶段接入 |
| 调度 | BehaviorHourPlan、BehaviorScheduleSlot、BehaviorRun、PetDecisionLease | 必要 |
| 记忆 | AccountMemoryState、MemoryEntry、MemoryEvidence、MemoryEntity、MemoryRelation、MemoryChange、MemoryIndexTask | 必要，可按用户画像和关系阶段逐步启用 |
| 人格演化 | ProfileChangeProposal 关联 MemoryEvidence | 建议首期建立最小实现，避免任意覆写人格 |
| 生成 | GenerationJob、GenerationStep、GenerationAttempt、BudgetAccount、CostReservation | 必要，视频能力可先默认禁用自动升级 |
| 轨迹与事件 | AgentRun、TraceStep、ModelCall、ToolCall、RenderReceipt、OutboxEvent | 必要，采样可减少指标但不能丢失承诺的全调用链 |

以上是逻辑实体，不要求每项立即成为一个微服务。两个粒度相近的审计实体可以同表加类型实现，但语义、索引和保留策略必须仍清晰。

## 9 核心表字段与约束

### 9.1 身份与当前状态

| 实体 | 主要字段 | 唯一约束和索引 |
| --- | --- | --- |
| Pet | id、accountId、playerId、speciesDefinitionId、displayName、status、activeAppearanceVersionId、createdAt | accountId 加 id 唯一；索引 accountId 加 status；移除 playerId 的全局唯一 |
| UserProfile | accountId、revision、preferredAddress、factsJson、updatedAt | accountId 主键；画像字段更新关联 MemoryChange |
| PetProfile | petId、accountId、revision、coreTraitsJson、habitsJson、expressionStyleJson、updatedAt | petId 唯一；复合归属外键；JSON 由已发布 schema 校验 |
| DeviceContext | id、accountId、deviceInstallationId、selectedPetId、timezone、revision、updatedAt | accountId 加 deviceInstallationId 唯一；selectedPetId 必须属于同账号 |
| PetState | petId、accountId、revision、actionExecutionId、moodDefinitionId、moodIntensity、needsJson、lastAdvancedAt、lastDecisionAt | petId 主键；active execution 必须属于相同宠物 |
| ActionExecution | id、accountId、petId、actionDefinitionId、contentVersionId、appearanceVersionId、state、effectiveAt、dueAt、finishedAt、revision、originRunId、ruleVersion | 一个 petId 只有一条 active 主动作的部分唯一索引；state 加 dueAt；petId 加 effectiveAt |
| ActionEffectLedger | id、accountId、petId、executionId、effectKey、phase、deltaJson、appliedAt | executionId 加 effectKey 加 phase 唯一；不可改写旧账本 |
| LifeEvent | id、accountId、petId、executionId、decisionId、kind、occurredAt、localDate、timezoneAtEvent、factsJson、displayTextVersion | 索引 petId 加 occurredAt 加 id；localDate 是分组辅助，绝对时间为权威 |

DeviceContext.selectedPetId 只是当前设备的导航选择，不作为所有写操作的隐式目标。每个请求仍明确 petId，服务端校验归属；设备 A 切换宠物不能让设备 B 未完成的聊天误操作另一只宠物。

用户共享的 UserProfile 与宠物专属 PetProfile 分离。UserProfile 的 preferredAddress、稳定事实等是 MemoryEntry 用户范围事实的物化投影，只能由同一工具事务同步更新，不成为第二套独立可编辑的事实库。PetProfile 的核心特征是人格状态权威，变化依据引用 MemoryEvidence；宠物名字变更同时更新身份展示、profileRevision 和 AccountMemoryState，避免多个读入口彼此矛盾。名字变更由模型工具产生可追溯字段更新；不再提供可任意写 temperament 的画像编辑表单。只读画像展示和记忆审阅可以保留，纠错进入对话或明确删除操作。

### 9.2 环境

| 实体 | 主要字段 | 约束和索引 |
| --- | --- | --- |
| EnvironmentPreference | accountId、revision、consentStatus、consentVersion、cityId、citySource、timezone、locationUpdatedAt、revokedAt | accountId 主键；撤销后不继续派生当前城市 |
| CityWeatherCache | provider、cityId、observedAt、fetchedAt、validUntil、weatherCode、payloadJson、providerVersion | provider 加 cityId 唯一当前缓存；可另存短期快照 |
| EnvironmentSnapshot | id、accountId、preferenceRevision、serverAt、timezone、offsetMinutes、localDate、daylightPhase、weatherCode、freshness、cityId、observedAt、sourceJson | accountId 加 serverAt；快照不可变，与 run 按 ID 关联 |

天气供应商尚未选定。WeatherKit 可作为跨平台 REST 候选，需核对账号资质、地区覆盖、真实价格和 UI 归因要求；这不是已经接入或已购买的服务。[R20]

公共城市天气缓存不含用户标识；私有快照只包含决策必需的环境摘要。精确坐标如实现必须临时存储，应独立字段及极短 TTL，不混入长期 Trace 请求。

### 9.3 内容与资源

| 实体 | 主要字段 | 约束和索引 |
| --- | --- | --- |
| ContentDefinition | id、ownerAccountId、ownerScopeKey、visibility、kind、semanticKey、name、description、schemaVersion、status | ownerScopeKey 加 semanticKey 唯一；kind 加 status；公共内容只读且不可与私有归属混用 |
| ContentVersion | id、definitionId、version、status、specJson、manifestHash、workflowVersion、createdByJobId、publishedAt、retiredAt | definitionId 加 version 唯一；发布后不可就地改写 |
| AssetArtifact | id、ownerAccountId、objectKey、sha256、mimeType、bytes、width、height、frameCount、alphaMode、provenanceJson、createdAt | objectKey 唯一；同归属可按 sha256 去重；不按哈希跨用户共享私人参考图 |
| ContentAsset | contentVersionId、assetId、role、order、regionJson | contentVersionId 加 role 加 order 唯一；清单角色明确如 atlas、preview、mask |
| AppearanceVersion | id、accountId、petId、contentVersionId、revision、identityReferenceHash、status、activatedAt | petId 加 revision 唯一；同宠物只有一个 active 外观 |
| PetCapability | id、accountId、petId、semanticDefinitionId、appearanceVersionId、renderContentVersionId、status、compatibilityJson、unlockedAt | petId 加 semanticDefinitionId 加 appearanceVersionId 加 renderContentVersionId 唯一；候选只取 ready |
| PetEquipment | id、accountId、petId、slotKey、itemContentVersionId、placementJson、revision | petId 加 slotKey 唯一；不把装备记录等同于库存数量 |

kind 首期可包含 action、mood、expression、item、background、pet_appearance、weather_visual。文中的 ActionDefinition 是 ContentDefinition(kind=action) 与其已发布 ContentVersion.specJson 的语义投影，不另建同名业务表。PetState.moodDefinitionId 指向 ContentDefinition(kind=mood)，mood 的版本化规格包含标签、允许强度、兼容主动作及可选 expression 资源映射；expression 是视觉表达资源，不等于心情事实。所有 mood 外键必须校验 kind=mood，同理动作字段必须校验 kind=action。

扩展 kind 需要先登记相应 schema、校验器与渲染处理器；“数据结构可扩展”不意味着客户端能执行任意未知资源。动作语义定义和具体外观的渲染版本分离，同一个“害羞抱尾巴”语义可以为不同外观生成不同动画包。

动态道具的描述可以生成，但食物增加多少饱腹、是否可交易、是否产生奖励必须引用受控 effectRuleId。模型无权把一张新道具图写成无限货币或直接创建库存。动态背景默认是纯视觉资产；需要交互的物件独立登记空间、接触点与遮挡规则。

### 9.4 调度与决策

| 实体 | 主要字段 | 约束和索引 |
| --- | --- | --- |
| BehaviorHourPlan | id、accountId、petId、hourStartUtc、count、seedDigest、algorithmVersion、status、createdAt | petId 加 hourStartUtc 唯一；count 为 1–3，部分小时另标 partial |
| BehaviorScheduleSlot | id、planId、ordinal、plannedAt、expiresAt、status、leaseOwner、leaseUntil、fencingToken、runId | planId 加 ordinal 唯一；status 加 plannedAt；runId 至多一个当前逻辑运行 |
| PetDecisionLease | petId、ownerRunId、leaseUntil、fencingToken | petId 主键；阻止同宠多个同时发出的决策 |
| BehaviorRun | id、accountId、petId、source、slotId、turnId、toolCallId、requestHash、contextRef、candidateMapJson、outcome、selectedCandidateId、appliedRevision、agentRunId、createdAt | slotId 唯一或 turnId 加 toolCallId 唯一；petId 加 createdAt；幂等键与请求哈希必须匹配 |

不同 source 的可空键必须有检查约束：scheduled 要有 slotId，chat 要有 turnId 和 toolCallId。不能仅依赖可空唯一列偶然满足去重。幂等记录保留时间至少覆盖请求重试和任务终态核对期，不直接跟随 48 小时 Trace 删除。

### 9.5 记忆与关系

| 实体 | 主要字段 | 约束和索引 |
| --- | --- | --- |
| AccountMemoryState | accountId、memoryRevision、memoryEpoch、updatedAt | accountId 主键；所有记忆工具与画像事实变更在同一事务递增；run 冻结这两个版本 |
| MemoryEntry | id、accountId、petId 可空、scope、scopeOwnerKey、kind、canonicalKey、contentJson、summary、status、confidence、revision、validFrom、validTo、createdAt、updatedAt、deletedAt | accountId 加 scopeOwnerKey 加 canonicalKey 的活跃版本唯一；accountId 加 petId 加 status；版本历史另存 |
| MemoryEvidence | id、memoryId、accountId、sourceType、sourceId、sourceRevision、evidenceDigest、observedAt、availability | memoryId 加 sourceType 加 sourceId 加 sourceRevision 唯一；来源删除只改可用性，不伪造证据正文 |
| MemoryEntity | id、accountId、scopeOwnerKey、entityType、canonicalName、aliasesJson、status、revision | 同账号同范围实体键唯一；不能合并其他账号同名人物 |
| MemoryRelation | id、accountId、scopeOwnerKey、subjectId、predicateId、objectEntityId 可空、literalJson 可空、evidenceMemoryId、confidence、validFrom、validTo、revision | entity target 与 literal target 二选一；主客体同账号；同一时段的排他谓词受约束 |
| MemoryChange | id、accountId、petId、memoryId、operation、beforeRevision、afterRevision、toolCallId、reasonCode、createdAt | toolCallId 加 mutationOrdinal 唯一；写入审计不包含不必要的已删除敏感正文 |
| MemoryIndexTask | id、accountId、memoryId、targetRevision、operation、status、nextAt、leaseUntil、attempts | memoryId 加 targetRevision 加 operation 唯一；status 加 nextAt |
| ProfileChangeProposal | id、accountId、petId、traitKey、proposedDelta、evidenceSetHash、status、windowStart、windowEnd、appliedRevision | petId 加 traitKey 加 evidenceSetHash 唯一；一个证据不可重复推动同一变化 |

首版使用 AccountMemoryState 作为统一版本权威：任何该账号的 user、pet、relationship 记忆写入及画像事实更新都递增 memoryRevision，删除和隐私撤销同时递增 memoryEpoch。这会使同账号其他宠物的部分在途决定失效，但正确性清晰且易于验证；后续若冲突率显著，可升级为用户、宠物与关系三范围版本向量。不要让 UserProfile 或 ChatRoom 各自维护互不相干的知识计数。

scope 分为 user、pet、relationship。user 的 petId 为空，账号内宠物可读取相同用户事实；pet 只属于指定宠物；relationship 还需明确 accountId 与 petId 的共同范围。用非空 scopeOwnerKey 避免可空字段在唯一约束中的歧义。

ontology predicate 由版本化目录管理，例如 prefers、is_family_of、experienced_together、comforted_by。LLM 可从允许谓词中选择或提出新谓词提案，不能未经校验直接扩展具有执行效果的关系。关系推断必须标注 hypothesis 与置信度；未证实推断不覆盖用户明确陈述。

### 9.6 生成与成本

| 实体 | 主要字段 | 约束和索引 |
| --- | --- | --- |
| GenerationJob | id、accountId、petId、kind、intentJson、appearanceVersionId、referenceManifestHash、workflowVersion、dedupeKey、status、createdByTurnId、outputContentVersionId、nextAt、deadlineAt | accountId 加 dedupeKey 加 workflowVersion 唯一活跃任务；status 加 nextAt；保留冻结输入 |
| GenerationStep | id、jobId、stepKey、stepVersion、status、inputHash、outputRef、attemptNo、leaseUntil、fencingToken | jobId 加 stepKey 加 stepVersion 唯一；步骤只按固定状态机推进 |
| GenerationAttempt | id、stepId、provider、model、providerRequestId、requestHash、status、submittedAt、completedAt、actualUsageJson | provider 加 providerRequestId 唯一若有；unknown 不能直接视为失败退款 |
| BudgetAccount | id、scopeType、scopeId、periodStart、periodEnd、currency、limitMinor、reservedMinor、spentMinor、revision | scopeType 加 scopeId 加 periodStart 加 currency 唯一；金额非负 |
| CostReservation | id、budgetAccountId、jobId、attemptId、amountMinor、status、priceVersion、expiresAt | attemptId 加 budgetAccountId 唯一；预留和结算同事务更新预算 |

账号、宠物、全局项目预算可同时约束一次提交。多预算预留按稳定顺序加锁，全部成功才提交任务；任何一项不足则全部不扣。供应商计费不能只用 attempt 次数估算，应保存价格版本、实际用量和对账状态。没有确认价格时使用 conservative estimate 并标注，而不是写死本文件中的臆测金额。

## 10 重点记忆与人格更新

### 10.1 工具边界

建议给聊天 LLM 暴露 search_memory、create_memory、update_memory、delete_memory、upsert_relation 和 propose_profile_change。每个工具都返回具体保存结果、版本和失败原因，模型只能依据成功结果说“记住了”或“改好了”。数据库写入成功、检索索引尚未完成时返回 saved_index_pending，下一轮仍可通过权威库读取新事实。

create_memory 与 update_memory 的 kind=profile_fact 采用受控 canonicalKey，例如 user.preferred_address 和 pet.display_name。MemoryService 在同一事务更新 MemoryEntry、UserProfile 或 Pet.displayName 的投影、相应 profileRevision 或 userProfileRevision，以及 AccountMemoryState。只是把“以后叫团子”存成自然语言条目却不更新真实称呼，不算完成改名；模型不可自行传任意数据库字段名。

画像即时纠正与人格缓变使用不同路径。preferredAddress、宠物名字、明确事实和用户纠错允许在当前轮提交。coreTraits、稳定 habits 通过 proposal 收集跨日期证据，经确定性规则评估后小幅更新。建议跨至少三次不同日互动、每个七天窗口单项归一化特征变化不超过 0.05，均为待验证默认值；不能把这类参数写死在模型提示词而无服务端约束。

当前心情由 JEV 工具实时更新，不进入人格变化速率。用户当天说累了，可改变当前陪伴节奏；只有模型判断为值得记忆的稳定事实并调用工具时才长期保存。助手自己的叙事、未完成的动作和单张图片推断不自动成为真实经历。

### 10.2 解决记忆工具取消自己的问题

将当前 ChatRoom.epoch 拆分为 conversationEpoch、memoryRevision、memoryEpoch 和权限相关 consentRevision。conversationEpoch 表示对话上下文整体清空或显式重置；memoryRevision 随普通记忆增改及删除递增；memoryEpoch 在删除、隐私撤销或需要使旧上下文失效的边界递增。普通记忆 CRUD 不再取消所有运行中的聊天。

每个轮次保存 ContextCursor，绑定已经看过的版本。当前轮自己的工具成功时，服务端原子返回包含新 memoryRevision 和 memoryEpoch 的 cursor，运行时更新后继续回答；即使该工具是删除，也不会取消自己的轮次。其他轮次或其他设备改变记忆时，本轮下一次状态写入会得到 CONTEXT_STALE，需要重新读取事实；文本输出可继续，但涉及已变事实的最终声明应以最新事实包校验。账号退出、权限撤销和明确停止仍可终止运行，这与工具保存记忆不是同一机制。

禁止让模型自行把 expectedRevision 改成当前值来绕过冲突。刷新必须读取新内容，再作判断；幂等重放返回原结果及当前状态提示。

### 10.3 删除和索引一致性

删除先在业务库写 tombstone 并递增 memoryRevision 和 memoryEpoch，同事务产生 delete index task。检索结果返回前再按业务库的 active 状态和 revision 过滤，因此向量服务离线不会让已删除事实继续注入模型。旧任务要检查 targetRevision 和 tombstone，不得将删除前的内容复活。

删除一条记忆不意味着删除所有聊天历史；但被删除事实的来源轮次及相关记忆键须加入检索和记忆写入抑制规则，防止下一轮再次自动从相同历史保存。用户后来主动重新提供并要求保存的新事实可以新建版本。敏感凭据不进入长期记忆；位置授权撤销不影响普通共同经历，但应删除不再需要的定位关联。

MemoryChange 可保留操作类型、版本与删除证据摘要，不应因为审计方便永久保留已经要求删除的完整文本。备份恢复后也应重放删除清单，再开放检索。

## 11 动态内容的固定生成工作流

### 11.1 固定步骤

工作流按以下顺序运行，每一步都有输入哈希、输出、租约和终态。Agent 只提交需求，不选择服务器脚本或自行拼装步骤。

| 步骤 | 工作内容 | 失败处理 |
| --- | --- | --- |
| 需求规范化 | 判断内容类型、语义、参考、目标外观、输出规格和可允许效果 | 缺失参考返回 need_reference，保留可读原因 |
| 目录复用 | 检索同宠物同外观已发布或进行中的相似动作 | 命中复用版本或返回既有任务，不重复付费 |
| 路线选择 | 简单表情用静态图或少量关键姿势；连续身体运动才考虑视频 | 视频被禁用或预算不足时使用可解释降级方案 |
| 预算预留 | 根据版本化价格和估算上限预留账号及全局预算 | 不足返回 budget_blocked，不提交供应商 |
| 模型生成 | 按冻结输入调用已配置供应商 | 请求未知进入 reconciling，不盲目重试 |
| 后处理 | alpha、裁切、帧整理、锚点对齐、颜色与尺寸处理 | 保留源素材与错误，可重跑确定性步骤 |
| 自动校验 | 格式、大小、哈希、帧数、循环、锚点、目标外观 | 不通过进入 validation_failed，不注册可用能力 |
| 视觉审阅 | 对角色一致性和动作语义作规定的评估 | 高风险或低置信度需人工或明确的复核流程 |
| 原子发布 | 登记不可变资源和 ContentVersion，绑定 PetCapability | 事务成功才发 ready 事件 |
| 分发与反馈 | 客户端下载校验并报告 asset_ready 或 render_failed | 保持旧缓存版本，允许按哈希重下 |

角色一致性模型评分只能作为辅助。资产是否自然、是否出现明显解剖错误、能否在真机循环播放需要可见验收，不能把“文件格式正确”当成动画质量通过。

### 11.2 视频成本控制

优先级建议为已有能力复用、静态表情、关键姿势序列、图生视频。视频仅处理必须连续运动且用户明确表达的新动作；默认不因普通天气变化自动生成视频。天气图应预先生成并缓存，不按小时重复调用生图。

允许使用视频是产品能力边界，不等于允许无上限花费。上线时必须配置按账号、宠物、项目的金额上限、每日新视频数量、最大时长和允许模型。未配置预算时，视频路线为 disabled，不由 Agent 填一个任意额度。可以返回简单表情版本，并通过对话说明复杂动作需要稍后再做。

每次提交在事务中预留预算；供应商确认未接单才释放，确认计费则结算，结果未知保持 reserved/reconciling。网络超时不能自动当作免费失败并重新购买。对于支持 providerRequestId 查询的服务，先查原请求；不支持则人工或定时对账后再决策。相同外观、语义、参考哈希和工作流版本在合理窗口内去重，避免用户连点造成重复生成。

### 11.3 外观版本变化

GenerationJob 固定 appearanceVersionId 和 referenceManifestHash。若任务运行中更换外观，完成资源仍归旧外观，不得覆盖新外观能力。可保留为旧外观可用内容或标记 obsolete，重新适配需新任务和新预算。宠物的动作语义可以继承，但旧外观图像不自动继承为新外观动画。

换外观只有在新外观的最低能力集就绪后才激活，建议包括 idle、sleep 或静态休息、基本表达及通用失败占位。激活事务同时变更 AppearanceVersion 和适用 PetCapability 集，发布一个完整版本快照。房间姿势引用也必须解析到当前外观，而不是继续使用房间旧 PNG。

### 11.4 动画资源清单

```json
{
  "manifestVersion": 1,
  "contentVersionId": "content_action_shy_v1",
  "appearanceVersionId": "appearance_calico_v2",
  "kind": "action",
  "semanticKey": "shy_tail_hug",
  "playbackMode": "loop",
  "durationMs": 2500,
  "frameCount": 18,
  "frameDurationsMs": [139,139,139,139,139,139,139,139,139,139,139,139,139,139,139,139,138,138],
  "canvas": {"width": 512, "height": 512},
  "anchor": {"x": 0.5, "y": 0.86, "space": "normalized"},
  "alphaMode": "straight",
  "scalePolicy": "fixed_per_action_family",
  "renderer": {"type": "sprite_atlas", "minimumManifestVersion": 1},
  "effects": [],
  "artifacts": [{"role": "atlas", "assetId": "asset_01", "sha256": "由打包工具填入真实哈希"}],
  "provenance": {"workflowVersion": "1.0.0", "referenceHash": "真实参考清单哈希"}
}
```

该清单仅为规格示例，非可直接导入的真实动画。512 像素、十八帧和 2.5 秒是本项目风格相关的建议默认值；不同动作可使用更少帧与更长停留，不能以帧数证明自然。frameDurations 总和必须严格等于 durationMs；示例十八帧总和为 2500 毫秒。真实清单的字符串占位必须被打包工具替换，校验器必须拒绝未填哈希。

## 12 RN 与 Godot 协议改造

### 12.1 职责

RN 负责账号、授权、环境栏、聊天、任务状态、资源下载、持久缓存和网络重试。Godot 负责展示场景、解析只读表现清单和播放动作。动态图片建议由 RN 下载校验后放入当前应用可访问的缓存，通过 Godot 的 Image 解码和 ImageTexture.create_from_image 创建运行时纹理；这与依赖编辑器导入的静态 res:// 资源是不同路径，实施时应在嵌入式 Godot 4.5.1 上验证文件桥接与 user:// 路径映射。[R19]沿用少量快照与事件跨桥通信，不通过 RN 每帧驱动 Godot。

客户端向服务端报告 rendererCapabilities，包括 manifestVersion、支持的纹理格式、最大纹理尺寸和应用版本。服务端目录的 ready 代表服务端验证完成；设备的 asset_ready 代表该设备已下载且校验通过，两者不可混淆。新动作发布后未下载的设备可以显示适配当前外观的安全静态姿势和“动作画面更新中”，不得回退到旧外观的同名动画。

### 12.2 无走路和无转场的呈现

新快照到达时，Godot 直接替换 currentAction 和 mood 表现；如活动有道具接触点，直接使用已配置的锚点或活动构图，不插值移动、不播放 walk、不淡出淡入。为减少切换突兀，美术资源保证相同动作族的角色比例、地面锚点和视角一致，并由 JEV 减少无理由频繁切换。这里依靠资源一致性与合理节奏，不添加用户已拒绝的转场。

旧 moving 状态在新客户端只读兼容时映射为待服务端转换的活动意图，不本地假造 arrived。新协议上线前先由服务端迁移或结算旧意图；有未确认消费时按旧账本查明，不能同时由旧 arrived 和新 active 两条路径扣款。

### 12.3 缓存与版本

缓存路径按账号范围、宠物、外观版本和资源哈希组织，先下载到临时对象，校验哈希和大小后原子改名。manifest 和所有必需文件齐全才切换 active manifest。新资源下载失败保留当前已加载版本，清楚标记展示滞后；不要让服务端生活状态因某一设备磁盘不足回滚。

动态资源只允许声明式图片、帧、锚点和已支持参数，不下载执行任意 GDScript、JavaScript 或远程原生代码。资源 URL 由受控存储签发且过期可刷新，长期 manifest 保存 assetId 和 objectKey 的受控引用，不保存即将过期的签名 URL 作为身份。

## 13 API 与工具契约

### 13.1 客户端 API

以下为建议 v2 接口，不表示仓库已经实现。所有私有请求由会话确定 accountId，拒绝客户端自行提交的其他账号归属。

| 方法和路径 | 用途 | 关键约束 |
| --- | --- | --- |
| GET /v2/me/pets | 账号宠物列表和默认显示宠物 | 不把列表顺序当作身份 |
| GET /v2/me/pets/{petId}/snapshot | 当前状态、环境、画像摘要和资源版本 | 返回 serverNow、revision、eventCursor |
| POST /v2/me/environment/location | 授权后的城市解析和环境更新 | 幂等、consentVersion，精确坐标不进普通日志 |
| POST /v2/me/environment/revoke | 撤销城市天气同步 | 幂等且立即停止后续城市使用 |
| POST /v2/me/devices/{id}/context | 更新设备时区和选中宠物 | 校验 IANA 时区与宠物归属 |
| POST /v2/me/pets/{petId}/chat | 创建聊天轮次 | 幂等，绑定 petId 和上下文版本 |
| GET /v2/me/pets/{petId}/events | 增量生活与任务事件 | 稳定游标，过期返回重取快照提示 |
| GET /v2/me/pets/{petId}/journal | 当地日期分组的生活事件 | 滚动窗口，不等于工程原始请求 |
| GET /v2/me/pets/{petId}/memories | 重点记忆与来源 | 按范围过滤，纠错入口转对话 |
| GET /v2/me/generation-jobs/{jobId} | 工作流状态和可用输出 | 不暴露供应商凭据及私人对象 URL |
| GET /v2/me/content-versions/{id}/manifest | 获得可下载清单 | 校验归属、状态和客户端支持能力 |
| POST /v2/me/pets/{petId}/render-receipts | 上报资源与播放结果 | 只写展示事实，不结算活动 |
| GET /v2/admin/behavior-runs | 受限调用轨迹查询 | 独立权限，按账号、宠物、时间和结果过滤 |

画像、动作和心情不增加供普通 UI 任意设置的写接口。创建宠物、换外观等需要持久变更的对话工具必须得到明确用户意图并返回实际结果；未来可增加确认式产品流程，但本次不能擅自恢复人格滑杆或昵称编辑表单。

### 13.2 聊天工具

| 工具 | 模型可传参数 | 服务端补齐或限制 |
| --- | --- | --- |
| get_pet_state | 空参数或指定只读字段 | 绑定当前 petId，返回真实状态和能力 |
| request_pet_decision | intent、preferredSemanticKeys、reason | 绑定轮次与幂等键，所有候选和环境由服务端读取 |
| search_memory | query、scope | 服务端限制 scope，先过滤归属再检索 |
| create_memory | kind、scope、content、evidenceTurnIds、reason | 运行时 schema、重复检查、来源验证 |
| update_memory | memoryId、expectedRevision、patch、reason | 权威版本保护，不能改归属 |
| delete_memory | memoryId、expectedRevision、reason | 立即 tombstone，异步删除索引 |
| upsert_relation | subjectId、predicateId、object、evidenceIds | 允许谓词与同账号实体校验 |
| propose_profile_change | traitKey、delta、evidenceIds | 不直接重置人格，按变化策略应用 |
| request_content_generation | kind、description、referenceIds、preferredRoute | 路线只是建议，预算和供应商由固定 SOP 决定 |
| get_generation_job | jobId | 只读当前账号任务 |

每个写工具都有工具调用幂等键和 requestHash。相同键不同参数返回 IDEMPOTENCY_CONFLICT；相同键同参数重放原结果，不能再次扣预算或新增记忆。模型看不到数据库连接、文件路径、shell、密钥或任意网络工具。

### 13.3 工具返回示例

```json
{
  "status": "saved_index_pending",
  "memoryId": "memory_01",
  "operation": "update",
  "revision": 4,
  "memoryRevision": 27,
  "contextCursor": "server_signed_cursor",
  "changedFields": ["preferredAddress"],
  "message": "称呼已更新 当前对话可以继续"
}
```

```json
{
  "status": "queued",
  "jobId": "generation_01",
  "kind": "expression",
  "route": "image_sequence",
  "appearanceVersionId": "appearance_02",
  "canUseNow": false,
  "reuseOfJobId": null,
  "message": "正在准备新的表情 准备好后会加入动作库"
}
```

### 13.4 错误分类

| 错误 | 是否可自动重试 | 对产品的含义 |
| --- | --- | --- |
| REVISION_CONFLICT 或 CONTEXT_STALE | 先刷新事实，再按场景决定 | 旧选择未覆盖新事实 |
| IDEMPOTENCY_CONFLICT | 否 | 同一凭据被不同请求复用 |
| WEATHER_UNAVAILABLE | 天气可退避刷新，决策继续 | 使用 unknown 或 stale 的保守规则 |
| CAPABILITY_NOT_READY | 等发布事件或用户重试 | 动作尚不能执行 |
| APPEARANCE_CHANGED | 原任务不覆盖新外观 | 原结果归旧外观 |
| BUDGET_BLOCKED | 额度变更后才可新请求 | 使用已有动作或低成本路线 |
| UPSTREAM_UNKNOWN | 先查询或对账 | 不重复购买、不假称失败无费用 |
| ASSET_VALIDATION_FAILED | 确定性后处理可重跑，付费再生成受预算约束 | 保留当前动作并显示原因 |
| CLIENT_RENDER_UNSUPPORTED | 更新或使用兼容表现 | 生活事实继续，设备表现受限 |
| RUN_EXPIRED | 否 | 故障窗口已过，不补演过去动作 |

## 14 最近48小时的完整调用轨迹

### 14.1 三层记录

AgentRun 保存一次可观察链路的根，包括来源、宠物、轮次或调度槽、开始结束、版本和结果。TraceStep 保存上下文组装、候选过滤、记忆检索、模型调用、校验、事务提交和通知等顺序步骤；ModelCall 和 ToolCall 保存各自结构化输入、输出、耗时、重试和费用。RenderReceipt 保存具体设备对该结果的呈现情况。

LifeEvent 是用户可读生活事实，例如“23点10分继续睡觉”“午后看了一会儿书”；长期 MemoryEntry 是模型选择保存的少量重点。三者不能互相替代。保留全链路不意味着把每次生活决定写成长期记忆，也不意味着在用户日记里显示原始提示词。

### 14.2 必需字段

| 记录 | 必需内容 |
| --- | --- |
| AgentRun | runId、parentRunId、accountId、petId、trigger、scheduledAt、startedAt、finishedAt、status、traceExpiresAt |
| 上下文步骤 | 环境快照、画像版本、记忆 ID 与版本、关系子图、当前状态版本、候选及排除原因、Skill 内容哈希 |
| ModelCall | 供应商、模型、协议版本、脱敏后的实际请求、实际响应、HTTP 状态、providerRequestId、耗时、用量、费用状态 |
| ToolCall | 工具名、toolCallId、已验证参数、结果、幂等键摘要、预期和实际版本、变更实体 ID |
| 决策验证 | schema 是否通过、置信度阈值、候选成员检查、概率和、前置条件、冲突与降级原因 |
| 状态提交 | before/after revision、patch、executionId、账本引用、提交时间、outboxEventId |
| 展示 | 设备会话、资源版本、下载结果、开始或失败回执及时间，不伪造没有设备时的回执 |

“完整请求”指发送给模型的业务 payload，去除 Authorization、访问令牌、签名下载凭据等秘密。原始请求与响应可以加密对象存储，数据库保存内容哈希及受限引用；不能只留摘要却声称可以完整重放。涉及用户记忆的请求只保留本次实际发送的最小集合，不复制全量聊天库。

### 14.3 保留和分组

建议 traceExpiresAt 等于 max(finishedAt, lastAcceptedStepAt) 加 48 小时，按根统一过期，保证一次运行完成后至少保留 48 小时，避免先删链首而留下链尾。查询默认选择滚动 48 小时内根运行或有效子步骤有活动的链，再返回整条链。边界处为保持整条链可能多保留运行持续时间或有限的有效迟到时间。运行中不裁链；Watchdog 必须按明确超时终结卡住的运行，不能无限保留。

有效迟到展示步骤的建议受理期限为 run 结束后三十分钟，且必须引用该设备实际收到的 executionId、stateVersion 和 contentVersionId。每个设备会话每种回执只接受首次记录；重复、过期、伪造或与已被替换执行不符的回执不更新 lastAcceptedStepAt。期限之后的真实回执最多保存独立的轻量展示摘要，不扩展原链的过期时间。已清理的链不因迟到回执重新创建，更不能补造已删除请求。长生成任务按 GenerationJob 自己的终态和业务保留期运行，其子流程有自己的 AgentRun，不能靠一个永不结束的 JEV 根绕过保留规则。

按每次运行冻结的 timezoneAtRun 与 localDate 分组，因此旅途中历史事件不会因后来更换时区跳到别的日期。48 小时可以跨三个当地日期，不能只保留“今天和昨天”。如果产品希望查看时统一转换到当前时区，应作为视图选项，不改写原始时刻。

建议每十五分钟清理已过期 Trace 数据及关联原始 payload，读取层立即以 traceExpiresAt 过滤，不让物理清理延迟扩大可查询窗口。对象存储版本、备份和缓存也需有对应的过期或删除策略；只删数据库行不代表原始请求已清理。GenerationJob、账本和幂等记录有独立的业务保留期，不能被 48 小时清理任务误删。

首期用户生活记录建议也显示最近 48 小时；若后续希望长期日记，另行确认保留与摘要策略。未保存的历史 JEV 请求不能从当前 PetLife JSON 可靠还原，迁移只能标记历史缺失，不补造调用轨迹。

## 15 事务并发与故障恢复

### 15.1 锁序与写入边界

涉及账号级库存或预算时沿用稳定锁序：Account，再 PetState，再按 ID 排序的资源或预算行，最后写账本和 Outbox。只读快照不需要全账号长锁。模型网络、天气网络、文件上传和图片后处理全部在事务外完成；短事务只提交已校验的引用与状态。

现有 Account 锁可在迁移初期保留以降低正确性风险；多宠高并发时再根据实际冲突拆到宠物级，账号共享库存的扣减仍使用账号或资源级锁。不要在一次重构同时去掉全部旧锁并引入多副本。

### 15.2 Outbox

业务提交事务同时插入 OutboxEvent，字段包含 eventId、aggregateType、aggregateId、aggregateRevision、type、payload、createdAt。发布 Worker 至少一次传递事件；客户端、索引 Worker 和资产通知消费者按 eventId 去重。Outbox sent 不代表客户端已经接收，客户端 eventCursor 和快照补取用于恢复。

数据库业务效果可以通过唯一账本和事务做到一次生效；外部模型请求、网络投递和客户端播放不能笼统宣称端到端 exactly once。设计承诺是外部可重试或可核对，内部最多一次采纳，账本不重复结算。

### 15.3 典型失败窗口

| 故障位置 | 恢复行为 | 必须保持的事实 |
| --- | --- | --- |
| 创建计划后进程退出 | 下一 Worker 领取已存槽 | 不重新抽次数 |
| 领取后未发送模型 | 租约过期后安全接管 | 不增加已发出调用数 |
| 模型接单后网络断开 | 查询原请求或标 unknown | 不无条件再次提交 |
| 模型返回后状态已变化 | stale_rejected，保留原响应 | 不覆盖最新状态 |
| 事务已提交但通知失败 | Outbox 重投 | 不重复消费或重复执行 |
| 动作到期 Worker 重复领取 | 账本唯一键返回已结算 | 不重复计算收益 |
| 资产已上传但发布事务失败 | 重试同哈希发布或清理孤儿对象 | 未发布能力不能入候选 |
| 用户换外观后旧生成完成 | 结果归旧 appearanceVersion | 新宠物画面不出现旧外观 |
| 向量删除失败 | 业务 tombstone 过滤继续生效 | 已删除记忆不可被召回 |

## 16 现有数据迁移方案

### 16.1 迁移原则

采用扩展、回填、验证、切读、切写、收缩的顺序。先增加新表和可空外键，保留旧表和旧协议；对每个宠物生成确定性迁移映射和校验报告。没有真实数据备份恢复演练前不删除旧结构。文档里的迁移步骤不是已获授权的线上操作，本次不执行。

### 16.2 逐表映射

| 旧结构 | 新结构 | 迁移规则 |
| --- | --- | --- |
| Account 与 Player | 保留 ID 与经济归属 | 不重建账号，不改变既有库存和旅行账本 |
| Pet.playerId 唯一 | Pet 多对一 Player，补 accountId | 先回填归属和复合键，客户端显式 petId 后才移除唯一限制 |
| Pet.nickname | Pet.displayName 或等价字段 | 原值保留，来源标 legacy_profile；以后由对话工具维护 |
| PetProfile.temperament 等 | 新 PetProfile 的核心特征与表达风格 | 保留原数值和 revision 映射，不让迁移重抽性格 |
| PetLife.state 需求与心情 | PetState 与迁移快照 | 规范化值域，记录 sourceRevision，无法解释字段进入待核对清单 |
| PetLife.state.intent | ActionExecution | moving 未消费意图取消或转为新可执行意图；using 查消费事实后接续并禁止再次扣份数 |
| PetLife.state.memories | LifeEvent | 最多已有 16 条按原时间迁移为 legacy_summary，不声称是完整 JEV 轨迹 |
| LongMemory | MemoryEntry 与 MemoryEvidence | active 保留，原 petId 隔离；先标 legacy_unclassified，不凭迁移猜成用户全局画像 |
| MemoryTask | MemoryIndexTask 或停用 | 停止旧自动提炼入口，旧任务冻结并评估取消，不能迁移后再次自动写入 |
| ChatRoom.epoch | conversationEpoch 和知识版本起点 | 保留旧 epoch 作为 migrationSource，映射与索引命名空间切换一致 |
| ChatTurn 与 ChatEvent | 保留并增加显式范围及 run 关联 | 既有聊天来源保留，不自动提炼全部历史 |
| MediaAsset 与 ImageJob | 通用资产和生成模型的兼容映射 | JPEG 聊天图片标为 illustration，不能自动标为 animation_ready |
| ImageBudget 与 ImageCharge | BudgetAccount 与 CostReservation | 先核对已有 reserved/unknown，不能在切换时释放未知费用 |
| Inventory.itemId | 版本化道具定义映射 | 静态道具 ID 保持可解析；库存数量和账本不变 |
| Trip 与玩家唯一未领取索引 | Trip 增 petId 及新的并发限制 | 现有旅行回填唯一旧宠物；是否每宠一条旅行在实现前按产品规则确认 |

### 16.3 旧活动的关键处理

旧 moving 代表尚未进入 using，不能因为用户打开新客户端就被认定已到达或消费。迁移时应在服务端检查意图、设施预留和旧幂等记录：未消费则取消并释放预留；若产品希望继续活动，由新协议创建一次明确的开始事务。旧 using 应保留 usingAt 和已消费状态，按旧规则完成或中断结算，之后转入新系统。

需要一个 migrationGeneration 防止旧客户端的迟到 arrived/complete 在切换后再次修改同一宠物。旧 API 返回升级或只读提示，并允许查询旧幂等结果；不能把旧请求体改写成新格式后重放。保留旧响应的可核对性，避免网络超时用户无法判断是否已经扣除。

### 16.4 多宠兼容

新 API 上线前继续只创建一只宠物。首先让所有查询、聊天、动作、图片任务、旅行、记忆、事件和本地缓存显式包含 petId，再开放第二只宠物。代码中 findFirst pet by account 的旧便利路径必须逐项替换，否则多宠后会随机选到错误目标。

账号库存是否共享可沿用现有 Player 级库存；宠物动作能力和记忆必须独立。旅行仅有 playerId 的旧模型不能推导哪只新宠物在旅行，因此必须回填 petId 后再开放多宠。新增宠物不复制原宠物私有经历；换外观则保留原 petId 和所有非外观记忆。

### 16.5 回滚

切新读之前可回到旧读路径。新系统开始产生动态动作、多宠或不同结构的记忆之后，不能假设旧程序仍能理解数据；旧结构只能提供降级只读快照。建议保留兼容投影和 feature flag，遇故障关闭新调度与生成，继续展示最后已确认状态和文字聊天。数据库回滚须保留新实体和账本，不能用整库旧备份覆盖已经发生的用户操作。

## 17 实施切片与验证门槛

| 切片 | 可独立验证的产出 | 进入下一阶段的门槛 |
| --- | --- | --- |
| A 协议与数据扩展 | 新表、显式 petId、版本与只读兼容 | 旧存档回填对账通过，旧客户端不误写 |
| B 服务端生活执行 | 去 moving/arrived，服务端开始与到期结算 | 关闭 App 后活动完成，重复任务不重复消费 |
| C 时间天气和调度 | 0–24 环境栏、城市授权、持久化随机计划 | 重启、多实例、时区变化不重复抽签 |
| D 统一 JEV 与轨迹 | 自主和聊天同入口，hold，完整 48h | 成功、失败、冲突和未知请求均可还原 |
| E 选择性记忆 | 模型 CRUD、关系、人格 proposal | 无工具不写记忆，工具写入不取消自己 |
| F 动态表情与动作 | 生图优先固定 SOP、目录和缓存 | 真正可加载、可播放、以后可再次被选择 |
| G 视频与外观扩展 | 预算、对账、外观版本、独立新宠物 | 旧任务不覆盖新外观，多宠全链路隔离 |

不以一次性“大爆炸迁移”同时上线所有能力。每个切片在独立测试数据库和明确开关下验证；完成文档与素材并不构成这些测试已经通过。

### 17.1 必须覆盖的测试场景

1. 同一宠物同一小时由两个 Plan Worker 并发创建，只存在一份计划且次数为 1–3。
2. 进程重启后随机时刻不变，已经发出的槽不会再次发出。
3. 十小时前的过期槽不在恢复时集中调用 JEV。
4. 手机关机一小时，服务端仍生成计划、决策和生活事件。
5. 跨时区、夏令时回拨和设备改时间不增加计划名额。
6. JEV 选择 hold，记录完整成功链且动作、心情不变。
7. JEV 选择 action，mood 保持；选择 mood，主动作保持。
8. 未知候选、缺概率、概率和错误、超低置信度均不直接执行。
9. 同一轮工具重放返回同一个 BehaviorRun，不追加费用。
10. JEV 调用期间发生聊天或外观更新，旧响应被拒绝。
11. 旧 Worker 租约过期恢复后不能提交旧 fencingToken。
12. 模型请求超时且费用未知，不自动重新购买。
13. 开始事务消费一次；两台设备上报完成不产生第二次消费或收益。
14. 活动未到期时客户端伪造 complete，不改变完成事实。
15. 动画每循环一次不触发新 JEV、不增加活动次数。
16. 无城市授权时仍有时间条，天气 unknown，无偷偷定位。
17. 撤销授权后下一次 JEV 不继续使用旧城市作为当前环境。
18. 新取回的旧天气观测仍标 stale，不刷新 observedAt。
19. 模型未调用记忆工具时，不创建 MemoryEntry 或抽取任务。
20. 记忆工具保存后当前聊天正常继续并看到新版本。
21. 用户删记忆后向量服务离线，下一次检索仍排除该事实。
22. 旧索引任务完成不能复活已删记忆。
23. 一次随口评价不能大幅改变核心人格；明确名字纠错立即生效。
24. 同账号宠物共享用户称呼，但不共享彼此私有经历。
25. 另一账号同名实体和相同文件哈希不能越权读取。
26. 动态动作只在所有资源验证通过后进入 JEV 候选。
27. 生成中换外观，旧结果不能覆盖新外观或房间姿势。
28. 视频预算不足不提交供应商，重试不重复预留。
29. 资产下载失败保持当前可用外观，画面和状态有清楚的加载标记。
30. 新客户端收到旧 moving 意图不会自行产生 arrived 消费。
31. 48 小时边界跨三个当地日期，整条运行不缺模型输入或提交证据。
32. 到期清理删除 Trace payload，但不删未完成 GenerationJob 或经济账本。
33. 新 petId 不同于换外观，既有旅行与记忆仍归正确宠物。
34. Outbox 重投不会重复添加日记或重复发布能力。

这些测试验证真正的业务边界。文案、静态图片和规格文件不需要为了形式增加镜像测试；资源包应做解码、透明、清单、哈希和可见检查，真实动画还需连续播放和真机验证。

## 18 可观测性容量与成本

### 18.1 指标

建议监控按来源拆分的 plan coverage、dispatch latency、JEV success、hold rate、stale rejection、unknown upstream、decision cost、active execution lag、weather freshness、memory write precision、index lag、generation reuse、validation failure 和 render failure。

其中 hold rate 高不必然是坏事，可能符合休闲陪伴节奏；应与时间段、睡眠和用户满意度一起解释。JEV success 只指收到并通过协议校验，applied rate 只指提交了动作或心情，held 为独立成功结果。不能只看“有变化的比例”倒逼宠物频繁乱动。

### 18.2 容量估算

设持续启用的宠物数为 P，平均每小时自主次数为 r，r 在 1 到 3 之间，默认均匀抽取期望为 2。每日自主请求为 24Pr，每秒平均请求约为 Pr/3600。P 为一万且 r 为 2 时，平均约每秒 5.56 次、每日 48 万次；这是纯数学示例，并非现有业务规模或供应商容量结论。

设每个完整 run 的加密请求、响应和步骤平均占 S 字节，则 48 小时自主原始轨迹约为 48PrS，另加索引、聊天触发、事件与数据库开销。P 为一万、r 为 2、S 为 30 KiB 时，原始数据约 27.5 GiB；不能忽略 WAL、复制、备份和对象版本。应通过真实样本测 S，再决定请求 payload 入对象存储还是短期分区表。

### 18.3 成本公式

每日成本可表达为：自主调用数乘每次 JEV 平均费用，加聊天模型输入输出费用，加天气查询数乘单价，加生成任务的生图或视频费用，加存储与分发成本。天气按城市缓存，查询规模主要随活跃城市数而非宠物数增长；生成资产复用越高，重复调用越少。

对于每次调用按 token 收费的 JEV，平均费用应使用实际 token 用量与价格版本计算；如按请求定价则采用供应商计费规则。文档不填未经核实的价格或预计节省比例。预算仪表盘同时呈现 spent、reserved、unknown，不能把未知费用隐藏在失败数里。

### 18.4 建议上线门槛

正确性门槛优先于性能数字：跨账号读取为零、重复结算为零、旧外观覆盖新外观为零、已删除记忆重新注入为零。性能目标需根据基线制定；可先将 JEV p95、调度延迟 p95、天气过期比例、资产首帧时间和 Worker 积压作为发布观察指标，不在缺少真机数据时保证具体帧率或电量表现。

## 19 待实施时固定的配置项

Q1–Q10 已经确定，本方案不重新打开这些产品决定。以下只是实施配置和验收工作，不应阻塞当前文档交付，也不能被误写成用户已批准的价格或服务承诺。

| 配置项 | 本方案建议 | 确定方式 |
| --- | --- | --- |
| 天气供应商 | 使用可服务目标地区的统一后端适配 | 核对覆盖、权限、服务条款与真实报价 |
| JEV 单候选及幂等能力 | 不假设供应商支持 | 用隔离契约测试确认 |
| 天气缓存和过期 | 十分钟缓存 三十分钟 stale 两小时 unknown | 结合供应商更新频率和成本调优 |
| 生成预算 | 未配置即禁用付费视频升级 | 上线前运营配置金额和模型允许列表 |
| 核心性格变化 | 跨日期证据加小步更新 | 产品样本评审和长期模拟验证 |
| 动画帧数及节奏 | 简单表达优先静态或少帧 慢节奏 | 连续播放观察和真机验收 |
| 多宠旅行限制 | 先保持当前玩法并补齐 petId | 正式多宠玩法上线前确认每宠或账号限制 |
| 日记长期保留 | 首期最近48小时 | 若扩展长期日记另定范围与成本 |

## 20 来源与设计依据

仓库核验基线为 2026年10月30日 main 指向的提交 d2e5c7a037edcbea26cd406316f7c4d481a58865。下列仓库引用使用固定提交，避免后续 main 更新改变本次事实依据。外部资料仅支持对应技术机制，方案中的业务策略由本次需求和设计推导。

- R1 项目主入口和已有能力 [README](https://github.com/AllesOderNicht/wanpet-app/blob/d2e5c7a037edcbea26cd406316f7c4d481a58865/README.md)
- R2 开发及数据权威约束 [AGENTS](https://github.com/AllesOderNicht/wanpet-app/blob/d2e5c7a037edcbea26cd406316f7c4d481a58865/AGENTS.md)
- R3 JEV 请求 响应与内存限额 [jev.ts](https://github.com/AllesOderNicht/wanpet-app/blob/d2e5c7a037edcbea26cd406316f7c4d481a58865/apps/server/src/jev.ts)
- R4 事务外决策与版本复核 [cat-life-service.ts](https://github.com/AllesOderNicht/wanpet-app/blob/d2e5c7a037edcbea26cd406316f7c4d481a58865/apps/server/src/cat-life-service.ts)
- R5 旧生活协议 时间和记录 [cat-life.ts](https://github.com/AllesOderNicht/wanpet-app/blob/d2e5c7a037edcbea26cd406316f7c4d481a58865/apps/server/src/cat-life.ts)
- R6 聊天工具与运行边界 [pet-agent.ts](https://github.com/AllesOderNicht/wanpet-app/blob/d2e5c7a037edcbea26cd406316f7c4d481a58865/apps/server/src/pet-agent.ts)
- R7 聊天完成后的记忆任务和上下文保护 [chat-service.ts](https://github.com/AllesOderNicht/wanpet-app/blob/d2e5c7a037edcbea26cd406316f7c4d481a58865/apps/server/src/chat-service.ts)
- R8 记忆进程 [memory-worker.ts](https://github.com/AllesOderNicht/wanpet-app/blob/d2e5c7a037edcbea26cd406316f7c4d481a58865/apps/server/src/memory-worker.ts)
- R9 当前关系约束 [schema.prisma](https://github.com/AllesOderNicht/wanpet-app/blob/d2e5c7a037edcbea26cd406316f7c4d481a58865/apps/server/prisma/schema.prisma)
- R10 普通图片白底 JPEG 处理 [image-store.ts](https://github.com/AllesOderNicht/wanpet-app/blob/d2e5c7a037edcbea26cd406316f7c4d481a58865/apps/server/src/image-store.ts)
- R11 Godot 到达与使用控制 [cat_life.gd](https://github.com/AllesOderNicht/wanpet-app/blob/d2e5c7a037edcbea26cd406316f7c4d481a58865/apps/godot/scripts/cat_life.gd)
- R12 动画与房间姿势 [pet.gd](https://github.com/AllesOderNicht/wanpet-app/blob/d2e5c7a037edcbea26cd406316f7c4d481a58865/apps/godot/scripts/pet.gd) 与 [room.gd](https://github.com/AllesOderNicht/wanpet-app/blob/d2e5c7a037edcbea26cd406316f7c4d481a58865/apps/godot/scripts/room.gd)
- R13 现有生活说明 [cat-life.md](https://github.com/AllesOderNicht/wanpet-app/blob/d2e5c7a037edcbea26cd406316f7c4d481a58865/docs/cat-life.md)
- R14 现有聊天和记忆说明 [pet-chat.md](https://github.com/AllesOderNicht/wanpet-app/blob/d2e5c7a037edcbea26cd406316f7c4d481a58865/docs/pet-chat.md)
- R15 现有生活开发 Skill [wanpet-life-loop](https://github.com/AllesOderNicht/wanpet-app/blob/d2e5c7a037edcbea26cd406316f7c4d481a58865/skills/wanpet-life-loop/SKILL.md)
- R16 现有资产开发 Skill [wanpet-art-pipeline](https://github.com/AllesOderNicht/wanpet-app/blob/d2e5c7a037edcbea26cd406316f7c4d481a58865/skills/wanpet-art-pipeline/SKILL.md)
- R17 PostgreSQL 行锁与 SKIP LOCKED [SELECT 官方文档](https://www.postgresql.org/docs/current/sql-select.html)
- R18 PostgreSQL 日期 时间与时区 [Date Time Types 官方文档](https://www.postgresql.org/docs/current/datatype-datetime.html)
- R19 Godot 4.5 运行时纹理 [ImageTexture 官方文档](https://docs.godotengine.org/en/4.5/classes/class_imagetexture.html)
- R20 Apple WeatherKit 的服务和归因信息 [WeatherKit 官方说明](https://developer.apple.com/weatherkit/)

源码说明与历史设计如有差异，以本次读取的源码和用户最新 Q1–Q10 为准。特别是旧文档里的“仅用生图”和“用户编辑画像”，已被本次“允许受控视频”和“通过对话形成画像”的决定更新；这些差异应在未来实施时同步到仓库文档。
