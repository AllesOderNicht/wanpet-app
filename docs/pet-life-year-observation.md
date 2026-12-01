# 丸宠年度实景观测

一次运行覆盖一个全新账号和它的唯一宠物。八小时以宠物首次发布后开始，出生绘图耗时单独保留。实际应用是 React Native 与嵌入的 Godot，连接本机 NestJS、独立 PostgreSQL 和真实的 Jev、文本及 TeamoRouter 绘图接口。游戏时钟、天气和外部世界输入可控，供应商请求、业务结果和素材处理走现有实现。

## 时间、天气和世界

- 游戏时钟从服务端确认的出生时间推进。相邻操作批次相差十二个游戏小时，时限由单调时钟计算。以 365 天为例，730 个间隔，每个约 39.45 秒，末次钳制到应用定义的周年。
- 有限生命逐个锚定小时结算健康、饱腹、进食等规则，成长仍以出生时区的月历边界为准。为使真实网络请求能返回，脚本每十二个游戏小时最多派发一次自主决定。正在运行的任务留在原通道，记录延迟与结果。
- 从上海 Open-Meteo 历史档案中验证连续逐小时天气、气温和当地日出日落，用整日时间偏移对齐回放。未被业务请求的历史小时仍在输入档案。用同样的偏移回放 USGS 历史目录，仍通过项目的资讯校验、关联过滤和有效期。源时间与游戏时间都可追溯。 [Open-Meteo 历史天气](https://open-meteo.com/en/docs/historical-weather-api) · [USGS 地震目录](https://earthquake.usgs.gov/fdsnws/event/1/)
- 登记、出生、照护、对话、事件响应和旅行用公开业务 HTTP 执行。脚本安排定期觅食、按需照护和间隔聊天；面对实际出现的公开事件卡，轮换点选、文字回应与等待自治。旅行依照实际背包、宠物状态和可领取状态。原生 App 单独登录同一观察账号，留存家园和阶段截图。

## 运行准备

使用 macOS、Node 24、本机 PostgreSQL Unix socket 和已配置的真实供应商开发凭据。依赖、Prisma Client、Xcode、Pods、iOS 模拟器及 Godot 4.5.1 的移动资源准备见 [开发说明](../apps/mobile/README.md)。真实凭据由本地 `.env` 提供。

在 `.tools/life-year` 放置 `shanghai-weather.json` 和 `usgs-world.json`，包含以下输入字段。归档选定后无需为每次运行重新请求外部数据源。

| 文件 | 源请求参数和字段 |
| --- | --- |
| 上海天气 | 坐标 31.2、121.5，时区 Asia/Shanghai，`timeformat=unixtime`，`hourly=temperature_2m,weather_code`，`daily=sunrise,sunset`。准备至少 367 个连续本地日期供出生及 365 或 366 天寿命使用。 |
| 世界新闻 | USGS FDSN `format=geojson`，`minmagnitude=6`，`orderby=time-asc`。覆盖同一历史区间及可用的前置七天。 |

本轮档案范围为 2025-11-25 至 2026-11-26（上海当地天气日期）。地震目录包含 145 条原始条目。实际入库数和业务匹配数以本轮证据为准。

```sh
bash scripts/life-year/run.sh
```

启动器创建新的 `wanpet_test_year_*` 数据库并应用迁移。脚本要求库名、运行目录标识、Unix socket 和空库全部相符，后端只对本机回环监听。运行完成后保留隔离库以供读取和对账。每次运行使用自己的目录和独立账户。

## 观察与核对

```sh
run_dir="$(cat .tools/life-year/current-dir)"
node scripts/life-year/audit.cjs "$run_dir"
node scripts/life-year/audit.cjs "$run_dir" --require-complete
node scripts/life-year/export-lives.cjs "$run_dir/pet-lives.json" "$run_dir"
```

| 产物 | 实际含义 |
| --- | --- |
| `progress.json` | 约每五秒原子更新，记录状态、双时钟、月龄、供应商计数和时间线长度。 |
| `timeline.jsonl` | 追加记录天气和世界输入、玩家操作、业务实体差异、实际请求和回执。每条有现实时间、游戏时间和序号。 |
| `pet-life.json` | 全年结束或明确失败后的单宠归档，含动作、表情、聊天、事件、记忆、性格、体征、成长、美术、旅行、费用、时间线和可用的纪念记录。 |
| `pet-lives.json` | 将已结束的测试宠物归并在同一个 `pets` 数组，包含每只宠物的完整时间线、费用分项及素材路径。 |
| `art` | 服务端实际发布的月度 PNG 和 GIF，时间线包含文件大小与 SHA-256。 |
| `screenshots.jsonl` 与 `screenshots` | 真实 iOS App 接入后，每五分钟和月份变化时截取画面。索引记录截图时的最新后端时间和月份。 |
| `client-incidents.jsonl` | 原生采集发生中断时，记录起止时间、实测连接和复原截图。原生暂停不等于后端时钟暂停。 |
| `costs.json` | TeamoRouter 逐笔供应商账单、实际币种总计和未核销项目。TokenHub 逐次实际用量、公开费率估算和缺失用量列表。 |

计费按三条调用通道累计封顶，Jev 为 1,050 次，文本为 450 次，绘图为 48 次。TeamoRouter 的确认金额通过供应商账单请求 ID 查询。TokenHub 的相应用量由响应收集，导出的估算和控制台实际明细需分别核对。 [TeamoRouter 账单接口](https://teamorouter.com/docs/open-api) · [TokenHub API 文档](https://tokenhub.com/docs) · [TokenHub 模型费率](https://tokenhub.com/models)

用专用 bundle ID 构建 iOS App，设置 `WANPET_API_BASE_URL` 为本次端口。运行现有 `WanpetUITests` target 中的 `WanpetLiveYearObservation/testOpenLivePet`，以环境变量 `TEST_RUNNER_WANPET_YEAR_LOGIN_FILE` 传入运行目录中权限受限的合成登录记录路径。登录后重新启动该 bundle，让界面保留前台，再运行：

```sh
bash scripts/life-year/native-watch.sh "$run_dir" <simulator-udid>
```

若本机代理将模拟器的回环请求转发到代理服务，专用 iOS Debug 模拟器包可使用下面的启动参数。此参数只接受回环 API 配置。该观测 App 的原生 API 和 React Native 网络会话使用直连配置。可通过 `lsof` 检查 App 到 API 和代理端口的连接数。

```sh
xcrun simctl launch <simulator-udid> com.wanpetmobile.yearobservation --wanpet-bundled-js --wanpet-direct-loopback
```

年度验收以完整归档及实际证据为准。需核对真实经过八小时、周年生命结算、十二个月龄和图像、动作表情聊天事件、世界输入、供应商凭据以及原生截图。原生截图从实际客户端接入时起计，之前的启动和出生由 HTTP、数据库及付费回执记录。

核对截图是否实际显示游戏界面，保存截图成功本身只能证明模拟器输出了画面。App 退出时，将退出与复原时间写入 `client-incidents.jsonl`。核对终局截图是否显示「纪念册」和告别日期。App 的家园轮询可能晚于运行结束，若原观测缺少纪念册画面，等原观测服务退出后用归档服务重新打开同一只宠物：

```sh
node scripts/life-year/serve-archive.cjs "$run_dir"
```

归档服务核对原隔离数据库中的告别记录，并以归档最后的游戏时刻启动。它只接受读取和既有账号登录，三分钟后自动退出。通过同一原生 App 重新打开，可以复核纪念册、原始成长月份和已保存的图像。在截图索引将这张画面标记为 `terminal_archive_verification`，审计会分别记录原场次截图和归档纪念册的复核画面。
