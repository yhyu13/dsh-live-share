---
type: entity
category: pattern
aliases:
  - Provenance 溯源标签
  - Capability-Based Security
  - CaMeL 权限分离
  - Dual-LLM 数据流隔离
status: solid
created: 2026-12-25
updated: 2026-12-25
---

# 来源污点标记与能力闸门 (Provenance Tainting & Capability Gate)

### 定义 (Definition)
指借鉴基于能力的安全（Hardy 1988）、Dual-LLM（Willison 2023）与 CaMeL（DeepMind 2025）的数据流隔离范式，在模型之外为每条输入与附件绑定不可伪造的来源元数据（`provenance`）并沿会话与子智能体显式传播污点状态，从而在 `agent/pre-step` 与工具派发前强制按分级能力表裁决执行的确定性防御模式。

### 核心机制与特征 (Mechanisms & Properties)
- **不可伪造的来源绑定**：Host 侧在事件落库前统一标注 `origin: host | guest`、`principal` 与 `tokenId`（利用 `dsh-api-session-controller` 的 `user-rpc` 机制），并严禁将 Guest 输入与 Host 本地插件上下文合并进同一条 `UserMessage`（避免触发 `dsh-agent` 单 `MessageSource` 坍缩限制）。
- **显式跨边界污点传播**：不依赖仅限进程内的 `AsyncLocalStorage`（`ctx.agents.withInitiator` 无法跨 Worker、持久队列或重启），而是在事件、收件箱与派生子智能体载荷中显式携带污点位；边界丢失归因时一律失效关闭（fail-closed）。
- **确定性工具分级裁决**：将工具划分为无副作用只读、工作区写入、Shell/进程执行与外部网络/MCP 外发等能力等级，按 `G3` 拍板策略在模型外部直接放行、阻断或路由至参数绑定人工审批。

### 边界与典型误区 (Boundaries & Common Fallacies)
- **典型混淆**：不要把“UI 气泡上画一个 `[Guest]` 徽章”当成已经实现了 Provenance 安全；若工具调度器没有在运行时读取并强制校验该来源标签，徽章仅是装饰。
- **适用边界**：会话级污点追踪在 Host 与 Guest 高频混聊时可能带来保守拦截（过度污点蔓延），需要提供明确的 Host 审阅清污机制或结合 `ctx.sessions.fork` 分支隔离加以平衡。

### 关联实体 (Related Entities)
- 核心防御目标: [[entity/confused-deputy-agent-escalation]]
- 审批升级出口: [[entity/action-bound-hitl-approval]]
- 文件输入联动: [[entity/quarantine-upload-inbox]]
