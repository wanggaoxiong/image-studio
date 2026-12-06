# GPT Image 2.5 文档核验与实现映射

核验日期：2026-09-16。来源为实际读取的官方 OpenAI 文档，不依赖模型名称猜测参数。

## 官方来源

- [GPT Image 2.5 Flare](https://developers.openai.com/api/docs/models/gpt-image-2.5-flare)
- [GPT Image 2.5 Sunburst](https://developers.openai.com/api/docs/models/gpt-image-2.5-sunburst)
- [Image generation — Customize Image Output](https://developers.openai.com/api/docs/guides/image-generation#customize-image-output)
- 同页 Earlier GPT Image models 章节用于保留 GPT Image 2 兼容行为。

两款模型页面列出的当前快照均为 `2026-09-08`。支持别名及该形式的日期快照 ID；Azure 自定义部署名用独立的 capabilityModel 映射能力，实际请求仍保留部署名。

## 已确认能力

| 能力 | Flare | Sunburst |
| --- | --- | --- |
| 定位 | 更侧重快速、高质量日常创作 | 更侧重复杂生成和编辑精度 |
| 输入 / 输出 | 文本和图片 / 图片 | 文本和图片 / 图片 |
| 生成、编辑、局部修复 | 支持 | 支持 |
| 质量 | auto / low / medium / high / xhigh / max | 相同 |
| 默认质量 | auto | auto |
| 透明背景 | transparent + PNG 或 WebP | 相同 |
| 尺寸 | auto、推荐尺寸或合法 WIDTHxHEIGHT | 相同 |

自定义尺寸全部约束须同时满足：

1. 宽、高都是正数且为 16 的倍数。
2. 任意单边不超过 3840 px。
3. 宽高比在 1:3～3:1 之间。
4. 总像素至少 655,360、至多 8,294,400。
5. 文档将超过 2560×1440 的分辨率标记为实验性；本 UI 以总像素量显示提醒。

3840×2160 和 2160×3840 合法；3840×3840、4096×2048、256×256 不合法。

**注意：上述边长和总像素上限也出现在当前官方 GPT Image 2 文档中。** 因而本轮扩大的是旧应用提供的预设选择、补全限制校验，并接入 2.5 的透明背景和新增质量档位，不声称 2.5 相比 GPT Image 2 增加了文档未说明的分辨率上限。

## 实现边界

- 共用 `web/shared/model-capabilities.mjs`；服务端不信任前端传入的任意尺寸、质量或背景。
- 固定 PNG 输出以维持 Alpha 和现有历史/下载流程；本轮不增加 JPEG/WebP 转码 UI。
- 只对现有 GPT Image 1.5 分支发送原项目使用的 input_fidelity；2/2.5 不额外发送该参数。
- GPT Image 2 原有 Azure preview fallback 仅限该能力类型，不将 2.5 强行路由到旧 preview 端点。
- 新版默认展示 Flare，但不修改/迁移旧版连接；新连接必须由用户填写自己的部署配置。
- 没有测量真实模型速度、质量、成本或 Azure 区域可用性；自动化测试仅核对参数与应用行为。
