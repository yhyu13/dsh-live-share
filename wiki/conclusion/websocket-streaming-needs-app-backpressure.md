---
type: conclusion
claim: "WebSocket 实时共享必须具备应用层背压与单调序号补洞"
status: solid
confidence: fact
evidence_sources:
  - "[[raw/documents/02-realtime-authority-transport-and-backpressure.md#L27-L52]]"
  - "[[raw/documents/01-dsh-host-session-and-remote-architecture.md#L51-L53]]"
related_entities:
  - "[[entity/stream-backpressure-and-slow-consumer]]"
  - "[[entity/idempotent-cursor-gap-replay]]"
  - "[[entity/host-authoritative-sequencer]]"
falsification_condition: "当传输层切换为具备内建端到端帧级信用流控与原生断线自动按序号回放且双向复用的协议栈（如完备应用层封装的 WebTransport/QUIC）时，手写这两层机制的必要性显著下降"
strongest_dissent: "在仅 1 台 Host 对 1 台同局域网 Guest 的千兆内网轻负载场景下，TCP 原生窗口通常足以消化普通文本流，过早引入复杂水位线与流合并逻辑可能增加状态机 Bug"
updated: 2026-12-25
---

# WebSocket 实时共享必须具备应用层背压与单调序号补洞

### 核心主张声明 (Claim Statement)
基于 RFC 6455 WebSocket 承载 DSH 实时会话共享时，必须在应用层显式实现按连接独立计账的有界出站背压（含慢消费者驱逐）与基于 `last-seq` 的“先订阅缓冲、后尾页补洞”协议。

### 论证链条 (Chain of Reasoning)
1. **经验现象 (Observation)**：RFC 6455 标准不提供应用层信用流控，也不内建事件 ID 与自动重连恢复；本地 `dsh-api-gateway` 因此显式设置了 `1 MiB` 出站队列上限、`256 KiB` 上行收件箱上限及 `2 s` 心跳双周期超杀，并披露启用 `permessage-deflate` 或经缓冲反代时会制造本地已排空的假象（见 [[raw/documents/02-realtime-authority-transport-and-backpressure.md#L27-L52]] 与 [[raw/documents/01-dsh-host-session-and-remote-architecture.md#L51-L53]]）。
2. **机制演绎 (Deduction)**：一旦 Guest 笔记本合盖休眠、浏览器切后台节流或 Wi-Fi 瞬断，缺乏 [[entity/stream-backpressure-and-slow-consumer]] 保护的 Host 会在工具吐出巨量构建日志时堆爆内存，而缺乏 [[entity/idempotent-cursor-gap-replay]] 的断线重连要么丢失半段流式输出、要么重复渲染气泡。
3. **备选解释排除 (Alternative Rejection)**：单靠底层 TCP 流量控制无法区分可丢弃的瞬时打字机分片与不可丢失的持久事件，且若任由单条慢连接反压主事件总线，将直接卡死 Host 本地界面。

### 证伪条件与失效边界 (Falsification Boundary)
若未来改用具备多路独立流、流级背压信用与持久消息队列托管的底层通信框架，或业务完全退化为非流式轮询拉取，则不必在 WebSocket 之上自建背压与补洞状态机。

### 铁人反方论据 (Steel-man Counter-Argument)
反方最强观点指出：`dsh-live-share` v1 仅面向 1 台 Host 对 1 台 Guest，在理想千兆局域网下带宽远大于模型吐字速度，复杂的帧合并与驱逐状态机本身可能引入边界竞态缺陷。然而两台真实笔记本的日常使用必然包含合盖休眠、切后台标签页与大仓库 `git diff` 爆发，一个简单的硬出站字节上限 + 主动断开 + `last-seq` 重连追平反而比复杂的半残背压更简洁稳健。

### 采纳代价与代偿 (Cost & Trade-offs)
Host 需为每个 Guest 连接维护独立的出站字节计数、心跳探活定时器与有限事件回放窗口，Guest 需实现严格 `seq` 连续性断言与瞬时流式碎片退役逻辑，略微提升协议状态机实现与断网回归测试成本。
