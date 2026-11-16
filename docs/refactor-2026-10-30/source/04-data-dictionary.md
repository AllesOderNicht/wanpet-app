# 丸宠核心数据字典

版本：1.0 设计建议  
日期：2026 年 10 月 30 日  
适用对象：后端、数据库、客户端协议与测试团队

本附录将配套技术设计中的 20 个核心逻辑表展开为字段级约定，供数据库迁移和接口评审使用。所有类型、默认值和索引均为建议；本次未生成或执行 DDL、SQL、Prisma 模型或迁移。这里不是现有数据库导出，也不表示项目已具备这些字段。

## 1 通用约定

主键建议使用 uuid，由可信服务端或数据库统一生成。外部示例中的 `run_01`、`pet_01` 等是说明性标识，不是可直接写入 uuid 列的实际值。accountId 必须来自认证会话；模型和客户端不能自由指定资源归属。删除通常先进入明确业务状态，涉及账本与审计的关系不默认级联清空。

所有绝对时刻使用 `timestamptz(3)`，IANA 时区另用文本保存。localDate 是按冻结时区生成的日期索引，不能替代绝对时刻。状态列建议先使用 text 加允许集合约束，避免为每个新动作修改数据库枚举；扩展状态仍需版本化代码支持。

revision、epoch 与版本号建议使用非负或正 integer，并检查单调递增；fencingToken 采用 bigint。金额统一使用 bigint 保存最小货币单位并带 ISO 币种，禁止浮点金额。需要在 JavaScript 中处理超过安全整数范围的 bigint 时，接口采用十进制字符串，不能悄悄转为不精确 number。

jsonb 字段用于通过版本化 Schema 校验的类型差异。必需的输入 JSON 默认不填空对象，必须在创建时显式提供；空对象不能掩盖缺少锚点、动作规则或画像内容。跨租户外键建议包含 accountId，或者使用等价的复合约束和事务校验；仅检查 UUID 存在不足以证明归属正确。

公共版本名统一为 stateVersion、profileRevision、userProfileRevision、memoryRevision、memoryEpoch、appearanceVersionId 和 capabilityVersion。表内 revision 通过适配层映射为对应公开字段，不在客户端混用别名。UserProfile 是用户范围 MemoryEntry 的物化投影，PetProfile 是人格状态权威；本附录不重复展开这些配套表。

## 2 Pet

宠物的持续身份。一位账号可有多只宠物；换外观不改变 id。

| 字段 | 建议类型 | 可空与默认 | 约束或含义 |
| --- | --- | --- | --- |
| id | uuid | 非空，统一生成 | 主键，贯穿画像、生活与记忆 |
| accountId | uuid | 非空，无默认 | 所有者 Account；与 id 建复合唯一键 |
| playerId | uuid | 非空，无默认 | 关联既有玩家与库存归属，移除旧全局唯一 |
| speciesDefinitionId | uuid | 非空，无默认 | 指向受控种类或身份定义，不等于外观文件 |
| displayName | varchar(80) | 非空，创建时给定 | 可经对话工具更名，不作为关联键 |
| status | text | 非空，建议 active | active、paused、retired 等允许状态 |
| activeAppearanceVersionId | uuid | 可空，默认空 | 尚无外观或迁移待补时可空；激活必须同宠物 |
| capabilityVersion | integer | 非空，默认 0 | 可用能力集合发布序列，增删可用能力时递增 |
| createdAt | timestamptz(3) | 非空，数据库当前时间 | 身份创建时刻 |
| updatedAt | timestamptz(3) | 非空，写事务更新 | 最近身份字段变更时刻 |

索引建议：accountId 加 status。activeAppearanceVersionId 必须引用相同 accountId 和 petId 的 AppearanceVersion。保留原 petId 回填，不为外观升级重建宠物。旅行多宠迁移仍需给 Trip 补 petId，不能仅修改本表。

## 3 PetState

当前生活状态权威。动画结束不会直接修改此表。

| 字段 | 建议类型 | 可空与默认 | 约束或含义 |
| --- | --- | --- | --- |
| petId | uuid | 非空，无默认 | 主键，一只宠物一行 |
| accountId | uuid | 非空，无默认 | 与 Pet 复合归属关联 |
| revision | integer | 非空，默认 1 | 对外 stateVersion，状态提交时 CAS |
| actionExecutionId | uuid | 可空，默认空 | 当前主动作执行记录，必须同宠物 |
| moodDefinitionId | uuid | 非空，无默认 | ContentDefinition 中 kind 为 mood |
| moodIntensity | numeric(4,3) | 非空，创建时给定 | 0 至 1，仅表达当前心情强度 |
| needsJson | jsonb | 非空，创建时给定 | 经过 Schema 校验的需求状态 |
| lastAdvancedAt | timestamptz(3) | 非空，创建时给定 | 确定性时间积分的截止点 |
| lastDecisionAt | timestamptz(3) | 可空，默认空 | 最近完成的决策时刻，hold 也更新 |
| createdAt | timestamptz(3) | 非空，数据库当前时间 | 行创建时刻 |
| updatedAt | timestamptz(3) | 非空，事务更新 | 最近状态或派生字段变化 |

动作选择只能更新动作维度，心情选择只能更新心情维度。hold 可不提高 revision，但必须写独立运行结果。最后决策时刻和事件序列不应伪装成一次情绪变化。

## 4 ActionExecution

一项真实行为的执行事实，使用服务端时间开始、持续与结束。

| 字段 | 建议类型 | 可空与默认 | 约束或含义 |
| --- | --- | --- | --- |
| id | uuid | 非空，统一生成 | 主键，结算和展示回执共同引用 |
| accountId | uuid | 非空，无默认 | 账号归属 |
| petId | uuid | 非空，无默认 | 相同账号下的宠物 |
| actionDefinitionId | uuid | 非空，无默认 | ContentDefinition 中 kind 为 action |
| contentVersionId | uuid | 非空，无默认 | 本次冻结的表现与动作版本 |
| appearanceVersionId | uuid | 非空，无默认 | 本次实际兼容的外观版本 |
| state | text | 非空，建议 scheduled | scheduled、active、completed、interrupted、cancelled、failed |
| effectiveAt | timestamptz(3) | 非空，无默认 | 计划生效的权威时刻 |
| dueAt | timestamptz(3) | 可空，默认空 | 有限时长动作到期点；持续状态可空 |
| finishedAt | timestamptz(3) | 可空，默认空 | 实际终态时刻，不由客户端动画决定 |
| revision | integer | 非空，默认 1 | 执行状态转换的并发版本 |
| originRunId | uuid | 非空，无默认 | 产生该动作的 BehaviorRun |
| ruleVersion | varchar(80) | 非空，无默认 | 冻结的消费、收益、打断规则版本 |
| createdAt | timestamptz(3) | 非空，数据库当前时间 | 创建时刻 |

同 petId 仅允许一个 active 主动作，建议部分唯一索引。state 加 dueAt 支持执行器扫描。资源消费和完成收益通过 ActionEffectLedger 唯一键结算，不以此表反复更新次数估算。新协议没有 moving 或 arrived 阶段。

## 5 EnvironmentPreference

账号当前授权环境设置。它记录授权事实，不保存精确移动轨迹。

| 字段 | 建议类型 | 可空与默认 | 约束或含义 |
| --- | --- | --- | --- |
| accountId | uuid | 非空，无默认 | 主键，关联 Account |
| revision | integer | 非空，默认 1 | 当前偏好版本 |
| consentStatus | text | 非空，建议 unknown | unknown、granted、denied、revoked |
| consentVersion | integer | 非空，默认 0 | 授权变更序列，任务执行时复核 |
| cityId | varchar(120) | 可空，默认空 | 稳定城市标识，撤销后移除账号关联 |
| citySource | text | 可空，默认空 | 如 authorized_location；不伪装手工或 IP 定位 |
| timezone | varchar(80) | 非空，创建时给定 | 经验证的 IANA 时区，可在无城市时继续使用 |
| locationUpdatedAt | timestamptz(3) | 可空，默认空 | 最近城市定位确认时间 |
| revokedAt | timestamptz(3) | 可空，默认空 | 服务端收到撤销时刻 |
| updatedAt | timestamptz(3) | 非空，事务更新 | 最近偏好变更时刻 |

granted 不表示天气永久新鲜。服务端无法即时获知离线设备的系统权限撤销；App 同步后必须阻断后续授权城市使用。公共同城天气缓存与账号授权关联分开管理。

## 6 EnvironmentSnapshot

每次决策冻结的环境。后续天气变化不能改写历史请求依据。

| 字段 | 建议类型 | 可空与默认 | 约束或含义 |
| --- | --- | --- | --- |
| id | uuid | 非空，统一生成 | 主键，运行上下文引用 |
| accountId | uuid | 非空，无默认 | 私有快照归属 |
| preferenceRevision | integer | 非空，无默认 | 冻结的环境偏好版本 |
| serverAt | timestamptz(3) | 非空，无默认 | 本次环境计算绝对时刻 |
| timezone | varchar(80) | 非空，无默认 | 当时 IANA 时区 |
| offsetMinutes | smallint | 非空，无默认 | 当时实际 UTC 偏移，适用于夏令时 |
| localDate | date | 非空，由 serverAt 与 timezone 派生 | 日期分组辅助字段 |
| daylightPhase | text | 非空，无默认 | 首版 day 或 night，独立于天气 |
| weatherCode | text | 非空，建议 unknown | clear、partly_cloudy、overcast、rain、snow、thunderstorm、fog、unknown |
| freshness | text | 非空，建议 unknown | fresh、stale、unknown 等明确状态 |
| cityId | varchar(120) | 可空，默认空 | 无授权或撤销时为空 |
| observedAt | timestamptz(3) | 可空，默认空 | 供应商观测时间，未知不可冒充 fetchedAt |
| sourceJson | jsonb | 非空，创建时给定 | 供应商、fetchedAt、daylightSource、归因和必要原始代码 |
| createdAt | timestamptz(3) | 非空，数据库当前时间 | 快照存储时间 |

索引 accountId 加 serverAt。sourceJson 不包括密钥、精确轨迹或完整无关气象响应。过期策略与相关轨迹保持一致；仅被长期重点记忆引用的必要事实按独立规则保留。

## 7 ContentDefinition

内容的稳定语义身份，不直接代表一张图片或一个已可用能力。

| 字段 | 建议类型 | 可空与默认 | 约束或含义 |
| --- | --- | --- | --- |
| id | uuid | 非空，统一生成 | 主键 |
| ownerAccountId | uuid | 可空，默认空 | 公共内容为空，私有内容必须有账号 |
| ownerScopeKey | varchar(180) | 非空，无默认 | 确定性归属键，解决 nullable 唯一约束歧义 |
| visibility | text | 非空，建议 private | public 或 private，与 ownerAccountId 联合校验 |
| kind | text | 非空，无默认 | action、mood、expression、item、background、pet_appearance、weather_visual |
| semanticKey | varchar(160) | 非空，无默认 | 同归属的稳定语义键，不取模型任意路径 |
| name | varchar(120) | 非空，无默认 | 可读名称，不作为外键 |
| description | text | 非空，默认空文本 | 语义说明，属于不可信事实文本 |
| schemaVersion | varchar(40) | 非空，无默认 | 类型属性使用的已注册 Schema 版本 |
| status | text | 非空，建议 draft | draft、active、retired 等受控状态 |
| createdAt | timestamptz(3) | 非空，数据库当前时间 | 定义创建时刻 |

ownerScopeKey 加 semanticKey 唯一，kind 加 status 建索引。ActionDefinition 和 MoodDefinition 是本表不同 kind 的领域投影，不另建一份冲突的名称字典。扩展类型必须同时支持校验器与客户端处理器。

## 8 ContentVersion

某语义的一套不可变定义与资源清单。

| 字段 | 建议类型 | 可空与默认 | 约束或含义 |
| --- | --- | --- | --- |
| id | uuid | 非空，统一生成 | 主键 |
| definitionId | uuid | 非空，无默认 | 关联 ContentDefinition |
| version | integer | 非空，无默认 | 大于 0，同定义下唯一 |
| status | text | 非空，建议 draft | draft、validating、published、retired、quarantined |
| specJson | jsonb | 非空，创建时给定 | 经过类型 Schema 验证的配置 |
| manifestHash | char(64) | 草稿可空 | published 必须为实际清单 SHA-256 |
| workflowVersion | varchar(80) | 可空，默认空 | 人工导入或非生成资源可空，需保留对应来源 |
| createdByJobId | uuid | 可空，默认空 | 生成任务引用，导入资源可空 |
| publishedAt | timestamptz(3) | 可空，默认空 | 完整资源验证后的原子发布时间 |
| retiredAt | timestamptz(3) | 可空，默认空 | 停止新调用的时间 |
| createdAt | timestamptz(3) | 非空，数据库当前时间 | 版本创建时间 |
| updatedAt | timestamptz(3) | 非空，事务更新 | 草稿或生命周期状态更新时间 |

definitionId 加 version 唯一。published 后 specJson 与文件字节不可原地改写；修订创建新 version。ContentAsset 和 AssetArtifact 分别负责清单关联与实际文件，不将原始二进制塞入此 JSON。

## 9 PetCapability

某只宠物在某外观下能够实际使用的内容能力。

| 字段 | 建议类型 | 可空与默认 | 约束或含义 |
| --- | --- | --- | --- |
| id | uuid | 非空，统一生成 | 主键 |
| accountId | uuid | 非空，无默认 | 能力拥有者 |
| petId | uuid | 非空，无默认 | 相同账号的宠物 |
| semanticDefinitionId | uuid | 非空，无默认 | 可执行语义，通常 action 或 expression |
| appearanceVersionId | uuid | 非空，无默认 | 适用外观；不得由旧任务自动改为新版本 |
| renderContentVersionId | uuid | 非空，无默认 | 已发布表现资源版本 |
| status | text | 非空，建议 pending | pending、ready、disabled、retired |
| compatibilityJson | jsonb | 非空，创建时给定 | 渲染格式、道具依赖、外观兼容与回退 |
| unlockedAt | timestamptz(3) | 可空，默认空 | 首次成为 ready 的时间 |
| createdAt | timestamptz(3) | 非空，数据库当前时间 | 登记时间 |
| updatedAt | timestamptz(3) | 非空，事务更新 | 可用性变化时间 |

petId、semanticDefinitionId、appearanceVersionId、renderContentVersionId 联合唯一。ready 代表服务端完整性通过，不代表每台设备已经缓存。增删可用能力时同事务递增 Pet.capabilityVersion。

## 10 BehaviorHourPlan

固定 UTC 小时桶的随机计划，只抽签一次。

| 字段 | 建议类型 | 可空与默认 | 约束或含义 |
| --- | --- | --- | --- |
| id | uuid | 非空，统一生成 | 主键 |
| accountId | uuid | 非空，无默认 | 归属账号 |
| petId | uuid | 非空，无默认 | 计划所属宠物 |
| hourStartUtc | timestamptz(3) | 非空，无默认 | 必须是 UTC 整点起始 |
| count | smallint | 非空，无默认 | 完整小时抽中 1、2 或 3 |
| seedDigest | char(64) | 非空，无默认 | 抽签输入摘要，记录审计用，不向客户端交出随机控制 |
| algorithmVersion | varchar(80) | 非空，无默认 | 随机算法及分层采样版本 |
| status | text | 非空，建议 planned | planned、partial、completed、cancelled 等 |
| createdAt | timestamptz(3) | 非空，数据库当前时间 | 计划生成时间 |
| updatedAt | timestamptz(3) | 非空，事务更新 | 计划终态变更时间 |

petId 加 hourStartUtc 唯一。部分小时单独标 partial，不能编造已过去的调用；count、时间点与算法版本在计划成立后冻结。实际对外请求数须在派发事务中按此计划计数，不能靠进程内变量保证上限。

## 11 BehaviorScheduleSlot

小时计划中的一个可领取调用名额。

| 字段 | 建议类型 | 可空与默认 | 约束或含义 |
| --- | --- | --- | --- |
| id | uuid | 非空，统一生成 | 主键 |
| planId | uuid | 非空，无默认 | 归属 BehaviorHourPlan |
| ordinal | smallint | 非空，无默认 | 计划内序号，建议从 1 开始 |
| plannedAt | timestamptz(3) | 非空，无默认 | 冻结的随机派发时刻 |
| expiresAt | timestamptz(3) | 非空，无默认 | 错过后不再集中补发 |
| status | text | 非空，建议 pending | pending、leased、dispatched、completed、expired、cancelled、unknown |
| leaseOwner | varchar(120) | 可空，默认空 | 当前 Worker 标识 |
| leaseUntil | timestamptz(3) | 可空，默认空 | 租约到期时刻 |
| fencingToken | bigint | 非空，默认 0 | 每次合法领取递增，旧 Worker 无权提交 |
| runId | uuid | 可空，默认空 | 至多一项逻辑 BehaviorRun |
| createdAt | timestamptz(3) | 非空，数据库当前时间 | 创建时刻 |
| updatedAt | timestamptz(3) | 非空，事务更新 | 最近阶段变更 |

planId 加 ordinal 唯一；status 加 plannedAt 建领取索引。leased 状态需要 owner 与 leaseUntil；已发出请求不能仅因租约过期再次付费调用。部分唯一与状态检查必须在迁移中真实建立。

## 12 BehaviorRun

调度和聊天共用的决策业务记录。它关联 Trace，但不因短期 Trace 清理失去幂等身份。

| 字段 | 建议类型 | 可空与默认 | 约束或含义 |
| --- | --- | --- | --- |
| id | uuid | 非空，统一生成 | 主键 |
| accountId | uuid | 非空，无默认 | 归属账号 |
| petId | uuid | 非空，无默认 | 归属宠物 |
| source | text | 非空，无默认 | scheduled 或 chat |
| slotId | uuid | 可空，默认空 | scheduled 必填且唯一 |
| turnId | uuid | 可空，默认空 | chat 必填，绑定原轮次宠物 |
| toolCallId | varchar(160) | 可空，默认空 | chat 必填，与 turnId 联合唯一 |
| requestHash | char(64) | 非空，无默认 | 幂等键相同但输入不同必须拒绝 |
| contextRef | text | 可空，准备后填写 | 受控冻结上下文引用，不能为任意外部 URL |
| candidateMapJson | jsonb | 可空，准备后填写 | 本次 candidateId 到领域目标的冻结映射 |
| outcome | text | 非空，建议 pending | pending、applied、held、stale_rejected、failed、expired、unknown 等 |
| selectedCandidateId | varchar(160) | 可空，默认空 | 仅供应商响应通过后填写 |
| appliedRevision | integer | 可空，默认空 | 成功提交的 PetState.revision，hold 可等于旧值 |
| agentRunId | uuid | 可空，默认空 | 短期调用轨迹根或明确关联运行 |
| createdAt | timestamptz(3) | 非空，数据库当前时间 | 索引 petId 加 createdAt |

source 与可空键的组合需要检查约束。Trace 过期后可以清除 contextRef 等敏感载荷，保留防重放所需最小业务记录；不能因外键 Restrict 无法删除短期轨迹，也不能因为 Cascade 删除了幂等记录。具体保留方式需在物理迁移中明确。

## 13 AccountMemoryState

首版全账号统一记忆版本权威。此表只需四个核心字段，不为满足字段数量而加入冗余状态。

| 字段 | 建议类型 | 可空与默认 | 约束或含义 |
| --- | --- | --- | --- |
| accountId | uuid | 非空，无默认 | 主键，关联 Account |
| memoryRevision | integer | 非空，默认 0 | 任意 user、pet、relationship 记忆与画像事实写入递增 |
| memoryEpoch | integer | 非空，默认 0 | 删除、隐私撤销或失效旧上下文时递增 |
| updatedAt | timestamptz(3) | 非空，事务更新 | 最近知识版本变更时间 |

写 MemoryEntry、关系、UserProfile 投影或宠物称呼时，在同一事务更新本表。删除同时递增 revision 和 epoch。其他宠物的在途决策也须检查这两个版本；虽然首版冲突范围较大，但不会漏掉共享用户事实变化。当前轮自身工具返回新 cursor 后继续，不取消自己的聊天。

## 14 MemoryEntry

权威重点事实与事件。没有模型工具调用，就不自动新增此表记录。

| 字段 | 建议类型 | 可空与默认 | 约束或含义 |
| --- | --- | --- | --- |
| id | uuid | 非空，统一生成 | 主键 |
| accountId | uuid | 非空，无默认 | 事实归属 |
| petId | uuid | 可空，默认空 | user 范围为空，pet 和 relationship 必填 |
| scope | text | 非空，无默认 | user、pet 或 relationship |
| scopeOwnerKey | varchar(180) | 非空，无默认 | 确定性范围键，避免 nullable 联合唯一失效 |
| kind | text | 非空，无默认 | 画像事实、偏好、重要事件、关系证据等受控类型 |
| canonicalKey | varchar(180) | 非空，无默认 | 同范围事实槽或稳定事件键 |
| contentJson | jsonb | 活跃时非空，删除可清空 | 按 kind 的 Schema 校验，不能含任意执行指令 |
| summary | text | 非空，默认空文本 | 检索用最小摘要，删除时清空 |
| status | text | 非空，建议 active | active、superseded、deleted 等 |
| confidence | numeric(4,3) | 可空，无默认 | 0 至 1；未知不默认为高可信 |
| revision | integer | 非空，默认 1 | 单条内容版本，检索结果需复核 |
| validFrom | timestamptz(3) | 非空，创建时给定 | 事实生效时间 |
| validTo | timestamptz(3) | 可空，默认空 | 被替代或明确失效时间 |
| createdAt | timestamptz(3) | 非空，数据库当前时间 | 首次保存时间 |
| updatedAt | timestamptz(3) | 非空，事务更新 | 最近写入时间 |
| deletedAt | timestamptz(3) | 可空，默认空 | 删除标记及索引清理依据 |

accountId、scopeOwnerKey、canonicalKey 建 active 条件下唯一约束。需要历史版本时使用独立版本记录；删除审计不应永久保留被删除正文。索引返回结果须再次检查 active 与 revision，旧任务不能复活 tombstone。

## 15 MemoryEntity

本体关系中的人物、宠物、事件或物件实体。

| 字段 | 建议类型 | 可空与默认 | 约束或含义 |
| --- | --- | --- | --- |
| id | uuid | 非空，统一生成 | 主键 |
| accountId | uuid | 非空，无默认 | 不同账号同名实体不得合并 |
| scopeOwnerKey | varchar(180) | 非空，无默认 | user、pet 或 relationship 范围 |
| entityType | text | 非空，无默认 | person、pet、event、object 等已注册类型 |
| canonicalName | varchar(160) | 非空，无默认 | 展示名，不能仅凭同名判断同一人 |
| aliasesJson | jsonb | 非空，默认空数组 | 别名集合，受元素类型和长度限制 |
| status | text | 非空，建议 active | active、merged、deleted 等 |
| revision | integer | 非空，默认 1 | 实体属性版本 |
| createdAt | timestamptz(3) | 非空，数据库当前时间 | 创建时间 |
| updatedAt | timestamptz(3) | 非空，事务更新 | 最近修改时间 |

主键与 accountId 建复合唯一，供关系表归属外键使用。需要实体去重时新增受控 canonicalEntityKey，不将 canonicalName 全局唯一；否则“同名朋友”会被错误合并。

## 16 MemoryRelation

实体之间或实体与字面事实之间的受控关系。

| 字段 | 建议类型 | 可空与默认 | 约束或含义 |
| --- | --- | --- | --- |
| id | uuid | 非空，统一生成 | 主键 |
| accountId | uuid | 非空，无默认 | 主体、客体和证据须同账号 |
| scopeOwnerKey | varchar(180) | 非空，无默认 | 关系可读取范围 |
| subjectId | uuid | 非空，无默认 | 主体 MemoryEntity |
| predicateId | uuid | 非空，无默认 | 版本化允许谓词目录 |
| objectEntityId | uuid | 可空，默认空 | 实体客体，与 literalJson 二选一 |
| literalJson | jsonb | 可空，默认空 | 有类型的字面值，与实体客体二选一 |
| evidenceMemoryId | uuid | 可空，默认空 | 来源事实；明确断言发布时要求有合法证据 |
| confidence | numeric(4,3) | 可空，无默认 | 0 至 1，不代替证据或用户明确陈述 |
| assertionStatus | text | 非空，建议 hypothesis | hypothesis、confirmed、retracted；提案不能直接升级事实 |
| validFrom | timestamptz(3) | 非空，创建时给定 | 生效开始 |
| validTo | timestamptz(3) | 可空，默认空 | 失效或撤销时刻 |
| revision | integer | 非空，默认 1 | 关系版本 |
| updatedAt | timestamptz(3) | 非空，事务更新 | 最近关系变更 |

实体客体和字面客体必须恰好一项非空。主客体范围不能放大访问权限。排他谓词在重叠有效期内不得存在互相矛盾的确认事实；实现可用数据库约束配合事务锁处理。关系变化同事务递增 AccountMemoryState。

## 17 GenerationJob

固定 SOP 的业务任务，生命周期与 48 小时 Trace 独立。

| 字段 | 建议类型 | 可空与默认 | 约束或含义 |
| --- | --- | --- | --- |
| id | uuid | 非空，统一生成 | 主键 |
| accountId | uuid | 非空，无默认 | 任务归属与费用归属 |
| petId | uuid | 依内容类型可空 | 动作、表情和外观必填；公共天气批量制作可不绑定宠物 |
| kind | text | 非空，无默认 | 对应已支持的内容类型 |
| intentJson | jsonb | 非空，创建时给定 | 冻结语义、必要规格、预算授权和参考标识 |
| appearanceVersionId | uuid | 依类型可空 | 动作与角色表情必填，背景可空 |
| referenceManifestHash | char(64) | 可空，无参考时空 | 冻结参考集合，不能依赖可变 URL |
| workflowVersion | varchar(80) | 非空，无默认 | 固定步骤与路由规则版本 |
| dedupeKey | char(64) | 非空，无默认 | 由归属、意图、参考、外观和版本生成 |
| status | text | 非空，建议 queued | 受工作流状态机约束，含 unknown 或 reconciling 的明确语义 |
| createdByTurnId | uuid | 可空，默认空 | 聊天来源；离线素材生产无聊天轮次 |
| outputContentVersionId | uuid | 可空，默认空 | 原子发布成功后指向完整版本 |
| nextAt | timestamptz(3) | 非空，数据库当前时间 | 队列下次可领取时刻 |
| deadlineAt | timestamptz(3) | 非空，创建时给定 | 总任务期限，超时不伪造供应商未收费 |
| createdAt | timestamptz(3) | 非空，数据库当前时间 | 创建时刻 |

accountId、dedupeKey、workflowVersion 对活跃任务建立唯一约束。status 加 nextAt 建索引。非宠物公共制作若由独立管理主体发起，应明确其运营账号，不能用任意普通用户 accountId 伪装平台归属。

## 18 GenerationAttempt

一次实际供应商提交，区别于本地后处理重试。

| 字段 | 建议类型 | 可空与默认 | 约束或含义 |
| --- | --- | --- | --- |
| id | uuid | 非空，统一生成 | 主键，预算预留绑定该尝试 |
| stepId | uuid | 非空，无默认 | 所属 GenerationStep |
| provider | varchar(80) | 非空，无默认 | 已配置供应商标识 |
| model | varchar(120) | 非空，无默认 | 已配置模型标识，未知实际版本另记 |
| providerRequestId | varchar(180) | 可空，默认空 | 返回后持久化，用于查询与对账 |
| requestHash | char(64) | 非空，无默认 | 冻结业务请求哈希，不含凭据 |
| status | text | 非空，建议 prepared | prepared、submitted、processing、completed、failed、unknown 等 |
| submittedAt | timestamptz(3) | 可空，默认空 | 已发送或确认提交的时间 |
| completedAt | timestamptz(3) | 可空，默认空 | 供应商终态确认时间 |
| actualUsageJson | jsonb | 可空，默认空 | 实际秒数、分辨率、token 或其他计费单位 |
| errorCode | varchar(120) | 可空，默认空 | 归一错误码，不写密钥或原始敏感堆栈 |
| createdAt | timestamptz(3) | 非空，数据库当前时间 | 尝试创建时间 |

有值时 provider 加 providerRequestId 唯一。unknown 需要先查原任务，不能自动退款或再提交。下载、透明处理、装包失败重试 GenerationStep，不新增一次供应商收费尝试。

## 19 BudgetAccount

某个预算范围与时间段的额度账户。

| 字段 | 建议类型 | 可空与默认 | 约束或含义 |
| --- | --- | --- | --- |
| id | uuid | 非空，统一生成 | 主键 |
| scopeType | text | 非空，无默认 | platform、account、pet、video 等受控范围 |
| scopeId | varchar(180) | 非空，无默认 | 对应范围稳定标识，不能由模型自由选择 |
| periodStart | timestamptz(3) | 非空，无默认 | 预算周期开始 |
| periodEnd | timestamptz(3) | 非空，无默认 | 大于 periodStart |
| currency | char(3) | 非空，无默认 | ISO 币种，不跨币种直接相加 |
| limitMinor | bigint | 非空，无默认 | 周期额度，非负，最小货币单位 |
| reservedMinor | bigint | 非空，默认 0 | 待确认费用预留，非负 |
| spentMinor | bigint | 非空，默认 0 | 已确认费用，非负 |
| revision | integer | 非空，默认 1 | 并发预留与结算版本 |

scopeType、scopeId、periodStart、currency 联合唯一。新增任务在事务锁内检查 spent 加 reserved 加本次估算不超过 limit；多个范围必须一起预留。若供应商最终真实账单超过估算，必须记录真实费用并暂停新提交，不能靠拒绝写账来隐藏超支。

## 20 CostReservation

一次供应商尝试在某预算账户中的预留与结算记录。

| 字段 | 建议类型 | 可空与默认 | 约束或含义 |
| --- | --- | --- | --- |
| id | uuid | 非空，统一生成 | 主键 |
| budgetAccountId | uuid | 非空，无默认 | 对应预算账户与币种 |
| jobId | uuid | 非空，无默认 | 归属 GenerationJob |
| attemptId | uuid | 非空，无默认 | 归属 GenerationAttempt |
| amountMinor | bigint | 非空，无默认 | 预留金额，非负 |
| status | text | 非空，建议 reserved | reserved、settled、released、unknown 等 |
| priceVersion | varchar(120) | 非空，无默认 | 采用的计价和估算规则版本 |
| expiresAt | timestamptz(3) | 非空，无默认 | 待核对期限，不代表到点即可自动退款 |
| actualAmountMinor | bigint | 可空，默认空 | 对账后实际金额，非负 |
| settledAt | timestamptz(3) | 可空，默认空 | 结算确认时刻 |
| createdAt | timestamptz(3) | 非空，数据库当前时间 | 预留创建时刻 |
| updatedAt | timestamptz(3) | 非空，事务更新 | 最近核对或状态变化 |

attemptId 加 budgetAccountId 唯一。结算与 BudgetAccount 更新使用同一事务；unknown 不因为 expiresAt 到达就释放额度。任务取消不证明费用为零，只有供应商事实或可靠对账才能 settled 或 released。

## 21 AgentRun

可观察调用轨迹的根或明确子运行。长期生成任务建立自己的运行关联，不无限延长已结束 JEV 根。

| 字段 | 建议类型 | 可空与默认 | 约束或含义 |
| --- | --- | --- | --- |
| runId | uuid | 非空，统一生成 | 主键 |
| parentRunId | uuid | 可空，默认空 | 同归属的父运行，不允许环 |
| accountId | uuid | 非空，无默认 | 诊断权限边界 |
| petId | uuid | 依运行类型可空 | 宠物行为运行必填 |
| trigger | text | 非空，无默认 | scheduled、chat、generation 等来源 |
| scheduledAt | timestamptz(3) | 可空，默认空 | 计划触发时间，聊天可空 |
| startedAt | timestamptz(3) | 非空，无默认 | 实际开始时间 |
| finishedAt | timestamptz(3) | 可空，默认空 | 运行终结时间；运行中不裁链 |
| status | text | 非空，建议 running | running、completed、failed、cancelled、timed_out 等 |
| lastAcceptedStepAt | timestamptz(3) | 可空，默认空 | 有效关联步骤的最近受理时间，重复不续期 |
| receiptAcceptanceDeadline | timestamptz(3) | 可空，结束后计算 | 建议 finishedAt 加 30 分钟，迟到展示回执上限 |
| traceExpiresAt | timestamptz(3) | 可空，结束后计算 | max(finishedAt,lastAcceptedStepAt) 加 48 小时 |
| timezoneAtRun | varchar(80) | 非空，无默认 | 根运行冻结的 IANA 时区 |
| localDate | date | 非空，由 startedAt 与时区派生 | 原发生日期分组 |
| createdAt | timestamptz(3) | 非空，数据库当前时间 | 创建时刻 |

索引 accountId 加 petId 加 startedAt，以及 traceExpiresAt。查询选择最近 48 小时有根或合规子步骤活动的尚未过期链，返回完整关联上下文。仅在受理期限内、executionId 和版本匹配的首次展示步骤可延长；新设备反复展示长睡眠不能无限续期。清理删除关联 ModelCall、ToolCall、TraceStep 与短期对象载荷，但不误删 GenerationJob、账本和幂等记录。

## 22 配套表与物理迁移补充

本附录的 20 张表不是全库清单。Account、Player、Session、Trip、Inventory 等现有权威关系继续存在；UserProfile、PetProfile、AppearanceVersion、AssetArtifact、ContentAsset、ContentSchema、PetDecisionLease、MemoryEvidence、MemoryChange、MemoryIndexTask、ProfileChangeProposal、GenerationStep、ActionEffectLedger、LifeEvent、OutboxEvent、ModelCall、ToolCall、TraceStep、RenderReceipt 等配套结构在技术设计中定义。实施时必须同时建立真实外键、检查约束和必要索引，不能只创建本文的主表就宣称完整链路已接通。

从现有表迁移时，先增加字段和新表、回填归属及版本、核对行数与孤儿引用，再切换新写入和新读取。放开 Pet.playerId 唯一约束前先修正隐式选宠和 Trip 归属；停止旧 MemoryTask 自动提炼前确认新工具写入闭环；停用 arrived 消费前结清旧活动；清理旧 Trace 前确认对象存储与索引的删除边界。数据迁移与测试结果应在实际实施后独立记录。
