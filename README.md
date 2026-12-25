# dsh-live-share

`dsh-live-share` 是一个独立的 DeepSeek Harness（DSH）插件，用于将本机（Host）workspace 下的 DSH 会话实时共享给另一台设备（Guest），让另一台设备的用户无需携带其本地插件，即可通过极简对话框直接加入会话（并围绕多模态与文件输入诉求进行受控设计）。

## 当前阶段

本项目当前处于 *Pre-PRD 愿景对齐与用户决策收口（Vision & User Decision Grill）* 阶段：

- 尚未完成用户决策拍板前，本仓库只维护愿景文档与决策闸门文档，暂不脚手架插件业务代码（不包含 `src/`、`package.json`、`cordis.patch.yml`）。
- 待用户对所有未决项（`G0–G8`）给出明确拍板后，再冻结 PRD、进入 Spec/Plan 规划并启动双机真实环境实现与验收。

## 与 AgentOS（`dsh-agentos`）的关系

`dsh-live-share` 与 `dsh-agentos` 是*职责正交的同级兄弟插件*，而非 AgentOS 内核的子模块：

- `dsh-agentos` 聚焦单一 CEO 视角的多智能体组织编排（`L1–L4` 组织投入层级、Project WS DAG、归档与 RSI、监控台与长期记忆 Avatar）。
- `dsh-live-share` 聚焦跨设备会话实时共享、Guest 零插件隔离对话框与远程输入安全边界。
- 两者解耦部署、按需组合：Host 可以单独运行 `dsh-live-share`，也可以同时运行 `dsh-agentos` 与 `dsh-live-share`，从而把安全爆破半径与状态复杂度严格隔离。

## 仓库文档索引

| 文件 | 角色与用途 | 状态 |
|---|---|---|
| [VISION.md](./VISION.md) | 保留用户原始愿景、阐明独立归属边界、架构不变量、已核实与未核实平台证据、非目标及演进视角 | 文档对齐中（不含擅自拍板） |
| [USER_DECISIONS.md](./USER_DECISIONS.md) | 面向用户的决策收口清单（`G0–G8`），包含方案权衡、可证伪反例、历史草稿溯源及极速回复模板 | `PENDING_USER_SIGN_OFF`（待用户拍板） |
| [wiki/README.md](./wiki/README.md) | 按 `YuHang-OpenLLMWiki` 模板构建的领域专家知识库（`raw/documents/` 原始专家档案、`entity/`、`synthesis/`、`conclusion/` 与 `wiki-lint`） | 已通过 `wiki-lint` 校验 |
| [skills/dsh-live-share-expert/SKILL.md](./skills/dsh-live-share-expert/SKILL.md) | 基于 `expert-thinking-distiller` 从知识库萃取的本仓专属专家技能与[专家术语表](./skills/dsh-live-share-expert/references/glossary.md) | 结构就绪（`check.py` 通过；能力增益未测） |
| [docs/explainer/dsh-live-share-explainer-and-decisions.html](./docs/explainer/dsh-live-share-explainer-and-decisions.html) | 单文件离线白话图解、4 个两机翻车模拟、提示词组装器与 `G0–G8` 互动拍板页（配套 [prompt-pro-brief.md](./docs/explainer/prompt-pro-brief.md) 与 [critical-prompt.md](./docs/explainer/critical-prompt.md)） | 已通过 Playwright 交互与负例验收 |

## 下一步

1. 阅读 [VISION.md](./VISION.md) 确认愿景边界与核心架构不变量。
2. 在 [USER_DECISIONS.md](./USER_DECISIONS.md) 中拍板 `G0–G8`（可使用文首的一行回复模板）。
3. 拍板落地后进入 PRD 冻结、插件源码脚手架搭建与两台真实电脑的端到端验收。
