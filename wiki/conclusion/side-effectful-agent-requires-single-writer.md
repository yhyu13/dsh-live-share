---
type: conclusion
claim: "有副作用的智能体协作必须采用宿主单写者定序而非 CRDT"
status: solid
confidence: fact
evidence_sources:
  - "[[raw/documents/02-realtime-authority-transport-and-backpressure.md#L13-L21]]"
  - "[[raw/documents/01-dsh-host-session-and-remote-architecture.md#L21-L27]]"
related_entities:
  - "[[entity/host-authoritative-sequencer]]"
  - "[[entity/append-only-event-sourced-session]]"
  - "[[entity/idempotent-cursor-gap-replay]]"
falsification_condition: "当智能体会话完全不包含不可逆外部工具副作用且所有模型推理与状态变更均满足交换律并半格代数性质时，该结论失效"
strongest_dissent: "在离线优先或纯文本草稿共创场景中，CRDT 能赋予 Guest 零延迟本地编辑与断网离线续写能力，单写者架构反而造成 Host 单点故障与弱网写延迟"
updated: 2026-12-25
---

# 有副作用的智能体协作必须采用宿主单写者定序而非 CRDT

### 核心主张声明 (Claim Statement)
在驱动本地文件系统、Shell 与外部工具的 DSH 跨设备会话协作中，必须采用 Host 单一权威写者定序并向 Guest 投射事件流，绝不能在双端会话日志间套用 CRDT 或双向异步合并。

### 论证链条 (Chain of Reasoning)
1. **经验现象 (Observation)**：Visual Studio Live Share 在需承载真实编译器与终端的协作开发中选择了 Host 权威架构；本地 `dsh-sync-kit` 在尝试双端文件级同步 DSH 会话日志时，也因进程内序号与磁盘写句柄冲突被迫通过 `hooks.isSessionLive` 禁用打开中会话的远端写入（见 [[raw/documents/02-realtime-authority-transport-and-backpressure.md#L13-L21]]）。
2. **机制演绎 (Deduction)**：CRDT 收敛以操作满足交换律与并半格为前提，而 LLM 上下文推理高度序敏感，且工具调用产生不可逆操作系统副作用；[[entity/append-only-event-sourced-session]] 要求单一单调 `SessionSeq` 与未闭合工具步骤的 `TOOL_OUTCOME_UNKNOWN` 修复语义（见 [[raw/documents/01-dsh-host-session-and-remote-architecture.md#L21-L27]]），只有 [[entity/host-authoritative-sequencer]] 能在副作用发生前完成唯一裁决。
3. **备选解释排除 (Alternative Rejection)**：即便引入逻辑时钟（Lamport/Vector Clocks）为双端聊天记录排序，也无法撤回已在磁盘执行的第二次重复修改或调和两条已触发不同工具链的并行推理分支。

### 证伪条件与失效边界 (Falsification Boundary)
若未来协作对象退化为纯只读笔记编辑或完全沙箱化的确定性纯函数对话（零外部副作用、可任意重放分支合并），则去中心化 CRDT 重新成立，本推论超出适用域。

### 铁人反方论据 (Steel-man Counter-Argument)
反方最强观点指出：CRDT 与本地优先（Local-First）架构允许 Guest 在短暂断网时继续本地撰写与编辑提示词，且不因 Host 瞬时卡顿阻塞输入体验。不过这一诉求可通过“Guest 本地草稿箱 + 联网后带 `clientMsgId` 提交至 Host 定序”满足，无需让 Guest 篡夺会话日志写入权。

### 采纳代价与代偿 (Cost & Trade-offs)
必须接受 Host 为可用性单点（Host 离线即无法继续会话），且 Guest 发言确认需要一次到 Host 的网络往返延迟（RTT），并在实现层补齐 [[entity/idempotent-cursor-gap-replay]] 处理重试与断连。
