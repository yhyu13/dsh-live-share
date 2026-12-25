# `dsh-live-share` v1 架构设计、冻结接口与会话编排计划（SpecKit `plan.md`）

> 规格编号：`001-dsh-live-share-v1`
> 文档状态：`ALIGNED_AFTER_COUNCIL_R1_AND_LIVE_DSH_PROBE`（已同步 3-Council 异构三席首轮盲审 `B01`–`B11`、`UI-BUG-01` 及真实 `dsh.cmd 0.3.0-rc.4` 实机探针 `P0-1`–`P0-4`/`P1-1`–`P1-2` `#30`–`#38`）
> 配套规格：[spec.md](./spec.md) · 任务清单：[tasks.md](./tasks.md) · 冻结需求：[PRD.md](../../PRD.md)
> 运行基线：Node `v22.16.0`（ESM `"type": "module"`，*零第三方运行时 npm 依赖*）

---

## 1. 总体系统架构与双模式部署拓扑

```mermaid
flowchart LR
  subgraph HostPC["Host 电脑（唯一权威写者与执行面 · 状态与证书存于 ~/.dsh/live-share/<wsId>）"]
    subgraph HostDSH["DSH 运行时（可选叠加 dsh-agentos）"]
      HRuntime["createCordisWorkspaceRuntime (真实 DSH 0.3.0-rc.4 API) / InMemoryWorkspaceRuntime"]
      HCordis["lib/index.js (export inject = []; 默认 mode: client)"]
    end
    subgraph HostCore["dsh-live-share Host 核心引擎"]
      HService["src/host-service.js (HTTPS+WSS 具体网卡 + 127.0.0.1 控制面)"]
      HProto["src/protocol.js (RFC 6455 O(n) / requireMasked / 积压背压 / 可回滚幂等 / 游标)"]
      HSec["src/security.js (DER TLS / 哈希配对吊销 / 含在途 REST 追踪的四步急停)"]
      HQuar["src/upload-quarantine.js (.dsh-live-inbox 隔离落盘)"]
      HProxy["src/attachment-proxy.js (当前 Workspace 附件代理 + absolutePath 剥离)"]
      HUi["src/guest-dialog-html.js (Host 控制面板 UI + 离线 SVG 二维码)"]
    end
    HCordis --> HService
    HService <--> HRuntime
    HService <--> HProto
    HService <--> HSec
    HService <--> HQuar
    HService <--> HProxy
    HService --> HUi
  end

  subgraph GuestPC["Guest 电脑（默认 mode: client · 零其他插件污染）"]
    GClient["lib/client.js (无本地会话依赖 sidebar.panellist + main; 零注 sessions/conversation)"]
    GFrame["隔离 iframe 纯对话框 (renderGuestDialogHtml)"]
    GBridge["src/client-bridge.js (127.0.0.1 回环桥 + 单飞重连 + CSP sandbox 附件代理)"]
    GClient --> GFrame
    GFrame <-->|"127.0.0.1 HTTP + SSE"| GBridge
  end

  GBridge <-->|"具体网卡 IP · TOFU-TLS 指纹锁定 / WireGuard (HTTPS + WSS)"| HService
```

### 架构关键设计决策（锚定 `S0` 探针与 3-Council Round 1 收敛）

1. *零三方依赖闭环*：全仓源码仅调用 Node `>= 22` 内置模块（`node:crypto`、`node:fs`、`node:fs/promises`、`node:path`、`node:os`、`node:net`、`node:tls`、`node:http`、`node:https`、`node:events`、`node:test`、`node:assert/strict`），消除供应链膨胀与跨机 `npm install` 障碍。
2. *安全默认与无本地会话依赖的 Guest 隔离（`B08`）*：`cordis.patch.yml` 与 `lib/index.js` 默认 `mode: "client"`（`autoStartHost: false`），安装于 Guest 电脑时默认绝不触碰 Guest 宿主 runtime。`lib/client.js` 在 `sidebar.panellist` + `main` 注册无须先打开 Guest 本地会话即可使用的纯对话入口（`sidebar.right.pane.tab` 可选），隐藏 `HostControlSection`，且 `package.json` 的 `dsh.client.inject` 严守零注入 `sessions`/`conversation`。
3. *威胁模型边界诚实定界（`OPUS-08`）*：在已签字 `G3=A`（同等权限）下，任何已配对 Guest 均拥有 Host Shell/工具权限；`FR-06` 与 `.dsh-live-inbox` 负责防范*意外跨 workspace 泄露、未授权第三方接入与畸形文件 DoS*，不冒充对恶意已配对设备的 OS 级沙箱围堵。
4. *Host 凭据与证书外置持久化及控制面双校验（`OPUS-05` / `OPUS-06` / `P0-3` / `P1-1`）*：Host `pairing-store.json` 与 `tls-cert.json` 默认存于 `path.join(process.env.DSH_HOME || path.join(os.homedir(), ".dsh"), "live-share", sanitizeId(workspaceId))`（共享 workspace 之外，零 git 污染），且 Host 重启时复用有效自签证书保障已配对 Guest 无感自动续连；Host 控制面强制只绑定回环并校验 `req.socket.remoteAddress`。
5. *APIPA 链路本地地址过滤（`S0`）*：`listCandidateInterfaces()` 按 `100.64.0.0/10` 识别活跃 Tailscale，将本机 `169.254.83.107/16` 等 APIPA 地址归为 `"other"` 避免误选。

---

## 2. 冻结模块接口契约（Frozen Module Interface Contract · Wave 3 对齐版）

> 本节契约与 `core-proto-sec`（`S2` / `W3`）及 `runtime-host-client`（`S3` / `W3`）1:1 严格锁定，已完整吸收 `B01`–`B11` 与 `UI-BUG-01` 全部收敛项。

### 2.1 `src/protocol.js`（归属 `core-proto-sec`）

- 导出常量与握手辅助：`PROTOCOL_VERSION = 1`、`buildWsUpgradeResponse(secWebSocketKey, extraHeaders)`。
- WebSocket 帧编解码族（`WebSocketFrameCodec` 能力层）：
  - `computeAcceptKey(secWebSocketKey: string): string`（RFC 6455 GUID SHA-1 Base64）；
  - `encodeWsFrame(opcode: number, payloadBuf: Buffer, options?: { mask?: boolean }): Buffer`（`0x1`/`0x2`/`0x8`/`0x9`/`0xA`，7/16/64-bit 长度与客户端掩码）；
  - `class WsFrameParser`：采用*分块数组 + 总字节计数（`O(n)` 复杂度，消除每块 `Buffer.concat` 的 `O(n²)` 慢滴风险，`SONNET-06`）*，支持分片重组、控制帧、RSV1 拒斥、`requireMasked` 校验（未掩码客户端帧以 `1002` 关闭）及超大帧头提前拒斥。
- `class LiveWebSocketConnection extends EventEmitter`：
  - 构造选项：`{ isClient, head, requireMasked, maxFrameBytes, heartbeatMs = 2000, maxMissedPongs = 2, softLimitBytes = 256 * 1024, hardLimitBytes = 1024 * 1024, backpressureTimeoutMs = 5000 }`；
  - 严禁协商 `permessage-deflate`；仅按*已有发送积压（`bufferedBefore >= hardLimitBytes`）*触发慢消费硬驱逐，绝不在 `bufferedBefore === 0` 时因单条大帧误杀健康连接（`SONNET-03`）；超 `softLimitBytes` 丢弃/合并 `ephemeral: true`（`live-chunk` / `assistant/live-chunk`）瞬时帧；
  - `_handleFrame` 循环逐帧校验 `closed || evicted`；绝不发送 RFC 6455 保留关闭码 `1005`；`close(code, reason)` 内置 `3000 ms` 强制 `destroy()` 兜底定时器（`SONNET-07`）；
  - 方法：`sendJson(obj, { ephemeral = false })`、`sendPong(buf)`、`sendPing()`、`close(code, reason)`、`destroy()`、`getStats()`；事件：`"message"`、`"json"`、`"ack"`、`"ping"`、`"pong"`、`"evicted"`、`"close"`。
- `class IdempotencyLedger`（`B04` / `SONNET-02`）：
  - 方法：`begin(scopedKey, meta) -> { duplicate, inProgress, record }`、`confirmAfterPrep(scopedKey)`、`complete(scopedKey, result)`、`abort(scopedKey)`（异常时回滚 `'preparing'`/`'confirmed'` 记录）、`has(scopedKey)`；
  - FIFO 容量淘汰保护所有未完成的 `'preparing'`/`'confirmed'` 条目；持久化文件损坏时安全容错不阻塞 Host 启动。
- `class CursorTracker`：
  - 严格分离 `SessionSeq`（闭区间 `>= 1`）、`SessionLogOffset`（半开 `>= 0`）与 `SessionSeqCursor`（空会话显式 `-1`，拒绝 `0`）；
  - 静态与实例方法 `reconcileFollowAndTail({ lastDurableSeq, tailEvents, bufferedFollowEvents })` -> 断言 `seq === expectedSeq` 无空洞无重复。

### 2.2 `src/security.js`（归属 `core-proto-sec`）

- `validateBindHost(host: string): string`（拒 `0.0.0.0`/`::`/`::ffff:0.0.0.0`/`*`/主机名）与 `listCandidateInterfaces()`（`100.64.0.0/10` -> `"tailscale"`，RFC1918 -> `"lan"`，回环 -> `"loopback"`，`169.254.0.0/16` APIPA -> `"other"`）。
- `generateSelfSignedCert({ hostIp, extraSans = [], commonName = "dsh-live-share-host", validityDays = 365 })` 与 `computeCertFingerprintSha256(certDerOrPem)`：纯 Node 22 ASN.1 DER X.509 v3 ECDSA P-256 证书，CSPRNG 序列号，SAN 含 `IP:<hostIp>` + `IP:127.0.0.1` + `DNS:localhost`。
- `sha256Hex(str)`、`timingSafeEqualHex(a, b)`、`createPairingString(...)`、`parsePairingString(str)`（`dshls://v1/<base64url-json>`）。
- `class PairingAndRevocationStore({ persistPath })`：`createTicket({ ttlMs = 120_000, workspaceId })`、`redeemTicket(ticket, { deviceName })`、`verifyDeviceToken(token)`、`revokeDevice(deviceId)`、`revokeAll()`、`listDevices()`（磁盘零明文令牌）。
- `class AtomicKillSwitch({ store, auditLogger, onKickDevice, onEmergencyStop })`（`B01` / `OPUS-01` + `B09`）：
  - `trackConnection(deviceId, conn)` / `untrackConnection(deviceId, conn)`；
  - `trackUploadStream(deviceId, stream)` / `untrackUploadStream(deviceId, stream)`；
  - `trackRequest(deviceId, req)` / `untrackRequest(deviceId, req)`（追踪每个设备的全部在途已认证 REST 套接字）；
  - `isKilled()`、`isDeviceKilled(deviceId)`、`canAcceptHandshake(deviceId)`、`resetKillState()` / `rearm()`；
  - `kickDevice(deviceId, reason)` 与 `emergencyStopAll(reason)`：按四步原子序持久化吊销 -> 同步强杀 WS/上传流/在途 REST 套接字并触发 `onKickDevice`/`onEmergencyStop` 中止运行中任务 -> 阻断重连 -> 写元数据审计日志，返回 `{ revokedCount, destroyedSockets, destroyedRequests, destroyedStreams, elapsedMs }`。

### 2.3 `src/upload-quarantine.js`（归属 `core-proto-sec`）

- `WINDOWS_RESERVED_RE`、`sanitizeFilename(rawName)`（阻断 `..`/`/`/`\`/空字节/ADS `:`/Windows 保留名/尾点空格）。
- `detectMagicType(buf)`、`inspectImageDimensions(buf, kind)`（解码前 PNG/JPEG/GIF/WebP 宽高 `<= 8192 px` 且总像素 `<= 25_000_000 px`）。
- `class UploadQuarantine({ workspaceDir, inboxSubdir = ".dsh-live-inbox", maxFileBytes = 20 * 1024 * 1024, maxDim = 8192, maxPixels = 25_000_000 })`：`saveBuffer(...)`（`lstat`+`realpath` 禁符号链接/junction、原子 `.part`、`0o600`、Host 持久化保留）与 `getSafeDownloadHeaders(record)`。

### 2.4 `src/attachment-proxy.js`（归属 `core-proto-sec` · `B02` 加固）

- `class WorkspaceAttachmentProxy({ workspaceId, getAllowedAttachmentMeta })`：`resolveForGuest({ attachmentId })`（跨区返 `{ allowed: false, status: 403, error: "CROSS_WORKSPACE_FORBIDDEN" }`）、`serveHttp(req, res, attachmentId)`（强制 `Cache-Control: private, no-store`、`X-Content-Type-Options: nosniff`、`Content-Disposition: attachment`）。
- `sanitizeHandshakePayload(payload)` 与 `sanitizeSessionEvent(evt, allowedSessionIds)`（同时以实例方法与命名导出暴露）：除裁剪 `host.home`/`hostHome`/`env` 与越界 `parentSessionId` 外，*递归剥离 `attachments` 数组及嵌套元数据中的 `absolutePath` 和 `filePath`*（`OPUS-02`）。

### 2.5 `src/host-service.js`、`src/client-bridge.js`、`src/guest-dialog-html.js` 与 Cordis 封装（归属 `runtime-host-client`）

- `src/host-service.js`：
  - `class InMemoryWorkspaceRuntime`：含 `path.relative`（`win32` 大小写无关）+ 拒绝对路径的 `write_file` 校验（`OPUS-03`）、按 `deviceId` 中止运行中任务支持、`TOOL_OUTCOME_UNKNOWN` 原生打断透传；
  - `createCordisWorkspaceRuntime(ctx, workspaceId)`（`B07` + `P0-2`）：对接真实 DSH `0.3.0-rc.4` `app.asar` API——无参 `ctx.sessions.list()` 返回含 `.id`/`.seq`/`.meta`/`.deriveMessages()`/`.append(...)` 的活跃 `Session` 并按 workspace `cwd`/meta 过滤（+ 可选 `sessionQuery.listSessions()`）；通过 `ctx.on("session/event", ...)` 与 `ctx.on("agent/assistant-stream", ...)` 订阅 Host 本地事件与实时流；调用真实 `sessionController.prompt(request, source)`/`cancel({ sessionId })` 与 `agent.followup({ content: [{ type: "text", text }], source: { kind: "user", ... } })`/`steer(...)`/`cancel({ kind: "user" }, { keepInbox })`/`whenIdle()`；
  - `class LiveShareHostService`：
    - 默认状态目录位于共享 workspace 之外的 `path.join(process.env.DSH_HOME || path.join(os.homedir(), ".dsh"), "live-share", sanitizeId(workspaceId))`（同时原子持久化 `pairing-store.json` 与 `0o600` `tls-cert.json`，尊重 `options.stateDir`/`options.storePath` 覆盖；Host 重启复用同 IP 有效证书保障无感重连，`OPUS-05`/`P0-3`/`P1-1`）；
    - 控制面拒绝非回环 `controlHost` 并校验 `req.socket.remoteAddress`（`OPUS-06`），新增 `POST /control/rebind` 与 `POST /control/restart`，且在 `controlServer.listen` 失败时清理 `httpsServer`（`B09`）；
    - 追踪全部已认证 REST 请求并在读体后及每次副作用前二次复检令牌与吊销状态（`B01`）；
    - `/prompt` 强制 `clientMsgId >= 8`（`400`）、作用域 `${deviceId}:${sessionId}:${clientMsgId}`、异常 `abort()`、进行中冲突返 `409 PROMPT_IN_PROGRESS`（`B04`/`B11`），附件仅接收 ID 并由服务端校验归属（`B02`）；
    - `/uploads` 主收 `x-dshls-filename` 并兼容 `x-file-name`，`/events` 同时返 `lastDurableSeq` 与 `lastSeq`（`B11`），`/api/attachments/:aid` 同时支持 `GET` 与 `HEAD`（`P1-2`）；
    - Guest `WS /ws` 强制要求携带且匹配 `x-dshls-protocol-version: 1`（缺失/错版均返 `426`，`P1-2`），强制 `requireMasked: true` + `maxFrameBytes: 64 * 1024`，超 `1 MiB` 持久广播改发 `{ type: "event-ref", sessionId, seq }`（`B05`）。
- `src/client-bridge.js`（`B03` + `B05` + `B06` + `OPUS-07` + `P0-4`）：
  - `class LiveShareClientBridge`：TOFU-TLS 指纹强制锁定；`_backfillSession` `try/catch/finally` 与 `_backfillAllSessions().catch(...)` 防进程崩溃；响应 `event-ref` 触发尾页拉取；单飞连接锁 + 代际号 + `await` 后状态复检防 `stop()` 泄漏；`8000 ms` 握手 / `15000 ms` `ready` & HTTP 超时；仅在 `ready` + 补洞成功后重置退避、`30_000 ms` 全抖动上限、终端停连 `400`/`401`/`403`/`426`；`POST /local/disconnect` 保持 `userDisconnected = true` 且取消重连定时器 + 新增 `POST /local/reconnect` 显式复连（`P0-4`）；`/local/attachments/:aid` 强制 `Content-Security-Policy: default-src 'none'; sandbox` + `nosniff` + `attachment`。
- `src/guest-dialog-html.js`（`B09` + `UI-BUG-01`）：
  - `renderGuestDialogHtml({ bridgeBaseUrl })` 与 `renderHostControlHtml({ hostControlBaseUrl })`：零外链离线 UI；新增离线确定性 SVG 二维码卡片、修复 `.audit-row` 长 JSON 换行溢出（`overflow-wrap: anywhere; word-break: break-word; max-width: 100%`）、修复 `.msg-attachments` 垂直对齐、`#advertise-host-input` 宽度与可读时间戳格式化。
- `package.json`、`cordis.patch.yml`、`lib/index.js`、`lib/client.js`、`scripts/start-{host,guest}.mjs`（`B08` + `B09` + `P0-1`）：
  - `lib/index.js` 必须导出 `export const inject = []`（绝不使用 Cordis 4 不支持的 `{ optional: [...] }` 对象语法，`P0-1`），通过 `ctx.get?.("sessions")` / `ctx.get?.("agents")` / `ctx.get?.("sessionController")` / `ctx.inject?.(["webServer"], ...)` 动态获取可选服务，并在 `ctx.effect` 清理回调中彻底关闭所有服务器/套接字/定时器确保 `dsh headless` 零残留退出；
  - `cordis.patch.yml` & `lib/index.js` 默认 `mode: "client"`（`autoStartHost: false`），`ctx.webServer.register` 显式设 `auth: "anonymous"`；
  - `package.json` `dsh.client.inject` 含 `layout`、`sidebar`、`sidebar-right`、`settings`（零 `sessions`/`conversation`）；
  - `lib/client.js` 挂载无本地会话依赖的 `sidebar.panellist` + `main` 面板（可选 `sidebar.right.pane.tab`）并在 `client` 模式隐藏 `HostControlSection`。

---

## 3. 会话编排有向无环图（Mermaid DAG: `S0`–`S7`）

### 图 1 · 会话依赖与并行波次图（节点编号与 [tasks.md](./tasks.md) 1:1 对齐）

```mermaid
flowchart LR
  S0["S0 scout-repo (T01-T02): 分支与本机探针"]
  S1["S1 spec-architect (T03-T04): SpecKit 五件套"]
  S2["S2 core-proto-sec (T05-T08): 协议/安全/隔离/代理 + 单测"]
  S3["S3 runtime-host-client (T09-T12): Host/Client/UI/Cordis + E2E"]
  S4["S4 3-Council (T13): 异构三席盲审 -> W3 修复 -> R2 收敛"]
  S5["S5 verifier (T14): 总验收 + Playwright + 负向自证"]
  S6["S6 deliverables (T15): deliverables/v1.0.0 Workbench + 手册"]
  S7["S7 scout-repo & 2PC (T16): 本地收敛提交 + 物理两机实测"]

  S0 --> S1
  S0 --> S2
  S0 --> S3
  S2 --> S3
  S1 --> S4
  S2 --> S4
  S3 --> S4
  S4 --> S5
  S5 --> S6
  S6 --> S7
```

### 图 2 · 数据流与文件写归属图（防多智能体文件冲突）

```mermaid
flowchart LR
  PRD["只读真源: PRD.md / VISION.md / USER_DECISIONS.md / skills/"]
  S0Out["S0 独占 git: 分支 feat/spec-001-live-share-v1 + 探针 #20"]
  S1Out["S1 独占写: specs/001-dsh-live-share-v1/*.md"]
  S2Out["S2 独占写: src/{protocol,security,upload-quarantine,attachment-proxy}.js + 4 单测"]
  S3Out["S3 独占写: package.json, cordis.patch.yml, lib/*, src/{host-service,client-bridge,guest-dialog-html}.js, scripts/start-*, 2 E2E 测试"]
  S4Out["S4 只读三席: Claude Opus 5.5 + Claude Sonnet 5.5 + Gemini Hydrogen"]
  S5Out["S5 独占写: scripts/verify-all.mjs + deliverables/v1.0.0/evidence/* + diagrams/*.png"]
  S6Out["S6 独占写: deliverables/v1.0.0/{PRODUCT-MANUAL,TECHNICAL-MANUAL,HANDOFF,COUNCIL-REVIEW}.md + workbench.html + diagrams/*.svg"]
  S7Out["S7 独占 git: 本地干净提交 + 物理双机实测入口"]

  PRD --> S1Out
  PRD --> S2Out
  PRD --> S3Out
  S0Out --> S1Out
  S0Out --> S3Out
  S2Out --> S3Out
  S1Out --> S4Out
  S2Out --> S4Out
  S3Out --> S4Out
  S4Out --> S5Out
  S5Out --> S6Out
  S6Out --> S7Out
```

---

## 4. 依赖冲突解决与治理规则

1. *文件独占写锁*：任意文件在任意时刻只允许 1 个角色写入；`git` 命令由 `scout-repo` 独占执行。发现他方缺陷只能在消息板提交带行号与复现脚本的反例，严禁越界代改。
2. *ESM `package.json` 零等待规则*：`runtime-host-client` 首位落盘 `package.json`（`"type": "module"`）与 `cordis.patch.yml`，保证 `core-proto-sec` 可直接运行 `node --test`。
3. *冻结接口与三席收敛同步规则*：Wave 3 依据异构三席首轮盲审（`#31`、`#32`、`#34`）冻结 `B01`–`B11` 修复契约，由 `spec-architect` 同步更新 `spec.md`/`plan.md`/`tasks.md`，`core-proto-sec` 完成后置绿触发 `runtime-host-client` 联调，再提交三席 Round 2 按同一批 `B01`–`B11` 编号逐条对账（`已解决 / 明确拒绝附理由 / 未解决`）。
4. *反例压倒多数投票*：任何一条带可复现脚本或退出码失败的反例（如 `OPUS-01` held-body kill-race、`SONNET-01` backfill 进程崩溃、`HYDROGEN-01` 真实 Cordis 签名错位）均为硬阻断项，必须以回归测试证明关闭。
5. *3 次失败止损规则*：同一任务连续 3 次尝试失败即停止，输出三行诊断（现象 / 已排除 / 建议）上报 `@coordinator`。

---

## 5. Before / After 状态对照

| 维度 | Before（进入 `S0` 前，`39467d6`） | After（完成 Wave 3 收敛、`S5` Phase B、`S6` 与 `S7` 本地提交后） | 物理两机签收态（`T16b`） |
|---|---|---|---|
| Git 分支 | `feat/openllm-wiki-expert-skill`（`main` 在 `d0cc491`） | `feat/spec-001-live-share-v1` 独立特性分支，`main` 保持 `d0cc491` | 待物理两机验证后决定是否合并 |
| SpecKit 规范 | `0` 个文件 | 5 份完整 SDD 文档（已同步 3-Council `B01`–`B11` 全部契约） | 已冻结作为真机验收依据 |
| 插件源码与封装 | `0` 个源码文件 | 7 个 `src/*.js` + `lib/{index,client}.js` + `package.json` + `cordis.patch.yml` + 2 个 CLI 脚本（零三方依赖） | 直接部署于两台真实电脑运行 |
| 自动化测试与负向覆盖 | `0` 个测试用例 | 6 份 `test/*.test.mjs` 全量通过（含 `B01`–`B11` 专项回归与 8 类恶意样本）+ Playwright 真实双 UI 零溢出 + `--negative` 阴性自证 | 补充两台真实电脑跨机实测日志 |
| 三席会审与不可变交付 | 无 | 异构三模型（Claude Opus 5.5 / Claude Sonnet 5.5 / Gemini Hydrogen）两轮收敛账本 + `deliverables/v1.0.0/` Workbench HTML 与双机手册 | 实测通过后产出最终签收记录 |
| 完成度分账 | 交付 `0%` / 本地验收 `0%` / 物理两机 `0%` | 交付 `100%`（本地范围） / 本地双进程验收 `100%` / 物理两机验收 `0%（PHYSICAL_2PC_PENDING）` | 两台真实电脑跑通 `AC-01`–`AC-09` 后达 `100%` |
