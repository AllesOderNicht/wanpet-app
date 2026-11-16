# 2026-11-02 SSE、天气与首页点击修复

本轮修复接在同日真机交付之后。保留原有未提交修改，不提交或推送；不新增数据库迁移、不备份数据库，后台生活 worker 保持关闭。

## 修复内容

聊天保留 POST 受理及旧 JSON 读取，新增鉴权 `GET /v1/me/pet/chat/:id/stream`。SSE 的 `state` 是累计状态，包含 attempt、cursor、正文、名字、图片/表情及 pending；`done` 只在本轮全部任务结束后发出。每 200ms 使用短 RepeatableRead 事务核对已提交状态，支持跨进程写入，15 秒心跳，5 分钟轮换、断开清理和慢连接背压。停、失败、取消没有新增 ChatEvent 时，同游标的新状态仍会推送。重连先发完整权威状态，不假装重放每一个中间 token。

iOS 和 Android 新增原生流式连接，固定使用配置的 API 与 turn UUID，Bearer 仅置请求头，禁止重定向，不使用现有整包 request/fetch。原生按字节分行，共享 JS 按 SSE 规则解析字段，覆盖 UTF-8、BOM、跨块 CRLF、多行 data、半截 EOF 和大小上限。Session 统一退避重连及账号/宠物/连接/attempt 隔离。ChatPage 的正文不再每 650ms 拉取 JSON；五秒历史核对用于发现历史与跨设备变化；运行中的有效 SSE 状态优先于普通历史读取，后发出的历史请求也不能覆盖它。

页面/后台关闭传输不取消服务器任务。Session 保存同账号/宠物的未完轮次，用于文字完成但表情未完成时恢复订阅；四个名额统一分配，替换时释放旧连接。重新登录、过期及退出清理旧连接和未完记录。

天气继续使用已经授权的城市及 Open-Meteo，不重新定位、不新增后台定位。城市缓存为五分钟，同城请求合并；失败按 30/60/120/300 秒退避。新鲜度仍按资料时间计算，过期资料不会因重新抓取而变新。兼容可选 `weatherStatus` 区分正常、暂不可用、关闭和未授权。城市保存不依赖天气服务。

首页空白点击无操作。普通地面不再发邀请，桌子保留本地提示；所有生活事件均不直接触发聊天导航。宠物保留陪伴提示，底栏聊天和宠物气泡是首页聊天入口，移除右上重复入口。Godot 回归使用真实触摸/鼠标输入及两种屏幕尺寸，不只注入桥接事件。

## 已完成验证

- scaffold、完整类型检查通过。
- 服务端完整单元 79/79、隔离数据库集成 127/127 通过；最后定向 SSE 集成 7/7，覆盖子进程写库、同游标变化、重试/失效/删除及图片、表情延迟完成。可控模型在最终结果释放前，HTTP SSE 已收到首段。
- 客户端 Session 64/64、Jest 界面 142/142 通过，包含旧历史快照不覆盖新正文、更早消息生图续办、表情未完成恢复、发送键盘和草稿行为。
- iOS 原生 Foundation 测试通过；Android SSE 与原 HTTP 22/22；Platform 6/6 通过。
- Godot 全新 staging 导入、四套回归和双端导出通过。iOS PCK SHA256：`d482baedcdbbdcbc9361ba08d56b7bf063c0a8a0f916947e48c591e96e1c9dea`。
- iOS Simulator 与 Android ARM64 Debug 编译通过；Simulator PCK 匹配源，Android 强制重新合并资源后 90 项文件校验通过。

## 实际原生 UI 与云端验收

在 iOS Simulator 的真实 QA 包中，使用本地隔离账号通过标准 API 提交测试消息；fixture 将本轮普通历史正文固定为空，SSE 保留真实数据库内容。2026-11-02 15:27:12 北京时间，普通 history 回复长度为 0、turn 仍 running、模型 gate 尚未释放，CUA 已观察到该轮首段正文；超过历史刷新周期后仍保留。手动释放后最终正文显示、停止按钮消失。HTTP 已记录真实 /stream 请求，没有正文 /events 轮询。这证明 NSURLSession → NativeEventEmitter → Session → ChatPage 实际连通，不靠普通历史正文或动画模拟。

排除性验收先暴露了“后一次普通历史请求也可覆盖 SSE”的缺口，修复优先级并补回归后再通过。该验收消息通过本地 API 播种，不将它记为实际键盘发送或生产真实模型质量验收。

证据：`.tools/bugfix-20261102/sse/ui-e2e.json`、`ui-sse-partial.png`、`ui-sse-final.png`。所有模型、图片和天气调用均为隔离 fixture，不调用付费模型。

云端已切至 `/opt/wanpet/releases/20261102-sse-weather`，仅开启 `PET_WEATHER_ENABLED=true`，未备份/迁移数据库，worker inactive。真实 Open-Meteo HTTP 200，现有授权城市缓存由 0 到 1，结果 ready/fresh；无需重新定位。线上构建单测 79/79 与停写窗口 16 张关键表指纹一致。细节见 `sse-weather-delivery-20261102.md`。

公网认证后 SSE 和物理 iPhone 交互仍需合法会话确认。本机公开 TLS 探测失败与服务器严格 TLS ready 成功分别记录；未关闭证书校验或修改 Nginx 路由。最终 Release 已重新内置最后修复后的 JS，签名与生产 API 校验通过；JS SHA256 `f331a3b8edd48fd948986f4dce044972f399482a5f89efb092c56e463324f7b0`，PCK 与本轮源匹配。产物仍为 `.tools/iphone-cloud-playtest/Build/Products/Release-iphoneos/WanpetMobile.app`，身份 `com.wanpet.playtest`。

首次交付尝试因开发连接不可用未能安装。用户接回 USB 后，系统已识别目标 iPhone，并通过 Apple 正常 DDI 准备流程恢复开发通道，未重置配对或安全设置。**最终 SSE 包现已原位安装成功**，未卸载或清除数据；安装期间设备自动锁屏，首次冷启动被 CoreDevice Locked 拒绝，目前等待用户再次解锁后完成启动验证。签名有效至北京时间 2026-11-05 19:43:50。详细包校验与进度见 `.tools/bugfix-20261102/sse/IPHONE-DELIVERY.md`。

本轮临时 QA App、3127 API、8087 Metro 均已结束，专用 PostgreSQL 62627 已停止，数据保留。

## 证据位置

原生测试/构建记录：`.tools/bugfix-20261102/sse/`。本轮测试仅使用隔离的本地 PostgreSQL，不将集成测试指向业务数据库。
