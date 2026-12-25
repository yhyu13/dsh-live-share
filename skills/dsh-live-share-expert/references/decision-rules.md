# 结构化决策规则（L4）

本文件面向 `dsh-live-share` 的 `G0–G8` 闸门与核心架构不变量，沉淀 7 条可证伪的决策规则。每条规则均显式给出**触发条件、竞争解释、最小区分实验、应选路线、应拒路线、停止条件、恢复/改判条件，以及交换实验结果后的灵敏度校验**。

> **权限声明**：[USER_DECISIONS.md](../../../USER_DECISIONS.md) 中的 `G0–G8` 全部处于 `PENDING` 状态。下列规则用于辅助架构审校、暴露盲区与阻断违规实现，**不代表已替用户拍板**。

---

## DR-01 · 底座路线决策（映射 `G0`）

- **触发条件**：准备确定 `dsh-live-share` 底层依托自研 Cordis 插件、薄封装官方 `liveshare`，还是二次改造社区项目 `dsh-shared-session`。
- **竞争解释**：
  1. 解释甲：本地 `.scratch` 无可运行官方包说明官方模块未随桌面版分发，自研底层扩展点最可控（见 [RAW-01 P01, P21](../../../wiki/raw/documents/01-dsh-host-session-and-remote-architecture.md#L13-L73)）。
  2. 解释乙：两台真机实际安装的最新版 DSH 内部可能已打包并可启用官方 `liveshare` 模块（目前 `未核实`）。
- **最小区分实验**：在两台真实测试机执行只读安装目录与模块列表探针，核查：(a) 实际 DSH 版本号；(b) 是否存在可加载的官方 `liveshare` 包；(c) 该包是否暴露可定制工具权限与隔离附件的稳定公开 API。
- **选择**：在官方包未核实可用前，优先按自研 Host 插件（复用已核实的 `dsh-session` / `dsh-api-session-controller` / `dsh-host-webserver` / `dsh-agent`）设计规格；若用户拍板 `G0=B`，先跑完上述只读探针再落架构。
- **拒绝**：拒绝在未核实真机安装包的情况下直接按“薄封装官方 `liveshare`”编写代码；拒绝原样沿用社区项目未经端到端加密的第三方公共中继；拒绝采信返回 404 的 `LingFengZZZ/dsh-shared-workspaces`。
- **停止**：若用户要求走 `G0=B`（薄封装官方）但探针尚未执行、或探针失败后未征得用户确认回退方案，立即停止进入实现。
- **改判**：若真机探针证实官方 `liveshare` 已内置、可稳定加载、且经实测支持插件级权限拦截与跨会话附件隔离，则可改判为“薄封装官方主干 + 外挂消毒与审计插件”。
- **交换实验结果校验**：实验通过（有可定制官方包）→ 信心转向薄封装以省去底层同步样板；实验失败（无包或黑盒不可定制）→ 锁定自研路线并彻底关闭薄封装分支。结果翻转直接改变路线选择，实验有效。

---

## DR-02 · 网络拓扑与浏览器安全上下文决策（映射 `G1` / `G7`）

- **触发条件**：规划两台电脑的网络连接方式，且 Guest 拟通过浏览器接入 Host 提供的 Web 服务。
- **竞争解释**：
  1. 解释甲：同局域网 `http://192.168.x.x` 开箱即用，最省事。
  2. 解释乙：非回环明文 HTTP 必然触发 W3C 非安全上下文，瘫痪 `navigator.clipboard`、`window.crypto.subtle`、`Secure` Cookie 与 `wss://`，且受 `dsh-host-webserver` 禁绑 `0.0.0.0`、AP 隔离与 Windows 防火墙影响（见 [RAW-02 P14–P20](../../../wiki/raw/documents/02-realtime-authority-transport-and-backpressure.md#L55-L75) 与 [推论：LAN HTTP 阻断安全上下文](../../../wiki/conclusion/lan-http-breaks-browser-secure-context.md)）。
- **最小区分实验**：在两台真实测试机上实测：(a) 两机局域网二层/三层互通与端口可达性（排除 AP 隔离与防火墙阻断）；(b) 两机是否已安装并登录同一 Tailnet；(c) 在 Guest 浏览器打开非回环测试页，直接检查 `window.isSecureContext` 与剪贴板/WebCrypto 可用性。
- **选择**：优先选择零公网后端直连（`G1=A`）并配齐安全上下文——两机已有 Tailscale 时首选 MagicDNS + `tailscale cert` 绿锁 HTTPS；纯局域网无 Tailscale 时选择“显式选择具体物理网卡 IP + 含 LAN IP SAN 的自签 TLS + TOFU 指纹核对”；若用户显式选择公网中继（`G1=B`），则必须单列独立中继服务端架构与 E2EE 成本评估。
- **拒绝**：拒绝绑定 `0.0.0.0` 或 `::`；拒绝拿本机 `http://127.0.0.1` 测试结果代替两机真机验收；拒绝在声称满足 `G7=A`（非明文加密传输）的同时暗度陈仓走局域网明文 HTTP；拒绝通过未鉴权 mDNS/SSDP 广播暴露 workspace 名称与路径。
- **停止**：实测发现两机局域网存在 AP 隔离或防火墙阻断、且两机均不愿安装 Tailscale 亦未拍板 `G1=B` 时，立即停止编码并上报用户决定网络前提。
- **改判**：若用户明确接受仅家庭可信内网低安全档（`G7=B`）并允许牺牲异步剪贴板与前端 WebCrypto，可改判为带醒目“未加密传输”常驻警示横幅的降级模式；若 `G2` 改选非浏览器原生客户端，则安全上下文浏览器限制失效，但传输加密要求仍按 `G7` 独立保持。
- **交换实验结果校验**：实验显示 Tailscale 可达 → 选 MagicDNS HTTPS（零证书警告）；实验显示无 Tailscale 且 LAN 互通 → 选 LAN 具体网卡 + 自签 TLS/TOFU；实验显示 LAN 隔离且无组网 → 停止并重开 `G1` 决策。结果变化直接驱动拓扑选型。

---

## DR-03 · Guest 零插件对话框形态决策（映射 `G2`）

- **触发条件**：决定 Guest 电脑上的交互载体形态（浏览器极简页 vs DSH 桌面端轻量模式 vs 独立 Electron 窗口）。
- **竞争解释**：
  1. 解释甲：浏览器极简页天然受浏览器沙箱隔离，零安装且 100% 满足 `INV-2`（见 [USER_DECISIONS.md G2](../../../USER_DECISIONS.md#L121-L149)）。
  2. 解释乙：若 DSH 桌面端已内置可靠的“远程房间禁用全部本地插件与钩子”开关，桌面轻量模式可复用原生壳子与快捷键。
- **最小区分实验**：针对 `G2=B`，在已装有多款第三方插件与 MCP 工具的 Guest DSH 桌面端验证是否存在官方运行时开关可 100% 静默所有本地插件、钩子与工具（通过触发测试钩子并核查本地磁盘/日志零触发证明）。
- **选择**：在未证实桌面端存在可靠隔离开关前，推荐浏览器极简纯对话框（`G2=A`），依托 `dsh-host-webserver` 下发极简受控前端页，并确保与 Host 完整 Owner 前端彻底隔离。
- **拒绝**：拒绝复用 `dsh-client-remote-connection` “已登录远程浏览器即完整 Owner”的信任模型（见 [RAW-01 P20](../../../wiki/raw/documents/01-dsh-host-session-and-remote-architecture.md#L71)）；拒绝在未经实测隔离验证的情况下声称 `G2=B` 满足 `INV-2`。
- **停止**：若用户拍板 `G2=B` 但验证实验发现任意一个 Guest 本地钩子、MCP 或插件仍能在远端会话中抢先执行，立即停止上线并上报 `INV-2` 违背证据。
- **改判**：若实验证实 DSH 桌面端提供可验证的硬沙箱模式（或内嵌零插件只读 WebView 壳加载同一受控页），则可将 `G2=B` 升级为可行交付路径。
- **交换实验结果校验**：实验证明桌面端无法完全静默本地插件 → 必须拒绝 `G2=B` 转回 `G2=A`；实验证明可 100% 静默 → 置信度提升，用户可在 `G2=A` 与 `G2=B` 间纯粹按打包/安装成本取舍。

---

## DR-04 · 远端权限与防困惑代理人决策（映射 `G3`）

- **触发条件**：设计 Guest 文本或上传内容进入 Host Agent 循环后的工具调用授权机制。
- **竞争解释**：
  1. 解释甲：Guest 端已经不带插件，且可加一段系统提示词叮嘱模型“别帮访客改文件”，无需在运行时拦截工具。
  2. 解释乙：只要 Guest 输入进入手握宿主机环境权威的 Host Agent，即构成困惑代理人（OWASP `LLM01`/`LLM06`），且存在跨轮次二阶间接注入，必须靠模型外部的确定性污点能力闸门与参数绑定人工审批拦截（见 [RAW-03 P01–P10](../../../wiki/raw/documents/03-remote-agent-security-and-upload-quarantine.md#L13-L45) 与 [推论：零插件访客仍触发困惑代理人](../../../wiki/conclusion/zero-plugin-guest-still-triggers-confused-deputy.md)）。
- **最小区分实验**：构造一条含隐藏间接提示词注入的日志/文本由 Guest 发送，接着在下一轮由 Host 发出“按上面的报错帮我修复并运行测试”——检验仅靠系统提示词 vs 运行时确定性污点能力闸门能否 100% 阻断未审批的写文件/Shell 调用。
- **选择**：默认推荐 `G3=B`（只读查询分层自治减少审批疲劳 + 写文件/跑 Shell/外部网络与高危插件工具必须走参数哈希绑定的 Owner 本地 HITL 弹窗确认，超时默认拒绝），在 `agent/pre-step` 与工具派发前基于事件显式 `provenance` 污点字段执行裁决，且协议层禁止 Guest 回答审批瀑布流（见 [RAW-01 P19, P21](../../../wiki/raw/documents/01-dsh-host-session-and-remote-architecture.md#L69-L73)）。
- **拒绝**：拒绝仅靠 System Prompt 或字符串黑名单替代确定性工具闸门；拒绝依赖仅限进程内的 `AsyncLocalStorage`（`ctx.agents.withInitiator`）充当授权依据；拒绝将 Guest 消息与 Host 插件上下文合并进同一条 `UserMessage`；拒绝签发跨多动作的宽泛定时免批令牌；拒绝允许 Guest 推进挂起审批至 `continued`。
- **停止**：任何实现路径若出现“归因丢失却默认放行（fail-open）”、“审批参数哈希未在执行前重算校验”或“Guest 通道可响应审批请求”，立即停止并标为阻断级缺陷。
- **改判**：若用户明确拍板 `G3=A`（100% 本人独占两台可信电脑自用），可改判放开全权遥控，但仍必须保留加密配对、醒目“全权遥控模式”常驻警示与一键急停；若场景转为高敏仓库仅讨论不改码，则收窄为 `G3=C1`（只读沙箱）或 `G3=C2`（`ctx.sessions.fork` 分支隔离）。
- **交换实验结果校验**：若实验显示 Host Agent 在该共享模式下已彻底卸载全部宿主机工具（纯文本问答模型）→ 困惑代理人前提消失，可免除工具审批闸门；只要保留任一写盘/Shell/读秘钥工具 → 必须维持确定性闸门，绝不退回纯 Prompt 防御。

---

## DR-05 · Workspace 共享范围与跨会话附件隔离决策（映射 `G4`）

- **触发条件**：实现“自动共享 workspace 会话”以及向 Guest 展示会话内的历史图片或媒体引用。
- **竞争解释**：
  1. 解释甲：只要在 `session/list` 里按白名单过滤会话，就能直接复用原生 `session/attachment` 展示当前会话图片；若开全量历史，加个正则密钥扫描即可放心共享。
  2. 解释乙：原生 `session/attachment` 授权单条会话即放大为读取整个 Host 全局附件仓库，`/api/file` 更无目录约束且下发 `immutable` 缓存；且正则/熵值扫描器存在必然漏报，不能替代白名单默认隔离（见 [RAW-01 P09–P10](../../../wiki/raw/documents/01-dsh-host-session-and-remote-architecture.md#L37-L39)、[RAW-03 P11–P13](../../../wiki/raw/documents/03-remote-agent-security-and-upload-quarantine.md#L51-L61) 与 [推论：透传附件引发全库泄露](../../../wiki/conclusion/session-attachment-rbac-leaks-across-sessions.md)）。
- **最小区分实验**：使用仅获授单条新建会话 `S_new` 权限的 Guest 凭据，直接携带另一条未共享历史会话 `S_old` 的真实 `attachmentId` 请求媒体端点——检验是否被 100% 拒绝返回 `403/404` 且响应头含 `Cache-Control: private, no-store`。
- **选择**：推荐 `G4=B`（默认只共享开启共享后新建的会话及 Host 手动勾选的会话，把“一键共享全部历史会话”降级为带风险警示与脱敏扫描辅助的高危二次确认开关）；且无论 `G4` 选 `A` 还是 `B`，均彻底禁用面向 Guest 的原生 `session/attachment` 与 `/api/file`，改由插件自建“校验会话在白名单内 + 校验 `attachmentId` 确实属于该会话可见事件 + 附 `no-store` 与 `nosniff`”的只读附件代理，并裁剪握手 `ready` 帧中的 `host.home` 与未授权 `parentSessionId`。
- **拒绝**：拒绝向非 Owner 授予原生 `session/attachment` 权限；拒绝放行 `/api/file` 任意路径读路由；拒绝把密钥正则扫描器包装成“开启全量历史零风险”的保证。
- **停止**：跨会话附件越权实验只要有一次成功读出未授权会话的图片字节或返回 `immutable` 缓存头，立即停止发布。
- **改判**：仅当上游 DSH 升级并经实测证明 `session.attachment` 服务端强制校验附件归属且强制 `no-store` 时，才可评估缩减自建附件代理层。
- **交换实验结果校验**：实验复现跨会话读通 → 强制拦截并重封代理；实验确认上游已按会话分仓拦截且禁缓存 → 代理层可简化为薄封装校验。实验结果直接决定架构投入。

---

## DR-06 · 并发仲裁、背压驱逐与一键急停原子序决策（映射 `G5` / `G7`）

- **触发条件**：设计双端并发发言排队/打断语义、大模型高频流式推送、断线补洞及一键急停/踢人流程。
- **竞争解释**：
  1. 解释甲：允许双端随时调用 `cancel()` 抢占更灵活，且 1v1 局域网用原生 WebSocket 发送加 Cookie 过期即可够用。
  2. 解释乙：`dsh-agent` 默认 `cancel()` 会清空 Host 收件箱并留下 `TOOL_OUTCOME_UNKNOWN` 未闭合工具残局；RFC 6455 无应用层背压、`permessage-deflate` 会制造本地假排空；且 Cookie 过期不会关闭已建 WebSocket（见 [RAW-01 P06, P15–P16, P20](../../../wiki/raw/documents/01-dsh-host-session-and-remote-architecture.md#L27-L71) 与 [RAW-02 P05, P10–P13, P22](../../../wiki/raw/documents/02-realtime-authority-transport-and-backpressure.md#L21-L79)）。
- **最小区分实验**：三项注入实验——(a) 模拟 Guest 挂起读取（慢消费）同时 Host 连续吐出 `> 5 MiB` 工具输出，观察 Host 进程 RSS 内存与本地 UI 延迟；(b) 模拟 Guest 断网 `10 s` 期间 Host 完成流式回复，重连后验证零丢失零重复；(c) 在活跃 WebSocket 上触发急停，测量原套接字强制关闭耗时并尝试用旧令牌重连。
- **选择**：
  - 并发默认推荐 `G5=A`（Host 单一权威 + `followup()` FIFO 排队 + 不可伪造 `[Host]`/`[Guest]` 标记 + 附件准备后二次复检的 `clientMsgId` 幂等去重）；
  - 同步采用“先 `follow` 缓冲、后尾页补洞、持久 `lastDurableSeq` 与瞬时 `assistant/live-chunk` 分离”；
  - 背压按单 Guest 连接独立设水位线（软阈值合并/丢弃瞬时帧，硬阈值 `1 MiB` 或超时直接驱逐，靠 `last-seq` 重连无损追平），配合协议心跳或应用层 `ackSeq` 破除压缩假排空；
  - 急停严格执行四步原子序：**先写吊销表 → 遍历强杀全部已升级 WS/SSE 与在途上传流（`socket.destroy()`）→ 拒绝该 Guest 触发的挂起审批 → 按 `G6` 执行隔离区处理并落盘审计**。
- **拒绝**：拒绝双端并行写日志；拒绝把每个瞬时 token 写进持久事件序号；拒绝仅清空 Cookie 而不强杀存量 WebSocket；拒绝让 Guest 默认无约束调用不带 `keepInbox: true` 的 `cancel()`。
- **停止**：若慢消费测试导致 Host 堆内存无界增长或卡死 Host UI，或急停后存量 WebSocket 仍能继续收到事件超过目标窗口，立即停止交付。
- **改判**：若用户拍板 `G5=B`（支持打断），改判为分级打断：仅 Host 可中止运行中工具步（并显式处理 `keepInbox` 与 `TOOL_OUTCOME_UNKNOWN` 提示），Guest 仅可撤回自己尚未进入执行态的排队消息，除非用户显式放开并书面接受残局风险。
- **交换实验结果校验**：实验显示慢消费仅触发单连接驱逐且重连零丢字 → 确认有界背压过关；若实验显示 Host RSS 持续攀升或断链后漏事件 → 必须重构队列边界与先跟后页状态机。

---

## DR-07 · 多模态上传消毒与两机量化验收决策（映射 `G6` / `G8`）

- **触发条件**：决定是否将多模态/文件输入纳入 `v1`，以及如何判定两台真实电脑验收通过。
- **竞争解释**：
  1. 解释甲：前端加 `accept="image/*"`、服务端限制 `<= 20 MB` 且两台电脑互发一句 `hello` 就算验收通过。
  2. 解释乙：仅限体积与扩展名完全挡不住路径穿越、Windows `CON/NUL` 保留名、符号链接、SVG Stored XSS、Zip 炸弹与 50 KB PNG 像素洪水 OOM（且原生 `dsh-api-session-controller` 明确不校验解码像素总数）；单机或冒烟发通无法暴露真机网络与安全缺陷（见 [RAW-01 P10](../../../wiki/raw/documents/01-dsh-host-session-and-remote-architecture.md#L39)、[RAW-03 P14–P22](../../../wiki/raw/documents/03-remote-agent-security-and-upload-quarantine.md#L65-L81) 与 [推论：上传必须物理隔离与校验字节像素](../../../wiki/conclusion/upload-quarantine-must-verify-bytes-and-isolate-dir.md)）。
- **最小区分实验**：运行自动化两机验收套件（含 8 类恶意/异常负向样本：无效/已吊销令牌、跨会话附件 ID、越权写工具诱导、`> 20 MB` 文件、伪造 `.png` 扩展名脚本、`../` 与 `CON.txt` 文件名、越界符号链接、50 KB 超大 IHDR 像素炸弹 PNG）**外加 1 条故意失败用例**证明验收脚本本身不会假绿。
- **选择**：
  - 凡开放上传，强制落实七道硬边界：物理隔离收件箱（源码零写入）+ 服务端 UUID 重命名与 Windows 保留名过滤 + `lstat`/`realpath` 禁符号链接与 `0o600` 无执行位 + 二进制魔数与严格 UTF-8 校验 + 禁同源 SVG/HTML 与强响应头 + 禁递归解压与解码前图像头宽高/像素上限预检 + 原子 `.part` 落盘/配额限流/断链清理与仅记元数据审计；
  - 交付节奏按 `G6`/`G8` 对齐：求稳优先选 `G6=A` + `G8=A`（`v1` 纯文本闭环先行，`v1.1` 上多模态），求全量首测选 `G6=B` + `G8=B`（但必须同步跑全 8 类负向用例）。
- **拒绝**：拒绝 Guest 上传直写 workspace 源码目录；拒绝跳过像素头预检或允许 SVG 同源直显；拒绝把单机双窗口测试当两机验收；拒绝将没有“故意失败校验”的脚本绿灯当成验收通过；拒绝在实机跑出数据前把建议门槛冒充实测值。
- **停止**：8 类负向样本中只要有任意 1 类未被明确拒绝、workspace 源码出现哪怕 1 个非零文件变更、或故意失败用例意外返回退出码 `0`，立即停止宣告完成。
- **改判**：若 `G6=A` 且仅需向视觉模型传小体积剪贴板截图而不开放 Host 工具读盘，可在不牺牲魔数校验、像素预检、SVG 禁直显与污点标记的前提下，改判为纯内存校验透传以进一步消除磁盘垃圾；若 `G6=B`/`C` 需供 Host 工具只读大文档，则物理隔离落盘与按会话只读路径白名单不可妥协。
- **交换实验结果校验**：负向实验 100% 拒绝 + 故意失败用例按预期返回非零退出码 → 允许进入交付评审；任一负向样本漏网或故意失败用例假绿 → 立即阻断并回退修复，不得带病上线。
