# 丸宠真机交付后端记录

2026 年 11 月 2 日，云端 API 已升级到 `/opt/wanpet/releases/20261102-bugfix-api`，数据库从 9 个迁移升级到 16 个迁移。严格 TLS readiness、新版受保护路由及真机冷启后的新版接口请求均已验证。后台生活 worker 没有安装或启动。

用户先允许备份演练后升级云端，随后明确取消数据库备份。取消时尚未执行数据库 dump、恢复副本或恢复迁移演练；最终交付没有新增业务数据库备份，也没有新建远端恢复演练库。后续操作保留了短暂停写、迁移前后数据不变量、队列门槛和 API 验证。既有备份没有删除。

真机安装和存活证据见[综合交付记录](physical-delivery-20261102.md)。本记录不将安装成功或接口成功等同于所有屏幕交互和图片质量已经验收。

## 发布对象和受保护边界

| 项目 | 已核实状态 |
| --- | --- |
| 公网 API | `https://www.alleschen.com/wanpet-api/v1` |
| 原 release | `/opt/wanpet/releases/20261029-email-sessions`，保留 |
| 当前 release | `/opt/wanpet/releases/20261102-bugfix-api` |
| current 链接 | `/opt/wanpet/current` 已原子切换到新 release |
| API 服务 | `wanpet-dev`，`active/running` |
| worker | `wanpet-life-worker` 未创建、未启动，状态 `inactive/not-found` |
| 业务数据库 | 本机 PostgreSQL 17 的 `wanpet_dev` |
| 数据库角色 | 既有 `wanpet_migrator` 执行迁移，既有 `wanpet_app` 运行 API；均不是 superuser，也没有 createdb 权限 |
| 运行时 | Node `24.14.1`；Prisma `6.19.3`；Codex SDK `0.164.0`；sharp `0.35.5` |
| 持久媒体 | 既有绝对 `PET_MEDIA_DIR` 位于 `/var/lib/wanpet/media` 下，路径及目录没有替换 |
| 既有配置 | `/etc/wanpet/wanpet-dev.env`、`ai.env`、`memory.env`；没有修改 keys、额度或配置值 |

API 延用原有 systemd 单元：服务账号 `wanpet`，工作目录 `/opt/wanpet/current/apps/server`，只允许写入既有持久媒体目录，原 `MemoryMax=512MiB` 未调整。验证时服务占用约 247MiB；这不是并发真实模型负载的容量验收。

## 源码归档与运行资源

本地源码包：

```text
/private/tmp/wanpet-backend-delivery-20261102-yprq2ek5/wanpet-backend-20261102.tar.gz
SHA256 3485d96a70c416a286eecec5804a2cfa954aa82d292218cd06003b0452c15064
大小 2523565 bytes
```

逐文件清单在同目录 `manifest.json`，包含 110 个文件、16 个迁移及当前未提交的修复。源码基准 HEAD 为 `d2e5c7a037edcbea26cd406316f7c4d481a58865`；不能仅用这个旧提交表示归档内容。归档内锁文件 SHA256 为 `a4a171daa2557ed3f72902c046ae71f45cd7cc2d7964cb410715350631ed6a5c`，与旧云端锁文件不同，因此独立安装新 release，没有直接复用整份旧 `node_modules`。

归档包含后端及 Contracts 源码、测试、全部 workspace 的 `package.json`、根锁文件/TypeScript 配置、运维 SQL 和以下运行文件。它不包含 `.env`、凭据、`node_modules`、生产媒体、移动端包或 Git 目录。

| 资源 | 用途与检查 |
| --- | --- |
| `assets/characters/calico/calico-character-reference-v1.png` | 宠物身份参考；SHA256 `d6bf7ff9677af6d784ca17fbbbf1852ff40924a24e64be012d0eaab3e8785dc5`，与云端已配置参考图相同 |
| `assets/ui/chat-pet/template.png`、`manifest.json` | 聊天表情模板；旧 release 缺失，新包已携带 |
| `apps/server/policies/time-weather-v1.md` | JEV 运行策略；旧 release 缺失，新包已携带 |
| `apps/server/src/paths.ts` | 编译后按 release 布局定位仓库根；归档保留对应目录层级 |

现有 `PET_IMAGE_REFERENCE_PATH` 已核实为绝对路径、文件存在且服务账号可读，避免 API 工作目录为 `apps/server` 时错误解析默认相对路径。媒体目录也已核实为绝对持久路径且服务账号可写。

## 七个新增迁移及风险

已逐个审查并应用以下既有前向迁移，没有修改已应用迁移，也没有执行 `db push`、`migrate reset` 或清库操作。

| 迁移名 | 主要变化与风险 |
| --- | --- |
| `202610300001_companion_foundation` | 新增陪伴状态、环境、记忆、执行和任务表；为 Player/Trip 增加宠物归属字段；删除 `Pet_playerId_key` 唯一索引。DDL 会持锁，旧二进制也不认识新协议保护 |
| `202610300002_companion_ownership` | 回填单宠玩家及旅行归属；旧 LongMemory 导入 `legacy_unverified`；清退旧 `MemoryTask`，将 pending memoryStatus 置 ready。清退并非可通过切换代码目录撤销 |
| `202610310001_companion_memory_guard` | 为聊天增加 `memorySuppressed`，防止已遗忘来源重新进入上下文 |
| `202610310002_companion_version_ownership` | 增加复合唯一索引与同归属/同版本外键；历史歧义数据会导致应用约束失败 |
| `202610310003_companion_relations` | 为关系增加有效期，回填已撤回关系并增加时间区间约束 |
| `202610310004_chat_expressions` | 为 ImageJob 增加并回填尺寸及范围约束；新增聊天表情与当前表情状态表 |
| `202610310005_pet_utterances` | 新增主动消息、ChatRoom 最新消息指针与持久任务；允许宠物主动消息的 sessionId 为空，并以 CHECK 区分用户/宠物来源 |

迁移前只读检查确认：没有多宠玩家、旅行归属歧义或图片尺寸越界；旧 MemoryTask 和待处理聊天均为零。所有原有 9 个迁移的数据库 checksum 与新包对应 SQL 一致。迁移后再次校验完整 16 个迁移及 checksum。

`ops/grant-runtime.sql` 已应用到 `wanpet_dev`，覆盖新表的必要 DML、ChatEvent 序列和原有 append-only 账本权限。迁移没有提升运行角色为管理员。

## 实际执行与验证

以下为已执行顺序，时间为北京时间。没有数据库备份或恢复演练步骤。

1. 上传源码包并验证 SHA256，在独立新 release 解包。按根锁文件运行后端/Contracts workspace 的 `npm ci --ignore-scripts --no-audit --no-fund`。安装命令采用默认 dev 依赖行为，随后用文件检查和 `npm ls --include=dev` 明确确认 Prisma CLI 与 TypeScript 已安装。
2. 核对新旧 Prisma 引擎包版本一致，复制既有同版本 Linux `rhel-openssl-1.1.x` 引擎到新 release，显式指定引擎路径生成 Prisma Client。Contracts 与 server 构建成功，云端后端单测 **71/71** 通过。没有运行 npm 生命周期安装脚本。
3. 停止旧 API 写入后，于 **13:48:19** 保存迁移前关键表的计数和聚合指纹。没有输出账号、密码散列、会话令牌、聊天正文或其他个人内容。
4. 执行七个迁移及 runtime grant。迁移日志于 **13:48:22** 完成。首轮迁移后权限断言把 mixed-case 表名当成未引用文本，导致检查 SQL 报 relation 不存在；没有重跑迁移，也没有覆盖迁移前指纹。
5. 将权限断言改为 `quote_ident(table_name)`，从原有 `cutover-before.json` 前向继续检查。于 **13:50:21** 保存迁移后指纹，确认 16 张关键表一致；完成归属、配置及队列检查后原子切换 current 并启动新 API。
6. 于 **13:50:25** 完成严格 TLS readiness 和新路由认证保护检查。失败期间没有盲目启动旧二进制，没有降级数据库。

本地执行脚本留在 `/private/tmp/wanpet-api-delivery-20261102.py`，前向完成脚本为 `/private/tmp/wanpet-api-finish-20261102.py`。云端对应审计脚本位于 `/opt/wanpet/releases/20261102-bugfix-api-delivery.py` 和 `20261102-bugfix-api-finish.py`。它们记录本次操作，不应在已升级环境中直接重放。

云端证据目录为 `/opt/wanpet/delivery/20261102-bugfix-api`，目录权限 0700，证据文件权限 0600。包含迁移/grant 日志、迁移前后聚合指纹、配置哈希和脱敏请求汇总；不含数据库 dump、配置值副本或生产媒体副本。

### 数据保留结果

Account、Session、Player、Pet、Inventory、StarterGrant、IdempotencyRecord、Trip、TripLedger、CollectionEntry、PetProfile、LongMemory、MediaAsset、ImageJob、ChatRoom、ChatTurn 共 16 张关键表的既有字段聚合指纹一致，包含余额、身份、会话、库存和旅行账本。比较只排除迁移新增字段，并将 migration 明确定义的 pending memoryStatus 归一为 ready。

切换窗口保留计数：4 个账号、3 个会话、4 个玩家、4 只宠物、9 条库存、1 次旅行、2 条旅行账本、1 条收藏、3 份媒体、3 个图片任务、10 轮聊天。新归属约束错误为零；1 条旧记忆导入为待核对资料，原 LongMemory 保留。后续正常客户端写入不属于这个停写窗口指纹比较。

### 队列与 API 结果

启动新 API 前后，ChatTurn、ImageJob、SpeechJob、ChatExpressionState、ChatExpression、PetUtteranceJob、GenerationJob 的可执行状态及 MemoryTask 均为零，unknown 计数也为零。API 自身会轮询聊天、图片和聊天表情队列，因此不能仅凭 worker 关闭就断言没有后台付费风险。

部署烟测只执行 readiness 和无认证的受保护路由 GET：严格 TLS `/wanpet-api/v1/ready` 返回 200 / `{"status":"ready"}`；新 companion、utterances/latest 路由返回预期 401，已不再是旧服务的 404。没有主动发送真实聊天、生图、改名或定位请求，没有修改产品原有的请求行为。

## 真机冷启后的实际接入

真机交付任务在 **13:50:52.102** 冷启 `com.wanpet.playtest`，PID **75654**，60.9 秒后仍存活且未见 crash。服务端将此时点后至 13:51:47 的 nginx 请求只按方法、规范化路径、状态码计数，不输出 IP、headers、query、token 或实际资源 ID。

| 请求 | 状态 | 次数 |
| --- | --- | --- |
| `GET /wanpet-api/v1/me/pets/{petId}/companion` | 200 | 5 |
| `GET /wanpet-api/v1/me/pets/{petId}/utterances/latest` | 200 | 8 |
| `GET /wanpet-api/v1/me/pet/chat` | 200 | 11 |
| `GET /wanpet-api/v1/me/pet/chat/{turnId}/events` | 200 | 11 |
| `GET /wanpet-api/v1/me/media/{imageId}/content` | 200 | 4 |
| `GET /wanpet-api/v1/auth/session` | 200 | 1 |
| `GET /wanpet-api/v1/me/snapshot` | 200 | 3 |
| `POST /wanpet-api/v1/me/environment` | 200 | 2 |
| `POST /wanpet-api/v1/me/pet/chat` | 202 | 1 |

该窗口出现的 1 条真实客户端聊天最终为 `completed`，错误码为空；没有新增图片或聊天表情生成任务，自主表达任务、生活决定记录和小时计划均为零。聊天请求不是部署烟测发送，不能仅靠脱敏日志区分用户操作与客户端持久化重试，也不能声称客户端窗口完全没有模型副作用。以上证据确认新版接口实际接入成功，不能推定屏幕逐字效果或生图质量已经观察。

## 后续运行和回退

worker 保持关闭。仓库 worker 模板不能原样安装：其配置文件集合和允许写目录与现有 API 不一致。后续若单独批准启用，需要共享正确的绝对媒体路径及三份既有配置文件，同时评估主机容量和自主模型费用。当前 v3 `CompanionService.decide → JevDecisions.select` 不走旧 `PET_LIFE_DAILY_CALLS` 限制，主动 Haiku 也不计入用户聊天日轮数；不能把这两个配置视为 worker 的总费用硬上限。

优先以前向修复或认识 v3 的兼容 release 恢复服务。旧 release 仍保留，但新协议启用后旧二进制不认识 PetState、来源约束和新的写入保护，不能把切回旧目录当成安全回退。七个迁移没有执行反向删除，也没有删表降级。

用户取消了新的数据库备份，因此本次没有可承诺恢复到切换前时点的业务快照。若以后需要数据恢复，必须先核实既有备份的真实时点、可恢复性及该时点之后的业务写入，并另行确认可能的数据损失；不得自动使用历史备份覆盖当前库。

尚未观察的场景包括屏幕逐字展示、发送收起键盘、真实生图身份一致性与质量、系统相册下载及拒绝权限交互、改名工具的真机操作、城市授权按钮的真实点击与系统定位结果。代码和接口验证通过，不能替代这些交互验收。
