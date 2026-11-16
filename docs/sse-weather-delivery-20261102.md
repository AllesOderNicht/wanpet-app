# SSE 与天气后端交付

2026-11-02 **15:14:00（北京时间）**，云端 API 已切换至 `/opt/wanpet/releases/20261102-sse-weather`。`wanpet-dev` 为 active，严格 TLS readiness 返回 `200 {"status":"ready"}`；新增 SSE 路由的无认证请求返回预期 401。旧 `20261102-bugfix-api` release 保留。

本轮**未创建数据库备份，未执行迁移、grant 或 schema 修改**。16 个已应用迁移及 checksum 均一致。停写切换窗口内，账号、会话、玩家、宠物、库存、初始发放、幂等记录、旅行、旅行账本、收藏、宠物资料、旧记忆、媒体、图片任务、聊天室、聊天轮次共 16 张关键表的全字段聚合指纹一致。

配置仅将 `PET_WEATHER_ENABLED` 显式设为 `true`，其余配置字节不变；原 keys、额度、配置权限、绝对宠物参考路径和持久媒体目录保留。没有安装或启动生活 worker，也没有修改 Nginx 路由。

## 发布包与验证

- 本地归档：`/private/tmp/wanpet-sse-weather-20261102-xme30byf/wanpet-backend-sse-weather-20261102.tar.gz`
- SHA256：`665c859e808eb3ec8aad0cf1b8d3615b68b865f62b7f33c83c484246884c9688`
- 2,525,913 bytes、113 个文件，逐文件清单为同目录 `manifest.json`。包括 server、contracts 源码及测试、锁文件、workspace 元数据、16 个既有迁移、运行策略、宠物参考及表情模板；不包含 `.env`、凭据、生产媒体或依赖缓存。路径、私钥/常见 key 模式检查及归档回读 hash 通过。
- 云端独立执行 `npm ci --include=dev --ignore-scripts`，使用既有 Node 24.14.1 npm CLI；核对同版本 Prisma 引擎后生成 Client，contracts/server 构建及服务端单元 **79/79** 通过。
- 本地完整服务端数据库集成 **127/127** 通过；补充跨进程写库用例后，SSE 定向集成 **7/7**、生命周期单元 **6/6** 通过。测试使用本机专用 `wanpet_test_bugfix`，没有重置业务库或调用真实模型。

第一次候选启动因部署进程 `umask 077` 导致 release 与依赖不可供 `wanpet` 读取，健康检查失败；无新 active/unknown 任务后自动恢复旧 API 和原配置。仅对候选无凭据目录执行 `root:wanpet` 与 `a+rX`，保留二进制执行位；随后以实际 `wanpet` 账号验证入口 module load、SDK CLI 定位、Prisma 引擎、宠物参考、表情模板及策略可读/可执行，确认服务账号不能写 release，第二次切换通过。原首轮指纹证据没有覆盖。

执行脚本：`/private/tmp/wanpet-sse-weather-delivery-20261102.py`；远端副本 `/opt/wanpet/releases/20261102-sse-weather-delivery.py`。这些脚本记录本轮阶段，不应直接重放已完成切换。

## SSE 行为与边界

新增鉴权 `GET /v1/me/pet/chat/:id/stream`，保留 POST 受理和旧 JSON `/events`。每 200ms 用短 RepeatableRead 事务读取已提交 turn、attempt、事件高水位、图片和表情状态，跨进程推送累计 `state`；同 cursor 的失败、停止等状态变化仍推送。初次及重连始终给完整 state，所有该轮任务不再 pending 后按最终 state → done 结束。

连接支持 Last-Event-ID/after、15 秒注释心跳、5 分钟轮换、每会话每 API 进程最多 4 条连接，以及背压等待、断线/服务关闭清理。鉴权失效、隐藏或删除在已打开流内只发 SSE error，不混入 JSON。断开订阅不会取消后台任务。Nginx 既有 `/wanpet-api/` 使用 `^~` 前缀、`proxy_buffering off`、180 秒读写超时，gzip_types 未包含 `text/event-stream`；响应也设置 `X-Accel-Buffering: no` 与 `no-transform`。

本地假上游 SSE → SDK → 数据库 → 实际 HTTP SSE 集成已证明首段在最终模型输出释放前到达。**云端认证后的真实增量、断线恢复和手机逐字展示仍待合法会话/真机操作验收**；本轮没有提取用户 token、建立认证后门或主动发模型请求。本 Mac 的额外普通 DNS/定 IP TLS 探测在连接/HTTP2 层失败，不能将其当成公网客户端验收通过；已通过的严格 TLS 检查来自服务器回环 resolve，真机网络证据由主交付记录补充。

## 真实天气与队列

**15:14:42**，以 `wanpet` 运行新 `EnvironmentService.snapshot`，仅使用已有 granted 城市和已存粗化坐标，真实 Open-Meteo 返回 HTTP **200**；CityWeather 从 0 行增至 1 行，结果为 `weatherStatus=ready`、`freshness=fresh`、`weatherSource=open_meteo_model`。没有更改定位同意、城市或坐标，没有实例化聊天/表情请求模块，没有模型调用。

切换前后 ChatTurn、ImageJob、SpeechJob、ChatExpressionState、ChatExpression、PetUtteranceJob、GenerationJob 的 active 及 unknown 均为零，MemoryTask 为零。部署与天气烟测未主动触发聊天、生图或自主模型请求；后续合法客户端操作应按实际请求另行记录。

远端证据位于 `/opt/wanpet/delivery/20261102-sse-weather`（目录 0700、文件 0600），包括 manifest、安装/生成/构建/单元日志、实际运行账号权限检查、两轮停写指纹、切换及天气结果。若后续回退，先检查新任务状态，再考虑同 schema 的 `20261102-bugfix-api` 和原天气配置；不自动重放未知任务，不回退或恢复数据库。
