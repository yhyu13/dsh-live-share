# 专家研究档案 02：实时协作定序权威、流式背压与局域网跨机传输安全

- 档案编号：`RAW-02`
- 适用项目：`dsh-live-share`（DeepSeek Harness 跨设备实时共享独立插件）
- 覆盖决策闸门：`G1`（两机网络连接方式）、`G2`（Guest 纯对话框形态）、`G5`（双端并发发言仲裁）、`G7`（配对鉴权、加密、重连与急停）、`G8`（发布节奏与两机量化验收门槛）
- 证据基线日期：`2026-12-25`
- 核查边界说明：本档案综合 IETF RFC、WHATWG/W3C 规范、微软与 Zed 及 Tailscale 官方架构文献以及本地 DSH 源码约束，所有外部引用均附来源分级 `[来源: 级-标识]` 与核实 URL，不替代用户对 `G0–G8` 的拍板。

---

## 1. 单写者权威定序 vs CRDT/OT：为何有副作用的智能体协作不能照搬文本编辑算法

[P01] 实时协同编辑领域长期并存两条经典架构路线：以 Visual Studio Live Share 为代表的*宿主单一权威（Host-Authoritative / Single-Writer Sequencer）*模型，以及以 Zed 编辑器、Automerge、Yjs 为代表的*无冲突复制数据类型（CRDT）*或操作转换（OT）去中心化模型。许多开发者初次设计跨设备 AI 会话共享时，容易受“现代协作工具都该上 CRDT”的惯性思维误导，误以为在两台电脑的 DSH 会话日志之间做双向同步或 CRDT 合并能获得更高的离线可用性。然而，从分布式系统代数前提与 AI 智能体执行语义出发，这种类比在根本前提上就是错位的。

[P02] CRDT 之所以能在无中心协调者的前提下保证强最终一致性（Strong Eventual Consistency），依赖严格的数学前提：所有副本上的状态变更操作必须构成满足交换律、结合律与幂等律的*并半格（Join-Semilattice）*，或在因果序（如 Zed 采用的 Replicated Growable Array 搭配 Lamport/向量时钟）下对纯内存字符缓冲区实现确定性可交换合并 [来源: 2-Zed-CRDT, https://zed.dev/blog/how-crdts-make-multiplayer-text-editing-part-of-zeds-dna]。在纯文本文档里，A 在第 3 行插入单词、B 在第 9 行删除标点，无论两地网络以何种顺序收到这两个操作，最终字符序列都能无损收敛，且不产生外部世界不可逆影响。

[P03] 反观 DeepSeek Harness 这类具备工具调用能力的智能体会话，其核心状态演进同时违背了 CRDT 的两项底层假设。第一，**大语言模型推理是非线性、强上下文序依赖的函数**：同一轮对话中，`[Host: 修改 auth.ts] → [Guest: 回退上次修改]` 与 `[Guest: 回退上次修改] → [Host: 修改 auth.ts]` 绝不满足交换律，两台机器若各自在本地先追加消息再异步归并，模型将基于截然不同的前缀生成分叉推理，无法通过文本级 CRDT 事后拼合。第二，**智能体工具调用产生不可逆外部副作用**：一旦 Agent 执行了文件写入、Git 提交、Shell 命令、数据库变更或外部 HTTP 请求，这些动作发生在宿主机操作系统与外部世界中，既不能像内存文本一样做“墓碑回滚”，也绝不能在两台电脑上各执行一遍。

[P04] Visual Studio Live Share 的架构抉择为有副作用的开发环境提供了直接先例 [来源: 2-Microsoft-LiveShare-Security, https://learn.microsoft.com/en-us/visualstudio/liveshare/reference/security]。在 Live Share 中，源代码文件、语言服务（LSP）、编译器、调试器与终端全部仅驻留在 Host 机器上，Host 是唯一真相源（Single Source of Truth）；Guest 端零克隆、零依赖，只向 Host 发送编辑与交互意图，由 Host 统一仲裁落盘后将视图与诊断流式投射给 Guest。这种模式完美匹配 `dsh-live-share` 的双机诉求：只有 Host 持有代码仓库、模型密钥、工具执行权与插件生态，Guest 端零插件薄客户端（`INV-2`）只负责消费权威投影并提交带幂等键的意图。本地 `dsh-sync-kit` 的实践亦从反面验证了这一点：`dsh-sync` 采用双端文件级同步，因而不得不通过 `hooks.isSessionLive` 显式禁止向正在打开的会话日志写入远端变更，否则进程内递增序号与磁盘追加句柄将立刻冲突分叉（本地证据：`dsh-sync-kit/plugin/DESIGN.md#L139`）。

[P05] 确立 Host 单一权威定序器（`INV-1`）后，`G5`（双方同时发消息如何仲裁）就不再是“两份日志怎么合并”，而是**单一权威队列在面对并发输入时的调度策略权衡**。结合 `dsh-agent` 的真实原语（见 `RAW-01 [P16]`），主要有两种工程语义：第一种是严格先进先出排队（FIFO，对应 `dsh-agent` 的 `followup()`），所有通过准入闸门的 Host 与 Guest 消息由 Host 单点串行定序，分配全局唯一单调递增的 `seq` 并附带不可伪造的 `[Host]` / `[Guest]` 徽章，按序消费完整轮次；其核心优势在于不会撕裂正在执行的工具调用，避免留下半截源码改动或把会话推进 `TOOL_OUTCOME_UNKNOWN` 状态。第二种是支持抢占打断或转向（对应 `steer()` / `cancel()`），虽能在模型跑偏时即时纠偏，但若允许 Guest 触发 `cancel()`，必须处理两项连带风险：一是 `dsh-agent` 默认 `cancel()` 会顺带清空收件箱里 Host 排队的后续指令（除非显式 `keepInbox: true`）；二是强行中止已发起的写工具会留下未清理的磁盘中间态。即使在允许打断的模式下，工程上也通常区分“仅 Host 可中止任意轮次”与“Guest 仅可撤销自己尚未进入执行态的排队消息”，绝不能让无协调的并发打断破坏 Host 单一权威的原子性。

---

## 2. 幂等键、单调游标与断线 `last-seq` 缺口补齐协议

[P06] 局域网 Wi-Fi 切换、笔记本合盖休眠与代理短暂闪断，都会让跨机网络退化为典型的*至少一次投递（At-Least-Once Delivery）*与*随时断链*环境。若消息提交接口不具备幂等性，Guest 发出一条发言后恰好在收到 ACK 前断网 2 秒，客户端自动重试就会把同一句提示词送进 Host 两遍，导致模型重复扣费、重复执行带副作用的工具并污染双端对话流。因此，每一条从 Guest 发出的发言或附件提交意图，都必须在客户端生成高熵唯一的幂等键 `clientMsgId`（如 UUIDv4），并在网络重传时严格复用同一个 `clientMsgId`。

[P07] 幂等去重表在 Host 端不能只覆盖“仍在队列里的消息”，而必须穿透整个异步受理链路。参考 `dsh-api-session-controller/README.md#L33, L41` 的设计经验：第一，去重记录必须至少存活到当前会话生命周期结束（或保留固定滑动窗口并持久化关联到事件 `rpcId`），防止消息刚被 Agent 消费出队后，迟到的网络重传再次被当作全新消息入队；第二，若消息携带需要异步校验与落盘的多模态附件，Host 必须在**异步附件准备完成之后、最终写入事件日志之前**执行第二次幂等表检查，封闭并发重传造成的检查-使用时间窗（TOCTOU）竞态；第三，去重命中时必须返回原始已分配的受理结果（或已落库的 `seq`），绝不能报错迫使客户端换新 ID 再次提交。

[P08] 在下行同步与断线续传方面，最容易犯的工程错误是“先拉快照、再开订阅”——如果在拉完历史快照 `seq = 1..100` 后、建立实时推送订阅前的 20 毫秒内 Host 恰好产出了 `seq = 101` 和 `102`，这两条事件就会永远蒸发在时间缝隙里。正确的标准状态机是**先订阅并本地缓冲、再拉取基线或尾页补洞、最后按单调序号去重合并**（与 `dsh-api-session-controller` 的 `RemoteJournalStream` 一致，见 `RAW-01 [P08]`）。具体而言，Guest 端维护两个严格分离的状态位：一是已连续确认落盘的持久事件水位 `lastDurableSeq`（空会话为 `-1`），二是当前正在流式吐字的瞬时尝试标识 `(attemptId, startedAfterSeq, nextChunkIndex)`。

[P09] 当 Guest 经历 10 秒断网后重连时，必须遵循四步确定性恢复协议，以同时保障零丢失、零重复与无历史回退：第一步，握手帧携带 `protocolVersion`、`sessionId` 与客户端本地的 `lastDurableSeq`（回应历史草稿 `BLOCKER-07` 与 `BLOCKER-08`），若主协议版本不兼容则显式拒绝并提示升级，绝不静默降级或错误解析字段；第二步，Host 验证当前会话仍处于授权共享范围且该连接令牌未被吊销，立即开启新的实时事件订阅缓冲，并查询 `seq > lastDurableSeq` 的全部持久化增量事件打包为连续补洞页返回；第三步，若断网期间 Host 恰好完成了某次流式生成，补洞页中已包含完整的 `assistant/message` 持久事件，客户端据此直接丢弃断网前残缺的瞬时流式碎片并渲染完整持久气泡；若 Host 仍处于同一活跃流式生成中，补洞页之后再由 Host 发送该活跃尝试的 `startedAfterSeq`、已生成前缀快照与后续实时增量块；第四步，客户端对进入视图的每一条持久事件强制执行连续性断言 `event.seq === expectedSeq`——出现重复序号（`seq <= lastDurableSeq`）则静默幂等丢弃，出现跳号缺口（`seq > lastDurableSeq + 1`）则冻结渲染并触发单次有界尾页补洞，若连续补洞仍无法收敛或超出 Host 保留窗口，再受控回退到全量快照替换并记录诊断告警。

---

## 3. WebSocket (RFC 6455) vs SSE 流式传输与背压保护

[P10] 为 `dsh-live-share` 选择实时传输协议时，候选方案通常在 RFC 6455 WebSocket 与 WHATWG HTML Server-Sent Events（SSE）之间权衡。RFC 6455 规范定义了建立在 TCP 之上的全双工轻量级消息帧协议，单条连接即可承载双向文本与二进制帧，非常适合低延迟交互与多会话复用 [来源: 1-RFC6455, https://www.rfc-editor.org/rfc/rfc6455.html]。但 RFC 6455 有两大常被忽视的协议级空白：其一，**RFC 6455 根本没有定义应用层流控、滑动窗口或信用额度机制**，完全依赖底层 TCP 窗口做粗粒度背压；其二，**RFC 6455 没有内建事件序号、断线自动重连或断点续传语义**，一旦 TCP 断开，应用层必须自行实现指数退避重连、心跳探活与 `last-seq` 补洞协议。

[P11] 相比之下，WHATWG HTML 标准定义的 Server-Sent Events（`text/event-stream`）运行在标准 HTTP/1.1、HTTP/2 或 HTTP/3 之上，原生内置了两项极其优雅的特性：客户端 `EventSource` 在断线后自动重连，并自动把最近解析到的 `id:` 字段通过 `Last-Event-ID` HTTP 请求头回传给服务端，让服务端直接从断点继续回放 [来源: 1-WHATWG-SSE, https://html.spec.whatwg.org/multipage/server-sent-events.html]；且在 HTTP/2 下受原生 `WINDOW_UPDATE` 帧级流控保护。但 SSE 的结构性短板同样鲜明：第一，SSE 严格单向（仅 Server → Client），Guest 发言、心跳确认、取消请求与文件上传仍需走独立 HTTP POST 通道；第二，在纯 HTTP/1.1 局域网直连场景下（无 TLS 时现代浏览器几乎不支持明文 HTTP/2 h2c），浏览器对同一源（origin）通常施加约 6 条并发长连接上限，若用户在多个浏览器标签页同时打开不同会话的 SSE 流，极易耗尽连接池导致普通 POST 发言请求被饿死；第三，原生浏览器 `EventSource` 构造器不支持自定义 `Authorization` 请求头，迫使鉴权只能依赖 Cookie 或把令牌塞进 URL（而 URL 查询串极易泄露到代理日志与浏览器历史，属于重大安全反模式）。

[P12] 综合两者的协议机理，若 `dsh-live-share` 复用 `dsh-host-webserver` 的 `registerUpgrade` 走单连接多路复用 WebSocket（与 `dsh-api-gateway` 一致），或采用“单条共享 SSE + Cookie 鉴权 + 独立 POST 上行”，无论选哪种底层载体，都必须直面**慢消费者拖垮宿主（Slow Consumer Hazard）**这一核心稳定性威胁。在 AI 代码助手场景中，一次工具调用（例如执行大仓库 `git diff`、构建日志或高速 Token 流式输出）可能在数秒内向总线倾泻数兆字节事件。如果 Guest 笔记本此时合盖进入半休眠、浏览器切到后台节流计时器、或处于弱信号 Wi-Fi 丢包状态，TCP 发送缓冲区很快被填满；若 Host 服务端不加节制地持续调用 `ws.send()` 或往应用层队列推入对象，Node.js 进程堆内存将在数十秒内暴涨直至 OOM 崩溃，把主机上正在正常工作的 DSH 核心进程与 Agent 一起拖死。

[P13] 抵御慢消费者的生产级背压架构需要四道组合闸门：
1. **有界出站水位线（Bounded Outbox High-Water Mark）**：借鉴 `dsh-api-gateway` 的 `streamOutboxBytes`（`1 MiB`）策略（见 `RAW-01 [P14]`），但必须按*每个 Guest 连接独立计账*，严禁一个慢 Guest 阻塞 Host 本地 UI 或其他会话；每次写入前同时检查应用层待发队列字节数与套接字 `bufferedAmount`。
2. **瞬时流式帧降载与合并（Transient Coalescing / Dropping）**：由于大模型流式 Token 属于可从持久事件重建的瞬时表现数据，一旦某 Guest 出站缓冲超过软阈值（例如 `256 KiB`），Host 优先合并相邻文本块或直接丢弃后续瞬时流式帧，只保留轻量状态脉冲，绝不为了实时动画把内存撑爆。
3. **慢消费者硬驱逐与无损重连（Slow-Consumer Eviction）**：当某 Guest 的出站缓冲突破硬阈值（例如 `1 MiB` 或持续背压超过 `5 s`），Host 主动以明确关闭码关闭该 WebSocket 并立即释放其缓冲内存；等 Guest 网络恢复后，凭借 `last-seq` 缺口补齐协议拉取压缩后的持久尾页即可无损恢复，用“短暂断流换宿主零 OOM”。
4. **应用层确认心跳规避压缩假象**：鉴于 `dsh-api-gateway/README.md#L97` 揭露的“启用 `permessage-deflate` 或经过缓冲反代时，本地写回调完成不代表真实客户端收到”的陷阱，Host 必须依赖协议层 Ping/Pong 或定期应用层 `ackSeq` 判定对端真实消费进度，超时两轮无响应即断开清理；同时在局域网低延迟大带宽环境下，评估关闭或谨慎限定压缩阈值，避免 CPU 压缩开销反噬吞吐。

---

## 4. 跨机网络拓扑与具体网卡绑定工程权衡（映射 `G1`）

[P14] 两台真实电脑之间的连通拓扑（`G1`）绝不仅是“填个 IP 地址”那么简单，它直接决定了部署摩擦、加密责任归属、NAT 穿透能力与公网暴露面。工程上主要存在三类拓扑：纯局域网（LAN）直连、基于 WireGuard 的私有虚拟组网（如 Tailscale / ZeroTier）、以及独立公网中继（Relay）服务器。

[P15] 在**纯局域网（LAN）直连**下，延迟通常在 `1–10 ms` 级别，零公网运维、数据完全不出内网，看似最简单，却潜伏着四类真机实测高频“拦路虎”：第一，正如 `RAW-01 [P12]` 所核实，`dsh-host-webserver` 禁止绑定 `0.0.0.0`，Host 必须从多个本机网卡（Wi-Fi、有线网卡、WSL `vEthernet`、Docker、VPN 虚拟网卡）中选出与 Guest 真正路由可达的那一块具体 IP；第二，企业办公网、酒店或双频路由器常启用**客户端隔离（AP Isolation）**或 VLAN 隔离，导致两台连在同一个 SSID 下的电脑根本无法二层互通；第三，Windows 宿主防火墙默认把新建的公用（Public）网络配置文件入站端口全部静默丢弃，若未针对 Node/DSH 进程放行特定端口，Guest 将一直连接超时；第四，家庭路由器 DHCP 租约到期或换 Wi-Fi 会改变 Host 的局域网 IP，导致旧书签失效。

[P16] **Tailscale 虚拟组网直连（Overlay Mesh VPN）**则是跨网络与安全传输的现代黄金折中方案 [来源: 2-Tailscale-NAT, https://tailscale.com/blog/how-nat-traversal-works/]。其底层数据面基于 WireGuard（Curve25519 密钥交换 + ChaCha20-Poly1305 端到端认证加密），私钥永不离开终端设备；节点通过类 STUN/ICE 机制探测外网映射地址并同步发起 UDP 打洞（NAT Traversal），在绝大多数家用与办公 NAT 后直接建立点对点加密隧道；即便遭遇对称型 NAT 或严格企业防火墙阻断 UDP，Tailscale 会无缝回退到 **DERP（Detour Encrypted Routing Protocol）**全球中继节点——由于内层 WireGuard 报文已在端到端完成加密，DERP 中继仅作盲转发 TLS/TCP 代理，**无法窥视任何业务明文**。更关键的是，Tailscale 分配稳定的 `100.x.y.z` 网卡 IP（可直接作为 `dsh-host-webserver` 的合法具体绑定地址），并通过 MagicDNS 与 `tailscale cert` 支持为私有节点签发真实受浏览器信任的 Let's Encrypt HTTPS 证书，一举同时破解“跨网不可达”与下一节将要剖析的“局域网 HTTPS 证书困境”。其唯一前提是两台测试机均需安装并登录同一 Tailnet（或通过 Tailscale 节点共享）。

[P17] 反观**跨公网独立中继（Relay，`G1=B`）**，其表面体验最接近 SaaS（发个公网链接即可跨任意网络秒开），但工程与安全复杂度呈数量级跃升：开发者必须自行部署维护公网高可用服务、承担带宽与 DDoS 防护、建立限流与防滥用配额；更核心的是，如果中继仅做 TLS 终止转发而不做应用层端到端加密（E2EE），则宿主机全部对话上下文、代码片段、报错日志与上传文件都会在中继服务器上以明文经过（这正是社区项目 `dsh-shared-session` 走公共中继的最大安全隐患，见 `USER_DECISIONS.md#L76`）；而一旦要在“零插件浏览器 Guest”与“Host”之间做真正的零知识 E2EE，就必须引入浏览器端 WebCrypto 密钥协商与帧级加解密，复杂度远超 MVP 边界。因此，`G1=A` 与 `G1=B` 并非简单配置项差异，而是“零公网后端单插件”与“含公网云端基础设施的分布式系统”两种完全不同的产品体量。

---

## 5. 浏览器安全上下文断裂与局域网配对、TOFU、急停吊销协议（映射 `G2`/`G7`）

[P18] 如果 `G2` 选用浏览器极简对话框（`G2=A`），且 `G1` 选用局域网直连（`G1=A`），工程师很快就会撞上一堵绝大多数本机开发时完全看不见的隐形高墙——**W3C 浏览器安全上下文（Secure Contexts）规范的环回豁免与局域网阻断** [来源: 1-W3C-SecureContexts, https://www.w3.org/TR/secure-contexts/; 2-MDN-SecureContexts, https://developer.mozilla.org/docs/Web/Security/Secure_contexts]。在 Host 本机自测时，开发者访问 `http://127.0.0.1:3000` 或 `http://localhost:3000`，浏览器将其显式归类为“潜在可信源（Potentially Trustworthy Origin）”，`window.isSecureContext === true`，一切前端 API 畅通无阻；然而一旦换到另一台真实电脑通过 `http://192.168.1.20:3000` 访问，**非回环明文 HTTP 立即退化为非安全上下文（`window.isSecureContext === false`）**！

[P19] 这种“本机测试全绿、真机双测崩溃”的上下文断裂，会直接瘫痪 `dsh-live-share` 至少四项关键能力：
1. **剪贴板 API 失效**：`navigator.clipboard`（含一键复制代码块、读取剪贴板截图等现代接口）在非安全上下文下直接为 `undefined`，大幅破坏 Guest 粘贴截图的体验（虽然原生 `paste` 事件仍可在部分场景读取 `clipboardData`，但异步剪贴板读写与复制按钮全部失灵）；
2. **Web Crypto API 缺失**：`window.crypto.subtle` 在 `http://192.168.x.x` 下完全不可用，意味着所有依赖浏览器原生加密原语的应用层挑战-响应认证、客户端密钥派生或端到端加密都会直接抛错；
3. **Cookie `Secure` 标志与 `wss://` 不可用**：明文 HTTP 下不能设置 `Secure` Cookie（本地证据 `dsh-client-remote-connection/README.md#L30` 亦明示 HTTP 监听必须去掉 `Secure` 标志并警告凭证裸奔），任何局域网被动嗅探或 ARP 欺骗都能直接截获会话令牌与完整代码对话；
4. **混合内容拦截与 PWA/通知受限**：一旦页面试图升级 `wss://` 或调用高级浏览器能力即触发安全拦截。

[P20] 破解局域网安全上下文断裂在工程上只有三条诚实路径，各自对应清晰的体验代价：路径一是**借助 Tailscale MagicDNS + `tailscale cert`**，通过真实受信任 CA 证书提供 `https://<host>.<tailnet>.ts.net`，Guest 浏览器零警告绿锁进入安全上下文且无需额外信任根证书；路径二是**Host 自动生成绑定该具体 LAN IP SAN（Subject Alternative Name）的自签 TLS 证书并配合 TOFU（Trust On First Use，首次使用信任）指纹核对**，由 Host 展示证书 SHA-256 短指纹，Guest 首次访问确认例外后即可获得完整 `https://` 与 `wss://` 安全上下文（但要求 `dsh-host-webserver` 每次变更 LAN IP 或证书后重新加载 TLS 材料，见 `RAW-01 [P13]`）；路径三是**在显式低安全档位下承认明文局域网局限**，前端做好 `navigator.clipboard` 降级兼容并在 UI 常驻醒目的“未加密传输”横幅（但这与 `G7=A` 非明文加密传输目标相悖）。任何忽略 `http://192.168.x.x` 安全上下文断裂的设计，都会在两台真机首次联调时直接返工。

[P21] 在传输加密层之上，跨机接入的身份建立必须彻底杜绝“静态长效口令”与“URL 查询串明文令牌”。本地网络配对领域的权威密码学标准 **RFC 9382（SPAKE2，对称口令认证密钥交换 PAKE）**阐明了核心攻防原理 [来源: 1-RFC9382, https://www.rfc-editor.org/rfc/rfc9382.html]：为了方便人类跨屏幕手打，配对码通常是 6 位数字或短字符串（低熵值）；若直接拿低熵配对码做普通哈希认证或密钥派生，被动窃听者只需截获一次握手包就能离线暴力穷举全部百万种组合。SPAKE2 通过把口令盲化映射进椭圆曲线群元素，使窃听者无法进行离线字典攻击，每轮在线猜测都会暴露给 Host 并立刻触发速率限制与次数熔断。若采用扫码或复制链接入场（类似 `dsh-client-remote-connection/README.md#L40`），则必须把高熵（≥ 256 bit）一次性票据放进 URL Fragment（`#ticket=...`）而非查询参数（`?token=...`），因为浏览器永远不会把 `#` 之后的内容发往服务端日志或带进 `Referer` 请求头；页面脚本读取后应第一时间通过 `history.replaceState` 抹除地址栏并经同源 `POST` 兑换为 `HttpOnly`、`SameSite=Strict` 的每设备独立不透明会话令牌，同时 Host 侧只持久化令牌的密码学单向摘要（SHA-256），且一次性票据在首次兑换成功、超时（如 120 秒）或 Host 重新生成时立即作废。

[P22] 与配对同等重要的是**即时吊销与一键急停（Kill-Switch）的原子收敛顺序**。结合 `dsh-client-remote-connection/README.md#L48, L162` 暴露的“Cookie 过期不会断开已建 WebSocket”教训，`dsh-live-share` 的急停与踢人动作必须严格执行四步原子序：第一步，先将目标 Guest 令牌（或整个共享会话纪元 `shareEpoch`）写入内存与持久吊销表，确保此后任何新 HTTP 请求与重连握手瞬间返回 `401/403`；第二步，遍历注册表找到属于该 Guest 或该共享会话的全部活跃 WebSocket / SSE 套接字与正在进行的分块文件上传流，立即发终止控制帧并调用底层 `socket.destroy()` 强制撕毁连接（不等对端 TCP FIN 慢挥手）；第三步，向关联的 `dsh-agent` 取消任何仅由该被踢 Guest 触发且尚未完成的受控审批挂起项（绝不静默放行，一律 fail-closed 拒绝）；第四步，按 `G6` 拍板策略触发对应隔离收件箱的即时清理或只读封存，并在审计日志中落盘一条包含时间戳、操作原因与断开耗时的不可篡改记录。唯有把“令牌作废 + 套接字强杀 + 挂起审批拒绝”焊死在同一原子路径上，才能兑现 `G8` 中“Host 点击一键急停后 `≤ 1 s` 彻底断连且旧令牌永久失效”的可度量安全底线。

[P23] 最后，关于两机量化验收（`G8`）的方法论：单机双窗口测试无法暴露任何上述核心风险——单机 `localhost` 会掩盖 `isSecureContext` 断裂、掩盖网卡多址与 Windows 防火墙阻断、掩盖真实 Wi-Fi 抖动与 TCP 背压积压。因此，合格的端到端验收必须以“两台独立物理计算机 + 真实非回环网卡 + 注入型故障（模拟 10 秒断网、并发 20 条双端竞态、故意传入非法/已吊销令牌、故意发送超限/越界载荷）+ 至少一条故意失败的负向断言用例证明验收脚本确实会报错”构成闭环，且在实机跑出原始采样数据前，所有延迟与重连数字均须严格标注为“建议验收门槛”，绝不冒充实测结果。

---

> 核查与引用声明：本档案外部协议与架构结论引用自 IETF RFC 6455 [1]、RFC 9382 [1]、WHATWG HTML Standard [1]、W3C Secure Contexts [1]、MDN Web Docs [2]、Microsoft Live Share Security Docs [2]、Zed Engineering Blog [2] 与 Tailscale Engineering Blog [2]，并与本地 DSH 源码约束交叉核对。本档案仅提供架构决策与协议工程参考，具体实机网络表现需以两台测试机实测为准。
