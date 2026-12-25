---
type: entity
category: problem
aliases:
  - 背压失控
  - Slow Consumer
  - WebSocket Outbox Overflow
  - 慢客户端积压
status: solid
created: 2026-12-25
updated: 2026-12-25
---

# 流式背压与慢消费者拖垮 (Stream Backpressure & Slow Consumer Hazard)

### 定义 (Definition)
指当 Host 侧大模型高速吐字或工具输出海量日志的速率持续超过 Guest 端网络接收与浏览器渲染速率，且协议层缺乏应用级流控或有界缓冲淘汰策略时，导致 Host 进程出站发送队列无限膨胀并最终引发宿主 OOM 崩溃或拖慢本地会话的稳定性失效问题。

### 核心机制与特征 (Mechanisms & Properties)
- **RFC 6455 无应用层流控空白**：WebSocket 仅依赖底层 TCP 窗口做粗粒度流控，不提供帧级信用额度；当 Guest 笔记本合盖休眠、浏览器切后台节流或 Wi-Fi 丢包时，服务端盲目调用 `ws.send()` 会在 Node.js 堆中堆积巨量未发帧。
- **压缩与反代造成的假排空错觉**：启用 `permessage-deflate` 或经由缓冲反向代理时，本地写回调完成仅证明数据进入本地压缩或代理缓冲，并不代表真实 Guest 已收到，可能掩盖已失联的慢客户端。
- **分级治理闸门**：生产级防御须组合按 Guest 独立计账的有界出站水位线（参照 Gateway `streamOutboxBytes = 1 MiB` / `streamInboxBytes = 256 KiB`）、软阈值下瞬时流式帧合并/丢弃、硬阈值下主动驱逐慢连接，以及心跳超时强杀。

### 边界与典型误区 (Boundaries & Common Fallacies)
- **典型混淆**：不要以为“WebSocket 走 TCP 就自带可靠背压”——TCP 背压若反向传导到全局共享总线，要么让 Host 内存暴涨，要么反过来把 Host 本机 UI 与其他正常会话一起卡死。
- **适用边界**：主动驱逐慢消费者之所以安全可行，严格以 [[entity/idempotent-cursor-gap-replay]] 就绪为前提，确保被驱逐的 Guest 重连后可凭 `last-seq` 补洞无损恢复。

### 关联实体 (Related Entities)
- 无损恢复搭档: [[entity/idempotent-cursor-gap-replay]]
- 传输环境制约: [[entity/concrete-interface-and-secure-context]]
- 强杀回收协同: [[entity/ephemeral-pairing-and-revocation]]
