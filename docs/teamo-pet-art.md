# 丸宠调用 TeamoRouter 生图

API 和生命 worker 从服务端环境读取 `TEAMOROUTER_BASE_URL=https://api.teamorouter.com/v1` 与 `TEAMOROUTER_API_KEY`。开发环境使用仓库根目录的私有 `.env`。更改配置后重启相关进程。正式队列另外读取 `PET_ART_UNIT_RESERVE_FEN` 和 `PET_ART_DAILY_BUDGET_FEN`，均以分计，按项目实际预算配置。

### 纯文字出生

以下示例假设两个环境变量已加载，成功时在当前目录写入 birth.png。

```sh
curl --fail-with-body --silent --show-error \
  "$TEAMOROUTER_BASE_URL/images/generations" \
  -H "Authorization: Bearer $TEAMOROUTER_API_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"model":"gpt-image-2.6-flare","prompt":"一只白尾尖的幼猫，完整身体，透明背景","size":"1024x1024","output_format":"png","background":"transparent"}' \
  -o result.json &&
python3 -c "import json,base64,pathlib; pathlib.Path('birth.png').write_bytes(base64.b64decode(json.load(open('result.json'))['data'][0]['b64_json']))"
```

### 用参考图生成动作

用相同认证向 `POST /images/edits` 提交 multipart 表单。单张参考图放在 `image` 字段。项目的多图请求使用重复的 `image[]` 字段。服务端显式指定 Flare 型号，动作板尺寸为 1536 × 768，分四列两行。收到透明 PNG 后检查角色边界、透明度和帧间变化，合格后编码循环 GIF，并给 Godot 提供逐帧 PNG。

```sh
curl --fail-with-body --silent --show-error \
  "$TEAMOROUTER_BASE_URL/images/edits" \
  -H "Authorization: Bearer $TEAMOROUTER_API_KEY" \
  -F model=gpt-image-2.6-flare -F image=@birth.png \
  -F 'prompt=保持这只猫的外貌，生成四列两行透明动作板，上行眨眼，下行进食。' \
  -F size=1536x768 -F background=transparent -F output_format=png \
  -o motion-result.json
```

同样从 `data[0].b64_json` 解码动作板。请求超时或收到无法确认交付的响应时，worker 进入待对账流程。按供应商账单确认费用后再决定是否重试。[供应商接口文档](https://teamorouter.com/docs/gpt-image-2.6-flare-api) · [预算与对账](pet-life-runtime.md)

### 实网验收记录

2026-11-26 使用项目私有环境变量完成三次真实请求。纯文字生成约 22 秒返回透明 PNG。第一次以单张肖像请求动作板时，模型把四列角色聚在画布中央，游戏的分格校验拒绝了该版本。适配器现先把肖像排列在八个固定格位，再让模型逐格编辑。第二次编辑约 26 秒完成，实际得到四帧待机、四帧进食及一个 80,509 字节的透明待机 GIF。此验收覆盖纯文字生成与单参考图编辑。多参考图月变质量和实际结算金额仍待单独验证。

### 月变与动作复验

现实动物样片采用蓝耳白尾尖幼猫。将初生肖像和上月肖像一起以 `image[]` 提交，实测多图编辑成功。起初青年形态与幼年过于接近，现按目标月龄明确要求改变身形和姿态。第三个月样片能看到四肢伸长、侧身迈步，耳色、胸口白毛和白尾尖仍然可辨。猫的前三个月

原创精灵样片通过真实数据库的出生任务生成。第一次动作板未通过质量检查，使用原任务重试后完成首次发布。第二个月保留额头金色星斑与叶翅，体态从蜷缩变得更舒展。精灵前两个月

两个角色都产出了四帧透明待机和跳跃 GIF。深浅底检查图每行取第一帧及第三帧，依次展示猫待机、猫跳跃、精灵待机、精灵跳跃。测试中也出现过将棋盘背景烧进 RGB 的无 alpha 动作板，游戏会将其拒绝。深浅底对照

按本机配置，UTC 每日预算为 3000 分，每次先预留 100 分。供应商按美元出账。通过实际返回的 `x-request-id` 查询出生设定图、月变图、跳跃动作板各一笔，三笔均返回 USD 0.02000000。该金额只代表所查样本。服务端日志的 `pet_art_provider_receipt` 同时记录本地请求 ID 与供应商请求 ID，便于逐笔核对。源码不含密钥。[供应商账单说明](https://teamorouter.com/docs/open-api)

动作板编辑还会附上与参考图等大的 PNG 掩码，保留格间透明通道。如果模型把完整四列均匀地画在较窄的区域，拆帧器可用全高透明间隔恢复四列。缺列、碰到画布边缘和 RGB 棋盘底仍需重新绘制。本轮隔离库实测，三种出生输入的首张设定图均成功返回，分别用时约 25、30、30 秒；后续动作板耗时约 22–82 秒，质量失败和重试会延长实际等待。

隔离数据库最终发布了三份不同的首月 GIF。文字、图片、图文三条任务在此次调试中分别经过 2、5、2 次处理才就绪；重试沿用已付费的首张肖像。该轮测试时间窗内，供应商按密钥汇总返回 21 次调用、0.42 美元，其中包括动作和月变试验。三条任务的样本量不足以推算正式首次通过率。
