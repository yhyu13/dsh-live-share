# dsh-live-share 专家知识库 (OpenLLMWiki)

本目录是面向独立 DeepSeek Harness（DSH）插件 `dsh-live-share` 的结构化领域专家知识库，严格遵循 `YuHang-OpenLLMWiki` 模板规范（四层知识编译、`canonical-terms.json` 词库归一、Miller's Law 3–7 实体综合网络、波普尔可证伪性与铁人辩护原子推论，以及 `bin/wiki-lint.mjs` 静态契约校验）。

> **决策边界声明**：本知识库仅提供经过本地 DSH 一手源码核查与权威安全/网络标准交叉验证的工程机理、失效反例与方案权衡，**不替代用户拍板**上级目录 `../USER_DECISIONS.md` 中仍处于 `PENDING` 状态的 `G0–G8` 闸门。

---

## 目录结构与导航索引

### 1. 原始专家档案 (`raw/documents/`)
所有实体、综合与结论均精确溯源至以下三份带段落编号 `[P01]..[Pxx]` 的高密度一手研究档案：

| 档案 | 聚焦领域 | 支撑的用户决策闸门 |
|---|---|---|
| [`raw/documents/01-dsh-host-session-and-remote-architecture.md`](./raw/documents/01-dsh-host-session-and-remote-architecture.md) | DSH 插件运行时、`dsh-session` 追加写事件溯源、`dsh-api-session-controller` 跟随与附件越权放大面、`dsh-host-webserver` 具体网卡绑定、`dsh-agent` 轮次控制、远程访问与 AgentOS 正交边界 | `G0`、`G2`、`G4`、`G5` |
| [`raw/documents/02-realtime-authority-transport-and-backpressure.md`](./raw/documents/02-realtime-authority-transport-and-backpressure.md) | 有副作用协作的单写者权威定序 vs CRDT/OT、`clientMsgId` 幂等与 `last-seq` 补洞、WebSocket (RFC 6455) vs SSE 流式背压与慢消费者驱逐、LAN / Tailscale DERP / Relay 拓扑、浏览器安全上下文与配对吊销协议 | `G1`、`G2`、`G5`、`G7`、`G8` |
| [`raw/documents/03-remote-agent-security-and-upload-quarantine.md`](./raw/documents/03-remote-agent-security-and-upload-quarantine.md) | 困惑代理人问题与基于能力的权限边界、Provenance 污点与 CaMeL/Dual-LLM 防间接提示词注入、HITL 审批疲劳与参数绑定、历史会话凭据外泄威胁模型、多模态与文件上传物理隔离消毒 | `G3`、`G4`、`G6`、`G7`、`G8` |

### 2. 概念实体卡 (`entity/` · 12 张，与 `canonical-terms.json` 严格 1:1 对齐)

- **架构类 (`architecture`)**：
  - [`entity/host-authoritative-sequencer.md`](./entity/host-authoritative-sequencer.md) — 宿主单一权威定序器
  - [`entity/append-only-event-sourced-session.md`](./entity/append-only-event-sourced-session.md) — 追加写事件溯源会话
  - [`entity/zero-plugin-guest-isolation.md`](./entity/zero-plugin-guest-isolation.md) — 访客零插件薄客户端隔离
  - [`entity/quarantine-upload-inbox.md`](./entity/quarantine-upload-inbox.md) — 物理隔离上传收件箱
- **工程模式类 (`pattern`)**：
  - [`entity/idempotent-cursor-gap-replay.md`](./entity/idempotent-cursor-gap-replay.md) — 幂等键与单调游标缺口回放
  - [`entity/ephemeral-pairing-and-revocation.md`](./entity/ephemeral-pairing-and-revocation.md) — 短生命周期配对与即时吊销
  - [`entity/provenance-taint-and-capability-gate.md`](./entity/provenance-taint-and-capability-gate.md) — 来源污点标记与能力闸门
  - [`entity/action-bound-hitl-approval.md`](./entity/action-bound-hitl-approval.md) — 参数绑定式人工审批
- **系统问题与风险类 (`problem`)**：
  - [`entity/stream-backpressure-and-slow-consumer.md`](./entity/stream-backpressure-and-slow-consumer.md) — 流式背压与慢消费者拖垮
  - [`entity/concrete-interface-and-secure-context.md`](./entity/concrete-interface-and-secure-context.md) — 具体网卡绑定与浏览器安全上下文断裂
  - [`entity/confused-deputy-agent-escalation.md`](./entity/confused-deputy-agent-escalation.md) — 困惑代理人式智能体越权
  - [`entity/cross-session-attachment-blast-radius.md`](./entity/cross-session-attachment-blast-radius.md) — 跨会话附件存储爆破半径

### 3. 论题综合网络 (`synthesis/` · 3 张 MOC，每张严格包含 5 个核心实体)

1. [`synthesis/dsh-host-runtime-and-session-projection.md`](./synthesis/dsh-host-runtime-and-session-projection.md) — DSH 宿主运行时、事件投影与附件隔离张力
2. [`synthesis/realtime-transport-authority-and-lan-security.md`](./synthesis/realtime-transport-authority-and-lan-security.md) — 实时同步权威、流式背压与局域网安全传输权衡
3. [`synthesis/remote-agent-security-and-upload-containment.md`](./synthesis/remote-agent-security-and-upload-containment.md) — 远端智能体权限边界、审批防伪与上传隔离纵深防御

### 4. 原子推论 (`conclusion/` · 6 条可证伪硬认知)

1. [`conclusion/side-effectful-agent-requires-single-writer.md`](./conclusion/side-effectful-agent-requires-single-writer.md) — 有副作用的智能体协作必须采用宿主单写者定序而非 CRDT
2. [`conclusion/session-attachment-rbac-leaks-across-sessions.md`](./conclusion/session-attachment-rbac-leaks-across-sessions.md) — 透传原生附件接口权限会触发跨会话全库读取泄露
3. [`conclusion/lan-http-breaks-browser-secure-context.md`](./conclusion/lan-http-breaks-browser-secure-context.md) — 局域网明文 HTTP 阻断浏览器安全上下文并迫使配对降级
4. [`conclusion/websocket-streaming-needs-app-backpressure.md`](./conclusion/websocket-streaming-needs-app-backpressure.md) — WebSocket 实时共享必须具备应用层背压与单调序号补洞
5. [`conclusion/zero-plugin-guest-still-triggers-confused-deputy.md`](./conclusion/zero-plugin-guest-still-triggers-confused-deputy.md) — 访客零插件不等于零权限，纯文本仍可触发宿主困惑代理人越权
6. [`conclusion/upload-quarantine-must-verify-bytes-and-isolate-dir.md`](./conclusion/upload-quarantine-must-verify-bytes-and-isolate-dir.md) — 远端上传必须落物理隔离区并按魔数与尺寸上限校验防逃逸

---

## 契约校验命令

在本目录（`c:\Git-repo-AI\6_Dev\DSH_Plugin\dsh-live-share\wiki`）执行：

```bash
node bin/wiki-lint.mjs
```

要求输出 `错误: 0, 警告: 0` 且进程退出码为 `0`。
