# 心智模型、目标边界与复杂度降维（L2 / L3）

本文件承接 [主文](../SKILL.md) 的架构前提，明确 `dsh-live-share` 的受益人、决策边界、不可妥协不变量，并解释为何三项核心约束能把跨设备智能体协作的复杂度与安全风险收口到可验证范围。下文严格区分**原文依据**与**结构推断**。

## 1. 受益人、决策范围与正交边界

- **主要受益人**：
  1. *Host 开发者（宿主掌控者）*：在主力工作站上持有代码仓库、模型密钥、工具执行权与可选 `dsh-agentos` 环境，希望把受控会话实时投射到第二台电脑而不扩大本机失控风险（见 [VISION.md](../../../VISION.md#L79-L83)）。
  2. *Guest 使用者（本人第二台电脑或临时协作者）*：希望在零安装、不携带本地插件与配置的前提下，通过干净对话框实时加入同一会话并发起受控文字/多模态交互（见 [VISION.md](../../../VISION.md#L9-L15)）。
  3. *架构与代码审校者（人类与辅助 Agent）*：需要用可核查的平台实据和红线反例，在 PRD 冻结、Spec 设计、PR 评审与真机验收阶段拦截高危捷径。
- **决策范围与边界**：
  - 本技能只负责为 `dsh-live-share` 的架构权衡、安全防御与验收标准提供专家判据；[USER_DECISIONS.md](../../../USER_DECISIONS.md) 中的 `G0–G8` 全部归用户拍板，当前均为 `PENDING`。
  - 与 `dsh-agentos` 保持严格正交（见 [VISION.md](../../../VISION.md#L27-L73) 与 [RAW-01 P22](../../../wiki/raw/documents/01-dsh-host-session-and-remote-architecture.md#L75)）：AgentOS 专注单一 CEO 视角的多智能体组织编排（五条支柱均不涉及跨机网络入口），而 `dsh-live-share` 专注跨设备投影与远端输入隔离。停用 `dsh-live-share` 即彻底切断所有跨机网络入口，绝不损伤 DSH 核心或 AgentOS。

## 2. 不可牺牲的五条核心不变量（约束底线）

无论用户对 `G0–G8` 最终选择何种体验组合，[VISION.md](../../../VISION.md#L142-L150) 钉死的五条不变量均不可退让：

1. **`INV-1` Host 单一权威写者与执行面**：一切消息定序、Agent 调度与工具执行仅在 Host 端发生，Guest 只提交带 `clientMsgId` 的意图。
2. **`INV-2` Guest 零插件隔离**：Guest 端绝不加载、执行或回传 Guest 本机的 DSH 插件、钩子、MCP 配置或提示词。
3. **`INV-3` 权限显式边界与一键急停**：Guest 零插件不等于零风险，Host 必须在模型外部强制执行权限档位，并具备 `<= 1 s`（建议门槛）断连且旧令牌立刻作废的一键急停。
4. **`INV-4` 文件上传物理隔离**：Guest 上传的任何图片或文件绝不直写 Host workspace 源码目录，必须进入 Host 专属隔离收件箱并过七道消毒关卡。
5. **`INV-5` 可审计来源标记与可回放事件流**：所有远端输入在写入日志前绑定不可伪造的 `provenance`；推送流携带单调序号并受背压保护，支持断线按 `last-seq` 精确补齐。

## 3. 为什么三个关键条件能显著降低系统复杂度

以下三组机制解释了为何本架构宁可坚持看似严格的限制，反而比“先通再补”大幅降低整体实现、运维与排错复杂度：

### 条件 A：锁定「宿主单一权威定序」而非双端合并 / CRDT

- **原文依据**：CRDT 强最终一致依赖操作满足交换律与并半格，而 LLM 推理强上下文序依赖且工具调用产生不可逆外部副作用；Visual Studio Live Share 采用 Host 权威，本地 `dsh-sync-kit` 亦因活会话序号与文件句柄冲突被迫禁用打开中会话的远端写入（见 [RAW-02 P01–P05](../../../wiki/raw/documents/02-realtime-authority-transport-and-backpressure.md#L13-L21) 与 [推论：有副作用智能体必须采用单写者](../../../wiki/conclusion/side-effectful-agent-requires-single-writer.md)）。同时 `dsh-session` 天然是追加写事件溯源日志（见 [RAW-01 P03–P05](../../../wiki/raw/documents/01-dsh-host-session-and-remote-architecture.md#L21-L25)）。
- **推断（复杂度降维机理）**：一旦放弃“双端各自落盘再异步合并”，系统瞬间消除了分布式冲突消解、向量时钟、离线工具副作用补偿与双端历史分叉对账四座大山。全部同步问题收敛为两个经典确定性子问题：**上行带 `clientMsgId` 幂等入队** + **下行按单调 `seq` 尾页补洞**；且正是因为下行可随时按 `last-seq` 无损追平，Host 面对慢消费者时才能果断丢弃瞬时流式帧甚至驱逐慢连接，彻底免除复杂的无损流控状态机（见 [实时传输综合分析](../../../wiki/synthesis/realtime-transport-authority-and-lan-security.md)）。

### 条件 B：把权限防线从“模型提示词”外移到「来源污点 + 确定性能力闸门」

- **原文依据**：Norm Hardy（1988）困惑代理人定理、OWASP `LLM01`/`LLM06` 及 DeepMind CaMeL（2025）表明，指令与数据共享同一 token 流时无法靠自然语言提示词做密码学隔离；`dsh-agent` 提供 `agent/pre-step` 拦截点且明确警示 `AsyncLocalStorage` 作用域不构成授权也不跨边界（见 [RAW-03 P02–P08](../../../wiki/raw/documents/03-remote-agent-security-and-upload-quarantine.md#L15-L33)、[RAW-01 P17–P18](../../../wiki/raw/documents/01-dsh-host-session-and-remote-architecture.md#L61-L63) 与 [推论：零插件访客仍触发困惑代理人](../../../wiki/conclusion/zero-plugin-guest-still-triggers-confused-deputy.md)）。
- **推断（复杂度降维机理）**：若试图通过不断修补 System Prompt 或关键词黑名单对抗提示词注入与二阶间接污染，会陷入永无止境的攻防打地鼠。将污点标签绑定在事件载荷上、把权限裁决外移到工具派发前的确定性代码闸门，并对高危动作实行参数哈希绑定的人工审批（见 [安全与隔离综合分析](../../../wiki/synthesis/remote-agent-security-and-upload-containment.md)），就把不可测的概率博弈降维成了可单元测试、可 100% 负向断言的有限状态机。

### 条件 C：用「物理隔离收件箱 + 逐会话受控附件代理」替代共享目录与原生附件透传

- **原文依据**：`dsh-api-session-controller` 的原生 `session/attachment` 仅用 `sessionId` 鉴权却直接读全局 `AttachmentStore`，`/api/file` 无目录边界且发 `immutable` 缓存头，且原生上传不校验解码像素宽高；OWASP 上传指南与本地 `dsh-sync-kit` 实践揭示了路径穿越、符号链接、SVG XSS、像素炸弹与 Windows 保留名六大漏洞面（见 [RAW-01 P09–P10](../../../wiki/raw/documents/01-dsh-host-session-and-remote-architecture.md#L37-L39)、[RAW-03 P12–P20](../../../wiki/raw/documents/03-remote-agent-security-and-upload-quarantine.md#L53-L77)、[推论：透传附件权限引发全库泄露](../../../wiki/conclusion/session-attachment-rbac-leaks-across-sessions.md) 与 [推论：远端上传必须物理隔离并验魔数与像素](../../../wiki/conclusion/upload-quarantine-must-verify-bytes-and-isolate-dir.md)）。
- **推断（复杂度降维机理）**：与其在 workspace 源码目录里费力编写复杂的路径黑名单或事后清理规则，不如直接把写入物理隔离在专属收件箱并强制服务端 UUID 重命名；与其试图在前端隐藏旧会话来掩盖原生 `session/attachment` 的全库读面，不如直接禁用原生透传、改走插件侧按白名单会话事件校验归属的只读代理。隔离边界越硬，安全审计面越小，验收只需用 8 类恶意样本即可给出确定性通过/失败结论。

## 4. 原文依据与结构推断分账表

| 命题 | 性质 | 核心依据定位 | 说明 |
|---|---|---|---|
| 本地 `.scratch` 可运行官方 `liveshare` 包数为 `0`，六大底层扩展包存在 | 原文事实 | [RAW-01 P01](../../../wiki/raw/documents/01-dsh-host-session-and-remote-architecture.md#L13)；[VISION.md](../../../VISION.md#L168) | 仅涵盖本地拆包树；两台实测电脑运行态安装包仍属 `未核实` |
| `dsh-host-webserver` 禁止绑定 `0.0.0.0`/`::`，且不自动签发 TLS 证书 | 原文事实 | [RAW-01 P12–P13](../../../wiki/raw/documents/01-dsh-host-session-and-remote-architecture.md#L47-L49) | 直接约束 `G1` 选网卡与局域网 HTTPS 落地 |
| `http://192.168.x.x` 触发非安全上下文导致 WebCrypto/Clipboard/`Secure` Cookie 失效 | 原文事实 | [RAW-02 P18–P19](../../../wiki/raw/documents/02-realtime-authority-transport-and-backpressure.md#L67-L73)；[推论：LAN HTTP 阻断安全上下文](../../../wiki/conclusion/lan-http-breaks-browser-secure-context.md) | 本机 `127.0.0.1` 测试不会暴露，必须在两台真机核验 |
| 原生 `session/attachment` 单会话授权会放大为全局附件库读取 | 原文事实 | [RAW-01 P09](../../../wiki/raw/documents/01-dsh-host-session-and-remote-architecture.md#L37)；[推论：透传附件引发全库泄露](../../../wiki/conclusion/session-attachment-rbac-leaks-across-sessions.md) | 决定 `G4` 必须自建受控只读代理 |
| 历史草稿 `decisions-export.json` 是 Playwright 脚本夹具而非用户拍板 | 原文事实 | [USER_DECISIONS.md](../../../USER_DECISIONS.md#L377-L385)；[VISION.md](../../../VISION.md#L162) | 严禁据此把任何 `G0–G8` 视为已批准 |
| “慢消费者直接驱逐 + `last-seq` 重连追平”比复杂信用流控更适合 1v1 v1 | 结构推断 | 综合 [RAW-02 P12–P13](../../../wiki/raw/documents/02-realtime-authority-transport-and-backpressure.md#L43-L49) 与 [推论：WebSocket 需背压与补洞](../../../wiki/conclusion/websocket-streaming-needs-app-backpressure.md) | 建立在 1 Host 对 1 Guest 且具备无损尾页补洞的前提下 |
| 三阶段架构演进与七步工程依赖序（见 [问题拆解](problem-solving.md)） | 结构推断 | 综合 [RAW-01](../../../wiki/raw/documents/01-dsh-host-session-and-remote-architecture.md)、[RAW-02](../../../wiki/raw/documents/02-realtime-authority-transport-and-backpressure.md)、[RAW-03](../../../wiki/raw/documents/03-remote-agent-security-and-upload-quarantine.md) 与 [VISION.md](../../../VISION.md#L198-L204) | 用于减少前置前提不清导致的返工，不替代用户最终节奏选择 `G8` |
| 两台真机实际网络延迟 `P95 <= 500 ms`、重连 `<= 5 s`、急停 `<= 1 s` | 建议验证（未核实） | [USER_DECISIONS.md](../../../USER_DECISIONS.md#L334-L345)；[RAW-02 P23](../../../wiki/raw/documents/02-realtime-authority-transport-and-backpressure.md#L81) | 属于待拍板建议验收门槛，实机测出原始数据前绝不当成实测成绩 |
