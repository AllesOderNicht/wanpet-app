# SSE 重构与真机交付（2026-11-02）

后续真机实际发送已取得时序，用户仍反馈输出分块；详见[下一轮直推与调用链诊断](bugfix-sse-live-push-20261102.md)。本文保留首次交付当时的验证状态。

本轮针对“回复完成后才整段出现”。此前 `/stream 200`、数据库中多个 text 快照和 API 播种的模拟器验收，均不足以证明真实发送入口在完成前显示正文；现有线上旧记录也无法复原每段到达时间，不将它们当作根因确证。

## 实现

- 服务端模型代理和移动端均使用固定 `eventsource-parser@4.1.3` core；保留原生增量网络及其 Bearer 请求头、禁止重定向、UTF-8 和大小限制。模型请求显式 `stream:true`、`Accept-Encoding: identity`，首个合法事件及时 flush；工具限制、首段立即写入、200ms 合并和 SDK 最终校准保持。
- `Session.sendChat` 在 POST 受理后、清理幂等 journal 和读取历史之前立即登记轮次并订阅。Session 的单一注册表保存累计状态、连接及 attempt；页面只声明可见性，不再保存另一份连接 Map。普通历史不能覆盖已收到的 SSE 正文，最终正文保留，重试及删除会明确使旧状态失效。
- 暂时断线退避重连；永久错误释放连接并提供重连入口。账号切换、离页、后台、旧 attempt 和旧连接回调均隔离；补齐最终 state 与 done 之间进入后台的恢复，以及其他设备重试、改名和表情的后续核对。
- 新增无正文诊断：SHA256(turn UUID) 的前 12 位摘要及阶段、时间、字符数、游标等数值。服务端通过 `PET_CHAT_STREAM_DIAGNOSTICS=true` 开启，delta 记录限频。原生与 JS/UI 共用白名单日志，写入各自 App 缓存 `wanpet-chat-stream.jsonl`，上限 256 KiB，超限截断轮转。早期 POST/订阅时间在收到原生摘要后回填关联，不等待它才启动订阅。日志不含正文、令牌、账号、原 UUID 或坐标。

## 自动与原生验证

- 已落盘并实际跑出红→绿：POST 返回后，历史读取延迟、失败或直接返回 completed，均须建立 SSE；原实现三例都没有及时订阅。
- scaffold、整仓类型检查通过；服务端完整单元 **87/87**、本机专用测试数据库完整集成 **128/128**、后端构建通过。数据库测试只使用回环 `62627/wanpet_test_bugfix`。
- 包含最后诊断关联修复的交付版，客户端完整 Session **72/72**、Jest **148/148**、整仓类型检查全部通过。
- iOS 流式和日志白名单/轮转测试通过；Android 原生 **27/27**、Platform **7/7** 通过。Simulator Debug、Android ARM64 Debug、iPhone Release 构建通过；APK 90 项 Godot 资源校验匹配。双端 JS bundle 构建通过，库无需 Web Streams。
- 专用 UI fixture 会延迟历史接口 4 秒、将运行中普通历史正文置空，并在两段正文后暂停最终完成。CUA 实际点击重试入口后，UI 累计正文为 **11→32→36**；前两次界面 commit 分别早于服务端完成 **75.852 秒、74.354 秒**，对应提交到界面分别 **77ms、66ms**。原生接收、JS 与 UI 记录来自 App 自己的诊断缓存，证据为 `simulator-stream-ui-evidence.json`。输入框在当前工具中呈现不可编辑的 AX Group，键盘/粘贴未进入输入区，不能将真实重试的结果宣称为“实际发送按钮验收”。该项仍依赖下述物理 iPhone 实际发送。

## 云端与 iPhone

云端现为 `/opt/wanpet/releases/20261102-sse-stream-refactor`。候选独立安装固定依赖、生成 Prisma Client（不连接业务库）、类型、单元和构建验证通过后切换；服务恢复 ready，服务器回环的严格域名 TLS readiness 通过。上一版 `/opt/wanpet/releases/20261102-sse-weather` 保留。仅开启诊断开关，天气继续开启，生活 worker 为 inactive。本轮部署脚本不执行 SQL、数据库备份、迁移或授权变更；16 项既有迁移及 schema 文件与上一版逐文件相同。

归档 SHA256：`e43f1b76b76becff78922683216454cdddb76e8c57989063287fc69d29d836bf`，111 个文件，2,538,071 bytes。云端证据在 `/opt/wanpet/delivery/20261102-sse-stream-refactor`。开发机对公网域名的 TLS 请求仍返回 `SSL_ERROR_SYSCALL`，不能冒充公网流式验证；真实公网链路须由手机请求证实。

iPhone 新 Release 已于北京时间 **17:12:33** 原位安装，保持 `com.wanpet.playtest`、现有团队和账号数据，不卸载、不清数据。严格签名、配置、设备授权和最新 JS 校验通过。JS SHA256：`c783c7343e27a914271321c3ebcb87b5d7af252812d0aca513baad844a53cafa`；PCK SHA256：`d482baedcdbbdcbc9361ba08d56b7bf063c0a8a0f916947e48c591e96e1c9dea`，与现有源产物匹配。签名配置有效至北京时间 **2026-11-05 19:43:50**。

真机实际发送、供应商增量时间、原生收包和界面 commit 的关联验收正在进行，尚未记为通过。安装和启动成功本身不替代这一项。

本轮没有提交或推送，保留全部既有未提交改动。详细本地测试、构建、签名和安装证据在 `.tools/bugfix-20261102/sse-refactor/`。
