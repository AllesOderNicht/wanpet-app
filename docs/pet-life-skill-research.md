# 丸宠一生玩法的 Skill 选型

2026-11-25 调研。建议组合已有的角色制作、动画处理、分支叙事和卡片协议 Skill。以下是基于上游说明、源码和项目现状的建议，样片效果与移动端交互仍待实测。

## 幼宠设定图与当月动作

- **OpenAI `hatch-pet`（Apache-2.0）**。适合作为丸宠内置生图 Skill 的主要参考。它先从文字或图片确定一张全身设定图，再为每个动作引用同一张图，有拆帧、背景残色检查和整行动画复核。丸宠可把初生图当成长期身份参照，把上一月形象及本月画像交给成长任务，再以当月定稿生成所有动作。上游固定的桌宠动作、图集规格和本机 Codex 安装流程属于桌面宿主，游戏后端需要接自己的生图队列。[Skill](https://github.com/openai/skills/blob/main/skills/.curated/hatch-pet/SKILL.md) · [检查脚本](https://github.com/openai/skills/blob/main/skills/.curated/hatch-pet/scripts/inspect_frames.py) · [许可证](https://github.com/openai/skills/blob/main/skills/.curated/hatch-pet/LICENSE.txt)
- **`kyh/vibedgames` 的 `animated-spritesheets`（MIT）**。它把一个动作画在同一张分镜板上，Node 脚本负责切帧、清理底色和对齐落点。保留平滑笔触的选项适合丸宠的手绘美术。建议借用动作分镜和对齐处理，透明帧供 Godot 播放，GIF 使用工程已有的 Sharp 编码逻辑，它已能回读检查帧数、循环和时长。[Skill](https://github.com/kyh/vibedgames/blob/main/plugins/vibedgames/skills/animated-spritesheets/SKILL.md) · [处理脚本](https://github.com/kyh/vibedgames/blob/main/plugins/vibedgames/skills/animated-spritesheets/scripts/process-sheet.mjs) · [许可证](https://github.com/kyh/vibedgames/blob/main/LICENSE) · [丸宠编码脚本](../scripts/pack-chat-pet-gifs.mjs)

**对接 GPT-Image-2.6。** 官方 Image API 支持以静态图作参考生成动态 GIF。官方给透明背景列出的输出格式是 PNG 和 WebP，直接输出 GIF 还涉及对应模型的 GIF 预览权限。首个样片宜用 2.6 生成透明 PNG 动作板，编码后将 GIF 分别叠在深浅两种家园底色上，检查边缘、落点和首尾循环。Anthropic 的 `slack-gif-creator` 在接收 PIL 图片时会先转成 RGB，这一步会丢失透明通道。[OpenAI 生图指南](https://developers.openai.com/api/docs/guides/image-generation) · [GIF 接口参数](https://developers.openai.com/api/reference/python/resources/images/methods/edit) · [Anthropic 编码器](https://github.com/anthropics/skills/blob/main/skills/slack-gif-creator/core/gif_builder.py)

## 事件、回应与记忆

- **`jwynia/agent-skills` 的 `game-facilitator`（Skill 标注 MIT）**。可以改编其中根据角色动机、眼前处境和玩家选择推演后果的写法。例如，怕雷的幼宠在搬家时会守着熟悉的毯子，主人可以用自己的话设法安抚它。上游面向桌游，有意升级冲突；丸宠的日常事件也允许平静收场。发起时机仍由 Jev 按已定的 20% 候选规则判定。[Skill 与授权标注](https://github.com/jwynia/agent-skills/blob/main/skills/creative/fiction/application/game-facilitator/SKILL.md) · [丸宠事件规则](adr/0008-generated-life-events.md)
- **`danjdewhurst/story-skills` 的 `interactive-fiction`（MIT）**。可复用分支连续性检查。比如主人选了“把旧毯子放进车里”，以后可以记得这次乘车，另一个选项“把毯子装箱”的结果不能进记忆。建议把这点落实为结算与记忆的验收用例，继续使用丸宠现有的重点记忆服务。上游章节、Twine 导出属于写作工具。[Skill](https://github.com/danjdewhurst/story-skills/blob/main/skills/interactive-fiction/SKILL.md) · [许可证](https://github.com/danjdewhurst/story-skills/blob/main/LICENSE) · [丸宠记忆服务](../apps/server/src/important-memory.ts)
- **AG-UI 官方 `ag-ui-a2ui-integration`（MIT）**。这是给开发者使用的接入指南。AG-UI 传递事件与回应，A2UI 描述卡片的组件和数据。上游包含固定结构和交互回传的验收方法。丸宠适合固定结构：服务端提供事件对象、当前状态、预计周期、影响、正文和回应入口，由 RN 组件渲染；同一张卡的进展更新到同一个界面对象。24 小时到期、离线结算和并行事件由丸宠后端维护。[Skill](https://github.com/ag-ui-protocol/ag-ui/blob/main/skills/ag-ui-a2ui-integration/SKILL.md) · [交互验证](https://github.com/ag-ui-protocol/ag-ui/blob/main/skills/ag-ui-a2ui-integration/references/verification.md) · [许可证](https://github.com/ag-ui-protocol/ag-ui/blob/main/LICENSE)

## 实现采用的上游版本

下列提交在 2026-11-26 从作者仓库核对。丸宠使用自己的服务端、中文领域规则和 RN 组件，将角色母版、同动作分镜、选项后果及固定组件目录的做法改编为项目内的实现。上游的可分发授权文本保存在 [upstream-notices](../skills/upstream-notices/)。

| 工作流 | 固定版本 |
| --- | --- |
| 初生与动作一致性 | [OpenAI hatch-pet](https://github.com/openai/skills/blob/49f948faa9258a0c61caceaf225e179651397431/skills/.curated/hatch-pet/SKILL.md) |
| 动作板与帧对齐 | [animated-spritesheets](https://github.com/kyh/vibedgames/blob/678b9a86694672ef0a2084eaae12e21b57283805/plugins/vibedgames/skills/animated-spritesheets/SKILL.md) |
| 事件创作与分支连续性 | [game-facilitator，作者在文件头标注 MIT](https://github.com/jwynia/agent-skills/blob/e02ec7e226a6e4f8419fd3b88a1d8e472d421b32/skills/creative/fiction/application/game-facilitator/SKILL.md) · [interactive-fiction](https://github.com/danjdewhurst/story-skills/blob/929d6a598de2d9ca9ae30bf85051b78a31d0a81b/skills/interactive-fiction/SKILL.md) |
| 卡片协议和用户交互 | [AG-UI 与 A2UI 接入](https://github.com/ag-ui-protocol/ag-ui/blob/ed94ca4a3240527d3ef20fd0f0cc63501f44e469/skills/ag-ui-a2ui-integration/SKILL.md) |
