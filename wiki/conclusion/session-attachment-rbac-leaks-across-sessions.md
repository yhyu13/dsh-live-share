---
type: conclusion
claim: "透传原生附件接口权限会触发跨会话全库读取泄露"
status: solid
confidence: fact
evidence_sources:
  - "[[raw/documents/01-dsh-host-session-and-remote-architecture.md#L37-L39]]"
  - "[[raw/documents/03-remote-agent-security-and-upload-quarantine.md#L51-L61]]"
related_entities:
  - "[[entity/cross-session-attachment-blast-radius]]"
  - "[[entity/append-only-event-sourced-session]]"
  - "[[entity/zero-plugin-guest-isolation]]"
falsification_condition: "当上游 dsh-api-session-controller 改造为按会话物理分仓或强制校验图片引用隶属目标已授权会话后，该直接越权结论失效"
strongest_dissent: "若两台电脑始终为同一用户独占自用且用户本就主动选择全量共享整个 workspace 历史，复刻一套独立附件代理路由会增加代码维护与缓存拷贝成本"
updated: 2026-12-25
---

# 透传原生附件接口权限会触发跨会话全库读取泄露

### 核心主张声明 (Claim Statement)
`dsh-live-share` 严禁将原生 `dsh-api-session-controller` 的 `session/attachment` 权限或 `/api/file` 媒体路由直接透传给 Guest，必须在插件内自建按白名单会话事件归属校验的只读附件代理。

### 论证链条 (Chain of Reasoning)
1. **经验现象 (Observation)**：一手核查 `.scratch/asar/dsh/node_modules/@deepseek-ai/dsh-api-session-controller/README.md#L80` 与 `dsh-api-remote-access/README.md#L42` 均明确警示：`session.attachment` 在通过单会话资源检查后，既不核验会话存在性也不核验图片引用属于该会话，直接向全局 `AttachmentStore.readImage()` 读取；且 `SessionMediaReferences` 的 `/api/file?path=` 无目录限制并下发长效 `immutable` 缓存头（见 [[raw/documents/01-dsh-host-session-and-remote-architecture.md#L37-L39]]）。
2. **机制演绎 (Deduction)**：权限检查颗粒度停留在入参 `sessionId` 而存储寻址面向全局仓库，导致授权 1 条会话等价于暴露整个 Host 附件库，直接引爆 [[entity/cross-session-attachment-blast-radius]]，使 `G4` 的会话白名单隔离在附件层彻底失效（见 [[raw/documents/03-remote-agent-security-and-upload-quarantine.md#L51-L61]]）。
3. **备选解释排除 (Alternative Rejection)**：仅靠前端隐藏旧会话列表或过滤 `session/list` 返回行无法堵住此洞，因为任何持有单条合法会话访问权的 Guest 均可直接构造任意 `attachmentId` 请求绕过 UI 限制。

### 证伪条件与失效边界 (Falsification Boundary)
若未来 DSH 上游版本在 `session.attachment` 服务端处理函数内强制验证请求 `attachmentId` 确实存在于目标 `sessionId` 的可见事件流中、或将附件存储按会话严格分片，则无需额外代理层重复校验。

### 铁人反方论据 (Steel-man Counter-Argument)
反方最强辩护认为：若用户明确仅在本人两台电脑间使用且本身希望全量同步该宿主机所有内容，跨会话附件隔离显得冗余，直接复用原生接口能省去代理转码与权限映射代码。然而插件一旦面向协作者开放或用户选择 `G4=B` 隔离历史，原生透传即演变为无声的数据泄露漏洞。

### 采纳代价与代偿 (Cost & Trade-offs)
插件需额外维护一张基于白名单会话事件流的允许附件引用索引，并在自定义只读代理路由上强制附加 `Cache-Control: private, no-store` 与 `nosniff` 响应头，带来轻量的内存索引维护与路由封装成本。
