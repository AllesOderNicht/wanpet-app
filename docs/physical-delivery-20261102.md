# 2026-11-02 真机交付记录

本轮交付当前未提交的聊天、图片、改名、城市及导航修复，同时携带本地既有主题与宠物生活改动。保留原工作区改动，不提交、不推送，不发布 App Store / TestFlight。

用户最初要求不部署、不操作远端数据库；后续明确授权“允许备份演练后升级云端”，再明确要求“不需要备份数据库”。以最新指示为准，本轮未创建数据库备份或恢复副本，未执行恢复演练。云端范围限于现有丸宠 API 与必要的七项迁移，后台自主生活任务不启用。详细云端操作见 `physical-delivery-backend-20261102.md`。

## 云端结果

- 实际 current：`/opt/wanpet/releases/20261102-bugfix-api`，`wanpet-dev` active。
- 新增七项迁移，累计 16 项迁移及校验和通过；runtime grants 已应用。
- 迁移前后 16 张关键表的规范化指纹一致，保留 4 个账号、3 条会话、4 个玩家和 4 只宠物，以及余额、库存、旅行和账本数据。归属错误为 0；一条旧记忆按迁移定义导入为 `legacy_unverified`。
- 服务端通过 Nginx 严格 TLS 检查 `/wanpet-api/v1/ready` 返回 `{"status":"ready"}`；新 companion / utterance 路由未认证返回 401，已不再是旧版本的 404。
- 启动前后后台请求队列均为 0，未启动或创建 life worker。未修改既有密钥与额度配置。
- 发布权限校验脚本曾因 PostgreSQL 大小写表名未引用而失败，迁移已成功时暂未启动旧二进制；修正为 `quote_ident` 后使用原迁移前指纹完成前向校验和新版启动，没有覆盖原证据或重跑迁移。
- 根代理独立复核实际 release、active 状态与严格 TLS ready 均通过。
- 本机直连公开 HTTPS 的 `curl` 仍返回 `SSL_ERROR_SYSCALL` / HTTP 000。该结果与服务端严格 TLS 成功分别记录，不据此推定具体网络故障原因，也未关闭证书校验。
- 真机切换后冷启窗口（北京时间 13:50:52–13:51:47）的 Nginx 脱敏聚合记录包含 47 条请求：companion 5 次 200、utterances/latest 8 次 200，身份/会话/快照/图片/聊天读取为 200，environment 2 次 200，表明真机实际访问新版云端。
- 同一窗口出现一次聊天 POST 202。部署烟测脚本仅发健康和未认证只读 GET，该 POST 不由部署脚本触发，可能是用户操作或持久化请求重试；不取消或重放，亦不将本轮观测解释为没有模型费用或副作用。
- 随后只读统计确认该新增聊天已 `completed`；窗口未新增 ImageJob、ChatExpression，主动发言/生活计划/行为运行均为 0。未读取正文或提示词，不据此推定屏幕逐字效果或图片质量已验收。
- 云端新 release 的后端单元测试 71/71 通过；本轮未执行数据库恢复演练，既有隔离集成测试结果见修复记录。

## iPhone 包

- 目标：已配对的 iPhone 15 Pro Max，iOS 26.0.1；原位更新 `com.wanpet.playtest`，不卸载、不清除应用或 Keychain 数据。
- Release 产物：`.tools/iphone-cloud-playtest/Build/Products/Release-iphoneos/WanpetMobile.app`。
- 接口：`https://www.alleschen.com/wanpet-api/v1`。
- `codesign --verify --deep --strict` 通过，开发描述文件覆盖当前设备。
- 描述文件到期：**2026-11-05 19:43:50（北京时间）**；这是开发试玩签名，不是长期分发包。
- 当前源码的 JS 在本次构建内重新打包，Hermes 字节码 SHA-256：`cd61ac23ebf744201dd3d536d268ec6313fd55e00bc742ed62ca543f7405bc58`。
- Godot 使用锁定的 4.5.1 从全新 staging 重打包。PCK 138,174,616 字节，SHA-256：`0c7952912d8b5adb29821cf4fe3be0459984beb3cee19edd69f0f7c638530206`。
- 原位安装成功。正确使用 `--terminate-existing` 完成干净启动，PID 75648；50.6 秒后仍存活，启动前后未发现 Wanpet 崩溃文件。
- 云端切换后于北京时间 13:50:52.102 再次干净冷启，PID 75654；60.9 秒后仍存活，无新增 Wanpet 崩溃文件。参数为空且 `terminateExistingInstances=true`。最终记录：`launch-post-cutover.json`、`processes-post-cutover.json`、`crashes-post-cutover.json`。

## 已完成的资源验证

- 将已有 sidecar 的真实生成 prompt 回填到 `room-washi-v2` 资源清单，不生成或替换图片。
- 38 个 Godot 资源哈希与来源字段验证通过，Godot 检查 87 项通过。
- `mobile:prepare-game` 通过，RN 桥接、宠物生活及桌椅检查通过，iOS PCK 与 Android 资源导出成功。
- 16 个脚本、配置和场景、30 个素材及导出后的 7 个 JSON 与当前源一致。
- `check:assets` 仍因尚未纳入 Git 跟踪的资源失败；没有为了绕过检查而暂存文件。该 Git 跟踪限制与运行包缺资源是不同问题。

## 验收边界

本轮交付前的自动化及模拟器检查见 `bugfix-chat-home-20261102.md`。真机安装成功仅能证明打包、签名和设备安装链路，不代表真实定位、模型增量、生图质量或系统相册交互已经逐项验收。

本机 iPhone 镜像无法连接；QuickTime USB 预览也返回“这项操作无法完成”。没有绕过账户、锁屏或隐私权限。系统定位、相册权限、真实模型响应与图片质量应在手机中实际操作确认。本轮不通过合成 GPS 或关闭 TLS 将这些结果计为通过。

后台生活 worker 保持关闭；API 本身仍可能续办用户此前提交的聊天、图片或表情请求，因此发布前须检查这些队列。发布烟测不主动发送真实模型或生图请求。

## 证据

- 构建及设备原始记录：`.tools/bugfix-20261102/iphone/`。
- 包内容校验：`.tools/bugfix-20261102/iphone/artifact-verification.json`。
- 后端待发包：`/private/tmp/wanpet-backend-delivery-20261102-yprq2ek5/wanpet-backend-20261102.tar.gz`，SHA-256 `3485d96a70c416a286eecec5804a2cfa954aa82d292218cd06003b0452c15064`。
- 后端逐文件清单：同目录 `manifest.json`；110 个文件、16 个迁移。归档不含环境文件、凭据、用户媒体、`node_modules` 或移动端构建产物。
