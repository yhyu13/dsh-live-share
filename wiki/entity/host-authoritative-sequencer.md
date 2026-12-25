---
type: entity
category: architecture
aliases:
  - 单写者定序
  - Single-Writer Sequencer
  - Host Single Source of Truth
  - 单源权威写者
status: solid
created: 2026-12-25
updated: 2026-12-25
---

# 宿主单一权威定序器 (Host-Authoritative Sequencer)

### 定义 (Definition)
指在跨设备 AI 会话协作中，仅由承载本地代码仓与工具执行环境的宿主机（Host）作为唯一写入权威，负责对双端输入进行准入仲裁、全局单调序号 `seq` 分配、持久化落盘并向下游访客（Guest）投射只读视图的集中式定序架构。

### 核心机制与特征 (Mechanisms & Properties)
- **意图与落盘分离**：Guest 绝不直接写本地或远端会话日志，只提交携带幂等键 `clientMsgId` 的发言或附件意图；Host 串行仲裁后分配唯一 `SessionSeq` 并广播至双端。
- **天然适配不可逆副作用**：大模型推理强上下文序依赖，且文件写入、Shell 执行与 Git 操作不满足数学交换律，单写者模式确保工具副作用只在 Host 执行一次并可精确对账。
- **与 DSH 调度原语映射**：在 `dsh-agent` 上，FIFO 排队对应 `followup()`，抢占转向对应 `steer()` / `cancel(cause, { keepInbox })`（映射待拍板闸门 `G5`）。

### 边界与典型误区 (Boundaries & Common Fallacies)
- **典型混淆**：不要将此架构与面向纯文本缓冲区的 CRDT 协同（如 Zed 编辑器）混为一谈；CRDT 依赖操作可交换的并半格前提，一旦引入外部副作用工具即彻底失效。
- **适用边界**：强依赖 Host 在线存活与主机算力；若 Host 关机或进程崩溃，协作会话立即进入只读/断链态，不提供 Guest 离线可写能力。

### 关联实体 (Related Entities)
- 底层数据底座: [[entity/append-only-event-sourced-session]]
- 断线与重传保障: [[entity/idempotent-cursor-gap-replay]]
- 对端隔离约束: [[entity/zero-plugin-guest-isolation]]
