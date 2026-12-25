# dsh-live-share v1.0.0 三模型异构会审账本（3-Council Review Ledger）

> 版本：`v1.0.0` · 最终裁决：`UNANIMOUS PASS（3 / 3 异构模型一致通过，全部统一阻断项 B01–B11 与真实 DSH 0.3.0-rc.4 探针阻断项 P0-1..R3-P1-1 全部已解决）`
> 验证基线：`node --test test/*.test.mjs` 实测 `38 / 38 pass`（`0` 失败，`EXIT_CODE=0`）；真实 `dsh.cmd 0.3.0-rc.4 headless --patch lib/index.js` 双机联调实测零告警通过，完成真实 LLM 回合 `RSI_R4_LIVE_AGENT_OK` 与 Host 重启后同证书指纹 `fingerprintSha256` 无感续连
> 配套文档：[HANDOFF.md](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/deliverables/v1.0.0/HANDOFF.md) · [TECHNICAL-MANUAL.md](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/deliverables/v1.0.0/TECHNICAL-MANUAL.md) · [PRODUCT-MANUAL.md](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/deliverables/v1.0.0/PRODUCT-MANUAL.md) · [workbench.html](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/deliverables/v1.0.0/workbench.html) · [PRD.md](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/PRD.md)

---

## 1. 会审治理铁律与收敛概览

本次 `v1.0.0` 发布评审严格执行三席异构模型对抗会审与反例优先裁决规程：

1. *首轮严格隔离盲审（Round 1）*：三席分别由三个不同模型家族/档位承担（`Claude Opus 5.5 (High)`、`Claude Sonnet 5.5 (High)`、`Gemini Hydrogen (XHigh)`），在提交首轮报告前严禁互相查看结论，所有阻断项必须附带精确 `file:line` 与可复现脚本或源码证据。
2. *真实宿主实机探针交叉校验*：在 Wave 3 修复周期同步挂载真实本机 `dsh.cmd 0.3.0-rc.4 headless --patch lib/index.js`（及真实 LLM 回合与重启续连测试），捕获模拟环境未暴露的 Cordis 4 `Proxy`、`inject = []`、`AbortSignal`、`UserMessage` 与持久化 TLS 证书问题。
3. *次轮同批 Blocker 对账收敛（Round 2）*：三席针对同一批统一编号阻断项（`B01`–`B11` 及真实 DSH 探针项 `P0-1..R3-P1-1`）逐条独立复测并给出 `已解决 / 明确拒绝附理由 / 未解决`；任何一条可复现反例均具有一票否决力，直至全部复测归零达成 3/3 `PASS`。

---

## 2. 三席异构模型轮次裁决总表

| 席位 | 角色名 | 绑定模型 | 专攻对抗审查面 | Round 1 Verdict（消息号） | Round 2 中间复核 | Round 2 最终 Verdict（消息号） |
|---|---|---|---|---|---|---|
| Seat 1 | `council-opus` | `Claude Opus 5.5 (High)` | 安全与信任边界：配对/TOFU-TLS 防 MITM、上传隔离防逃逸与像素炸弹、工作区附件代理防越权、原子急停在途竞态、回环 CSRF/DNS-Rebinding | `BLOCK`（`#31`：`2` Blocker + `6` Non-Blocker，含 `kill-race-poc.mjs` 复现） | `PASS`（`#46`：全部 PoC 重跑验证安全，补充上传急停孤儿文件小项） | `PASS`（`#46`，残余孤儿文件亦于 `#55` 清零） |
| Seat 2 | `council-sonnet` | `Claude Sonnet 5.5 (High)` | 分布式协议与流控：RFC 6455 帧/分片/掩码/无压缩、`CursorTracker` 补洞、`IdempotencyLedger` 并发回滚、`256 KiB`/`1 MiB` 单连接背压、心跳与重连收敛 | `BLOCK`（`#32`：`5` Blocker + `7` Non-Blocker，`B1–B4` 均附脚本复现） | `CONDITIONAL`（`#48`：`B03/B04/B06/B11` 已解决；`B05` 实测 `Array.shift()` 1 字节慢滴达 `9,979 ms` 未解决） | `PASS`（`#52`：独立探针 `p2.mjs` 实测 `64 KiB @ 1 B` 降至 `32 ms`） |
| Seat 3 | `council-hydrogen` | `Gemini Hydrogen (XHigh)` | 规格忠实度与集成诚实度：`G0–G8` / `FR-01`–`FR-10` / `AC-01`–`AC-09` 对齐、真实 Cordis 4 / `.scratch` DSH 扩展点签名、Guest 零插件隔离与测试诚实度 | `BLOCK`（`#34`：`5` Blocker + `2` Non-Blocker） | `BLOCK`（`#53`：`B07` `controllerSvc.prompt` 异步拒绝与 `mode` 错位） -> `BLOCK`（`#56`：`B07` 第 2 参数需 `AbortSignal` 调用 `signal.throwIfAborted()`） | `PASS`（`#59`：`B07` 闭合，重跑 `38/38 pass`） |

---

## 3. 统一阻断项收敛对账表（`B01`–`B11`）

| Blocker ID | 来源席位与原始编号 | 首轮代码证据与可复现反例 | 落地修复与验证机制 | Round 2 复核证据与最终状态 |
|---|---|---|---|---|
| `B01` | `council-opus`（`OPUS-01`） | `host-service.js:835-850` 仅在收到请求头时鉴权一次，急停未追踪普通 REST 请求；PoC `kill-race-poc.mjs` 先发请求头暂扣请求体，待 Host 踢出/急停后再发请求体，仍返回 `HTTP 200` 且 `executedPrompts = 1`（绕过 `G7=A`/`FR-09`） | `src/security.js` 新增 `trackRequest`/`untrackRequest`、`onKickDevice`/`onEmergencyStop` 与 `isDeviceKilled`；`src/host-service.js` 追踪全部已认证 REST `req`，读体后与每次副作用（`createSession`/`submitPrompt`/`cancelSession`/`saveBuffer`/`registerAttachment`）前二次复检 `_assertDeviceStillAuthorized`，踢出同步中止该设备活跃任务，急停落盘孤儿上传文件执行 `fs.unlink` 清理 | `已解决`（Opus `#46` 重跑 `kill-race-poc.mjs`：`destroyedRequests=1`, `executedPrompts=0`；Hydrogen `#53`/`#56` 核验 `e2e-two-peer.test.mjs` 回归与孤儿清理） |
| `B02` | `council-opus`（`OPUS-02`） | `host-service.js:962-964` 原样透传 Guest 提交的 `body.attachments`（含伪造 `absolutePath` 或外区 ID），且 `sanitizeSessionEvent` 未剥离 `absolutePath`/`filePath`，形成跨区困惑代理人泄露 | `POST /api/sessions/:sid/prompt` 仅接受附件 ID（字符串或 `{ id }`），由服务端 `_resolveGuestAttachmentsOrThrow` 查 `runtime.getAttachmentMeta(workspaceId, id)`，未知/外区一律返 `403 CROSS_WORKSPACE_FORBIDDEN`；`src/attachment-proxy.js` 递归剥离 `absolutePath`/`filePath` | `已解决`（Opus `#46` 重跑 `poc3-b02.mjs` & `poc2`：外区 ID 与含 `absolutePath` 对象均返 `403`、`executed=0`，出站事件路径零残留；Hydrogen `#53` 复核） |
| `B03` | `council-sonnet`（`SONNET-01`）+ `council-hydrogen`（`HYDROGEN-04`） | `client-bridge.js` 中 `_backfillAllSessions().finally(() => resolveReady(data))` 缺少 `.catch()`，补洞抛错触发 Node 22 `UnhandledPromiseRejection` 直接崩溃（Repro `bf` 退出码 `1`），且 `st.backfilling = true` 永不复位、提前 `splice` 丢事件 | `_backfillSession` 包裹 `try/catch/finally` 始终重置 `st.backfilling = false`，对账成功后才清空 `st.buffer`，非 `200` 或触及分页上限显式抛错；`ready` 链式 `.then(..., err => { rejectReady(err); wsConn.destroy(); })` 保留根因并干净关连 | `已解决`（Sonnet `#48` 重跑 Repro `bf`：优雅拒绝、进程存活 `2 s` 退出码 `0`；Hydrogen `#53` 复核 `e2e-two-peer.test.mjs`） |
| `B04` | `council-sonnet`（`SONNET-02`）+ `council-hydrogen`（`HYDROGEN-06`） | `IdempotencyLedger.begin()` 在下游异常时无回滚，Repro `idem` 证明预处理抛 `500` 后客户端重试同 `clientMsgId` 竟返回 `{ ok: true, duplicate: true, result: null }` 且 `events = 0`（静默丢消息）；进行中重复返回假 `200`；键全局未按设备/会话隔离 | `src/protocol.js` 新增 `abort(key)` 与 `inProgress` 状态标志，FIFO 淘汰跳过进行中条目，启动加载自动清理崩溃遗留的 `'preparing'`/`'confirmed'` 脏项（`reapedInFlightCount`），原子持久化附 `fsync`；`src/host-service.js` 强制 `clientMsgId >= 8`（`400`）、按 `${deviceId}:${sessionId}:${clientMsgId}` 隔离、进行中重复返 `409 PROMPT_IN_PROGRESS`、异常自动 `abort()` 回滚 | `已解决`（Sonnet `#48` 重跑 Repro `idem`：首抛 `500` 后重试返回 `duplicate: false` 且 `events = 1`；`#51`/`#52` 确认崩溃重载清理；Hydrogen `#53` 复核） |
| `B05` | `council-sonnet`（`SONNET-03` / `SONNET-06` / `SONNET-07`） | (1) `bufferedBefore + frame.length > hardLimit` 导致空缓冲健康连接收到单条 `1.1 MiB` 持久事件即被误杀（Repro `big` 驱逐 2 次）；(2) `WsFrameParser` 每块 `Buffer.concat`（及首轮修补中 `Array.shift()`）均呈 `O(n²)`，独立探针测得 `64 KiB @ 1 B` 阻塞事件循环 `9,979 ms`、`4 MiB @ 16 B` 达 `9,613 ms`；(3) Host 未强制 `requireMasked: true` / `64 KiB` 上限、存在关闭后同包尾帧触发、网线发送非法保留码 `1005` 与 `close()` 缺销毁超时 | `LiveWebSocketConnection` 改为仅按既有积压（`bufferedBefore >= hardLimitBytes`）驱逐；超软水位 `256 KiB` 持久广播改发 `{ type: "event-ref", sessionId, seq }` 并在 Client 补 `needsRefetch`；`WsFrameParser` 改用 `O(1)` 游标索引 `_chunkIdx`（按阈值 `>= 1024` 摊还压缩）；Host WS 强制 `requireMasked: true`（未掩码回 `Close 1002`）与 `maxFrameBytes: 64 KiB`；补 `closed/evicted` 守卫、禁发 `1005` 与 `3000 ms` `close()` 强拆定时器 | `已解决`（Sonnet `#52` 独立 `p2.mjs` 实测：`64 KiB @ 1 B` 由 `9,979 ms` 降至 `32 ms`、`4 MiB @ 16 B` 由 `9,613 ms` 降至 `136 ms`、`4 MiB @ 1460 B` 为 `21 ms`；Repro `big` 驱逐 `0` 次；Hydrogen `#53`/`#56` 复核） |
| `B06` | `council-sonnet`（`SONNET-04` / `SONNET-05` / `SONNET-08`）+ `P0-4` | Repro `stop` 证明 `stop()` 撞上在途重连后漏出存活 `wsConn` 与心跳定时器；退避上限仅 `1.5 s` 且在 `ready` 前清零、`426` 无限重连；Repro `disc` 证明 `POST /local/disconnect` 在 `1.5 s` 后又被自动重连拉起 | `src/client-bridge.js` 引入单飞连接锁与代际号 `_connectGen`，每次 `await` 后复检状态销毁多余套接字；补齐超时（握手 `8 s`、`ready` `15 s`、HTTP `15 s`）；仅在 `ready` + 补洞完成后重置退避，上限提至 `30 s` 全抖动，`400/401/403/426/TLS_FINGERPRINT_MISMATCH` 立即停连；`POST /local/disconnect` 置粘性 `userDisconnected = true`，新增 `POST /local/reconnect` | `已解决`（Sonnet `#48` 重跑 Repro `stop`：`wsConn alive=false`, `host sockets=0`；Repro `disc`：`1.5 s` 后仍 `connected=false`；Repro `kick`：`revoked=true`, `reconnecting=false` 零死循环；Hydrogen `#53` 复核） |
| `B07` | `council-hydrogen`（`HYDROGEN-01`）+ `P0-2` + `R2-P0-2/3` + `R3-P0-1` + `R3-P1-1` | 初版 `createCordisWorkspaceRuntime` 调用了不存在的 `sessions.list({ workspaceId })`、`controller.sendPrompt`、`agent.send`/`agent.abort`，且未订阅 Host 实时流；次轮暴露出 `controllerSvc.prompt` 异步拒绝未捕获、`mode` 写成 `deliveryMode`、懒加载缺失与第 2 参数误传普通对象而非 `AbortSignal`（真实 `dsh-api-session-controller/lib/index.js:3814` 立即调 `signal.throwIfAborted()`） | 全量对齐真实 DSH `0.3.0-rc.4` 运行时：运行时内懒查找 `getService('sessions' | 'sessionQuery' | 'sessionController' | 'agents')`；0 参 `sessions.list()` 按 `cwd` 严格过滤当前工作区；兼容 2 参 `session/event(session, event)` 与 `{ frame, agent }` 流，过滤内部日志与 `system/message` / `<system-reminder>`；`sessionController.prompt(request, abortController.signal)` 强制 `mode: 'queue' | 'steer'`、字符串 `requestId` 与纯文本块；`agent.followup`/`steer` 传标准 `UserMessage`；全部异步承诺挂 `.catch()` 写入 `assistant_error` 防进程崩溃 | `已解决`（Hydrogen `#59` 实证复核 `src/host-service.js` 与 `test/cordis-plugin.test.mjs`，全套 `38/38 pass`；且真实 `dsh.cmd 0.3.0-rc.4` 双跑实证跑通真实 LLM 回合 `RSI_R4_LIVE_AGENT_OK`） |
| `B08` | `council-hydrogen`（`HYDROGEN-02`）+ `P0-1` + `R2-P0-1` | `cordis.patch.yml` 与 `lib/index.js` 默认 `mode: dual` 导致 Guest 安装即启动 Host 并触碰本地上下文；`lib/client.js` 仅挂依赖本地会话的右侧栏且暴露 Host 设置页；`package.json` 缺 UI 注入包 | `cordis.patch.yml` 与 `lib/index.js` 默认安全 `mode: "client"` + `autoStartHost: false`；`package.json` 补全 `@deepseek-ai/dsh-client-ui-sidebar-right` 与 `settings`（零 `sessions`/`conversation`）；`lib/client.js` 仅 `inject: ['slots']`，在 `sidebar.panellist` + `main` 提供无本地会话依赖入口，且在 `client` 模式隐藏 `HostControlSection` | `已解决`（Hydrogen `#53` 核验 `cordis.patch.yml`、`lib/{index,client}.js` 与 `test/cordis-plugin.test.mjs` 陷阱上下文零触发断言） |
| `B09` | `council-hydrogen`（`HYDROGEN-03`）+ `P0-3` | Cordis 默认绑 `127.0.0.1` 无在线重绑/急停恢复；Host 重启重新签发证书导致已配对 Guest 触发 `TLS_FINGERPRINT_MISMATCH`；`controlServer` 绑定失败漏 `httpsServer`；`webServer.register` 缺 `auth`；缺离线配对矩阵图 | 新增 `POST /control/rebind` 与 `POST /control/restart`；在 `~/.dsh/live-share/<workspaceId>/tls-cert.json`（`0o600`）持久化并跨重启复用有效证书；`controlServer` 失败同步关闭 `httpsServer`；`webServer.register` 显式声明 `auth: 'anonymous'`；Host 控制台渲染离线 SVG 矩阵 `#pairing-qr-svg` | `已解决`（Hydrogen `#53` 复核；E2E 与真实 `dsh.cmd 0.3.0-rc.4` 双跑均实证 Host 重启后 `fingerprintSha256` 一致且 Guest 零重配自动续连） |
| `B10` | `council-opus`（`OPUS-03/05/06/07`）+ `council-hydrogen`（`HYDROGEN-05`）+ `verifier`（`UI-BUG-01`）+ `P1-1` | `write_file` 前缀比较可逃逸到 `ws-evil`；Host 状态放进共享工作区导致污染与泄露；控制面未校验 `controlHost`/`remoteAddress`；`/local/attachments` 丢弃 CSP 头；E2E 含未接线假 spy；Host 控制面板 `.audit-row` 溢屏 `+225 px` | `write_file` 改用 `path.relative` + `win32` 大小写无关校验并拒绝对路径；Host/Guest 状态迁出工作区至 `~/.dsh/live-share/`；控制面强校验回环 `controlHost`（`CONTROL_HOST_MUST_BE_LOOPBACK`）与 `req.socket.remoteAddress`；`/local/attachments` 强制 `Content-Security-Policy: default-src 'none'; sandbox` + `attachment`；重写实境陷阱测试；修复 `.audit-row` 换行、`.msg-attachments` 对齐与时间戳格式化 | `已解决`（Opus `#46` 重跑 `poc2` 证 `ws-evil escape = false`；Hydrogen `#53` 复核全部代码行号与测试） |
| `B11` | `council-hydrogen`（`HYDROGEN-06/07`）+ `council-opus`（`OPUS-08`）+ `P1-2` | 规格与实现存在头字段漂移（`x-dshls-filename` vs `x-file-name`、`lastDurableSeq` vs `lastSeq`）；`clientMsgId` 未强制；`/ws` 缺失协议版本头未拒 `426`；`/api/attachments` 未接 `HEAD`；缺 `G3=A` 威胁前提声明 | `spec.md`/`plan.md`/`tasks.md` 与源码双向对齐：`x-dshls-filename` 主头 + `x-file-name` 别名、`lastDurableSeq` + `lastSeq`、必填 `clientMsgId >= 8`（`400`）、必填 `/ws` `x-dshls-protocol-version`（`426`）、`GET` + `HEAD` `/api/attachments/:aid`、Host 重启 `lastSeq` 回退重置客户端游标，并在 `spec.md` §2.3 显式写明 `OPUS-08` 威胁模型前提 | `已解决`（Opus `#46`、Sonnet `#48`、Hydrogen `#53` 分别核验各自切片通过） |

---

## 4. 真实 `dsh.cmd 0.3.0-rc.4` 实机探针阻断项收敛表（`P0-1`–`R3-P1-1`）

除三席静态与脚本盲审外，协作流对真实 `dsh.cmd 0.3.0-rc.4 headless --patch .../lib/index.js` 执行了多轮真机实跑，逐轮暴露并根治以下宿主集成缺陷：

| 探针编号 | 真实 DSH 暴露现象 | 根治措施 | 复测实证 |
|---|---|---|---|
| `P0-1` | 真实 Cordis 4 报错 `dsh-live-share: pending (waiting for service: optional)`，插件永不激活 | `lib/index.js` 改用 `export const inject = []`，按需动态 `ctx.get?.(...)`，并在 `ctx.effect` 中完整释放所有服务器与定时器句柄 | `已解决`（`dsh.cmd 0.3.0-rc.4 headless` 零告警激活并干净退出 `0`） |
| `P0-2` | 真实 `app.asar` 中 `sessions.list()`、`sessionController.prompt`、`agent.followup`/`cancel` 签名与 mock 不符 | 全面重写 `createCordisWorkspaceRuntime` 对齐 `0.3.0-rc.4` 真实方法签名与事件订阅 | `已解决`（`test/cordis-plugin.test.mjs` + 真机联调通过） |
| `P0-3` | Host 重启后在内存重签自签证书导致已配对 Guest 触发 `TLS_FINGERPRINT_MISMATCH` | 原子持久化 `tls-cert.json`（`0o600`）于 `~/.dsh/live-share/<workspaceId>/`，同 IP 有效期内重启复用 | `已解决`（E2E 与真实 `dsh.cmd` 重启双跑实证相同 `fingerprintSha256` 无感续连） |
| `P0-4` | `POST /local/disconnect` 被重连定时器拉回在线，且缺少显式重连入口 | 新增粘性 `userDisconnected = true` 标志与 `POST /local/reconnect` 路由 | `已解决`（`500 ms`/`1.5 s` 实测保持断开，调 `/local/reconnect` 恢复） |
| `P1-1` | Host 状态目录默认建在 `<workspaceDir>` 内，造成工作区 git 脏文件与共享暴露风险 | 默认迁至 `$DSH_HOME/live-share/<workspaceId>`（`~/.dsh/live-share/<workspaceId>`） | `已解决`（源码目录零脏文件） |
| `P1-2` | `/ws` 缺少 `x-dshls-protocol-version` 头时未返 `426`；`/api/attachments/:aid` 未显式路由 `HEAD` | `/ws` 升级强校验版本头（缺失/错版均 `426`）；附件路由同时支持 `GET` 与 `HEAD` | `已解决`（E2E 回归验证） |
| `R2-P0-1` | 真实 Cordis 4 `ctx` 为严格 `Proxy`，`ctx.get(k)` 返回 `undefined` 后若回落读 `ctx[k]` 直接抛 `cannot get property "..." without inject` 启动崩溃 | `getService` / `safeGetOptional` 在存在 `ctx.get` 时绝不回落读 `ctx[key]`，并补严格 `Proxy` 单测 | `已解决`（`#44` 复测 `dsh headless` 零异常启动） |
| `R2-P0-2` / `R2-P0-3` | 真实 DSH 发射 2 参 `session/event(session, event)` 与 `{ frame, agent }` 形态 `agent/assistant-stream` | 兼容 2 参/1 参事件与 `{ frame, agent }` 分片，跳过内部日志帧，按 `header.meta.cwd` 精确过滤工作区 | `已解决`（`#44` + 真机实跑流式同步正常） |
| `R3-P0-1a/b` & `R3-P1-1` | `inject = []` 使 `apply()` 早于 `agents`/`sessionController` 挂载执行导致拿不到服务；`UserMessage` 与 `AbortSignal` 签名须精确匹配；原始 `system/message` 污染对话流 | 改为运行时懒查找服务；传入 `controllerSvc.prompt(request, abortController.signal)` 与标准 `agent.followup(UserMessage)`；过滤 `system/message` 及 `<system-reminder>` | `已解决`（`#55`/`#58`/`#59` 闭环，真实 `dsh.cmd 0.3.0-rc.4` 双跑跑通真实 LLM 回合 `RSI_R4_LIVE_AGENT_OK`） |

---

## 5. 非阻断残余跟踪项（`v1.1` Backlog · 诚实备案）

以下非阻断改进项经三席确认不阻塞 `v1.0.0` 发布与物理双机验收，统一登记入 `v1.1` 迭代积压清单：

| 编号 | 来源席位 | 现状与风险评估 | `v1.1` 建议改造 |
|---|---|---|---|
| `NB-01` | `council-opus`（`OPUS-04`） | Guest 回环桥（`127.0.0.1:8932`）已通过 `Host` / `Origin` / `remoteAddress` 挡住浏览器跨站与 DNS Rebinding，但尚未要求每进程随机本地能力令牌，同机其他本地非浏览器进程理论上可调用 `/local/prompt` | 启动 `LiveShareClientBridge` 时签发随机 `capabilityToken`，注入本机页面并在 `/local/*` 强制校验请求头 |
| `NB-02` | `council-opus`（`OPUS-05`） | Host 与 Guest 状态已迁出工作区至 `~/.dsh/live-share/`（`0o600`），但 Guest 本地 `guest-state.json` 在 Windows 上不受 POSIX `0o600` 强约束，且设备令牌暂无自动过期轮换 | 接入 Windows DPAPI / macOS Keychain 保护 Guest 令牌存储，并为 `deviceToken` 增加可配置 TTL 与静默轮换 |
| `NB-03` | `council-sonnet`（`#48`/`#52`） | `reconnectAttempt` 当前在 `ready` + 补洞完成后即清零，若 Host 在建连瞬间反复驱逐仍可能短间隔重试；`IdempotencyLedger` 每次操作执行同步整文件原子写盘 | 增加最短稳定在线时长阈值（如 `minStableUptimeMs = 10_000`）后再归零退避计数；大账本改为追加写 WAL 或节流刷盘 |
| `NB-04` | `council-hydrogen`（`#53`/`#59`） | Host 控制台的 `#pairing-qr-svg` 为确定性离线视觉哈希矩阵，尚非手机相机可扫的标准 ISO 18004 二维码；Guest 页面暂未暴露调用 `POST /local/disconnect` 与 `POST /local/reconnect` 的显式按钮 | 内置纯 JS 零依赖 ISO 18004 QR 编码器替换视觉矩阵，并在 Guest 顶栏补齐「主动断开 / 重新连接」双按钮 |
| `NB-05` | 真实 DSH CLI 探针（`P1-4`） | 本插件当前 `"private": true` 尚未发布至 npm/DSH 插件仓库，本机挂载需通过 `dsh headless --patch <path>/lib/index.js` 或本地 patch 配置，而非直接执行 `dsh plugin add dsh-live-share` | 待物理双机验收签收并归入 `YuHang-DSH-Plugin-Repo` 后，补齐正式发布清单与 `dsh plugin add` 一键安装支持 |
