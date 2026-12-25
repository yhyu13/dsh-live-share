---
type: entity
category: pattern
aliases:
  - clientMsgId 幂等
  - last-seq 增量补齐
  - Tail-Page Gap Repair
  - 断点续传事件流
status: solid
created: 2026-12-25
updated: 2026-12-25
---

# 幂等键与单调游标缺口回放 (Idempotent Key & Monotonic Cursor Gap Replay)

### 定义 (Definition)
指在不可靠跨机网络下同时保证“上行零重复执行”与“下行零丢失乱序”的双轨恢复模式：上行由客户端为每次发言生成唯一幂等键 `clientMsgId`，下行由客户端维护连续持久游标 `last-seq` 并在断线重连时按“先订阅缓冲、后尾页补洞”协议精确追赶。

### 核心机制与特征 (Mechanisms & Properties)
- **穿透异步链路的二次去重**：Host 在受理入口与异步附件准备完成后执行两次 `clientMsgId` / `requestId` 查重，即使消息已被消费出队，重试请求也仅返回原始受理回执与 `rpcId`，阻断并发双发竞态。
- **先跟随再拉页无漏缝**：重连先建立实时事件订阅并将新帧暂存缓冲，再按 `seq > lastDurableSeq` 拉取尾页补齐断网缺口，最后按单调序号去重拼接并断言 `event.seq === expectedSeq`。
- **持久事件与瞬时块分离交接**：断网期间若活跃流式输出已落盘为完整 `assistant/message`，补洞页直接取代残缺瞬时块；若仍在吐字，则以 `startedAfterSeq` 和局部到达序数抑制旧缓冲帧后再衔接实时块。

### 边界与典型误区 (Boundaries & Common Fallacies)
- **典型混淆**：不要把“先拉历史快照、再开启实时订阅”误认为等价实现；该顺序在快照与订阅之间存在不可消除的事件蒸发时间窗。
- **适用边界**：客户端必须严格区分“已确认最大事件序号 `lastDurableSeq`（空会话 `-1`）”与“下一请求偏移量 `fromOffset`”，且协议握手必须携带 `protocolVersion` 防止版本错配静默解析失败。

### 关联实体 (Related Entities)
- 定序前提: [[entity/host-authoritative-sequencer]]
- 日志底座: [[entity/append-only-event-sourced-session]]
- 背压协同: [[entity/stream-backpressure-and-slow-consumer]]
