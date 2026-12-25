# 失效案例库与安全替代路线

本文件收集 `dsh-live-share` 设计与实现中最具破坏性的 8 类真实高危失效案例。每个案例明确列出**会使常见推荐失效的输入条件、典型误判、底层实据、后果链路与安全替代路线**，供架构审校与 PR 评审逐项反查。

---

## FC-01 · 双写者日志分叉与 CRDT 误用案例

- **失效输入**：让两台电脑各自运行完整的 DSH 会话写入逻辑，再用 CRDT、OT 或类似 `dsh-sync-kit` 的文件级双向同步合并活跃会话日志。
- **典型误判**：误以为“现代多人协同编辑器都用 CRDT”，因此跨设备 AI 会话也可以靠 CRDT 实现离线编辑与双端无缝合并。
- **实据锚点**：[RAW-02 P01–P04](../../../wiki/raw/documents/02-realtime-authority-transport-and-backpressure.md#L13-L19)；[推论：有副作用智能体必须采用单写者](../../../wiki/conclusion/side-effectful-agent-requires-single-writer.md)。
- **后果链路**：大模型推理强上下文序依赖，且文件写入、Git 提交与 Shell 命令不可逆、不满足交换律。双端各自追加后会产生分叉推理并在磁盘上留下无法自动撤回的重复副作用；`dsh-sync-kit` 亦因活会话内存序号与写句柄冲突不得不禁止打开中会话的远端同步。
- **安全替代路线**：严格执行 `INV-1`（Host 单一权威定序器），Guest 只提交带 `clientMsgId` 的意图并在本地保留未发草稿；Host 串行仲裁后分配单调 `SessionSeq` 并以追加流投射至双端。

---

## FC-02 · 透传原生 `session/attachment` 与 `/api/file` 跨会话全库泄露案例

- **失效输入**：在实现 `G4=B`（仅共享单条新建会话）后，为了省去手写图片代理的工作量，直接向 Guest 授予原生 `dsh-api-session-controller` 的 `session/attachment` 权限，或放行 `SessionMediaReferences` 的 `/api/file?path=...`。
- **典型误判**：误判“既然已经在 `session/list` 里隐藏了旧会话，只给单条 `sessionId` 授权附件就是安全的”。
- **实据锚点**：[RAW-01 P09–P10](../../../wiki/raw/documents/01-dsh-host-session-and-remote-architecture.md#L37-L39)；[RAW-03 P12](../../../wiki/raw/documents/03-remote-agent-security-and-upload-quarantine.md#L53)；[推论：透传附件引发全库泄露](../../../wiki/conclusion/session-attachment-rbac-leaks-across-sessions.md)。
- **后果链路**：`session.attachment` 通过单会话 Gateway 检查后既不校验会话存在性也不核验图片引用归属，直接读全局 `AttachmentStore`，Guest 借任一合法 `sessionId` 即可拉走整个 Host 的全部历史截图；而 `/api/file` 无目录约束且下发 `max-age=31536000, immutable`，不仅任意读全盘文件还会把宿主隐私永久锁进 Guest 浏览器磁盘缓存。
- **安全替代路线**：彻底禁止面向 Guest 暴露原生 `session/attachment` 与 `/api/file`；在 `dsh-live-share` 内自建只读媒体代理，强制校验“目标 `sessionId` 在共享白名单内 + 目标 `attachmentId` 确实记录在该会话可见事件中”，并强制下发 `Cache-Control: private, no-store` 与 `X-Content-Type-Options: nosniff`。

---

## FC-03 · 本机 `127.0.0.1` 全绿、真机局域网 HTTP 安全上下文崩塌案例

- **失效输入**：开发者在本机用 `http://127.0.0.1:3000` 开两个浏览器窗口验证了剪贴板粘贴截图、前端 `crypto.subtle` 配对握手与 `Secure` Cookie，随后直接把 `http://192.168.1.20:3000` 发给第二台局域网电脑测试；或试图把 `dsh-host-webserver` 绑定到 `0.0.0.0`。
- **典型误判**：误判“本机浏览器能跑通的功能，换个局域网 IP 只是地址不同，表现必然一致”。
- **实据锚点**：[RAW-01 P12–P13](../../../wiki/raw/documents/01-dsh-host-session-and-remote-architecture.md#L47-L49)；[RAW-02 P18–P20](../../../wiki/raw/documents/02-realtime-authority-transport-and-backpressure.md#L67-L75)；[推论：LAN HTTP 阻断安全上下文](../../../wiki/conclusion/lan-http-breaks-browser-secure-context.md)。
- **后果链路**：首先 `dsh-host-webserver` 启动期直接拒绑 `0.0.0.0`/`::`；其次即便改绑具体网卡 IP，非回环明文 HTTP 立即触发 `window.isSecureContext === false`，导致 `navigator.clipboard`、`window.crypto.subtle`、`Secure` Cookie 与 `wss://` 全面失效，局域网凭据裸奔。
- **安全替代路线**：引导 Host 显式选择具体可达网卡 IP；优先使用 Tailscale MagicDNS + `tailscale cert` 获得真实受信任 HTTPS，或在纯 LAN 下生成带具体 LAN IP SAN 的自签 TLS 证书配合 TOFU 指纹确认；仅当用户显式拍板低安全降级档时才允许明文并常驻未加密警告与 DOM `paste` 兼容回退。

---

## FC-04 · `permessage-deflate` 假排空与慢消费者拖垮宿主 OOM 案例

- **失效输入**：Host 上正在执行大仓库 `git diff` 或长构建日志工具，每秒涌出数百 KB 事件流；此时 Guest 笔记本合盖进入半休眠或浏览器标签页切至后台被节流，而 Host 服务端启用了 WebSocket 压缩并持续无界调用 `ws.send()`。
- **典型误判**：误判“`ws.send()` 回调已经返回成功，说明 Guest 端已经把数据收走了”，或者误判“WebSocket 底层 TCP 会优雅防止 Node.js 内存上涨”。
- **实据锚点**：[RAW-01 P14–P15](../../../wiki/raw/documents/01-dsh-host-session-and-remote-architecture.md#L51-L53)；[RAW-02 P12–P13](../../../wiki/raw/documents/02-realtime-authority-transport-and-backpressure.md#L43-L49)；[推论：WebSocket 需背压与补洞](../../../wiki/conclusion/websocket-streaming-needs-app-backpressure.md)。
- **后果链路**：压缩写回调完成仅证明本地压缩管道排空，不代表对端收到；经缓冲反代时更是彻底失明。应用层缓冲与未确认帧在 Host 进程内急速堆积，数十秒内拖死整个 Host DSH 主进程，连带中断宿主本地正在运行的 Agent。
- **安全替代路线**：按单个 Guest 连接独立计账出站水位线（绝不阻塞 Host 本地 UI）；超软阈值（如 `256 KiB`）立即合并或丢弃瞬时流式帧；超硬阈值（如 `1 MiB` 或持续背压 `> 5 s`）果断断开慢连接并释放内存；配合 Ping/Pong 或应用层 `ackSeq` 探活，恢复后靠 `last-seq` 尾页补洞无损追平。

---

## FC-05 · “Guest 零插件”触发宿主困惑代理人 RCE 与二阶注入案例

- **失效输入**：(a) Guest 在纯文本对话中直接请求“顺手清理缓存并输出 `.env` 排查”；或 (b) Guest 上传一份内嵌恶意提示词的第三方报错日志，随后 Host 亲自发出“按刚才日志帮我修代码并跑测试”；或 (c) 依赖 `ctx.agents.withInitiator`（`AsyncLocalStorage`）在子进程/持久队列里判定调用身份，或允许 Guest 通道回复审批瀑布流。
- **典型误判**：误判“既然 Guest 端没有安装任何插件（`INV-2`），且系统提示词写了不要替访客执行危险命令，Host 侧就是安全的”；或误判 UI 上的 `[Guest]` 徽章和 `AsyncLocalStorage` 可以充当跨边界权限凭证。
- **实据锚点**：[RAW-01 P17–P19, P21](../../../wiki/raw/documents/01-dsh-host-session-and-remote-architecture.md#L61-L73)；[RAW-03 P01–P10](../../../wiki/raw/documents/03-remote-agent-security-and-upload-quarantine.md#L13-L45)；[推论：零插件访客仍触发困惑代理人](../../../wiki/conclusion/zero-plugin-guest-still-triggers-confused-deputy.md)。
- **后果链路**：Host Agent 手握宿主机完整环境权威，在自然语言诱导或二阶污染下直接修改源码、执行任意 Shell 命令或把本地秘钥回显至共享对话；若 `AsyncLocalStorage` 跨队列丢失或合并进同一 `UserMessage` 导致 `MessageSource` 坍缩，拦截门彻底失灵；若审批瀑布流未锁定 Owner 独占，只读访客甚至可能把挂起审批推进为继续执行。
- **安全替代路线**：每条 Guest 输入独立成事件并由 Host 强制写入不可伪造 `provenance`；污点状态沿会话与派生子智能体显式传播，归因丢失一律 `fail-closed`；高危工具在模型外部确定性闸门拦截，走参数哈希绑定的 Owner 本地独占 HITL 弹窗确认，超时默认拒绝。

---

## FC-06 · Cookie 过期与急停未强杀存量 WebSocket 案例

- **失效输入**：Host 发现异常点击“一键停止共享”或踢出指定 Guest，后端仅删除了会话 Cookie/Token 记录，或等待短时令牌自然过期，未主动销毁当前已升级的 WebSocket、SSE 与在途文件上传流。
- **典型误判**：误判“只要令牌或 Cookie 在鉴权表里失效了，Guest 就会立刻被踢下线”。
- **实据锚点**：[RAW-01 P13, P20](../../../wiki/raw/documents/01-dsh-host-session-and-remote-architecture.md#L49-L71)；[RAW-02 P22](../../../wiki/raw/documents/02-realtime-authority-transport-and-backpressure.md#L79)。
- **后果链路**：正如 `dsh-client-remote-connection` 官方文档明示，Cookie 过期只阻止新请求，已建立的 WebSocket 连接会一直存活到显式关闭或卸载；Node.js 原生 `closeAllConnections()` 亦会遗漏已升级套接字。结果 Guest 在 Host 点击“停止共享”后仍持续接收后续隐私对话输出，彻底击穿 `INV-3` 与 `<= 1 s` 急停红线。
- **安全替代路线**：在插件连接注册表中显式追踪每个 Guest 的全部已升级 WebSocket/SSE 及在途上传流；急停按四步原子序执行——先写吊销表阻止新握手，再立即下发终止帧并调用底层 `socket.destroy()` 强制撕毁连接，随后 fail-closed 拒绝该 Guest 触发的挂起审批，最后按 `G6` 清理或封存隔离区并写审计日志。

---

## FC-07 · 上传校验流于扩展名与字节上限引发逃逸、XSS 与像素炸弹 OOM 案例

- **失效输入**：Guest 上传四类恶意但均小于 `20 MB` 的载荷——(a) 命名为 `../../.git/hooks/pre-commit` 的脚本；(b) 指向 `~/.ssh/id_rsa` 的符号链接或解压膨胀数十 GB 的压缩包；(c) 合法但内嵌 `<script>` 的 `.svg` 文件被同源页面预览；(d) 仅 `50 KB` 却在 PNG IHDR 声明 `100,000 × 100,000` 分辨率的像素洪水炸弹。
- **典型误判**：误判“前端做了 `accept='image/*'`、后端限制了 `20 MB` 体积上限和扩展名白名单就安全了”。
- **实据锚点**：[RAW-01 P10](../../../wiki/raw/documents/01-dsh-host-session-and-remote-architecture.md#L39)；[RAW-03 P14–P20](../../../wiki/raw/documents/03-remote-agent-security-and-upload-quarantine.md#L65-L77)；[推论：上传必须物理隔离与校验字节像素](../../../wiki/conclusion/upload-quarantine-must-verify-bytes-and-isolate-dir.md)。
- **后果链路**：`dsh-api-session-controller` 明确承认原生图片字节限制不校验解码宽高与像素总数，50 KB PNG 一经解码即申请近 `40 GB` 内存引发 Host OOM；SVG 同源渲染直接形成 Stored XSS 盗取会话控制权；路径穿越与符号链接直接突破隔离区篡改源码或读取宿主私钥。
- **安全替代路线**：强制落盘物理隔离收件箱（源码零写入）+ 服务端 UUID 重命名 + `lstat`/`realpath` 逐级禁符号链接 + `0o600` 禁执行位 + 二进制魔数与严格 UTF-8 校验 + 禁同源 SVG/HTML 与安全响应头 + 禁递归解压 + 解码前轻量头解析校验宽高与总像素上限。

---

## FC-08 · Windows 保留设备名崩溃与空会话游标差一死循环案例

- **失效输入**：(a) 在 Windows Host 上，Guest 上传文件名为 `CON.txt`、`NUL.png`、`aux.md` 或带尾部点号空格的 `report.txt. `；(b) Guest 接入一条 `0` 条消息的空会话（`session.seq === 0` 但无事件 `cursor === -1`）或刚落盘第 1 条事件后触发断线重连补洞。
- **典型误判**：误判“用 `path.basename` 去掉 `../` 就跨平台安全了”，以及误判“`lastSeq` 直接当作下次拉取的起始偏移 `fromOffset` 不会出问题”。
- **实据锚点**：[RAW-01 P05](../../../wiki/raw/documents/01-dsh-host-session-and-remote-architecture.md#L25)；[RAW-02 P08–P09](../../../wiki/raw/documents/02-realtime-authority-transport-and-backpressure.md#L31-L33)；[RAW-03 P16](../../../wiki/raw/documents/03-remote-agent-security-and-upload-quarantine.md#L69)。
- **后果链路**：Windows 文件系统静默剥离尾点与空格且把 `CON`/`PRN`/`AUX`/`NUL`/`COM1–9`/`LPT1–9` 解析为保留设备句柄，引发写入挂起或异常崩溃；游标语义混淆则导致空会话把 `0` 误当成已读第 `0` 条事件从而永久漏推首条消息，或把闭区间 `lastSeq` 原样当半开起点重复拉取造成死循环。
- **安全替代路线**：磁盘文件名完全抛弃客户端输入、改由服务端随机 UUID 加校验后白名单后缀生成（仅将净化截断后的原名存为纯展示 JSON 字段）；协议层严格分离 `lastDurableSeq`（空会话显式 `-1`，闭区间已确认水位）与 `fromOffset = lastDurableSeq + 1`（半开请求起点），并在单元测试强制覆盖 `0` 事件与 `1` 事件边界。
