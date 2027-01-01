# `dsh-live-share` v1 技术规格说明书（SpecKit `spec.md`）

> 规格编号：`001-dsh-live-share-v1`
> 文档状态：`ALIGNED_AFTER_COUNCIL_R1_AND_LIVE_DSH_PROBE`（锚定 `PRD.md` `FROZEN_V1`、`S0` 本机探针 `#20`、3-Council 异构三席首轮盲审 `B01`–`B11` `#31`/`#32`/`#34`/`#37` 及真实 `dsh.cmd 0.3.0-rc.4 headless` 实机探针 `P0-1`–`P0-4`/`P1-1`–`P1-2` `#38`）
> 上游真源：[PRD.md](../../PRD.md) · [VISION.md](../../VISION.md) · [USER_DECISIONS.md](../../USER_DECISIONS.md)
> 配套文档：[prompt-pro-brief.md](./prompt-pro-brief.md) · [critical-prompt.md](./critical-prompt.md) · [plan.md](./plan.md) · [tasks.md](./tasks.md)

---

## 1. 北极星裁决与 `S0` 本机事实锚定

### 1.1 历史工作区交接对照与北极星决定

依据 `S0`（`#20`）对父工作区既有 `HANDOFF` 文档的只读核查，既有交接文档分属三个职责正交的兄弟插件：

| 历史交接来源 | 对应兄弟插件 | 核心职责 | 与 `dsh-live-share` 的关系 |
|---|---|---|---|
| `DSH_Plugin\HANDOFF.md` | `dsh-auto-restart`（spec 001） | 宿主自动重启、空闲看护与显式恢复会话 | 职责正交，仅复用工程交付规范 |
| `DSH_Plugin\HANDOFF-human-deep-thinking.md` | `dsh-human-deep-thinking`（spec 007） | 客户端输入区自审拦截闸门 | 职责正交，仅复用 Client UI 注入经验 |
| `DSH_Plugin\AgentOS\HANDOFF.md` | `dsh-agentos`（spec 003） | 单一 CEO 多智能体组织操作系统（`L1–L4`、WS DAG、RSI、监控台、Avatar） | 职责正交、同级可组合；绝不侵入其内核 |

北极星正式裁决（*保留工程治理纪律，确立 `PRD.md` 为唯一产品北极星*）：
- *保留的工程纪律*：独立同级 Cordis 插件仓库、零第三方运行时 npm 依赖、Node `>= 22` 纯 ESM、单元测试 + 真实双进程/真浏览器 E2E + 故意失败阴性自证、不可变版本化交付目录（`deliverables/v1.0.0/`）、严守「本机双进程验证 vs 物理第二台电脑实测」诚实边界、绝不修改用户真实 DSH Desktop 配置目录。
- *确立的产品北极星*：完整交付冻结版 [PRD.md](../../PRD.md) 定义的 `dsh-live-share` `v1` 双模式一体插件（`Host` + `Client`）——具体网卡 IP 绑定（LAN TOFU-TLS / Tailscale WireGuard）、当前 workspace 全量历史与新建 session 自动实时同步（`G4=A`）、Guest 独立纯对话框零其他插件污染（`G2=B`）、同等 Host 权限与原生打断透传（`G3=A` + `G5=B`）、多模态与文件输入输出全部持久化落盘 Host 并过隔离消毒防线（`G6=C` + `G8=B`）、当前 workspace 作用域附件代理（`FR-06`）、256-bit 一次性配对与无感续连（`G7=A`）以及四步原子一键急停（`FR-09`）。

### 1.2 `S0` 本机运行环境与 Cordis 扩展点实证事实

以下事实已由 `S0`（`#20`）与首轮三席核查（`#34`）在当前开发主机与本地 `.scratch` 源码快照中核实，直接约束本规格设计：

1. *运行时版本*：Node `v22.16.0`；Python `3.13.12`；Playwright Chromium 可执行程序存在（`C:\Users\yuhang\AppData\Local\ms-playwright\chromium-1243\chrome-win64\chrome.exe`）。
2. *本机网络接口实况*：
   - `以太网`：`192.168.1.80/24`（可用 LAN IPv4）；
   - `Tailscale`：`169.254.83.107/16`（APIPA 链路本地占位地址，说明当前主机 Tailscale 虚拟网卡尚未分配 `100.64.0.0/10` 可路由地址）；
   - `Loopback Pseudo-Interface 1`：`127.0.0.1/8`（回环地址）；
   - `vEthernet (Default Switch)`：`172.22.160.1/20` 与 `vEthernet (WSL)`：`172.30.240.1/20`（本机虚拟交换机）。
   - *规格强制影响*：网卡枚举器必须严格按 `100.64.0.0/10` 识别活跃 Tailscale 地址，并明确将 `169.254.0.0/16`（IPv4 APIPA）与 `fe80::/10`（IPv6 链路本地）归类为不可跨机路由的 `other` / 非推荐接口，严禁误推荐给用户绑定。
3. *已核实 Cordis 4 宿主与 Client UI 真实 API（含 `B07`/`B08`/`B09` 与真实 `dsh.cmd 0.3.0-rc.4` 实机探针 `P0-1`/`P0-2` 校准）*：
   - *Cordis 4 致命兼容规则（`P0-1`）*：真实 Cordis 4 将对象形式 `inject` 的每个键均视为必填服务名，*不存在 `{ optional: [...] }` 语法*（使用对象键 `optional` 会导致插件永久 `pending (waiting for service: optional)` 永不激活）。`lib/index.js` 必须导出 `export const inject = []`，并通过 `ctx.get?.("sessions")`、`ctx.get?.("agents")`、`ctx.get?.("sessionController")` 与 `ctx.inject?.(["webServer"], ...)`（或 `ctx.get?.("webServer")`）动态获取可选服务，且全部 HTTP/HTTPS 服务、WS 套接字与定时器必须在 `ctx.effect` 清理回调中彻底关闭以保证 `dsh headless` 零句柄残留干净退出；
   - 宿主侧 `dsh-session` 的 `ctx.sessions.list()` 接受 *0 个参数*并返回跨全工作区的活跃 `Session` 实例（字段/方法为 `.id`、`.seq`、`.meta`、`.header`、`.deriveMessages()`、`.append(...)`，无 `.sessionId`/`.title`），且不含磁盘冷会话（需按 `cwd`/`.meta`/`.header` 及可选 `sessionQuery.listSessions()` 严格过滤当前 workspace）；
   - 宿主侧 `dsh-api-session-controller` 暴露 `prompt(request, source)` 与 `cancel({ sessionId })`（非 `sendPrompt`）；`ctx.agents.get(sessionId)` 返回的 `Agent` 暴露 `followup({ content: [{ type: "text", text }], source: { kind: "user", ... } })`、`steer(...)`、`cancel({ kind: "user" }, { keepInbox })`、`whenIdle()`、`agent.session`（非 `agent.send()`/`agent.abort()`）；必须通过 `ctx.on("session/event", ...)` 与 `ctx.on("agent/assistant-stream", ...)` 订阅 Host 本地发言与实时回复流；
   - 宿主侧 `dsh-host-webserver` 的 `register()` 默认 `auth: "required"`，若供本机只读状态查询必须显式声明 `auth: "anonymous"`，避免在未配置远端认证策略时返回 `503`；
   - 客户端侧 `dsh-client-ui-sidebar-right` 在无打开本地会话时不会渲染 `sidebar.right.pane.tab`；因此 Guest 入口必须在 `sidebar.panellist` + `main` 提供*无须打开本地会话即可直接进入*的独立入口（`sidebar.right.pane.tab` 仅作可选补充），且 `package.json` 的 `dsh.client.inject` 显式列出 `["@deepseek-ai/dsh-client-ui-layout", "@deepseek-ai/dsh-client-ui-sidebar", "@deepseek-ai/dsh-client-ui-sidebar-right", "@deepseek-ai/dsh-client-ui-settings"]`，同时*零注入 `sessions` 或 `conversation`*，并在 `client` 模式隐藏 `HostControlSection`。
4. *本机 DSH 安装态（只读确认，严禁改动）*：`C:\Users\yuhang\.dsh\profiles\desktop` 与本地 Desktop 程序目录均存在；`dsh` CLI 不在全局 `PATH` 中。

---

## 2. 签字决策、架构红线与威胁模型前提澄清

### 2.1 `G0–G8` 签字值落地矩阵

用户已于 `2026-12-26` 签字冻结 [USER_DECISIONS.md](../../USER_DECISIONS.md) 与 [PRD.md](../../PRD.md)，本规格按以下边界精确落地：

| 闸门 | 签字锁定值 | 本规格强制落地行为 | 绝不可削弱的配套安全底线 |
|---|---|---|---|
| `G0` | `A`（完全自研双模式一体插件） | 单仓交付 Host + Client 双模式，零三方 npm 依赖 | 不依赖未核实官方私有包或公共中继 |
| `G1` | `A（增强）`（LAN + Tailscale/ZeroTier 直连） | 绑定具体网卡 IP，支持用户填入自有公网/隧道地址与控制面重绑 | 严禁监听 `0.0.0.0` / `::`；禁 mDNS 广播 |
| `G2` | `B`（须安装本插件以 Client 模式接入） | `cordis.patch.yml` 与 `lib/index.js` 默认 `mode: "client"`（安全默认值）；Guest 通过无本地会话依赖的独立面板 + `127.0.0.1` 回环桥直连 | 默认不触碰 Guest 宿主 runtime；零注入 `sessions`/`conversation`，零触发 Guest 本地 Agent 与其他插件 |
| `G3` | `A`（同等权限） | 不设逐次弹窗审批；Guest 消息直接触发 Host 同等工具/Agent | 强制 256-bit 加密配对、Host 常驻「同等权限已连入」警示、四步原子急停、不可伪造来源标记 |
| `G4` | `A`（全量当前 workspace，脱敏归 DSH） | 自动同步当前共享 workspace 全部历史与新建 session，不做内容脱敏 | 附件代理与 prompt 附件解析严格锁死在*当前共享 workspace* 内；Host 凭据状态目录迁出共享 workspace；裁剪 `host.home`、`absolutePath`/`filePath` 与越界 `parentSessionId` |
| `G5` | `B`（透传原生 DSH 自由发言与打断） | 不自造插件层 FIFO 阻塞队列，直接转发 `prompt`/`cancel`/`steer` 并原样透传 `TOOL_OUTCOME_UNKNOWN` | 强制必填 `clientMsgId >= 8` 字符、按 `${deviceId}:${sessionId}:${clientMsgId}` 隔离作用域、异常自动回滚 `abort()`、进行中重复返回 `409 PROMPT_IN_PROGRESS` |
| `G6` | `C`（多模态与文件全部落盘保留 Host） | 持久化写入 `<workspace>/.dsh-live-inbox/<sessionId>/`，断链不删，供 Host Agent 直接读取 | 强制防 `../`/空字节/ADS、禁符号链接、Windows 保留名净化、`20 MB` 限额、魔数校验、像素头防爆、原子 `.part` 与非可执行响应头 |
| `G7` | `A`（最开放但是安全） | 256-bit 一次性票据（`120 s` TTL）兑换设备令牌，后续重启自动无感续连；LAN 走纯 Node TOFU-TLS，Tailscale 走 WireGuard | Host 仅存 SHA-256 摘要、禁 URL `?token=`、TLS 握手强制校指纹防 MITM、`lastDurableSeq` 先跟后页补洞 + 仅按积压背压 + 四步原子急停（含在途 REST 追踪） |
| `G8` | `B`（`v1` 一次含文本与多模态文件） | 单里程碑交付完整多模态与 8 类安全负向测试 | 双轨验收入账：本机双进程自动化与物理两机现场实测分列 |

### 2.2 不可打破的 6 条红线（源自 [PRD.md](../../PRD.md) §5）

1. *`RL-01` Host 单一写入真相（`INV-1`）*：仅 Host 侧追加写事件并分配单调 `SessionSeq`；Guest 绝不本地写会话日志或执行 CRDT 合并。
2. *`RL-02` Guest 零其他插件污染（`INV-2`）*：安装默认走 `mode: "client"`，Guest 端只运行 `dsh-live-share` Client 面板与 `127.0.0.1` 回环桥，本地 Agent 与其他插件触发数严格为 `0`。
3. *`RL-03` 严禁跨 Workspace 附件越权*：绝不向 Guest 透传原生 `session/attachment` 或 `/api/file`；prompt 仅接收附件 ID 并由服务端校验归属；任何非当前共享 workspace 的 `attachmentId` 一律返回 `403 CROSS_WORKSPACE_FORBIDDEN`。
4. *`RL-04` 上传落盘绝不越界污染源码或打爆内存（`INV-4`）*：文件只能写入经 `lstat`+`realpath` 校验的隔离收件箱；源码目录零非预期写入；解码前阻断像素炸弹与伪造类型。
5. *`RL-05` 严禁明文免密暴露*：严禁业务端口监听 `0.0.0.0`/`::`、严禁控制端口离开本机回环（校验 `controlHost` 与 `req.socket.remoteAddress`）；严禁未配对第三设备接入；严禁跳过 TOFU 指纹校验。
6. *`RL-06` 急停必杀全量存量连接与在途请求（`INV-3`）*：踢人或停止共享严格执行「持久化写吊销表 -> 同步强杀全部追踪的 WS、上传流与在途已认证 REST 套接字，并中止该设备触发的运行中任务 -> 拦截所有后续握手及在途副作用前复检 -> 写审计元数据」。

### 2.3 威胁模型前提澄清（`OPUS-08` · `G3=A` 同等权限边界声明）

为防止安全测试被错误解读为“操作系统级沙箱隔离”，本规格在此显式声明 `G3=A` 下的威胁模型前提：

- *信任前提*：用户在 [USER_DECISIONS.md](../../USER_DECISIONS.md) 已显式拍板 `G3=A`（同等权限），即*任何已完成配对的 Guest 设备均拥有在 Host 上触发文件读写、Shell 命令与 Host 已装插件的能力*，等价于本人双机或完全信任协作者的远程操作终端。
- *边界真正防范的对象*：在 `G3=A` 前提下，`FR-06`（当前 workspace 作用域附件代理）、`G4` 会话过滤、prompt 附件服务端解析、`absolutePath` 裁剪以及 `.dsh-live-inbox` 上传隔离防线，旨在阻断：
  1. *非预期的跨 workspace 意外信息泄露*（例如误传原生全局附件库或宿主机目录路径）；
  2. *未授权第三设备的非法接入与中间人窃听*（依靠 256-bit 票据、SHA-256 令牌、TOFU-TLS 指纹锁定与控制面回环校验）；
  3. *格式畸形/路径穿越/像素炸弹上传造成的宿主破坏或 OOM*；
  4. *撤销信任后的瞬时止损*（依靠四步原子急停与在途 REST 复检）。
- *边界不承诺的对象*：上述插件层校验*并不构成*针对「已持有合法配对令牌且主观恶意的 Guest」的 OS 级权限围堵——一旦某已配对设备变为不可信，Host 必须立即点击「踢出设备」或「一键急停」永久吊销其令牌；自动化安全测试证明的是插件自身 HTTP/WSS/上传接口的边界完整，绝不得误读为已封锁 `G3=A` 下的原生 Shell 能力。

---

## 3. 功能规格详述（`FR-01`–`FR-10` · 含三席收敛加固）

### `FR-01` · Host 共享启停、具体网卡绑定、控制面回环安全与纯 Node 22 TOFU-TLS

- *业务端口网卡校验（`validateBindHost`）*：
  - 严格拒绝空字符串、`0.0.0.0`、`::`、`0:0:0:0:0:0:0:0`、`::ffff:0.0.0.0`、`*` 以及非合法 IP 字面量（调用 `net.isIP(host) === 0` 即抛出可读错误 `INVALID_BIND_HOST`）。
  - 允许具体 IPv4 / IPv6 地址（含物理 LAN IP、Tailscale `100.64.0.0/10` 以及供本地自动化测试使用的 `127.0.0.1` / `::1`）。
- *网卡枚举（`listCandidateInterfaces`）*：
  - 读取 `os.networkInterfaces()`，分类为 `kind: "tailscale" | "lan" | "loopback" | "other"`：`100.64.0.0/10` -> `"tailscale"`；RFC1918 私网 -> `"lan"`；`127.0.0.0/8` / `::1` -> `"loopback"`；`169.254.0.0/16`（APIPA）与 `fe80::/10` -> `"other"`（不可作为默认跨机推荐地址）。
- *控制面严格回环约束（`OPUS-06` + `HYDROGEN-03`）*：
  - Host 本地控制服务器只允许绑定 `127.0.0.1` 或 `::1`（若配置传入任意非回环 `controlHost` 立即抛出拒绝错误），并在每个请求入口同时校验 `req.socket.remoteAddress` 为本机回环（`127.0.0.1` / `::1` / `::ffff:127.0.0.1`）以及 `Host` / `Origin` 头，杜绝局域网设备伪造 `Host` 头访问控制面铸造配对票据。
  - 控制面提供 `POST /control/rebind`（在线重绑 Host HTTPS/WSS 监听网卡 IP）与 `POST /control/restart`（在 `emergencyStop` 后重新复位并恢复共享）；若 `controlServer.listen` 绑定失败（如 `EADDRINUSE`），必须同步关闭已创建的 `httpsServer` 防止句柄泄漏。
  - Host 控制面板内联渲染*离线确定性 SVG 配对二维码/矩阵卡片*，零外链且可直接扫码或一键复制。
- *纯 Node 22 自签证书与重启持久化（`generateSelfSignedCert` + `P0-3`）*：
  - 仅用 `node:crypto` 生成 ECDSA P-256（`prime256v1`）密钥对与 RFC 5280 ASN.1 DER X.509 v3 自签证书（`cA: FALSE`、`serverAuth`、CSPRNG 序列号、SAN 含 `IP:<hostIp>` + `IP:127.0.0.1` + `DNS:localhost`），返回 `{ keyPem, certPem, fingerprintSha256 }`。
  - *重启证书复用（`P0-3`）*：Host 将 `{ keyPem, certPem, fingerprintSha256, host }` 以原子写入（`0o600`）持久化保存至 Host 状态目录 `tls-cert.json`（与 `pairing-store.json` 同目录）；Host 重启时只要绑定 `host` 一致且证书仍在有效期内即复用既有证书与指纹，保证已配对 Guest 在 Host 重启后可无缝自动重连而不触发 `TLS_FINGERPRINT_MISMATCH`；仅当绑定的 IP 变化或用户显式轮换证书时才重新签发。
- *一次性配对串（`createPairingString` / `parsePairingString`）*：
  - 格式：`dshls://v1/<base64url-json>`，绝不在 URL 查询参数传递 `?token=`（若请求 URL 含 `?token=` 立即返回 `400 TOKEN_IN_QUERY_FORBIDDEN`）。

### `FR-02` · 当前 Workspace 全量会话自动实时同步（`G4=A` + `B07`）

- 开启共享后，Host 侧向已认证 Guest 暴露当前共享 `workspaceId` 下*全部既有历史 session 与后续新建 session*（摘要字段：`sessionId`, `title`, `createdAt`, `updatedAt`, `status`, `lastDurableSeq` [同步保留 `lastSeq` 兼容别名]）。
- 真实 Cordis 适配器（`createCordisWorkspaceRuntime`）必须调用无参 `sessionsSvc.list()`，按 `session.header?.cwd` / `workspaceRegistry` 过滤当前 workspace 成员（并兼容 `sessionQuery.listSessions()` 补充磁盘冷会话），映射真实 `.id` / `.header` / `.seq`，读取初始事件并订阅 `session/event` 与 `agent/assistant-stream`，确保 Host 本机发言与模型输出实时推送至 Guest；*严禁调用已弃用的全量同步快照接口 `snapshotEvents()`*。
- Host 侧新建会话时，实时向所有活跃 Guest 广播脱敏后的 `session/added` 帧，目标同步延迟 `<= 2 s`（本机双进程可即时达成；物理两机待实测）。

### `FR-03` · Guest 独立纯对话面板与结构级零插件隔离（`G2=B` + `B08` + `OPUS-07`）

- *安全默认模式（`B08`）*：`cordis.patch.yml` 与 `lib/index.js` 默认 `mode: "client"`（且 `autoStartHost: false`）。在 Guest 电脑安装本插件后，不经显式 Host 启用配置绝不实例化 `LiveShareHostService` 或访问 Guest 本地 `ctx.sessions` / `sessionController` / `agents` / `webServer`。
- *无本地会话依赖挂载（`B08`）*：`package.json` 的 `dsh.client.inject` 显式声明 `["@deepseek-ai/dsh-client-ui-layout", "@deepseek-ai/dsh-client-ui-sidebar", "@deepseek-ai/dsh-client-ui-sidebar-right", "@deepseek-ai/dsh-client-ui-settings"]`（仍严格*零注入 `sessions` 或 `conversation`*）。`lib/client.js` 在 `sidebar.panellist` + `main` 注册无需打开 Guest 本地会话即可直接访问的独立纯对话面板（`sidebar.right.pane.tab` 作为可选补充），并在 `client` 模式隐藏 `HostControlSection`。
- *回环桥安全隔离（`OPUS-07`）*：`LiveShareClientBridge` 仅绑定 `127.0.0.1` 并强制校验 `Host`/`Origin` 与回环 `remoteAddress`；`/local/attachments/:aid` 转发附件时强制保留 `Content-Security-Policy: default-src 'none'; sandbox`、`X-Content-Type-Options: nosniff`、`Cache-Control: private, no-store` 与 `Content-Disposition: attachment`，防止回环同源执行脚本。
- Guest UI 仅呈现极简纯对话框（配对区、连接态胶囊、会话列表与 `+ 新建会话`、消息流与 `[Host]`/`[Guest]` 徽章、图片预览、多模态输入框与打断按钮）。

### `FR-04` · 同等权限执行、原生打断透传、强制幂等与服务端附件解析（`G3=A` + `G5=B` + `B02` + `B04` + `B11`）

- Guest 发起 `POST /api/sessions/:sid/prompt` 时：
  1. *必填幂等键（`HYDROGEN-06`）*：请求体必须提供长度 `>= 8` 字符的 `clientMsgId`；缺失或过短一律拒绝返回 HTTP `400 { error: "INVALID_CLIENT_MSG_ID" }`。
  2. *按设备与会话隔离作用域且可回滚的幂等账本（`SONNET-02`）*：
     - 服务端将幂等键规范化为 `${deviceId}:${sessionId}:${clientMsgId}`（防止不同设备碰撞或窥探他人结果）；
     - 受理入口调用 `ledger.begin(scopedKey, meta)`：若命中已完成记录（`status === "completed"`），返回 `200` 及缓存结果（`duplicate: true`）；若命中仍在处理中记录（`status !== "completed"`，`inProgress: true`），必须返回 HTTP `409 { error: "PROMPT_IN_PROGRESS" }`，绝不返回假成功 `200`；
     - 在异步附件准备、前置钩子（`onBeforePromptDispatch`）及 `submitPrompt` 外层包裹 `try/catch`，一旦失败立即调用 `ledger.abort(scopedKey)` 删除未完成记录，确保客户端随后重试同一 `clientMsgId` 可正常执行而不会静默丢消息；
     - 异步准备完成后、写入会话前调用 `ledger.confirmAfterPrep(scopedKey)` 二次复检，并复检设备令牌未被吊销（见 `FR-09`）。
  3. *仅接受附件 ID 并由服务端解析（`OPUS-02`）*：`body.attachments` 仅允许传入附件 ID 列表（字符串或 `{ id }` 对象，严禁采信客户端传入的 `absolutePath` / `filePath` / 任意元数据）。Host 逐条调用 `runtime.getAttachmentMeta(workspaceId, id)` 核验归属，凡未知或跨 workspace ID 一律拒绝返回 `403 CROSS_WORKSPACE_FORBIDDEN`，仅向运行时转发 Host 自行构造的受控附件描述符。
  4. *真实 Cordis / 运行时派发与打断透传*：调用真实 `sessionController.prompt({ sessionId, text, attachments, ... }, abortSignal)` / `cancel({ sessionId })` 或 `agent.followup`/`steer`/`cancel(cause, { keepInbox: true })`（并在 `InMemoryWorkspaceRuntime` 中使用 `path.relative` + `win32` 大小写无关校验阻断 `write_file` 目录前缀绕过与绝对路径，`OPUS-03`）。原样透传原生 `TOOL_OUTCOME_UNKNOWN` / `TOOL_NOT_STARTED`。
  5. *不可伪造来源标记（`HYDROGEN-07` 对齐）*：Host 在落盘前强制覆盖客户端来源字段；出站事件携带规范化来源标识 `provenance`（支持展示标签字符串 `"Host" | "Guest"`，并配套服务端签发的 `deviceId` / `deviceName` 或等价结构化对象 `{ origin: "host" | "guest", deviceId, deviceName }`，确保线缆层与 UI `[Host]`/`[Guest]` 徽章 1:1 对齐且绝不与 Host 消息合并入同一 `UserMessage`）。

### `FR-05` · 多模态与文件持久化落盘 Host 与七道安全防线（`G6=C` + `G8=B` + `HYDROGEN-07`）

- Guest 通过 `POST /api/sessions/:sid/uploads` 上传文件；文件名头以 `x-dshls-filename` 为主标准头，同时兼容接受 `x-file-name` 别名（`HYDROGEN-07`）。
- 合法文件统一持久化落盘至 Host `<workspace>/.dsh-live-inbox/<sessionId>/<uuid><safeExt>`，返回收据 `{ id, storedName, safeOriginalName, relativePath, sizeBytes, detectedKind, sha256, dimensions, persistedOnHost: true }`（对 Guest 响应与出站事件严格裁剪 `absolutePath` 与 `filePath`；Host 内部运行时可由收件箱根与 `relativePath` 解析磁盘位置）。
- 断线重连或停止共享后，已落盘文件*保留在 Host 磁盘不自动删除*。
- 七道强制硬防线（`UploadQuarantine`）：
  1. `sessionId` 严格 `[A-Za-z0-9_-]{1,64}`；拒斥 `..`、`/`、`\`、空字节 `\0`、NTFS 备用数据流冒号 `:` 与控制字符；
  2. `WINDOWS_RESERVED_RE` 净化 `CON`/`PRN`/`AUX`/`NUL`/`COM1–9`/`LPT1–9` 与尾点/尾空格，磁盘仅使用 `<uuid><validatedExt>`；
  3. 写入前逐级 `lstat()` + `realpath()` 阻断任何符号链接或 Windows Directory Junction 逃逸（`SYMLINK_ESCAPE_REJECTED`）；
  4. 单文件默认上限 `20 MB`（流式超限立即中断返 `413`），原子 `<uuid>.part` 写入（`0o600`）后 `rename` 生效；
  5. `detectMagicType` 校验 PNG/JPEG/GIF/WebP/PDF/ZIP 魔数与严格 UTF-8，拦截伪装扩展名（`MAGIC_MISMATCH`）及活跃 SVG/HTML 脚本内容；
  6. `inspectImageDimensions` 解码前解析 PNG IHDR / JPEG SOF / GIF / WebP 尺寸，超 `8192 px` 边长或 `25_000_000 px` 总像素一律拒斥（`IMAGE_PIXEL_BOMB`）；
  7. `getSafeDownloadHeaders` 统一返回 `Content-Disposition: attachment`、`X-Content-Type-Options: nosniff`、`Cache-Control: private, no-store`（SVG 降级为 `application/octet-stream`）。

### `FR-06` · 当前 Workspace 作用域附件代理与元数据裁剪（`B02` + `OPUS-02` + `P1-2`）

- `WorkspaceAttachmentProxy` 唯一负责 Guest 侧附件读取（`GET` 与 `HEAD` `/api/attachments/:aid`，`P1-2`），绝不降级调用原生 `session/attachment` 或 `/api/file`。
- 非当前共享 `workspaceId` 的 `attachmentId` 一律返回 HTTP `403 { error: "CROSS_WORKSPACE_FORBIDDEN" }`。
- 合法附件响应强制携带 `Cache-Control: private, no-store`、`X-Content-Type-Options: nosniff` 与安全 `Content-Disposition: attachment`。
- 握手 `ready` 帧经 `sanitizeHandshakePayload` 裁剪 `host.home`、`hostHome`、`env` 与跨区路径；所有出站事件经 `sanitizeSessionEvent(evt, allowedSessionIds)` 裁剪 `host.home`、越界 `parentSessionId` 以及*递归裁剪 `attachments` 数组与嵌套元数据中的 `absolutePath` 和 `filePath`*（`OPUS-02`）。

### `FR-07` · 配对、凭据与证书持久化隔离、TOFU-TLS 加密与无感续连（`G7=A` + `OPUS-05` + `P0-3` + `P0-4` + `P1-1`）

- *状态与证书目录隔离出共享 Workspace（`OPUS-05` + `P0-3` + `P1-1`）*：Host 默认状态目录（同时保存 `pairing-store.json` 与 `tls-cert.json`）位于共享 workspace 之外的 `path.join(process.env.DSH_HOME || path.join(os.homedir(), ".dsh"), "live-share", sanitizeId(workspaceId))`（测试或部署可通过 `options.stateDir` / `options.storePath` 覆盖），既保证共享仓库零 git 污染，又防止凭据与吊销账本落入 `G4=A` 共享目录内；Host 重启复用 `tls-cert.json` 保障已配对 Guest 无感自动重连。
- *一次性票据与哈希化设备令牌*：256-bit 票据默认 `120 s` TTL、单次兑换即废；Host 仅落盘 `sha256Hex(ticket)` 与 `sha256Hex(deviceToken)`，校验采用常量时间 `timingSafeEqualHex`。
- *TOFU-TLS 指纹强制锁定*：Guest Node 连接在 TLS `secureConnect` 阶段、发送任何 HTTP/WS 字节之前，必须读取 `socket.getPeerCertificate(true).fingerprint256` 并与已锁定指纹做常量时间精确比对，不匹配立即销毁套接字并抛出 `TLS_FINGERPRINT_MISMATCH`（零凭据外泄给 MITM 节点）。
- *无感续连、显式断连与干净退避（`B06` + `P0-4` / `SONNET-04` / `SONNET-05` / `SONNET-08`）*：
  - `LiveShareClientBridge` 维护单飞连接锁（single-flight）与连接代际号（`_connectGen`），在每次 `await` 之后复检 `stopped || revoked || userDisconnected || gen !== _connectGen`，发现失效立即 `tlsSocket.destroy()` 防泄漏；
  - 显式超时：TLS/WS 握手 `8000 ms`、`ready` 帧等待 `15000 ms`、上游 HTTP 请求 `15000 ms`；
  - 仅在 `ready` 且 `_backfillAllSessions()` 全部成功后才重置 `reconnectAttempt = 0`；指数退避上限提升至 `30_000 ms` 并采用全抖动（full jitter）防惊群；
  - 遇到终端状态码 `400` / `401` / `403` / `426` 立即停止重连循环；
  - `POST /local/disconnect` 设置 `userDisconnected = true` 并取消重连定时器以保持断开态；新增 `POST /local/reconnect` 清除 `userDisconnected = false` 并显式发起重连（`P0-4`）。

### `FR-08` · 游标三态、先跟后页健壮补洞、入站帧硬化与积压驱动背压（`B03` + `B05` + `SONNET-01/03/06/07`）

- *游标三态严格分离（`CursorTracker`）*：`SessionSeq`（闭区间 `>= 1`）、`SessionLogOffset`（半开 `>= 0`）、`SessionSeqCursor`（空会话显式 `-1`，拒绝将 `0` 当空会话游标）。
- *健壮的先跟后页补洞（`B03` / `SONNET-01` / `HYDROGEN-04`）*：
  - `_backfillSession` 包裹在 `try/catch/finally` 中，任何异常路径均保证重置 `st.backfilling = false`；在 `reconcileFollowAndTail` 成功完成前不得提前 `splice` 丢弃 `st.buffer`；上游非 `200` 响应或触发分页安全上限时必须抛出错误而非静默截断；
  - WS `ready` 回调中的 `this._backfillAllSessions()` 必须串联 `.catch(err => ...)` 拒绝连接并干净关闭 WS，彻底杜绝 Node 22 `UnhandledPromiseRejection` 崩溃。
- *RFC 6455 入站硬化与 O(n) 解析（`B05` / `SONNET-06` / `SONNET-07`）*：
  - `WsFrameParser` 采用分块数组 + 总字节计数（仅在拼装完整帧头/载荷时执行一次合并），保证碎片流解析复杂度为 `O(n)`；
  - Host 侧实例化 Guest `LiveWebSocketConnection` 时强制传入 `requireMasked: true`（遵循 RFC 6455 §5.1，收到未掩码客户端帧立即以关闭码 `1002` 断开）与 `maxFrameBytes = 64 * 1024`（`64 KiB` 入站帧硬上限，因为客户端上行仅需轻量控制/ack 帧，彻底堵死 4 MiB 慢滴 DoS）；
  - `_handleFrame` 循环逐帧检查 `closed || evicted`，严禁对同一 TCP 包内紧随 Close/驱逐帧之后的残留帧触发事件；绝不在网线上发送 RFC 6455 保留关闭码 `1005`；`close()` 内置 `3000 ms` 强制 `socket.destroy()` 兜底定时器防对端不发 FIN 导致套接字泄漏。
- *仅按积压驱逐的背压与超大持久帧 `event-ref` 降级（`B05` / `SONNET-03`）*：
  - 严禁协商 `permessage-deflate`（收到 RSV1 置位立即拒斥）；周期 Ping/Pong 心跳（`heartbeatMs = 2000`，`maxMissedPongs = 2`）+ `ackSeq` 追踪；
  - 软水位线 `softLimitBytes = 256 KiB`：仅丢弃/合并 `ephemeral: true`（`live-chunk` / `assistant/live-chunk`）瞬时帧；
  - 硬水位线 `hardLimitBytes = 1 MiB` 或阻塞 `> 5000 ms`：*仅依据已有发送积压（`bufferedBefore >= hardLimitBytes`）判定慢消费者并触发 `"evicted"` 驱逐*，严禁在 `bufferedBefore === 0` 时因单条合法大事件超过 `1 MiB` 误杀健康连接；
  - 当单条持久化广播事件序列化长度超过 `hardLimitBytes` 时，Host 改发轻量 `{ type: "event-ref", sessionId, seq }` 帧通知 Guest，Guest 收到 `event-ref` 后通过 HTTP `GET /api/sessions/:sid/events?afterSeq=...` 无损拉取完整事件。

### `FR-09` · Host 态势警示与四步原子一键急停/踢人（`B01` + `OPUS-01` + `HYDROGEN-07`）

- Host 控制面板常驻清晰状态条，醒目标注「同等权限已连入」与在线设备列表（显示格式化可读时间戳），提供单设备「踢出」、全局「一键急停（停止共享）」以及停享后的「重新启用共享（`POST /control/restart`）」。
- `AtomicKillSwitch` 不仅追踪每个设备的活跃 WS 连接与上传流，还必须通过 `trackRequest(deviceId, req)` / `untrackRequest(deviceId, req)` *追踪该设备全部在途已认证 REST 请求套接字*，并提供 `isDeviceKilled(deviceId)`、`resetKillState()`/`rearm()` 与 `onKickDevice(deviceId)` / `onEmergencyStop()` 回调钩子。
- Host 侧所有带副作用路由（`prompt`、`uploads`、`createSession`、`cancel`）必须在*读完请求体之后*以及*每一次实际副作用调用之前*（`submitPrompt`、`saveBuffer`、`registerAttachment`、`createSession`、`cancel`）再次复检 `store.verifyDeviceToken(token)`、`!killSwitch.isKilled()` 与 `!killSwitch.isDeviceKilled(deviceId)`，彻底封死「先发请求头、急停后再发请求体」的 `OPUS-01` 竞态绕过漏洞。
- 四步原子序（目标耗时 `<= 1 s`）：
  1. 持久化写入吊销表（`revokeDevice` / `revokeAll`）；
  2. 立即同步调用底层 `socket.destroy()` 强杀该设备全部追踪的 WS 套接字、上传流与在途 REST 请求套接字（可选尽力通知但不阻塞强杀），并通过回调中止该设备正在执行的 Host 任务；
  3. 置吊销/停享态阻断一切新握手及在途复检（返回 `401 DEVICE_REVOKED`）；
  4. 落盘最小元数据审计日志（零明文令牌、零聊天正文）。

### `FR-10` · 协议版本协商（含 `P1-2` 严格头校验）

- `PROTOCOL_VERSION = 1`。
- 配对兑换请求体须含 `protocolVersion: 1`；`WS /ws` 升级请求*强制要求携带* `x-dshls-protocol-version: 1`（缺失或不匹配均立即拒连返回 `426 PROTOCOL_VERSION_MISMATCH`，`P1-2`）；普通认证 HTTP 请求若带该头不等于 `1` 立即拒斥。
- 主版本不兼容一律返回 HTTP `426 Upgrade Required`（`{ error: "PROTOCOL_VERSION_MISMATCH", expected: 1, received }`）或 WS 升级阶段 `426` / 关闭码 `4002`，Guest 收到 `426` 视作终端错误立即停止重连，严禁静默降级。

---

## 4. 线缆协议与端点契约（Wire Protocol · 收敛对齐版）

### 4.1 Host HTTPS + WSS 端点表

| Method & Path | 认证方式 | 核心请求参数 / 头 | 成功响应 | 典型拒绝码 |
|---|---|---|---|---|
| `POST /api/pair/redeem` | 一次性 256-bit `ticket` | JSON `{ ticket, deviceName, protocolVersion }` | `200` `{ deviceId, deviceToken, workspaceId, workspaceName, protocolVersion }` | `400` 缺参、`401` 无效/过期/已用票据、`426` 版本不兼容 |
| `GET /api/sessions` | `Authorization: Bearer <deviceToken>`（禁 `?token=`） | 可选 `x-dshls-protocol-version: 1` | `200` `{ workspaceId, workspaceName, sessions: [...] }` | `400 TOKEN_IN_QUERY_FORBIDDEN`、`401`、`426` |
| `POST /api/sessions` | `Authorization: Bearer <deviceToken>` + 副作用前二次复检 | JSON `{ title }` | `201` `{ session }`（广播 `session/added`） | `400`、`401` |
| `GET /api/sessions/:sid/events` | `Authorization: Bearer <deviceToken>` | Query `afterSeq=<n>&limit=<k>` | `200` `{ sessionId, events: [...], lastDurableSeq, lastSeq }`（已裁剪 `host.home`、`absolutePath`/`filePath`、越界 `parentSessionId`） | `401`、`403` 跨区会话、`404` |
| `POST /api/sessions/:sid/prompt` | `Authorization: Bearer <deviceToken>` + 追踪请求 + 副作用前二次复检 | JSON `{ clientMsgId (>=8 字符必填), text, attachments?: [id \| {id}] }` | `200` `{ ok: true, accepted: true, duplicate, seq, eventId, result }` | `400 INVALID_CLIENT_MSG_ID`、`401`、`403 CROSS_WORKSPACE_FORBIDDEN`、`409 PROMPT_IN_PROGRESS` |
| `POST /api/sessions/:sid/cancel` | `Authorization: Bearer <deviceToken>` + 副作用前二次复检 | JSON `{ reason?, keepInbox? }` | `200` `{ cancelled: true, outcome }` | `401`、`403` |
| `POST /api/sessions/:sid/uploads` | `Authorization: Bearer <deviceToken>` + 追踪流 + 落盘/注册前二次复检 | Header `x-dshls-filename`（主头，兼容别名 `x-file-name`）、`content-type` + 原始字节流 | `201` `{ id, storedName, safeOriginalName, relativePath, sizeBytes, detectedKind, sha256, dimensions, persistedOnHost: true }`（无 `absolutePath`） | `400` 路径/保留名/ADS/魔数/像素炸弹/活跃 SVG、`401`、`413` 超 `20 MB` |
| `GET` / `HEAD /api/attachments/:aid` | `Authorization: Bearer <deviceToken>` | 经 `WorkspaceAttachmentProxy` 强校验（支持 `HEAD` 预检，`P1-2`） | `200` 字节流（`HEAD` 无响应体）+ `Cache-Control: private, no-store` + `X-Content-Type-Options: nosniff` + `Content-Disposition: attachment` | `401`、`403 CROSS_WORKSPACE_FORBIDDEN`、`404` |
| `WS /ws` | 升级头 `Authorization: Bearer <deviceToken>` + 必填 `x-dshls-protocol-version: 1`（缺失/错版均返 `426`，禁 `?token=`） | RFC 6455 握手；Host 强制 `requireMasked: true`、`maxFrameBytes: 64 KiB`、禁 `permessage-deflate` | `101 Switching Protocols` -> 推送脱敏 `ready` 帧 | `400`、`401`、`426`、急停 `socket.destroy()` |

### 4.2 WebSocket 应用帧结构（UTF-8 JSON Text Frame `opcode 0x1`）

| 方向 | `type` 字段 | 持久性 | 关键载荷字段 | 备注 |
|---|---|---|---|---|
| Host -> Guest | `ready` | 控制帧 | `{ protocolVersion: 1, workspaceId, workspaceName, deviceId, sessionsCount, sessions }` | 经 `sanitizeHandshakePayload` 剔除 `host.home`/`env` |
| Host -> Guest | `session/added` | 持久 | `{ session }` | 仅当前共享 workspace，裁剪越界 `parentSessionId` |
| Host -> Guest | `session/event` | 持久 | `{ sessionId, seq, event }` | `seq >= 1` 单调递增；`provenance`（`"Host" | "Guest"` 及/或结构化 `{ origin, deviceId, deviceName }`）；零 `absolutePath`/`filePath` |
| Host -> Guest | `event-ref` | 持久引用 | `{ sessionId, seq }` | 单条持久事件超过 `hardLimitBytes`（`1 MiB`）时的轻量降级通知，触发 Guest 走 HTTP 尾页拉取 |
| Host -> Guest | `assistant/live-chunk` / `live-chunk` | 瞬时（`ephemeral: true`） | `{ sessionId, turnId, delta, done }` | 无持久 `seq`；超过 `256 KiB` 软水位线允许丢弃/合并 |
| Host -> Guest | `error` | 控制帧 | `{ code, message }` | 如 `PROTOCOL_VERSION_MISMATCH` |
| Guest -> Host | `ack` | 控制帧 | `{ sessionId, ackSeq }` | 客户端上行必须带 RFC 6455 掩码且 `<= 64 KiB` |
| Guest -> Host | `subscribe` | 控制帧 | `{ sessionId, lastDurableSeq }` | `lastDurableSeq` 空会话为 `-1` |

### 4.3 Host 本地控制面与 Guest 本地回环桥端点（均严限 `127.0.0.1`/`::1` + `remoteAddress` 校验）

- Host 控制面（`127.0.0.1`）：`GET /`（`renderHostControlHtml`，含离线 SVG 二维码与「同等权限已连入」警示）、`GET /control/status`、`POST /control/pairing`、`POST /control/rebind`、`POST /control/restart`、`POST /control/kick`、`POST /control/emergency-stop`。
- Guest 回环桥（`127.0.0.1`）：`GET /`（`renderGuestDialogHtml`）、`GET /local/status`、`POST /local/pair`、`POST /local/disconnect`（置持久 `userDisconnected = true` 并取消重连定时器）、`POST /local/reconnect`（清除 `userDisconnected = false` 并显式重连，`P0-4`）、`GET /local/sessions`、`POST /local/sessions`、`GET /local/sessions/:sid/events`、`POST /local/sessions/:sid/prompt`、`POST /local/sessions/:sid/cancel`、`POST /local/sessions/:sid/upload`（支持 `x-dshls-filename` 与 `x-file-name`）、`GET /local/attachments/:aid`（强制 `Content-Security-Policy: default-src 'none'; sandbox` + `nosniff` + `attachment`）、`GET /local/stream`（SSE）。

---

## 5. 安全不变量与失效案例覆盖矩阵（`FC-01`–`FC-08` + `B01`–`B11`）

| 失效案例 / 评审阻断 | 潜在攻击或事故 | 规格防御机制与归属模块 | 自动化负向验证用例 |
|---|---|---|---|
| `FC-01` 双写分叉 | Guest 本地写日志或 CRDT 合并导致工具副作用重跑 | `RL-01`：`LiveShareClientBridge` 只提交意图，唯一 `seq` 由 Host 分配 | `e2e` 并发 20+ 发言双端 `seq` 严格一致断言 |
| `FC-02` + `B02` 跨区附件与伪造路径 | 借单会话调用原生 `session/attachment`，或在 `body.attachments` 注入 `absolutePath` / 外区 ID | `RL-03`：`WorkspaceAttachmentProxy` 返回 `403` + `no-store` + `nosniff`；prompt 仅接收 ID 并由服务端解析；递归裁剪 `absolutePath`/`filePath` | `attachment-proxy.test.mjs` & `e2e` 外区 `403` + 伪造 `absolutePath` 拒斥与剥离断言 |
| `FC-03` + `B09` + `B10` 网卡/控制面与安全上下文 | 绑 `0.0.0.0`、误选 `169.254.x.x` APIPA、伪造 `Host` 头连非回环控制面、回环附件缺 CSP | `validateBindHost`、`listCandidateInterfaces`、TOFU-TLS 指纹锁定、控制面强制回环 `controlHost` + `remoteAddress` 校验、`/local/attachments` 强制 `CSP sandbox` | `security.test.mjs` & `e2e` 通配/MITM/非回环控制面/DNS 重绑定拒斥断言 |
| `FC-04` + `B05` 假排空、慢消费与单帧误杀/慢滴 DoS | `permessage-deflate` 假排空、单条 `>1 MiB` 持久帧误踢健康 Guest、4 MiB 碎片慢滴 O(n²) 卡死事件循环 | 禁压缩 + Ping/Pong；仅按 `bufferedBefore >= hardLimitBytes` 驱逐；大持久帧走 `event-ref` 降级；Host WS `requireMasked: true` + `64 KiB` 上限 + `O(n)` chunk 解析 | `protocol.test.mjs` & `e2e` 慢消费驱逐 + 空缓冲大帧不误杀 + 碎片慢滴性能 + 未掩码 `1002` 拒斥 |
| `FC-05` + `OPUS-08` + `P0-3`/`P1-1` 同等权限前提与状态/证书持久化 | `G3=A` 边界误解、Host 状态目录污染共享 workspace、Host 重启换证书破坏已配对 Guest 无感续连 | 显式声明 `OPUS-08` 威胁前提；Host `pairing-store.json` 与 `tls-cert.json` 迁至 `$DSH_HOME/live-share/<workspaceId>`（默认 `~/.dsh/live-share/<workspaceId>`）且重启复用有效证书；必填 `clientMsgId >= 8` + 作用域隔离 + `409` + 失败 `abort()` | `security.test.mjs`、`protocol.test.mjs` & `e2e` 状态目录零污染 + Host 重启无重配自动续连 + 失败重试幂等回归 |
| `FC-06` + `B01` 急停留活与在途 REST 竞态 | 吊销后旧 WS 存活，或先发 prompt 请求头、急停后再发请求体绕过鉴权 | `AtomicKillSwitch` 四步原子序 + `trackRequest` 强杀在途 REST + 读体后与每次副作用前二次复检 + `onKickDevice` 中止运行中任务 | `security.test.mjs` & `e2e` 精确复现 `OPUS-01` held-body kill-race PoC 证明 `0` 绕过 |
| `FC-07` + `FC-08` 上传逃逸、像素炸弹与游标差一 | `../`/ADS/symlink/`CON.txt`/50 KB PNG 像素炸弹/SVG XSS；空会话 `0` 游标差一；补洞异常未捕获崩溃 | `UploadQuarantine` 7 道防线；`CursorTracker` `-1` 空游标；`B03` `try/catch/finally` + `.catch` 健壮补洞；`B06` 单飞防重连泄漏与 `30s` 抖动退避 | `upload-quarantine.test.mjs` 8 类样本 100% 拒绝 + `protocol.test.mjs` & `e2e` 补洞失败存活与 `stop()` 无泄漏回归 |

---

## 6. 验收标准精确映射（`AC-01`–`AC-09` 双轨分账）

> 诚实口径：下表显式区分*本机双进程自动化可证明部分*与*物理第二台电脑真机实测部分（`T16b`）*。未在物理第二台电脑运行前，绝不将本机自动化结果冒充为物理两机已签收。

| 编号 | 对应 FR | 本机双进程 + 浏览器自动化验收口径 | 物理第二台电脑真机实测口径（`T16b` 现场签收） |
|---|---|---|---|
| `AC-01` | `FR-03` | `cordis-plugin.test.mjs` + `e2e` 断言 `lib/index.js` `inject = []`（兼容真实 Cordis 4 `P0-1`）、默认 `mode: "client"` 零触碰 Guest 宿主上下文、`lib/client.js` 零注入 `sessions`/`conversation`、无本地会话依赖面板挂载且真实陷阱上下文触发 `=== 0` | 两台真实电脑均安装插件，Guest 真实 DSH 预装其他本地插件完成多轮对话，日志确认其他插件与本地 Agent 触发 `= 0` |
| `AC-02` | `FR-01`、`FR-07` | `security.test.mjs` + `e2e` 验证拒 `0.0.0.0`/`::`、排除 `169.254.x.x`、真实 Node `https`/`tls` 自签证书持久化与 Host 重启无重配自动续连（`P0-3`）、MITM 指纹拒斥、控制面回环 `remoteAddress` 保护与 `rebind` | 两台真实电脑经 LAN 具体网卡 IP（TOFU-TLS）与激活后的 Tailscale `100.64.0.0/10` 实测连通并测得双机延迟 `P95 <= 500 ms` |
| `AC-03` | `FR-02` | `e2e` + `cordis-plugin.test.mjs` 验证历史全量立即可见、Host 新建 session `<= 2 s` 收到 `session/added`、真实 Cordis `session/event` 直播同步 | 两台真实电脑复核历史全量立即可见及新建 session `<= 2 s` 跨机自动出现 |
| `AC-04` | `FR-04` | `e2e` 验证同等权限 `write_file`（含 `path.relative` 防逃逸）、并发 `>= 20` 条 + 中途打断（`TOOL_OUTCOME_UNKNOWN`）+ `clientMsgId` 必填校验、`409` 进行中冲突、失败 `abort()` 后重试成功、重复执行数 `0` | 两台真实电脑人工+脚本并发发言与打断复核，确认 `[Host]`/`[Guest]` 徽章与顺序一致 |
| `AC-05` | `FR-05` | `e2e` + Playwright 上传真实 PNG/PDF/TXT（支持 `x-dshls-filename` 与 `x-file-name`）持久化落盘至 `<workspace>/.dsh-live-inbox/<sid>/`，Host 可读且断链重连后保留 | 两台真实电脑从 Guest 粘贴截图与拖拽文档，核对 Host 真实目录持久化文件字节与 Host Agent 读取结果 |
| `AC-06` | `FR-08` | `protocol.test.mjs` + `e2e` 验证断网 `lastDurableSeq` 无损补洞、补洞异常不崩进程、`>1 MiB` 单条持久帧走 `event-ref` 不误杀健康连接、慢消费者驱逐、`stop()` 无套接字泄漏、`/local/disconnect` 保持断开 | 两台真实电脑在 Host 持续流式输出时断开 Guest Wi-Fi `10 s` 再恢复，实测 `<= 5 s` 无感重连零丢字零重复 |
| `AC-07` | `FR-06`、`FR-07`、`FR-10` | `security.test.mjs` + `attachment-proxy.test.mjs` + `e2e` 验证未配对/过期/篡改/协议 `426`（终端停重连）100% 拒斥；外区 `attachmentId` 与 prompt 伪造附件 ID 返回 `403`；`absolutePath` 剥离；合法附件含 `no-store`、`nosniff` 与回环 `CSP sandbox` | 第三台未配对设备跨机探测确认 100% 拒绝，复核外区附件 `403` |
| `AC-08` | `FR-05` | `upload-quarantine.test.mjs` + `e2e` 覆盖 8 类恶意样本（`../`、`/etc/passwd`、`CON.txt`、symlink/junction、`> 20 MB`、伪造 `.png` 脚本、50 KB PNG 像素炸弹、活跃 SVG/HTML）100% 拒绝且源码目录 `0` 变更 | 两台真实电脑运行负向脚本复核源码目录 `git status` 零非预期变更 |
| `AC-09` | `FR-09` | `security.test.mjs` + `e2e` + Playwright 实测一键停止与踢出 `<= 1 s` 强杀存量 WS/上传流/在途 REST（复现 `OPUS-01` held-body kill-race 证明 `0` 绕过）、支持 `/control/restart` 恢复；总验收器 `--negative` 稳定非零退出 | 两台真实电脑在 Host UI 点击红钮「一键急停」，实测 `<= 1 s` 切断 Guest 屏幕并拒绝重连 |
