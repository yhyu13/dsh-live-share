---
type: synthesis
topic: "实时同步权威、流式背压与局域网安全传输权衡"
entities:
  - "[[entity/host-authoritative-sequencer]]"
  - "[[entity/idempotent-cursor-gap-replay]]"
  - "[[entity/stream-backpressure-and-slow-consumer]]"
  - "[[entity/concrete-interface-and-secure-context]]"
  - "[[entity/ephemeral-pairing-and-revocation]]"
status: solid
updated: 2026-12-25
---

# 实时同步权威、流式背压与局域网安全传输权衡

### 核心张力与权衡 (Core Tension & Trade-offs)
两台真实电脑之间的实时协作传输层面临三重工程博弈：
- **零配置直连体验 vs 浏览器安全上下文与加密底线**：局域网明文 `http://192.168.x.x` 开箱最省事，却直接撞上 [[entity/concrete-interface-and-secure-context]]，导致 Web Crypto、剪贴板 API 与 `wss://` 全面瘫痪（映射 `G1` 与 `G7`）；
- **毫秒级流式吐字流畅度 vs 宿主进程零 OOM 稳定性**：大模型高频输出与弱网休眠 Guest 相遇时，无界推送会触发 [[entity/stream-backpressure-and-slow-consumer]]，把正常工作的 Host DSH 一起拖死；
- **并发操作即时性 vs 不可逆副作用一致性**：在 [[entity/host-authoritative-sequencer]] 下，FIFO 排队保住工具状态完整却牺牲即时抢占，允许随意打断又会留下 `TOOL_OUTCOME_UNKNOWN` 残局（映射 `G5`）。

### 交互动力学分析 (Interaction Dynamics)
五者之间形成闭环耦合：首先，[[entity/host-authoritative-sequencer]] 赋予每条落盘事件唯一单调 `seq`，使 [[entity/idempotent-cursor-gap-replay]] 得以用 `clientMsgId` 消除网络重传重复、用 `last-seq` 消除断网丢帧；其次，正是因为有了无损的 [[entity/idempotent-cursor-gap-replay]] 兜底，Host 在检测到 [[entity/stream-backpressure-and-slow-consumer]] 突破硬水位线（如出站缓冲超 `1 MiB` 或心跳失联）时，才敢果断丢弃瞬时流式帧甚至强制驱逐慢连接，待对端恢复后再按尾页追平；再次，传输加密与安全上下文（[[entity/concrete-interface-and-secure-context]]）直接制约 [[entity/ephemeral-pairing-and-revocation]] 的实现强度——在缺乏 TLS 或 Tailscale WireGuard 隧道时，Cookie 无法带 `Secure` 标志且前端缺失 `crypto.subtle`，而急停吊销又必须严格遵循“先写吊销表、再强杀全部 WebSocket 套接字”的原子顺序，避免已建长连接绕过过期 Cookie 继续存活。

### 模式矩阵 / 方案对比 (Matrix & Comparative Analysis)
| 维度 | 局域网直连 + 自签 TLS/TOFU ([[entity/concrete-interface-and-secure-context]]) | Tailscale WireGuard / DERP + MagicDNS HTTPS | 独立公网中继 Relay |
| --- | --- | --- | --- |
| 延迟与零后端 | 极低（1–10 ms），零公网运维 | 局域网直连或 UDP 打洞低延迟，DERP 盲转发兜底 | 多一跳公网中转，需运维高可用服务端 |
| 浏览器安全上下文 | 需自签 LAN IP SAN 证书 + 首次 TOFU 信任确认 | `tailscale cert` 自动签发受信任绿锁 HTTPS | 绑定公网域名与 CA 证书，原生安全上下文 |
| 防火墙与跨网穿透 | 受 AP 隔离、Windows 防火墙与多网卡绑定影响 | 自动 NAT 穿透，支持稳定 `100.x.y.z` 具体绑定 IP | 跨任意网络可达，无视 NAT 隔离 |
| 机密性边界 | 流量不出本地内网 | WireGuard 端到端加密，DERP 中继不可见明文 | 若无应用层 E2EE 则中继节点可见全部明文 |

### 衍生原子推论 (Derived Conclusions)
- 见推论: [[conclusion/lan-http-breaks-browser-secure-context]]
- 见推论: [[conclusion/websocket-streaming-needs-app-backpressure]]
