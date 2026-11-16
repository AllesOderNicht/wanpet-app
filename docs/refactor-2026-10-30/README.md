# 持续生活与陪伴重构：实现记录

实施日期：2026-10-30 至 2026-10-31。源码基线为 `d2e5c7a`，与交付包的源码审计基线一致。用户要求按交付内容进行重构；`source/` 与 `specs/` 保留设计依据，其中的示例、建议数值和“尚未实施”文字属于原始交付背景，不作为当前运行证据。

## 实际范围

本轮落地技术方案 A–F 的主链路，并为 G 建立身份、外观和内容归属边界。视频供应商、正式预算、外观切换与新增独立宠物的产品入口仍属于后续扩展；不会以占位接口声称这些能力可用。

| 要求 | 当前实现 |
| --- | --- |
| App 关闭后继续生活 | 独立 `life-worker` 持久化 UTC 小时计划，提前冻结下一小时的 1–3 个随机槽；最小间隔八分钟，派发宽限一分钟。漏过的槽标记过期，不集中补发。 |
| 重启及多实例 | PostgreSQL 行锁、槽租约、fencing token、请求前持久化、版本复核；已发出且结果未知的模型请求不自动重发。 |
| 服务端执行 | 开始动作时消费食水一次，结束和打断通过执行账本结算；旅行出发在同一事务中打断家园活动。设备回执只说明展示状态。 |
| action / mood / hold | 聊天与自主入口共用候选及提交路径；一次只改变一个维度，hold 记录为有效结果。 |
| 无走路、无转场 | 当前 RN 嵌入入口直接摆放活动位置和姿势；删除 moving/arrived 的业务依赖，不添加淡入淡出。历史独立客户端代码保留作迁移对照。 |
| 时间与天气 | 服务端 IANA 时区、单调时钟校准；首页左上 0–24 时间条，八张交付天气图；雷暴、雾、未知使用中性图标。 |
| 城市授权 | 用户点击时申请前台城市定位，粗化坐标只用于地名消歧；数据库保存解析后的城市中心。无 IP 猜测、无后台位置追踪。版本冲突和撤回优先于迟到的天气响应。 |
| 选择性重点记忆 | 模型搜索、创建、修正、删除；普通聊天没有提取任务。PostgreSQL 事实、关系和 cursor 在一致快照中读取，不依赖旧 mem0 索引。 |
| 画像与关系 | 称呼即时投影到实际名字；核心性格需三个不同日期的同向证据，每次最多 0.02、七天最多 0.05。关系使用受控谓词、显式实体 ID 和有效期，纠正时撤回旧边。 |
| 异步动态表达 | 固定 held-pose 生图流程：去重 → 预算预占 → 一次付费生成 → 下载/去背景/alpha 校验 → PNG 与 manifest → 人工哈希绑定审阅 → 发布能力。发布后进入动态 JEV 候选及原生私有缓存。 |
| 版本隔离 | petId、appearanceVersionId、contentVersionId 独立；旧外观生成任务不能给新外观发布能力。数据库还约束当前宠物、旅行和内容版本的同归属关系。 |
| 48 小时轨迹 | 保存冻结环境、策略哈希、候选、真实请求/响应、验证/提交步骤与展示回执；按事件发生时的当地日期分组。TTL 从结束或最后有效受理步骤计算，重复回执与读取不续期。 |

## 关键入口

- `apps/server/src/companion-service.ts`：状态、执行、决策、版本与展示回执。
- `behavior-scheduler.ts`、`life-worker.ts`：持久化调度、重启恢复和清理。
- `environment.ts`、`policies/time-weather-v1.md`：城市天气及实际装入请求的策略。
- `important-memory.ts`、`relations.ts`、`companion-tools.ts`：记忆、画像和关系工具。
- `generation-workflow.ts`、`content-registry.ts`：预算、任务、真实 PNG、manifest 与审阅。
- `packages/contracts/src/companion.ts`：协议 v3；HTTP 仍挂在 `/v1` 前缀，版本由响应明确声明。
- `apps/mobile/src/session/companion-wire.ts`：响应、时区、版本、帧信息与任务状态的运行时校验。
- `apps/godot/scripts/cat_life.gd`：只读摆放、内置动作和动态帧播放。

## 数据迁移

新增五个前向增量迁移：foundation、ownership backfill、memory guard、version ownership、relations（其中 foundation 和 backfill 分开）。原表、账号、宠物 ID、库存、旅行奖励和账本保留；`Pet.playerId` 去唯一约束，`Player.activePetId` 与 `Trip.petId` 明确归属。新账号在初始化事务中指定活动宠物；旧单宠回填确定归属。

旧 LongMemory 以 `legacy_unverified` 导入，在记忆页供用户核对，不默认注入模型或变成已确认画像；旧自动提取队列退役。旧使用中活动迁移时只结算已获得的部分，未消费的预约释放，新协议不等待到达事件。v3 激活后，旧活动写入口和直接画像表单拒绝新写入；正在等待旧模型的请求也必须在事务内重新检查协议。

本轮仅在专建的本地 `wanpet_test_companion` 数据库执行迁移；没有运行远程或用户日常存档库 SQL。迁移中的复合归属 FK、部分唯一索引和 CHECK 为手写约束，后续 Prisma 迁移必须保留并审查，不能仅以自动 diff 删除它们。

## 本地运行与发布准备

先按仓库 README 使用 Node 24，检查私有环境中的目标数据库，备份后由迁移所有者执行 `npm run db:deploy`，再由管理员审阅 `ops/grant-runtime.sql`。API 与 worker 使用相同数据库、媒体目录和配置；`GET /ready` 检查完整迁移列表。

```sh
npm run build:backend
npm run dev:server
# 另一终端，JEV 配置完整后
npm run dev:life-worker
```

`ops/wanpet-life-worker.service` 是待适配的 systemd 示例，本轮没有安装或重启线上服务。原生客户端升级与新 API 应配套灰度；旧客户端不能继续执行 v3 的食水结算。`npm run mobile:prepare-game` 固定使用 Godot 4.5.1，不能复用独立 4.7 编辑器缓存。

配置边界：

- `TOKEN_HUB_API_KEY` 与已确认的 JEV 模型配置：worker 必填。未配置时，API 保持可靠状态并返回明确失败，不伪造模型选择。
- `PET_WEATHER_ENABLED=false`：默认不调用天气供应商。开启后仍需用户前台城市授权。
- `PET_CONTENT_DAILY_BUDGET_FEN=0`：默认不购买可复用表达；非零预算还需要完整 Seedream 模型与价格配置。此预算与普通聊天图片预算分开，分别在 global/account/pet 范围检查。
- 视频请求返回 `VIDEO_DISABLED`，没有隐藏付费或自动降级购买。

停用时保留 v3 API、数据和账本。可先将灰度宠物的 `PetState.enabled` 设为 false，让 worker 继续结算已开始的活动和清理轨迹，但不新增自主决定；停止 worker 后，页面读取仍会结算到期活动。不要直接回滚到不认识 PetState 的旧二进制，它会失去新协议的写入保护；数据库不做删表式降级。

## 生成审阅与未知结果对账

```sh
# 先 build:backend；命令读取现有私有环境，不把凭据放入参数
npm run companion:operator -- trace RUN_UUID
npm run companion:operator -- review JOB_UUID
# 打开输出的 PNG，核对三花标记、alpha、落脚点、构图与原外观后
npm run companion:operator -- review JOB_UUID --approve --hash EXACT_SHA256
# 或 --reject --hash EXACT_SHA256
# 仅在供应商已确认实际费用后处理 unknown
npm run companion:operator -- reconcile JOB_UUID --confirmed-cost-fen INTEGER
```

`unknown` 保留预算预占，重启不会重新购买。对账释放原预占、计入已确认实际费用；有可恢复结果时只继续处理原结果，没有结果时明确失败。普通模型工具没有发布或对账权限。静态表情是一个 PNG 持续姿势，不把它描述成连续动画；通过审阅才成为可选能力。

## 数据与素材说明

Open-Meteo 接口返回模型估计，客户端和冻结上下文使用 `open_meteo_model`，不声称是实地观测。天气年龄依据供应商时间而非抓取时间，30 分钟后标旧，超过两小时降级为未知。适配依据：[天气接口](https://open-meteo.com/en/docs)、[城市解析接口](https://open-meteo.com/en/docs/geocoding-api)。正式商用接入条件及供应商选择需发布前确认。

八张天气 PNG 原始字节和哈希均与交付包一致；来源、作者/许可未知边界和原提示词见 `assets/weather/provenance.json` 与 `prompts.json`。交付包中的表情与道具样图只作参考，没有伪装成已制作的连续动画。已发布动态资源属于业务资产，保留在私有持久目录；原生下载核对 hash、字节数和 PNG 头，Godot 再次核对尺寸和哈希。

工程轨迹清理由 worker 每次循环执行，单批最多 500 条；滚动 48 小时内的完整载荷可查，超期清空 context/request/response/steps 并删除回执。业务幂等身份、执行效果和费用账本独立保留。生活日记按事件自己的 48 小时窗口删除。忘记一条重点记忆会清空事实正文并抑制其旧对话来源进入后续模型上下文，不等同于删除全部聊天历史。线上备份、外部供应商和历史日志的保留期尚未配置，不能据此承诺生产数据已经完成清理。

## 验证证据与边界

截至本轮收尾，静态/单元/数据库结果见 `verification.json`；模拟器截图与审阅意见单独记录在 `preview/`。测试使用虚构账号和替身模型/天气/生图供应商；原生包实际嵌入 Godot 4.5.1。

原生验证使用独立 QA bundle ID `com.wanpetmobile.companion.qa`，保留原有安装。iOS 模拟器检查了首页、城市授权拒绝、只读画像、记忆、日记和静态新表达；Android ARM64 完整构建、安装及登录页启动通过，受当前 UI 自动化无法连接独立模拟器窗口的限制，未宣称其登录后页面已经验收。Android 仅本地具备 ARM64 依赖，其他 ABI 没有以通过计入。

开发环境还存在一个明确限制：Metro 热刷新在销毁嵌入式 Godot 时可能退出应用，截图使用冷启动，正常页面导航保持原生场景。该现象没有被宣称已修复，也没有证据归因于重构前基线。iOS 模拟器需要 Xcode 本地签名才能持久保存 Keychain 会话；仅编译成功的未签名包不计作登录验收。

本轮没有提交、推送、部署或运行真实模型/天气/付费生成调用。物理 iPhone/Android、真实定位解析、外部供应商、线上多实例负载和生产灰度验收仍待执行。G 阶段的视频、外观切换入口、独立新宠物入口及动态背景道具没有以“完成”计入本轮。
