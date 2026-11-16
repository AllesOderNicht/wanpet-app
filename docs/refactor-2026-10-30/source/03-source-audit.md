# 丸宠重构源码核对记录

本记录用于说明产品与技术方案所依据的当前代码事实，以及这些事实对实施范围的影响。审阅基线为 `d2e5c7a037edcbea26cd406316f7c4d481a58865`。所有结论来自该提交的只读文件，未修改仓库、未部署新服务、未执行生产迁移。文中“建议”表示重构方案，不代表仓库已经具备该能力。

## 1 审阅结论

现有系统已经具备宠物生活状态、画像、JEV 选择、聊天工具、记忆提炼、图片任务与基础资产校验。下一阶段应沿着这些边界演进：把生活推进从客户端事件迁到服务端持久化调度，把动作枚举迁到可验证的能力目录，把长期记忆改成模型选择性工具写入，并独立保存行为决策与生成任务轨迹。

“删除走路”会改变活动进入和消费结算协议；“支持多宠”会影响旅行、选宠、记忆与资产归属。两者都不是单独删素材或移除一个唯一键即可完成。

## 2 事实与影响

### 2.1 当前应用技术栈已经是移动端嵌入 Godot

README 明确区分当前 `apps/mobile` 的 React Native 应用、`apps/godot` 的嵌入式场景、历史 `apps/client` 的 React 与 PixiJS 预览；后端为 NestJS、Prisma、PostgreSQL。因此首页环境 UI 应在当前 RN 与 Godot 桥接边界中设计，不能把历史网页预览当成主应用交付。

证据：[README](https://github.com/AllesOderNicht/wanpet-app/blob/d2e5c7a037edcbea26cd406316f7c4d481a58865/README.md)。

### 2.2 JEV 是受限候选选择器

`jev.ts` 第 9–17 行校验 `answers.activity`，要求 `type=choice`、候选键存在、置信度在 0.35–1 之间、每个候选都有概率，概率和与 1 的差不超过 0.02。第 42–52 行向 `/systemone` 提交 `state`、`questions.activity` 和 `criteria`。当前实现并不是让 JEV 自由输出新动作定义。

建议保留适配层，把动作、心情与保持状态都映射成动态候选 ID。新动作的产生走聊天工具与固定生成工作流，发布后再进入候选集。

证据：[JEV 选择校验与请求](https://github.com/AllesOderNicht/wanpet-app/blob/d2e5c7a037edcbea26cd406316f7c4d481a58865/apps/server/src/jev.ts#L9-L52)。

### 2.3 当前调用去重和限额属于进程内状态

`jev.ts` 第 20–35 行使用 Map 保存 pending 和每宠预算；第 33 行限制并发、全局调用数、每宠日调用数，以及至少间隔 15 秒。重启会重建这些内存对象，多副本也不共享同一计数。该逻辑不能保证每小时随机 1–3 次，也不能证明 App 关闭后的后台调用。

建议新增持久化小时计划、调度槽、租约与唯一键；小时计划只抽签一次，客户端读取、重连与动画结束均不重新抽签。

证据：[JEV 内存去重与限额](https://github.com/AllesOderNicht/wanpet-app/blob/d2e5c7a037edcbea26cd406316f7c4d481a58865/apps/server/src/jev.ts#L19-L37)。

### 2.4 时间上下文写死为东八区

`jev.ts` 第 50 行使用 `state.updatedAt + 8小时` 得到 localHour；`cat-life.ts` 第 176 行使用 `now + 8小时` 判断夜间。前者还使用状态更新时间，不一定等于本次真实决策时刻。当前请求没有独立天气快照、观测时间或新鲜度字段。

建议以服务端决策时刻为绝对时间，结合设备报告的 IANA 时区和授权城市构造环境快照；天气与昼夜分别表示，UI 和 JEV 引用同一快照 ID。

证据：[JEV 时间输入](https://github.com/AllesOderNicht/wanpet-app/blob/d2e5c7a037edcbea26cd406316f7c4d481a58865/apps/server/src/jev.ts#L46-L52)；[候选时间规则](https://github.com/AllesOderNicht/wanpet-app/blob/d2e5c7a037edcbea26cd406316f7c4d481a58865/apps/server/src/cat-life.ts#L173-L193)。

### 2.5 JEV 的记忆输入目前是关键词过滤的文本

`cat-life-service.ts` 第 68–73 行读取最近 40 条 active 记忆，以窗边、阳光、抚摸、绘本等正则关键词筛选，最多选 5 条，每条截取 500 字。没有用户画像、宠物画像、关系图、重点事件的分层检索契约。

建议让业务库保存有类型和归属的权威事实；按行为相关性选择必要事实，附 memoryId、revision、scope 和 evidence。不要把全量聊天或无限扩展的关系图直接塞入每小时请求。

证据：[决策记忆上下文](https://github.com/AllesOderNicht/wanpet-app/blob/d2e5c7a037edcbea26cd406316f7c4d481a58865/apps/server/src/cat-life-service.ts#L68-L73)。

### 2.6 现有生活 Skill 是开发 SOP

`skills/wanpet-life-loop/SKILL.md` 第 8 行明确声明它不是已部署的运行时工作流。JEV 的请求拼装直接使用代码中的 instructions，没有读取该 Skill 的步骤。因此新增时间天气 Skill 需要一个运行时装载或编译步骤，并将版本和哈希写入调用轨迹。

证据：[生活 Skill 定位](https://github.com/AllesOderNicht/wanpet-app/blob/d2e5c7a037edcbea26cd406316f7c4d481a58865/skills/wanpet-life-loop/SKILL.md#L6-L16)；[JEV 请求拼装](https://github.com/AllesOderNicht/wanpet-app/blob/d2e5c7a037edcbea26cd406316f7c4d481a58865/apps/server/src/jev.ts#L39-L53)。

### 2.7 走路与开始使用及资源消费绑定

`cat-life.ts` 第 131–138 行只有收到匹配 intent 的 `arrived` 后，才从 `moving` 进入 `using` 并消费份数；完成还需要服务端使用时长已到。第 199–202 行创建新 intent 时默认进入 `moving` 并预留食水。直接删 walk 会使部分行为无法进入使用状态。

建议新协议由服务端直接进入执行期，在同一事务中校验和消费资源；客户端只回报展示情况。旧 `arrived` 回执必须有兼容截止与幂等处理，不能再触发一次新消费。

证据：[到达与完成](https://github.com/AllesOderNicht/wanpet-app/blob/d2e5c7a037edcbea26cd406316f7c4d481a58865/apps/server/src/cat-life.ts#L129-L140)；[新活动创建](https://github.com/AllesOderNicht/wanpet-app/blob/d2e5c7a037edcbea26cd406316f7c4d481a58865/apps/server/src/cat-life.ts#L195-L203)。

### 2.8 Godot 仍以导航和客户端回执推进生活

`cat_life.gd` 第 126–157 行等待导航可用、读取 life_slot、调用 `pet.go_to`，然后上报 started。第 230–249 行判断是否到达、等待服务端确认使用、累计 held 并上报 complete。没有打开页面时，这套展示循环不会作为稳定后台调度器运行。

删除走路应同时移除对导航就绪、到达距离与 walking 超时的业务依赖。场景可以保留道具接触点与前后遮挡，不需要保留移动过程。

证据：[Godot 活动开始](https://github.com/AllesOderNicht/wanpet-app/blob/d2e5c7a037edcbea26cd406316f7c4d481a58865/apps/godot/scripts/cat_life.gd#L126-L157)；[到达与完成回执](https://github.com/AllesOderNicht/wanpet-app/blob/d2e5c7a037edcbea26cd406316f7c4d481a58865/apps/godot/scripts/cat_life.gd#L223-L249)。

### 2.9 动画校验和交互入口也依赖 walk

`game_data.gd` 第 185–187 行把每个方向的 `walk_` 与 `idle_` 加入必需片段。`room.gd` 第 234–247 行点击地面会邀请或调用 go_to。`pet.gd` 第 121–138 行用 walk 方向片段并在配置允许时执行 0.08 秒叠化。用户已明确不需要走路和转场，新协议应取消这些入口及强制资源要求，而不是仅隐藏按钮。

证据：[必需动画片段](https://github.com/AllesOderNicht/wanpet-app/blob/d2e5c7a037edcbea26cd406316f7c4d481a58865/apps/godot/scripts/game_data.gd#L185-L192)；[地面点击](https://github.com/AllesOderNicht/wanpet-app/blob/d2e5c7a037edcbea26cd406316f7c4d481a58865/apps/godot/scripts/room.gd#L228-L247)；[片段切换](https://github.com/AllesOderNicht/wanpet-app/blob/d2e5c7a037edcbea26cd406316f7c4d481a58865/apps/godot/scripts/pet.gd#L121-L138)。

### 2.10 房间可以覆盖宠物阅读资源

`room.gd` 第 58–59 行用场景的 reading_pose 覆盖 `room_pet.clips.read`。单独替换宠物主包可能使阅读时又出现旧角色画面。

建议场景只描述活动站位、道具与接触关系；具体角色画面必须解析到当前外观版本的动作资源。发布时校验 appearanceVersionId，拒绝旧外观任务覆盖新外观。

证据：[阅读姿势覆盖](https://github.com/AllesOderNicht/wanpet-app/blob/d2e5c7a037edcbea26cd406316f7c4d481a58865/apps/godot/scripts/room.gd#L54-L61)。

### 2.11 生活小事和离线补算不等于完整调用轨迹

`cat-life.ts` 第 61–64 行最多保留 16 条生活小事。第 107–126 行对离开时间做最多 8 小时需求变化、最多 3 次规则活动补算，并可能补充设施中的基本食水。它并没有逐小时调用 JEV。`PetLife.state` 是单份 JSON；JEV 只输出简短失败日志，成功响应没有在此链路持久化。

建议明确区分“实际决策记录”“生活事件”“用户日记摘要”“规则恢复”。不能把历史补算标成真实 JEV 调用，不能补造从未保存的 48 小时请求响应。

证据：[小事与离线补算](https://github.com/AllesOderNicht/wanpet-app/blob/d2e5c7a037edcbea26cd406316f7c4d481a58865/apps/server/src/cat-life.ts#L61-L126)；[PetLife 表](https://github.com/AllesOderNicht/wanpet-app/blob/d2e5c7a037edcbea26cd406316f7c4d481a58865/apps/server/prisma/schema.prisma#L150-L156)；[JEV 返回处理](https://github.com/AllesOderNicht/wanpet-app/blob/d2e5c7a037edcbea26cd406316f7c4d481a58865/apps/server/src/jev.ts#L54-L67)。

### 2.12 聊天工具还不支持动态动作和选择性记忆写入

`pet-agent.ts` 第 56–61 行工具包含 get_pet_state、固定枚举 invite_pet 与图片工具，没有新增、更新、删除长期记忆的工具。第 31 行提示词说明长期记忆由应用自动管理。`chat-service.ts` 第 220–224 行在每个成功轮次完成后创建或更新 MemoryTask；行为完成还可能再次更新该任务。

这代表“每轮触发提炼”，并不代表每轮必定新增记忆。改造应撤销自动提炼入口，让聊天模型按重点选择显式工具；检索索引任务仍可异步执行。

证据：[聊天工具目录](https://github.com/AllesOderNicht/wanpet-app/blob/d2e5c7a037edcbea26cd406316f7c4d481a58865/apps/server/src/pet-agent.ts#L23-L61)；[轮次完成任务](https://github.com/AllesOderNicht/wanpet-app/blob/d2e5c7a037edcbea26cd406316f7c4d481a58865/apps/server/src/chat-service.ts#L219-L224)；[活动完成任务](https://github.com/AllesOderNicht/wanpet-app/blob/d2e5c7a037edcbea26cd406316f7c4d481a58865/apps/server/src/cat-life-service.ts#L110-L120)。

### 2.13 直接复用现有记忆管理会取消当前对话

`manageMemory` 第 143 行调用 changeContext；后者提高 epoch、标记重建并取消该宠物所有 queued/running 轮次。`updateProfile` 第 45–48 行也取消未完成聊天。把这些现有接口直接套成聊天工具，会使工具修改自己正在使用的上下文并中断当前回答。

建议定义“当前轮次内受信工具写入”的事务语义：记录 baseRevision、作用范围与幂等键，提交后向当前轮次返回新版本；同时使其他旧轮次或旧生成结果失效。删除敏感记忆时还需要阻止旧检索结果与迟到回调重新出现。

证据：[记忆修改](https://github.com/AllesOderNicht/wanpet-app/blob/d2e5c7a037edcbea26cd406316f7c4d481a58865/apps/server/src/chat-service.ts#L117-L151)；[画像更新](https://github.com/AllesOderNicht/wanpet-app/blob/d2e5c7a037edcbea26cd406316f7c4d481a58865/apps/server/src/cat-life-service.ts#L36-L50)。

### 2.14 当前图片链路会破坏透明与多帧素材

`image-store.ts` 第 18–22 行按单帧解码，拒绝多页内容，并 flatten 为白底 JPEG；第 13 行和第 28 行的文件、预览也是 JPEG。这适合聊天配图，但不适合作为透明动作帧、精灵图集或动态图像包的通用存储流程。

建议新增独立 AssetArtifact 存储规范，保留 PNG 或透明 WebP、准确尺寸、帧时长、锚点、哈希及角色版本。已生成一张图片不能自动登记成可播放动作。

证据：[图片归一化与保存](https://github.com/AllesOderNicht/wanpet-app/blob/d2e5c7a037edcbea26cd406316f7c4d481a58865/apps/server/src/image-store.ts#L7-L32)。

### 2.15 多宠涉及选宠与旅行数据

`Player.pet` 为单对象，`Pet.playerId` 存在唯一约束；`CatLifeService.load` 按 accountId 使用 findFirst 隐式选宠。`Trip` 只有 playerId，没有 petId，并注释通过迁移中的部分唯一索引限制每玩家只有一个未领取旅行。当前 MediaAsset 有 appearance 字符串，尚不足以表达身份、外观版本与动作版本之间的强关系。

建议保留 Pet ID 作为身份，新增显式 petId 作用域和 activePetId，回填旧旅行的 petId；在改唯一约束前核对所有旅行事务、库存归属和领取 API。外观替换只更新外观指针，不能重建宠物身份或清空共同记忆。

证据：[玩家和宠物关系](https://github.com/AllesOderNicht/wanpet-app/blob/d2e5c7a037edcbea26cd406316f7c4d481a58865/apps/server/prisma/schema.prisma#L30-L62)；[隐式选宠](https://github.com/AllesOderNicht/wanpet-app/blob/d2e5c7a037edcbea26cd406316f7c4d481a58865/apps/server/src/cat-life-service.ts#L14-L26)；[旅行表](https://github.com/AllesOderNicht/wanpet-app/blob/d2e5c7a037edcbea26cd406316f7c4d481a58865/apps/server/prisma/schema.prisma#L183-L199)；[媒体表](https://github.com/AllesOderNicht/wanpet-app/blob/d2e5c7a037edcbea26cd406316f7c4d481a58865/apps/server/prisma/schema.prisma#L225-L244)。

## 3 本轮审阅边界

本轮验证了固定提交中的代码路径、数据约束和工具协议。未验证实际供应商配置、线上数据质量、JEV 可用性、天气服务接入、真实生成成本、RN 与 Godot 真机表现或数据库迁移执行。产品验收目标与技术测试清单是后续实施门槛，不应在本轮标记为已通过。

## 4 实施前必须保留的基线

实施时应先记录原数据库迁移版本、每表行数与关联孤儿数、当前宠物和旅行关系、未完成 intent、待重试回执、未完成 ImageJob 和 MemoryTask。旧资源和协议应按版本保留回退路径。先增加新结构并回填，再切换读写，最后按确认窗口撤掉旧结构；不能在初次迁移中清空存档。
