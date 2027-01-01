---
type: entity
category: architecture
aliases:
  - dsh-session 事件日志
  - Append-Only Session Log
  - 会话表面投影
  - Session Surface Projection
status: solid
created: 2026-12-25
updated: 2026-12-25
---

# 追加写事件溯源会话 (Append-Only Event-Sourced Session)

### 定义 (Definition)
指 DSH 核心包 `@deepseek-ai/dsh-session` 采用的不可变追加日志与衍生视图模型：所有进入模型视野的对话事实均以单调递增序号 `SessionSeq` 追加落盘，活跃对话历史 `Message[]` 则是对底层事件流做增量缓存投影的纯函数结果。

### 核心机制与特征 (Mechanisms & Properties)
- **只追加不删改**：压缩与重写通过带闭区间 `{ op: 'replace', startSeq, endSeq }` 的表面事件遮蔽历史，保留完整审计轨；`system/message` 占据受保护表面节点 0，纯追加保持上游模型 KV Cache 前缀可复用。
- **单遍无损 JSON 校验**：`session.append()` 经 `snapshotJsonValue()` 单遍校验并深度冻结，拒收 `BigInt`、循环引用与异常 getter，失败追加不改变日志与投影。
- **精确坐标语义与分叉修复**：区分 `SessionSeq`、`SessionLogOffset` 与允许 `-1` 的 `SessionSeqCursor`；`ctx.sessions.fork` 复制前缀并为未闭合步骤补写 `TOOL_NOT_STARTED` 或 `TOOL_OUTCOME_UNKNOWN`。

### 边界与典型误区 (Boundaries & Common Fallacies)
- **典型混淆**：切勿将持久化事件流与无游标的瞬时流式分片（`agent/assistant-stream` / `assistant/live-chunk`）混为一谈；瞬时分片仅用于渲染打字机效果，不能写入持久序号。
- **适用边界**：同步读取方法 `eventAt()`、`snapshotEvents()` 与 `ownEvents()` 已被 DSH 弃用，新插件生产代码禁止调用，应通过 `session.seq` 与流式分页观察路径消费；且批量 `append(inputs)` 本身不保证崩溃原子落盘，需要强持久屏障时须显式 `ctx.sessions.flush(session)`。

### 关联实体 (Related Entities)
- 上层仲裁机制: [[entity/host-authoritative-sequencer]]
- 游标恢复模式: [[entity/idempotent-cursor-gap-replay]]
- 衍生泄露风险: [[entity/cross-session-attachment-blast-radius]]
