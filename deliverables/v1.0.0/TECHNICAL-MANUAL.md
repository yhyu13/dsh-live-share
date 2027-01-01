# dsh-live-share 技术架构与工程参考手册（v1.0.0）

> 版本：`v1.0.0`（不可变交付目录 · 已同步 Wave-3 三席会审加固与真实 `dsh.cmd 0.3.0-rc.4` RSI-R4 实机联调定版）
> 协议版本：`PROTOCOL_VERSION = 1` · 运行时基线：`Node.js >= 22`（实测 `v22.16.0`，ESM `"type": "module"`，*零第三方运行时 npm 依赖*）
> 上游与配套文档：[PRD.md](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/PRD.md) · [spec.md](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/specs/001-dsh-live-share-v1/spec.md) · [plan.md](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/specs/001-dsh-live-share-v1/plan.md) · [tasks.md](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/specs/001-dsh-live-share-v1/tasks.md) · [PRODUCT-MANUAL.md](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/deliverables/v1.0.0/PRODUCT-MANUAL.md) · [HANDOFF.md](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/deliverables/v1.0.0/HANDOFF.md) · [COUNCIL-REVIEW.md](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/deliverables/v1.0.0/COUNCIL-REVIEW.md)

---

## 1. 双模式单插件总体架构

`dsh-live-share` 采用*单仓库双模式（`client` / `host` / `dual`）*架构，安全默认值为 `mode: "client"` + `autoStartHost: false`：同一套核心引擎既可通过 Cordis 4 扩展点（[lib/index.js](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/lib/index.js) + [lib/client.js](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/lib/client.js) + [cordis.patch.yml](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/cordis.patch.yml)）内嵌运行于 DSH `0.3.0-rc.4`，也可通过独立 CLI（[scripts/start-host.mjs](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/scripts/start-host.mjs) / [scripts/start-guest.mjs](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/scripts/start-guest.mjs)）在两台电脑脱离宿主快速启动与验收。

```mermaid
flowchart LR
  subgraph HostPC["Host 电脑（单一权威写者与执行面 · INV-1）"]
    CordisH["lib/index.js (Cordis 4: inject=[], 懒取服务, mode=host/dual)"]
    Runtime["createCordisWorkspaceRuntime (DSH 0.3.0-rc.4) / InMemoryWorkspaceRuntime"]
    HostSvc["src/host-service.js (LiveShareHostService: HTTPS + WSS + 127.0.0.1 Control UI)"]
    StateH["~/.dsh/live-share/<workspaceId>/ (tls-cert.json / pairing-store.json / idempotency-ledger.json)"]
    ProtoH["src/protocol.js (O(1) RFC 6455 / 积压背压 / IdempotencyLedger)"]
    SecH["src/security.js (DER X.509 ECDSA / PairingStore / AtomicKillSwitch)"]
    Quar["src/upload-quarantine.js (.dsh-live-inbox 隔离落盘)"]
    Proxy["src/attachment-proxy.js (WorkspaceAttachmentProxy + 元数据裁剪)"]
    CordisH --> HostSvc
    HostSvc <--> Runtime
    HostSvc <--> StateH
    HostSvc <--> ProtoH
    HostSvc <--> SecH
    HostSvc <--> Quar
    HostSvc <--> Proxy
  end

  subgraph GuestPC["Guest 电脑（结构级零其他插件污染 · INV-2）"]
    ClientUI["lib/client.js (仅 inject=['slots'], sidebar.panellist + main 无会话挂载)"]
    IFrame["隔离 iframe (renderGuestDialogHtml: 离线零 CDN)"]
    Bridge["src/client-bridge.js (LiveShareClientBridge @ 127.0.0.1)"]
    Cursor["src/protocol.js (CursorTracker: 先跟后页补洞 + event-ref)"]
    ClientUI --> IFrame
    IFrame <-->|"127.0.0.1 HTTP + SSE"| Bridge
    Bridge <--> Cursor
  end

  Bridge <-->|"具体网卡 IP · 持久化 DER TOFU-TLS 指纹锁定 / Tailscale WireGuard (HTTPS + WSS)"| HostSvc
```

### 五项核心工程支柱（含真实 DSH `0.3.0-rc.4` 实机校准）

1. *Cordis 4 宿主入口与严格 Proxy 安全（[lib/index.js](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/lib/index.js)）*：
   - 必须导出 `export const inject = []`（`P0-1`：真实 Cordis 4 将对象式 `inject` 的每个键均视作必填服务，不支持 `{ optional: [...] }`，否则永久 `pending (waiting for service: optional)`）。
   - 安全默认 `mode = 'client'` 且 `autoStartHost = false`（与 [cordis.patch.yml](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/cordis.patch.yml) 一致），确保 Guest 安装即零触碰本地 `sessions`、`sessionController`、`agents` 与 `webServer`。
   - 所有可选服务通过 Cordis-4 严格 `Proxy`-safe 辅助器 `safeGetOptional` / `getService` 读取——当存在 `ctx.get` 时*绝不回落读 `ctx[key]`*（`R2-P0-1`，防止 `cannot get property "..." without inject` 崩溃）；`ctx.webServer.register` 仅在 Host 启用时挂载 `/live-share/status` 并显式声明 `auth: 'anonymous'`；全部服务器、套接字与定时器在 `ctx.effect` 清理回调中彻底释放，确保 `dsh headless` 零句柄残留退出。
2. *真实 DSH `0.3.0-rc.4` 运行时懒绑定适配器（`createCordisWorkspaceRuntime`）*：
   - *懒查找（`R3-P0-1a`）*：因 `inject = []` 时 `apply()` 早于异步服务挂载执行，`createCordisWorkspaceRuntime` 不在 `T=0` 冻结服务引用，而是在 `listSessions()`、`submitPrompt()`、`cancelSession()` 内实时调用 `getService('sessions' | 'sessionQuery' | 'sessionController' | 'agents')`。
   - *精确签名对齐（`B07`/`P0-2`/`R2-P0-2`/`R2-P0-3`/`R3-P0-1b`/`R3-P1-1`）*：
     - 0 参 `sessions.list()` 按 `header?.meta?.cwd || header?.cwd || meta?.cwd || cwd` 严格过滤当前工作区（并兼容 `sessionQuery.listSessions()` 补齐磁盘冷会话），绝不调用已弃用的 `snapshotEvents()`；
     - 兼容真实 DSH 2 参 `ctx.on('session/event', (session, event) => ...)` 与 `{ frame, agent }` 形态 `agent/assistant-stream`，自动过滤内部日志帧（`request/header`、`turn/start`、`step/*` 等）以及 `system/message` / `<system-reminder>` 块，并对 Guest 回显执行去重；
     - `sessionController.prompt(request, abortController.signal)` 传入真实 `AbortSignal` 第 2 参数（匹配 `dsh-api-session-controller/lib/index.js:3814` 调用 `signal.throwIfAborted()`）、必填非空字符串 `requestId`、`mode: 'queue' | 'steer'` 及纯 `{ type: 'text', text: fullText }` 内容块（内嵌 Host 收件箱相对路径引用）；`cancel({ sessionId })` 同步中止对应 `AbortController`；
     - `agent.followup(userMessage)` / `agent.steer(userMessage)` 传入标准 DSH `0.3.0-rc.4` `UserMessage`（`{ id: crypto.randomUUID(), role: 'user', content: [{ type: 'text', text: fullText }], source: { kind: 'user' } }`）及 `agent.cancel({ kind: 'user' }, { keepInbox: true })`；全部异步调用均挂 `.catch()` 转为持久 `assistant_error` 杜绝 Node 22 `UnhandledPromiseRejection`。
3. *无本地会话依赖的隔离 iframe 客户端（[lib/client.js](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/lib/client.js)）*：
   - [package.json](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/package.json) 声明 `dsh.client.inject: ["@deepseek-ai/dsh-client-ui-layout", "@deepseek-ai/dsh-client-ui-sidebar", "@deepseek-ai/dsh-client-ui-sidebar-right", "@deepseek-ai/dsh-client-ui-settings"]`（严格零 `sessions` / `conversation`）；
   - `lib/client.js` 返回 `inject: ['slots']`，主入口直接挂入 `sidebar.panellist` + `main`（Guest 无需打开任何本地会话即可启动远端纯对话框），可选挂 `sidebar.right.pane.tab`，并在默认 `client` 模式下完全隐藏 `HostControlSection`。
4. *状态目录外置与跨重启证书持久化（`P0-3`/`P1-1`/`OPUS-05`）*：
   - Host 状态文件 `tls-cert.json`、`pairing-store.json` 与 `idempotency-ledger.json` 默认存储在 `$DSH_HOME/live-share/<workspaceId>`（默认 `~/.dsh/live-share/<workspaceId>`），彻底位于共享工作区之外，零 git 污染且不落入 `G4=A` 共享目录；
   - `tls-cert.json`（`0o600` 原子写入）保存纯 Node 22 DER X.509 ECDSA P-256 证书与私钥，Host 在同一 IP 重启时自动复用同一证书指纹 `fingerprintSha256`，使已配对 Guest 无需重新配对即可无缝自动续连；Guest 状态默认存于 `~/.dsh/live-share/guest-state.json`。
5. *本地开发挂载 vs 插件源安装说明（`P1-4`）*：
   - 本仓库 `package.json` 当前声明 `"private": true`，尚未发布到远端 npm/DSH 插件源；在本机真实 DSH `0.3.0-rc.4` CLI 验证或本地运行请使用 `dsh headless --patch <path-to-patch-or-lib/index.js>`（直接挂载 `lib/index.js` 或本地 patch 清单），而 `dsh plugin add` 适用于后续发布到可解析插件源后的正式安装路径。

---

## 2. 完整模块清单与接口契约

> 下表行数与字节数基于终版源码实时统计（UTF-8 / LF，零 BOM，零第三方运行时依赖）。

| 模块文件 | 规模（行 / 字节） | 职责与核心导出符号 |
|---|---|---|
| [src/protocol.js](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/src/protocol.js) | `1386` 行 / `43,789` B | `PROTOCOL_VERSION=1`, `EMPTY_SESSION_CURSOR=-1`, `WS_OPCODE`, `computeAcceptKey`, `encodeWsFrame`, `WsFrameParser`（`O(1)` 游标索引）, `WebSocketFrameCodec`, `buildWsUpgradeResponse`, `LiveWebSocketConnection`, `IdempotencyLedger`（含 `abort()` 与重启清理）, `CursorTracker` |
| [src/security.js](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/src/security.js) | `1165` 行 / `37,582` B | `validateBindHost`, `listCandidateInterfaces`, `computeCertFingerprintSha256`, `generateSelfSignedCert`, `sha256Hex`, `timingSafeEqualHex`, `createPairingString`, `parsePairingString`, `PairingAndRevocationStore`, `AtomicKillSwitch`（含 `trackRequest` 与 `rearm`） |
| [src/upload-quarantine.js](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/src/upload-quarantine.js) | `705` 行 / `24,865` B | `WINDOWS_RESERVED_RE`, `sanitizeFilename`, `detectMagicType`, `inspectImageDimensions`, `UploadQuarantine` |
| [src/attachment-proxy.js](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/src/attachment-proxy.js) | `293` 行 / `10,811` B | `sanitizeHandshakePayload`, `sanitizeSessionEvent`（递归剥离 `absolutePath`/`filePath`）, `WorkspaceAttachmentProxy`（支持 `GET` + `HEAD`） |
| [src/host-service.js](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/src/host-service.js) | `2189` 行 / `80,700` B | `InMemoryWorkspaceRuntime`, `createCordisWorkspaceRuntime`（懒查找 + 真实 DSH `0.3.0-rc.4`）, `LiveShareHostService` |
| [src/client-bridge.js](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/src/client-bridge.js) | `1269` 行 / `44,338` B | `verifyPeerCertFingerprint`, `connectPinnedTls`, `LiveShareClientBridge`（单飞重连、粘性断连/重连、`event-ref` 补洞） |
| [src/guest-dialog-html.js](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/src/guest-dialog-html.js) | `1657` 行 / `54,564` B | `renderGuestDialogHtml`, `renderHostControlHtml`（零外链离线 HTML/CSS/JS、离线 SVG 矩阵 `#pairing-qr-svg`、零溢屏布局） |
| [lib/index.js](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/lib/index.js) | `176` 行 / `6,627` B | Cordis 4 主入口：`name`, `inject = []`, `reusable = true`, `apply(ctx, config)` |
| [lib/client.js](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/lib/client.js) | `138` 行 / `5,771` B | DSH Client UI 模块：`inject: ['slots']`，无本地会话依赖挂载 `sidebar.panellist` + `main` |
| [package.json](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/package.json) / [cordis.patch.yml](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/cordis.patch.yml) | `53` / `13` 行 | ESM 子路径导出、`engines.node >= 22`、`dsh.client.inject` 4 个 UI 包、`mode: client` 安全默认配置 |
| [scripts/start-host.mjs](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/scripts/start-host.mjs) / [scripts/start-guest.mjs](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/scripts/start-guest.mjs) / [scripts/verify-all.mjs](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/scripts/verify-all.mjs) | `103` / `75` / `589` 行 | 双机 CLI 启动入口（Host/Guest）与全仓结构化总验收器（支持 `--strict-deliverables`、`--require-clean-git`、`--negative`） |

---

## 3. Wire 协议与核心状态机

### 3.1 协议版本协商与全量端点契约

- 协议版本常量：`PROTOCOL_VERSION = 1`。
- `POST /api/pair/redeem` 校验请求体 `protocolVersion === 1`；`WS /ws` 升级*强制要求* `x-dshls-protocol-version: 1`（缺失或错版均返 `426 PROTOCOL_VERSION_MISMATCH`）；认证 HTTP 若携带版本头且不等于 `1` 立即返回 `426`。
- 全部端点拒斥 URL 查询参数 `?token=`（返回 `400 TOKEN_IN_QUERY_FORBIDDEN`）。

#### Host HTTPS + WSS 端点（绑定具体网卡 IP，默认端口 `8930`）

| 端点 | 认证与防竞态要求 | 关键输入 / 头 | 成功返回 | 典型拒绝码 |
|---|---|---|---|---|
| `GET /api/health` | 无 | — | `200` `{ ok, protocolVersion, killed }` | — |
| `POST /api/pair/redeem` | 一次性 `ticket` | JSON `{ ticket, deviceName, protocolVersion: 1 }` | `200` `{ deviceId, deviceToken, deviceName, workspaceId, workspaceName, protocolVersion }` | `401`、`403 HOST_STOPPED`、`426` |
| `GET /api/sessions` | `Authorization: Bearer <token>` | 可选 `x-dshls-protocol-version: 1` | `200` `{ workspaceId, workspaceName, sessions }` | `401`, `403`, `426` |
| `POST /api/sessions` | Bearer + 追踪请求 + 副作用前二次复检 | JSON `{ title }` | `201` `{ session }`（广播 `session/added`） | `400`, `401`, `403` |
| `GET /api/sessions/:sid/events` | Bearer | Query `afterSeq=<n>&limit=<k>` | `200` `{ sessionId, events, lastDurableSeq, lastSeq, hasMore }`（已裁剪路径与 `host.home`） | `401`, `404` |
| `POST /api/sessions/:sid/prompt` | Bearer + 追踪请求 + 副作用前二次复检 | JSON `{ clientMsgId (>=8 必填), text, attachments?: [id \| {id}], mode?, toolCall? }` | `200` `{ ok: true, duplicate, clientMsgId, event/result }` | `400 INVALID_CLIENT_MSG_ID`、`401`、`403 CROSS_WORKSPACE_FORBIDDEN`、`409 PROMPT_IN_PROGRESS` |
| `POST /api/sessions/:sid/cancel` | Bearer + 追踪请求 + 副作用前二次复检 | JSON `{}` | `200` `{ ok, interrupted, outcome, event? }`（透传 `TOOL_OUTCOME_UNKNOWN`） | `401`, `404` |
| `POST /api/sessions/:sid/uploads` | Bearer + 追踪流 + 落盘/注册前复检（失败删孤儿） | Header `x-dshls-filename`（主头，兼容别名 `x-file-name`）、`content-type` + 原始字节流 | `201` `{ id, storedName, safeOriginalName, relativePath, sizeBytes, detectedKind, sha256, dimensions, persistedOnHost: true }`（无 `absolutePath`） | `400` 隔离拦截、`401`、`413 FILE_TOO_LARGE` |
| `GET` / `HEAD /api/attachments/:aid` | Bearer | `WorkspaceAttachmentProxy` 强校验当前工作区 | `200` 字节流（`HEAD` 无体）+ `Cache-Control: private, no-store` + `X-Content-Type-Options: nosniff` + `CSP sandbox` + `Content-Disposition: attachment` | `401`, `403 CROSS_WORKSPACE_FORBIDDEN`, `404` |
| `WS /ws` | 升级头 Bearer + 必填 `x-dshls-protocol-version: 1` | RFC 6455 无压缩；Host 强制 `requireMasked: true`、`maxFrameBytes: 64 KiB` | `101 Switching Protocols` + 脱敏 `ready` 帧 | `400`, `401`, `403`, `426` |

#### 本地回环控制与桥接端点（严限 `127.0.0.1`/`::1`，同时校验 `remoteAddress` + `Host` + `Origin`）

- *Host Control UI（默认 `http://127.0.0.1:8931/`，`controlHost` 拒绝任何非回环地址 `CONTROL_HOST_MUST_BE_LOOPBACK`）*：
  - `GET /`、`GET /control/status`、`GET /control/interfaces`、`GET /control/audit`
  - `POST /control/pairing`（生成 256-bit 配对串与离线 SVG 矩阵）
  - `POST /control/rebind`（在线重绑 Host HTTPS/WSS 到指定具体 LAN/Tailscale IP）
  - `POST /control/restart`（在 `emergencyStop` 后复位吊销锁并恢复共享）
  - `POST /control/devices/:deviceId/kick`、`POST /control/emergency-stop`
- *Guest Client Bridge（默认 `http://127.0.0.1:8932/`）*：
  - `GET /`、`GET /local/status`、`GET /local/stream`（SSE）
  - `POST /local/pair`、`POST /local/disconnect`（置粘性 `userDisconnected = true` 取消自动重连）、`POST /local/reconnect`（清除 `userDisconnected` 并恢复连接）
  - `GET/POST /local/sessions`、`GET /local/sessions/:sid/events`、`POST /local/sessions/:sid/prompt`、`POST /local/sessions/:sid/cancel`
  - `POST /local/sessions/:sid/upload`（支持 `x-dshls-filename` 与 `x-file-name`）
  - `GET /local/attachments/:aid`（强制保留 `Content-Security-Policy: default-src 'none'; sandbox`、`nosniff`、`no-store` 与 `Content-Disposition: attachment`）

### 3.2 `O(1)` RFC 6455 无压缩帧、心跳与积压驱动背压

1. *强制禁 `permessage-deflate` 与 `O(1)` 分片解析*：握手绝不返回 `Sec-WebSocket-Extensions`，`WsFrameParser` 拒斥非零 RSV 位，并在缓冲载荷前拦截超 `maxFrameBytes` 帧；Host 侧对 Guest WS 强制开启 `requireMasked: true`（未掩码帧立即回 `Close 1002`）与 `maxFrameBytes = 64 KiB`。解析器内部采用 `_chunks` 数组配合 `O(1)` 读游标 `_chunkIdx`（仅在空队列或 `_chunkIdx >= 1024 && _chunkIdx * 2 >= _chunks.length` 时摊还压缩），消除 `Array.shift()` 二次方退化——独立对抗探针实测 `64 KiB @ 1 B`（`65,544` 次单字节写入）总解析耗时仅 `32 ms`（单测复核 `47.55 ms`），`4 MiB @ 16 B` 仅 `136 ms`。
2. *关闭与心跳卫生*：`_handleFrame` 逐帧守卫 `closed || evicted` 并调用 `_parser.stop()`，杜绝 Close 后同包尾帧泄漏；绝不在网线上发送 RFC 6455 保留关闭码 `1005`；`close()` 内置 `closeTimeoutMs = 3000 ms` 强制 `socket.destroy()` 兜底防半开泄漏；周期 Ping/Pong（`heartbeatMs = 2000 ms`，`maxMissedPongs = 2`）+ 应用层 `ackSeq`。
3. *仅按既有积压驱逐 + `256 KiB` `event-ref` 降级*：
   - *软水位线 `256 KiB`（`softLimitBytes`）*：出站待写触及 `256 KiB` 时丢弃 `ephemeral: true`（`live-chunk` / `assistant/live-chunk`）瞬时打字帧；同时当单条持久化广播载荷超过 `softLimitBytes`（`256 KiB`）时，Host 改发轻量 `{ type: "event-ref", sessionId, seq }` 帧通知 Guest 走 HTTPS 尾页拉取，彻底避免健康连接因大事件被误杀；
   - *硬水位线 `1 MiB`（`hardLimitBytes`）或持续阻塞 `> 5000 ms`*：仅依据已有积压（`bufferedBefore >= hardLimitBytes`，或已有积压且叠加越限）驱逐慢消费者，绝不因 `bufferedBefore === 0` 的单条大帧误杀健康连接。

### 3.3 `lastDurableSeq` 先跟后页补洞与健壮重连状态机

- *游标三态严格分离（`CursorTracker`）*：`SessionSeq >= 1`（闭区间）、`SessionLogOffset >= 0`（半开偏移）、`SessionSeqCursor = -1` 表示空会话（严禁 `0`）。
- *健壮补洞与 `event-ref` 联动*：WS `ready` 到达前即置 `backfilling = true` 缓冲实时帧 -> `_backfillSession` 在 `try/catch/finally` 中分页拉取 `/api/sessions/:sid/events?afterSeq=<logOffset>`（非 `200` 或触及分页上限直接抛错）-> 仅在 `reconcileFollowAndTail` 通过严格连续性校验（缺口抛 `CURSOR_GAP_DETECTED`）后才清空 `st.buffer`；若补洞期间收到 `event-ref`，置 `st.needsRefetch = true` 并在 `finally` 中自动追加一次补洞；若 Host 重启导致 `ready.sessions[].lastSeq` 低于本地游标，自动重置客户端该会话游标防止永久静默丢消息。
- *单飞重连与防泄漏*：`LiveShareClientBridge` 通过单飞连接锁 + 代际号 `_connectGen` 在每次 `await` 后复检 `stopped || revoked || userDisconnected || gen !== _connectGen`（立即销毁冗余套接字）；超时分别为握手 `8 s`、`ready` `15 s`、HTTP `15 s`；仅在 `ready` 与补洞全部成功后归零退避计数，指数退避配全抖动（上限 `30 s`）；遇到 `400`/`401`/`403`/`426`/`TLS_FINGERPRINT_MISMATCH` 立即置终态停止重连。

### 3.4 `IdempotencyLedger` 作用域隔离、双查重与崩溃自愈

- 键作用域规范化为 `${deviceId}:${sessionId}:${clientMsgId}`（强制 `clientMsgId >= 8` 字符），彻底阻断跨设备键碰撞或结果窥探。
- 流程：`begin(scopedKey)`（若已完成返 `200` 缓存结果，若仍在处理中返 `409 PROMPT_IN_PROGRESS`）-> 异步准备 -> `confirmAfterPrep(scopedKey)`（原子流转 `preparing -> confirmed`）-> `submitPrompt` -> `complete(scopedKey, { seq })`；若准备或派发阶段抛错，立即调用 `abort(scopedKey)` 删除未完成项以便客户端重试不丢消息。
- 账本以原子写入（含 `fsync`、`0o600`）持久化于 `~/.dsh/live-share/<workspaceId>/idempotency-ledger.json`；FIFO 容量上限（`50,000` 条）跳过进行中记录，Host 崩溃重启加载时自动清理遗留的 `'preparing'`/`'confirmed'` 脏条目（`reapedInFlightCount`）并安全兜底损坏 JSON。

---

## 4. 纵深安全防线与威胁前提

### 4.1 威胁模型前提声明（`OPUS-08` · `G3=A`）

用户在 [USER_DECISIONS.md](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/USER_DECISIONS.md) 显式锁定了 `G3=A`（Guest 与 Host 同等权限），这意味着*已合法配对的 Guest 可触发 Host 工作区读写、Shell 与 Host 已装插件*。因此：

- 以下安全防线用于阻断：未授权第三设备接入与 MITM 窃听、跨工作区意外信息泄露、路径穿越/像素炸弹/活跃脚本上传破坏，以及信任撤销后的瞬时止损；
- 上述防线*不承诺*对「已持合法令牌且主观恶意的 Guest」形成 OS 级沙箱隔离——信任一旦变化，须立即由 Host 执行踢出或原子一键急停。

### 4.2 四层硬防线要点

1. *传输、证书与回环防线*：纯 Node 22 ASN.1 DER X.509 v3 ECDSA P-256 证书（`CA=FALSE`、`serverAuth`、CSPRNG 序列号、SAN 含 `IP:<hostIp>` + `127.0.0.1` + `localhost`）；`connectPinnedTls` 在首字节前常量时间比对 DER `fingerprint256`（防 MITM 零凭据外泄）；Host `pairing-store.json` 仅存 SHA-256 摘要；控制面强校验回环 `controlHost` + `req.socket.remoteAddress` + `Host`/`Origin`。
2. *工作区附件代理防全库泄露（`FR-06` / `B02`）*：屏蔽原生全局 `session/attachment` 与 `/api/file`；`GET`/`HEAD /api/attachments/:aid` 经 `WorkspaceAttachmentProxy` 强锁当前 `workspaceId`（跨区一律 `403 CROSS_WORKSPACE_FORBIDDEN`）并硬编码 `Cache-Control: private, no-store`、`X-Content-Type-Options: nosniff`、`Content-Security-Policy: default-src 'none'; sandbox`、`Content-Disposition: attachment`；`/prompt` 仅收附件 ID 并由服务端解析；`sanitizeSessionEvent` 递归剔除 `host.home`、`absolutePath`/`filePath` 与越界 `parentSessionId`。
3. *`.dsh-live-inbox` 七道上传防线（`FR-05`）*：合法 `sessionId` 校验 -> 路径穿越/`\0`/NTFS `:`/控制字符阻断 -> Windows 保留名（`CON`..`LPT9`）与尾点空格净化 + UUID 落盘名 -> 逐级 `lstat`+`realpath` 禁符号链接/junction -> 流式 `20 MB` 限额 + `O_EXCL` `.part` `0o600` 原子重命名 -> 魔数与严格 UTF-8 校验阻断伪装后缀、可执行文件及 SVG/HTML 活跃脚本 -> 解码前二进制头解析 PNG IHDR / JPEG SOF / GIF / WebP 尺寸（`<= 8192 px` 且 `<= 25,000,000 px` 拦 50 KB 像素炸弹）。合法文件持久化留存 Host 收件箱不随断链删除；`InMemoryWorkspaceRuntime` `write_file` 使用 `path.relative` + `win32` 大小写无关校验阻断前缀逃逸。
4. *四步原子急停（`FR-09` / `B01`）*：`AtomicKillSwitch` 追踪全部 WS 套接字、上传流与*全部已认证在途 REST 请求*（`trackRequest`）：(1) 同步落盘吊销表 -> (2) 同步 `.destroy()` 全部追踪的 WS、REST 套接字与上传流并触发 `onKickDevice` 中止活跃任务 -> (3) 置全局/设备拒连态并在读体后及每次副作用前二次复检 `_assertDeviceStillAuthorized`（落盘后被杀立即 `unlink` 孤儿文件） -> (4) 记录无密钥元数据审计日志。

---

## 5. 测试与验收运行手册

### 5.1 本机全量自动化与真实 DSH CLI 验证命令

在仓库根目录 `c:\Git-repo-AI\6_Dev\DSH_Plugin\dsh-live-share` 执行：

```powershell
# 1. 运行全部 6 份测试套件（S2 核心单测 25 项 + S3 Cordis 插件 6 项 + 双进程 E2E 7 项 = 38 项）
npm test

# 2. 分层单独运行
npm run test:unit
npm run test:e2e

# 3. 运行总验收脚本（正向严格模式，验证全部 v1.0.0 交付件、wiki-lint、check.py 与截图）
node scripts/verify-all.mjs --strict-deliverables

# 4. 运行总验收脚本故意失败负向自证（预期稳定返回非零退出码 1，输出 verify-negative.json）
node scripts/verify-all.mjs --negative
```

> 真实 DSH `0.3.0-rc.4` CLI 实机联调说明（`P1-4`）：在本机已用 `dsh.cmd 0.3.0-rc.4 headless --patch <local-patch>` 实测加载 `lib/index.js`，验证零启动告警、真实 LLM 回合响应 `RSI_R4_LIVE_AGENT_OK` 以及 Host 重启复用 `tls-cert.json` 相同 `fingerprintSha256` 触发 Guest 无感自动续连。

### 5.2 两台真实电脑现场验收清单（`AC-01`–`AC-09`）

| 编号 | 验收维度 | 双机实测动作 | 量化通过门槛 |
|---|---|---|---|
| `AC-01` | 双模式安装与零其他插件隔离 | PC-A 与 PC-B 均部署本插件（PC-B 保持默认 `mode: client`），PC-B 预装至少 1 款其他本地 DSH 插件并完成多轮对话 | PC-B 其他本地插件与本地 Agent 触发次数 `=== 0` |
| `AC-02` | 网络双模式连通与防通配 | 分别用 LAN 具体 IP（TOFU-TLS）和激活后的 Tailscale `100.64.0.0/10` 直连；复核 Host 重启无重配自动续连；PC-A 尝试 `--host 0.0.0.0` | 两条网络加密连通且延迟 `P95 <= 500 ms`；重启指纹一致自动续连；`0.0.0.0` 立即报错退出 |
| `AC-03` | 当前 Workspace 全量同步 | PC-A 预置既有历史会话后开启共享；连入后再现场新建 1 条会话 | 既有历史立即可见；新建会话 `<= 2 s` 出现在 PC-B，两端 `seq` 一致 |
| `AC-04` | 同等权限与原生打断透传 | PC-B 触发 Host 读写/工具操作；双方并发交错发送 `>= 20` 条消息 + `1` 次中途打断 + `2` 次重传同 `clientMsgId` | 丢消息 `0%`、幂等重复执行数 `0`、工具执行生效、打断透传 `TOOL_OUTCOME_UNKNOWN` |
| `AC-05` | 多模态与文件持久化落盘 | PC-B 粘贴 PNG 截图并上传 PDF 与代码/文本文件，断开重连后核查 PC-A 目录 | 100% 落盘至 `<workspace>/.dsh-live-inbox/<sid>/`，Host Agent 可读，断链重连后字节完好保留 |
| `AC-06` | 断线补洞与慢连接背压 | PC-A 持续流式输出时断开 PC-B 网络 `10 s` 再恢复；另验证大事件 `event-ref` 与慢消费积压 `> 5 MiB` | 恢复后 `<= 5 s` 自动无感重连零丢字零重复；慢消费触发单连接驱逐且 PC-A 与健康 Guest 不受影响 |
| `AC-07` | 跨区附件与未授权拒斥 | 未配对第三设备/过期票据/篡改令牌/缺失或错误协议版本头探测；PC-B 请求外区 `attachmentId` 或 prompt 伪造路径 | 未授权/错版拒斥 `100%`（`401`/`426`）；跨区附件与伪造 ID `100%` 返回 `403`；合法附件必含 `no-store`、`nosniff` 与 `CSP sandbox` |
| `AC-08` | 8 类恶意上传防线 | 向 PC-A 发送 `../`、`CON.txt`、符号链接、`> 20 MB`、伪造 `.png`、50 KB 超大 IHDR PNG 炸弹、SVG、HTML | 拒绝率 `100%`，PC-A 源码目录（非收件箱）变更数 `=== 0` |
| `AC-09` | 原子急停与验收器自证 | PC-A 点击「一键急停」并计时；复核在途请求拦截；另运行 `node scripts/verify-all.mjs --negative` | `<= 1 s` 切断 PC-B 存量连接与在途请求且旧令牌永久 `401`/`403`；`--negative` 稳定返回退出码 `1` |
