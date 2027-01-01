# dsh-live-share

`dsh-live-share` 是一个独立的 DeepSeek Harness（DSH）双模式插件（`Host` + 隔离 `Client`），用于将主力电脑（Host）当前 workspace 下的全部历史与新建 DSH 会话实时共享给另一台安装了本插件的设备（Guest）；Guest 在纯净的远端对话框中直接发文字、粘贴截图与上传文件，*零触发 Guest 本机 Agent 与其他任何本地插件*，且所有多模态输入与产出统一持久化落盘于 Host 机器。

## 当前阶段

`v1.0.0` 本地实现、三模型异构评审与真实 DSH CLI 联调完成（待物理双机现场复核）：

- *自动化与真机 CLI 实证*：零第三方运行时依赖（Node `>= 22` 纯 ESM），`node --test test/*.test.mjs` 全部 `38 / 38` 通过（`0` 失败）；`Claude Opus 5.5 (High)`、`Claude Sonnet 5.5 (High)`、`Gemini Hydrogen (XHigh)` 三席异构会审一致 `PASS`（统一阻断项 `B01`–`B11` 与真实 DSH 探针项 `P0-1..R3-P1-1` 全部清零）；真实本机 `dsh.cmd 0.3.0-rc.4 headless` 双跑联调零告警通过，跑通真实 LLM 回合 `RSI_R4_LIVE_AGENT_OK` 与重启同证书指纹无感自动续连。
- *诚实边界*：物理第二台电脑跨网卡/防火墙/Tailscale 现场实测（`T16b` / `AC-01`–`AC-09`）明确标为 `PHYSICAL_2PC_PENDING`，待两台真实电脑现场复核后签收。

## 快速启动与验证

```powershell
# 运行全套单元测试、Cordis 4 集成与双进程 E2E（38/38）
npm test

# 运行结构化总验收与故意失败负向自证
node scripts/verify-all.mjs --strict-deliverables
node scripts/verify-all.mjs --negative

# PC-A (Host) 启动共享（请替换为具体局域网 IP 或已激活的 Tailscale 100.x IP，严禁 0.0.0.0）
node scripts/start-host.mjs --host 192.168.1.80 --workspace "." --port 8930 --control-port 8931 --seed-demo

# PC-B (Guest) 粘贴一次性配对串 dshls://v1/... 接入独立纯对话框
node scripts/start-guest.mjs --pair "dshls://v1/..." --port 8932 --device-name "PC-B-Guest"
```

## 与 AgentOS（`dsh-agentos`）的关系

`dsh-live-share` 与 `dsh-agentos` 是*职责正交的同级兄弟插件*，而非 AgentOS 内核的子模块：

- `dsh-agentos` 聚焦单一 CEO 视角的多智能体组织编排（`L1–L4` 组织投入层级、Project WS DAG、归档与 RSI、监控台与长期记忆 Avatar）。
- `dsh-live-share` 聚焦跨设备会话实时共享、Guest 零插件隔离对话框与远程输入安全边界。
- 两者解耦部署、按需组合：Host 可单独运行 `dsh-live-share`，也可同时运行 `dsh-agentos` 与 `dsh-live-share`，安全爆破半径与状态复杂度严格隔离。

## `v1.0.0` 交付物与仓库文档索引

| 文件 | 角色与用途 | 状态 |
|---|---|---|
| [deliverables/v1.0.0/workbench.html](./deliverables/v1.0.0/workbench.html) | 单文件零外链离线交互验收工作台（双轨完成度 KPI、进度图、DAG、架构边界、`3-Council` 面板与交付物入口） | `v1.0.0` 不可变交付 |
| [deliverables/v1.0.0/PRODUCT-MANUAL.md](./deliverables/v1.0.0/PRODUCT-MANUAL.md) | 面向用户的两台电脑零废话上手手册（LAN / Tailscale 配对、贴图传文件、安全红线、一键急停与 FAQ） | `v1.0.0` 不可变交付 |
| [deliverables/v1.0.0/TECHNICAL-MANUAL.md](./deliverables/v1.0.0/TECHNICAL-MANUAL.md) | 深度工程参考手册（双模式架构、Cordis 4 懒绑定、完整模块契约、Wire 协议、七道上传防线与验收命令） | `v1.0.0` 不可变交付 |
| [deliverables/v1.0.0/HANDOFF.md](./deliverables/v1.0.0/HANDOFF.md) | 项目交接文档（北极星裁决、Before/After 双轨进度、全仓可点击路径与物理双机现场实测清单） | `v1.0.0` 不可变交付 |
| [deliverables/v1.0.0/COUNCIL-REVIEW.md](./deliverables/v1.0.0/COUNCIL-REVIEW.md) | 三模型异构对抗会审账本（Round 1 -> Round 2 3/3 `PASS`、`B01`–`B11` + `P0-1..R3-P1-1` 收敛与 `v1.1` 积压） | `UNANIMOUS PASS` |
| [specs/001-dsh-live-share-v1/spec.md](./specs/001-dsh-live-share-v1/spec.md) | SpecKit 详细技术规格说明书（配套 [plan.md](./specs/001-dsh-live-share-v1/plan.md) 与 [tasks.md](./specs/001-dsh-live-share-v1/tasks.md)） | 已对齐终版源码 |
| [PRD.md](./PRD.md) | 冻结版 `v1` 产品需求文档（双模式架构、`FR-01`–`FR-10`、安全红线、非目标与两机量化验收 `AC-01`–`AC-09`） | `FROZEN_V1`（2026-12-26） |
| [VISION.md](./VISION.md) | 保留用户原始愿景、阐明独立归属边界、架构不变量、已核实与未核实平台证据、非目标及演进视角 | 已对齐（`G0–G8` 签字） |
| [USER_DECISIONS.md](./USER_DECISIONS.md) | 面向用户的决策收口清单（`G0–G8`），记录最终签字结论、权衡反例与被否决选项备案 | `SIGNED_OFF`（2026-12-26） |
| [wiki/README.md](./wiki/README.md) | 领域专家知识库（`raw/documents/`、`entity/`、`synthesis/`、`conclusion/` 与 `wiki-lint`） | `wiki-lint` `0/0` 通过 |
| [skills/dsh-live-share-expert/SKILL.md](./skills/dsh-live-share-expert/SKILL.md) | 本仓专属专家技能与[专家术语表](./skills/dsh-live-share-expert/references/glossary.md) | `check.py` 通过 |
| [docs/explainer/dsh-live-share-explainer-and-decisions.html](./docs/explainer/dsh-live-share-explainer-and-decisions.html) | 早期白话图解、两机翻车模拟与 `G0–G8` 互动拍板页 | 已归档保留 |

## 下一步（物理双机现场复核 `T16b`）

1. 在 PC-A（Host）与 PC-B（Guest）两台真实电脑上，按 [HANDOFF.md](./deliverables/v1.0.0/HANDOFF.md) 第 4 节逐条完成 `AC-01`–`AC-09` 跨机实测（LAN TOFU-TLS + 激活后的 Tailscale `100.64.0.0/10`）。
2. 将两机实测延迟采样、断网 10 秒补洞、跨机急停与源码目录零变更日志回填签收。
