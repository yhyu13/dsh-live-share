# dsh-live-share

`dsh-live-share` 是一个独立的 DeepSeek Harness（DSH）插件，用于将本机（Host）workspace 下的 DSH 会话实时共享给另一台设备（Guest），让另一台设备的用户无需携带其本地插件，即可通过极简对话框直接加入会话（并围绕多模态与文件输入诉求进行受控设计）。

## 当前阶段

本项目已完成 *用户决策拍板（`G0–G8` 全部 `SIGNED_OFF`，`2026-12-26`）与 PRD v1 冻结*，准备进入前置真机探针与 Spec / Plan 技术设计阶段：

- 冻结产品需求见 [PRD.md](./PRD.md)，签字决策见 [USER_DECISIONS.md](./USER_DECISIONS.md)。
- 在完成 Spec / Plan 规划前，暂未脚手架插件业务源码（`src/`、`package.json`、`cordis.patch.yml` 将在架构规格确认后创建）。

## 与 AgentOS（`dsh-agentos`）的关系

`dsh-live-share` 与 `dsh-agentos` 是*职责正交的同级兄弟插件*，而非 AgentOS 内核的子模块：

- `dsh-agentos` 聚焦单一 CEO 视角的多智能体组织编排（`L1–L4` 组织投入层级、Project WS DAG、归档与 RSI、监控台与长期记忆 Avatar）。
- `dsh-live-share` 聚焦跨设备会话实时共享、Guest 零插件隔离对话框与远程输入安全边界。
- 两者解耦部署、按需组合：Host 可以单独运行 `dsh-live-share`，也可以同时运行 `dsh-agentos` 与 `dsh-live-share`，从而把安全爆破半径与状态复杂度严格隔离。

## 仓库文档索引

| 文件 | 角色与用途 | 状态 |
|---|---|---|
| [PRD.md](./PRD.md) | 冻结版 `v1` 产品需求文档（双模式架构、`FR-01`–`FR-10`、安全红线、非目标与两机量化验收 `AC-01`–`AC-09`） | `FROZEN_V1`（2026-12-26 冻结） |
| [VISION.md](./VISION.md) | 保留用户原始愿景、阐明独立归属边界、架构不变量、已核实与未核实平台证据、非目标及演进视角 | 已对齐（`G0–G8` 已签字） |
| [USER_DECISIONS.md](./USER_DECISIONS.md) | 面向用户的决策收口清单（`G0–G8`），记录最终签字结论、权衡反例与被否决选项备案 | `SIGNED_OFF`（2026-12-26） |
| [wiki/README.md](./wiki/README.md) | 按 `YuHang-OpenLLMWiki` 模板构建的领域专家知识库（`raw/documents/` 原始专家档案、`entity/`、`synthesis/`、`conclusion/` 与 `wiki-lint`） | 已通过 `wiki-lint` 校验 |
| [skills/dsh-live-share-expert/SKILL.md](./skills/dsh-live-share-expert/SKILL.md) | 基于 `expert-thinking-distiller` 从知识库萃取的本仓专属专家技能与[专家术语表](./skills/dsh-live-share-expert/references/glossary.md) | 结构就绪（`check.py` 通过；能力增益未测） |
| [docs/explainer/dsh-live-share-explainer-and-decisions.html](./docs/explainer/dsh-live-share-explainer-and-decisions.html) | 单文件离线白话图解、4 个两机翻车模拟、提示词组装器与 `G0–G8` 互动拍板页（配套 [prompt-pro-brief.md](./docs/explainer/prompt-pro-brief.md) 与 [critical-prompt.md](./docs/explainer/critical-prompt.md)） | 已通过 Playwright 交互与负例验收 |

## 下一步

1. 基于冻结版 [PRD.md](./PRD.md) 执行两台真机与本地 DSH Client UI 扩展点的前置只读探针。
2. 产出 `Spec / Plan` 技术规格（双模式协议握手、TOFU TLS/Tailscale 通道、Guest 独立对话面板与隔离落盘器设计）。
3. 搭好插件源码脚手架，并在两台真实电脑上按 `AC-01`–`AC-09` 完成端到端量化与安全负向验收。
