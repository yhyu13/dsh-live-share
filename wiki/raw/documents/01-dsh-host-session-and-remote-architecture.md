# 专家研究档案 01：DSH 宿主插件运行时、事件溯源会话与远程访问架构拆解

- 档案编号：`RAW-01`
- 适用项目：`dsh-live-share`（DeepSeek Harness 跨设备实时共享独立插件）
- 覆盖决策闸门：`G0`（技术路线）、`G2`（Guest 对话框形态）、`G4`（Workspace 自动共享隐私边界）、`G5`（双端并发发言仲裁）
- 证据基线日期：`2026-12-25`
- 核查边界说明：本档案所有本地平台事实均取自工作区 `.scratch/{current,asar,asar3}/dsh/node_modules/@deepseek-ai/` 拆包文档与源码、项目根目录 `VISION.md` / `USER_DECISIONS.md` 以及同库参照工程 `dsh-sync-kit`；凡未经实机命令验证的运行态事项均显式标注 `未核实`，绝不替用户预决 `G0–G8`。

---

## 1. 证据分层总账与技术底座定位

[P01] 在设计 `dsh-live-share` 之前，工程师必须先破除一个常见幻觉：不能把“设计笔记里出现过的模块名”或“协议层预留的错误码”误当成本机可直接导入的现成能力。对工作区 `.scratch/current`、`asar` 与 `asar3` 三个拆包树下全部 `@deepseek-ai/*` 包的实查表明，本地已完整具备构建宿主共享插件所需的六大底层原语包——`dsh-session`（`0.2.2-rc.5`）、`dsh-api-session-controller`（`0.3.0-rc.4` 与 `0.2.2-rc.5`）、`dsh-host-webserver`（`0.3.0-rc.4`）、`dsh-agent`（`0.2.2-rc.5`）、`dsh-api-remote-access`（`0.3.0-rc.4`）以及 `dsh-api-gateway` / `dsh-client-remote-connection`（`0.3.0-rc.4`），而可运行的官方 `liveshare` 或 `shared-session` 业务包数量严格为 `0`（依据 `VISION.md#L168` 与本地目录检索）。因此，`G0` 闸门面临的本质抉择并非“造轮子还是用现成轮子”，而是“直接基于已核实的底层 Cordis 服务原语自研宿主共享平面，还是先投入只读探针验证两台实测电脑运行态安装包内是否隐藏了可启用的官方模块”。

[P02] 必须同时将五类关键未知项钉入 `未核实` 清单，严禁任何下游规格把它们当成默认前提：第一，两台真实测试电脑当前安装的桌面版 DSH 确切版本号及其打包体内部是否已包含可激活的官方 `liveshare` 模块（`未核实`）；第二，即使官方存在该模块，其是否暴露允许第三方插件定制权限档位与文件隔离区的稳定公开接口（`未核实`）；第三，Guest 若走桌面端轻量模式（`G2=B`），DSH 桌面客户端是否存在运行时强制静默全部本地插件、钩子与 MCP 工具的可靠隔离开关（`未核实`）；第四，两台测试电脑所在局域网是否存在路由器 AP 隔离、Windows 防火墙阻断入站端口或已部署 Tailscale/ZeroTier 组网（`未核实`）；第五，外部社区项目 `LingFengZZZ/dsh-shared-workspaces` 此前调研返回 404，其代码结构与安全性完全不可采信（`未核实`）。这套“已核实原语 vs 未核实运行态”的分账，是防止架构设计建立在流沙之上的第一道防线。

---

## 2. `dsh-session`：追加写事件溯源存储与会话表面投影机制

[P03] `@deepseek-ai/dsh-session`（本地证据：`.scratch/asar/dsh/node_modules/@deepseek-ai/dsh-session/README.md#L12-L53`）是整个 DSH 平台的数据真相基石。它采用严格的*追加写事件溯源（Append-Only Event Sourcing）*模型：任何进入大语言模型请求窗口的事实都必须先作为不可变、深度冻结的 `SessionEvent` 追加到会话日志，模型最终看到的对话历史数组 `Message[]` 则是通过 `session.deriveMessages()` 对底层日志做增量缓存投影推导出来的衍生视图。即便是上下文压缩（compaction），也绝不物理删除旧事件，而是写入带 `{ op: 'replace', startSeq, endSeq }` 闭区间坐标的替换型表面事件，在活跃视图中遮蔽旧记录同时保留完整审计底账。对 `dsh-live-share` 而言，这一特性天然契合跨设备同步的需求：Host 只需要围绕不可变的追加日志流向外广播增量事件，而无需在双端同步可变的对象树。

[P04] `dsh-session` 在写入校验与所有权模型上存在四项直接制约插件实现的刚性约束（本地证据：`dsh-session/README.md#L29-L60, L118-L130`）。其一，`SessionStore` 通过 `prepare()` 与 `enter()` 接管会话所有权，只有进入存储并完成同步 `session/created` 宣告的会话才允许写入，且入库前的已有历史不会自动重放为 `session/event` 通知，这意味着 `dsh-live-share` 监听事件流时不能仅靠订阅增量事件，必须在会话接入瞬间同步获取基线快照。其二，`session.append()` 内部执行单遍迭代式 `snapshotJsonValue()` 校验，任何非无损 JSON 值（如 `BigInt`、循环引用、稀疏数组、`-0`、异常原型链）或非法 `header.system`、空 `tools: []` 都会在触及持久化后端之前直接拒收，且通过单遍读取阻断带副作用 getter 的 TOCTOU 欺骗。其三，表面事件 `system/message` 占据表面节点 0 并享有受保护头节点约束——除非替换事件本身是精确覆盖节点 0 的 `system/message`，否则任何包含节点 0 的替换都会被拒绝；且任何 `replace` 表面操作都会令上游大模型的 KV Cache 前缀复用从首个被遮蔽消息处失效，而纯追加 `append` 则保留前缀缓存。其四，文档明确宣布同步全量读取接口 `eventAt()`、`snapshotEvents()` 与 `ownEvents()` 已被弃用，禁止新增生产代码调用，仅允许通过 `session.seq` 读取当前日志长度并走流式/分页观察路径，因此 `dsh-live-share` 的历史补齐模块绝不应直接调用 `snapshotEvents()` 强扫内存数组。

[P05] 会话位置游标的类型区分对断线重连协议极具指导意义（本地证据：`dsh-session/README.md#L59`）。`dsh-session` 将日志坐标细分为 `SessionSeq`（指向已存在的事件或闭区间水位）、`SessionLogOffset`（表示前缀长度、缺口或半开读边界，可等于事件总数）、`SessionSeqCursor`（允许 `-1` 表示“尚无任何事件”）以及 `OptionalSessionSeq`（用 `null` 表达缺失）。尽管这些类型标记在运行时擦除为普通安全整数，但跨设备同步协议必须在语义上严格区分“已确认的最后一条事件序号（inclusive `lastSeq`）”与“请求下一批事件的起始偏移（exclusive `fromOffset = lastSeq + 1`）”，否则极易在空会话（`seq = 0` 但无事件 `cursor = -1`）和单条事件边界上出现差一错误（off-by-one）导致的死循环重放或首条消息漏推。

[P06] 在分支隔离与中断恢复方面，`ctx.sessions.fork(source, boundary?, childSessionId?)` 提供了精确到闭区间事件前缀的零污染分叉能力（本地证据：`dsh-session/README.md#L77-L87, L161-L169`）。`buildForkSeed` 会在复制前缀之后追加继承标记，并仅为尚未闭合的当前步骤（open step）补写合成错误工具结果——若日志里只有模型发起的工具请求而无持久化 `tool/call`，则注入 `TOOL_NOT_STARTED`；若已有 `tool/call` 却无结果，则注入 `TOOL_OUTCOME_UNKNOWN` 并显式告诫模型“有副作用的操作绝不得盲目重试，必须先验证外部状态或询问用户”。此外，`session.append(inputs)` 虽然支持批量元组原子入内存日志，但持久化落盘各自独立，真正需要强持久化屏障时必须显式 `await ctx.sessions.flush(session)`。这一组机制为 `G3=C2`（Fork 子会话隔离模式）和 `G5`（中断当前工具轮次的残局清理）提供了可验证的底层支点，同时也暴露了强行打断正在运行工具的真实代价：一旦已发出副作用命令却未落盘结果，会话只能进入 `TOOL_OUTCOME_UNKNOWN` 的不确定态。

---

## 3. `dsh-api-session-controller`：跟随流、幂等去重与跨会话附件放大面

[P07] `@deepseek-ai/dsh-api-session-controller`（本地证据：`.scratch/asar/dsh/node_modules/@deepseek-ai/dsh-api-session-controller/README.md#L12-L82`）是 Host 侧面向客户端控制会话的核心控制器，暴露 `ctx.sessionController` 及远端 `session`、`skills` 命名空间。它的架构设计揭示了三项极高价值的工程范式。第一是*冷热激活边界*：`session.list`、`search`、历史分页与日志跟随均可直接读取持久层缓存头与投影行，绝不为了列出侧边栏而唤醒冷会话背后的 Agent 进程；同时 `list` 生成器按 `listWorkSliceMs`（默认 `16 ms`）在完整行之间让出事件循环，避免海量历史会话卡死宿主响应。第二是*请求级幂等去重*：`session/prompt` 依靠首次入箱提交记录的请求标识 `requestId` 实现跨生命周期去重——哪怕原消息已被消费出队或被移除，携带同一 `requestId` 的重试仍会返回原始受理回执而不重复插队；更关键的是，系统会在异步附件准备完成后**二次校验**去重表，彻底堵住“并发双发同一条带图消息绕过初次检查”的竞态窗口。第三是*非 Owner 主体溯源*：`session/prompt` 在远端方法内部读取 `principalOf(this.ctx.invocation)`，只要调用方不是 Host 所有者（owner），就会在持久化 `user-rpc` 消息来源中强制记录 `principal` 字段，并把 `requestId` 回显为 `rpcId`，这为 `INV-5`（不可伪造的来源标记）奠定了原生数据模型基础。

[P08] 在实时跟随与流式渲染的工程实现上，`SessionEventStream`（基于 Gateway 的 `RemoteJournalStream`）提供了一套经生产打磨的“先跟随、后分页、尾页补洞”状态机（本地证据：`dsh-api-session-controller/README.md#L59-L76`）。客户端打开会话时先建立 `follow` 实时订阅再拉取初始历史页，对外只发布连续的 `replace`、`prepend`、`append` 与 `settle-assistant` 变更；遇到断线重连或序号断层时通过尾部页面补齐缺口。为了防止超长历史把浏览器内存打爆，初始跟随、重连与向上翻页采用*轮次对齐分页（Turn-aligned paging）*策略：至少拉取 `50` 条追加型用户/助手消息且跨越至少 `2` 个 `turn/start` 边界，单页硬上限为 `500` 条消息（跳转加载 `loadThrough` 单页最小 `200` 条）。针对正在流式吐字的助手输出，系统将未落盘的瞬时块作为无游标的 `assistant/live-chunk` 承载，开启帧附带 `startedAfterSeq`、`nextIndex` 与宿主局部到达序数，用以抑制水位线之前的重复缓冲帧；待完整响应以 `assistant/message` 或 `assistant/attempt` 落盘并匹配终止帧后，再平滑交接并退役瞬时行——成功消息保留瞬时行直到 `step/end` 以支撑工具派发，失败或中断结算则立即退役。这套机制证明了“持久化事件序号流”与“瞬时流式分片”必须分层建模，绝不能把每个 token 分片都写进持久化序号日志。

[P09] 然而，对 `dsh-api-session-controller` 的逐行安全审读也挖出了两处极其致命的跨会话越权风险，必须在 `dsh-live-share` 架构中硬性绕开或重封（本地证据：`dsh-api-session-controller/README.md#L80, L99, L140` 与 `dsh-api-remote-access/README.md#L42`）。第一处漏洞面位于 `session.attachment` 端点：该接口接收 `{ sessionId, attachment: ImageAttachmentRef }` 后，仅用 `sessionId` 过一遍 Gateway 的资源权限检查，**在鉴权通过之后既不核查该 Session 是否真实存在，也不遍历验证该图片引用是否属于该 Session**，而是直接把引用喂给全局 `AttachmentStore.readImage()`。官方 README 与 `dsh-api-remote-access` 文档均白纸黑字警告：只要在任意单个 Session 上向非 owner 授予 `session/attachment` 权限，调用方就能借此 `sessionId` 读取整个 Host 附件仓库中任何其他会话——甚至孤立未引用——的全部图片！如果 `dsh-live-share` 为了省事直接把原生 `session/attachment` 开放给 Guest，那么即便 `G4=B` 严格限制只共享一条新会话，Guest 仍可枚举或重放其他会话的附件 ID 窃取宿主历史截图与私密图像。

[P10] 第二处高危风险面位于同包内的 `SessionMediaReferences` 与图片体积校验缺陷（本地证据：`dsh-api-session-controller/README.md#L99, L140-L142`）。一方面，`SessionMediaReferences` 在认证通道挂载 `GET|HEAD /api/file?path=<absolute path>`，通过 `ctx.fs` 读取任意普通文件，文档明确写明**既无目录边界限制也无 MIME 类型限制**（包括工作区外的临时路径与远程文件系统），上限为 `50 MiB`，且版本化响应下发 `Cache-Control: private, max-age=31536000, immutable`，会导致宿主私有文件内容长期滞留在客户端浏览器磁盘缓存中。幸运的是，按 `dsh-api-remote-access/README.md#L82`，直连 Fetch 路由默认对所有非 owner 对端返回 `403`，但任何插件若错误地为 Guest 放行该路由，即等价于送出全盘任意文件读取漏洞。另一方面，该包在“已知局限”第 2 条直白承认：**图片字节上限不校验解码后的图像宽高与像素总数**（`The image byte cap does not validate decoded dimensions or pixel count`），且原生浏览器上传是一次性非断点续传 HTTP 流。这两点直接说明：`dsh-live-share` 的多模态展示与上传模块绝不能直接裸用原生附件与文件读取接口，必须在插件边界内自建按白名单会话事件校验归属权的只读附件代理与像素炸弹预检层。

[P11] 此外，控制器还通过 `ArchivedSessionGate` 展示了如何在 `agent/pre-step` 钩子上实现非侵入式执行阻断（本地证据：`dsh-api-session-controller/README.md#L82`）：一旦会话或其祖先链被归档，`agent/pre-step` 直接拒绝提议的步骤，令迟到的唤醒输入在不发起任何大模型调用的前提下以 `blocked` 结束。这种“在模型推理前夕、工具执行前夕通过 Cordis 生命周期钩子硬拦截”的范式，同样是 `dsh-live-share` 落实 `G3` 权限策略与一键急停（Kill-Switch）最干净的切入点。

---

## 4. `dsh-host-webserver` 与 `dsh-api-gateway`：网络绑定、路由准入与多路复用约束

[P12] `@deepseek-ai/dsh-host-webserver`（本地证据：`.scratch/current/dsh/node_modules/@deepseek-ai/dsh-host-webserver/README.md#L12-L100`）是 DSH 浏览器端承载层，本质上是一个围绕 Cordis 服务封装的 `node:http` / `node:https` 宿主服务器。它对网络监听施有一条不可绕过的硬约束：**严禁绑定通配地址 `0.0.0.0`、`::` 以及 Linux 视为通配的 IPv4 映射形态**，启动加载期即直接拒绝，强制配置项 `host` 必须是一个具体的本地网卡 IPv4 或 IPv6 字面量（如回环 `127.0.0.1`、局域网 `192.168.x.x` 或 Tailscale 分配的 `100.x.y.z`）。配套工具函数 `isLoopbackHost()`、`isWildcardHost()`、`normalizeBindAddress()` 与 `bindUrlHost()` 负责按解析后的地址语义归一化，防止通过 `::0.0.0.1` 或 `::ffff:0.0.0.0` 等非常规写法绕过检查。这一平台硬约束直接决定了 `G1` 局域网/组网直连的 UX 与启动流程：插件不能无脑监听 `0.0.0.0`，必须引导 Host 明确选择要暴露的具体物理局域网网卡或虚拟组网网卡，并妥善处理多网卡宿主机（如同时存在以太网、Wi-Fi、WSL 虚拟交换机、Docker 网桥与 Tailscale 网卡）上的地址歧义。

[P13] 在传输加密与路由准入层面，`dsh-host-webserver` 呈现出清晰的*失效关闭（Fail-Closed）*哲学（本地证据：`dsh-host-webserver/README.md#L42-L76, L96`）。启用 `tls` 时，服务器在绑定套接字前一次性读取未加密 PEM 格式的 `certFile` 与 `keyFile`，若任一文件缺失、损坏或证书与私钥不匹配，则直接拒绝初始化，**绝不静默回退到明文 HTTP**；同时它既不自动签发或续期证书，也不开第二 HTTP 端口做 301 重定向或下发 HSTS，因此证书生命周期管理完全落在部署侧或插件侧。在路由表上，HTTP 匹配严格遵循“全表精确匹配 > 最长前缀匹配 > 唯一 fallback 席位”，重复路径注册会直接抛错，避免插件间静默劫持路由；WebSocket 升级通过 `registerUpgrade(route)` 走精确路径匹配，并在协议处理前穿行 `webserver/upgrade(req, socket, head, peer, next)` 瀑布流。每个路由均可声明 `auth` 策略（`required` / `anonymous` / `deny` 或动态同步选择器），拒绝响应强制附带 `Cache-Control: no-store`，且在卸载或停机时，服务会显式销毁所有已升级的 WebSocket 与尚未完成握手的原始 TLS 连接（弥补 Node.js 原生 `closeAllConnections()` 遗漏升级套接字的缺陷）。这种原生套接字追踪与销毁能力，为实现“一键停止共享后 1 秒内强断全部 Guest 连接”提供了坚实参照。

[P14] 在多路复用与流控层面，`@deepseek-ai/dsh-api-gateway`（本地证据：`.scratch/asar/dsh/node_modules/@deepseek-ai/dsh-api-gateway/README.md#L35-L45, L93-L99`）揭示了 DSH 原生远程通道的真实工程参数与隐蔽陷阱。浏览器端通过 `/api/remote.mux` 单条 WebSocket 复用多条可独立取消的逻辑流，心跳周期 `websocketHeartbeatIntervalMs` 默认 `2000 ms`，若连续两个周期无任何 Pong、入站帧或异步出站完成事件即强行断开连接；下行默认开启 `permessage-deflate` 压缩（仅对 JSON 文本达到 `1024` 字符的帧启用，规避 `ws` 库在默认 context takeover 下忽略 threshold 的行为）。更重要的是，Gateway 明确设置了两道缓冲水位线：单连接全局出站写队列上限 `streamOutboxBytes` 默认 `1 MiB`（`1048576` 字节），触顶时暂停该连接上全部逻辑流的源端读取直到队列排空；单逻辑流上行收件箱上限 `streamInboxBytes` 默认 `256 KiB`（`262144` 字节），超限即以 `gateway/uplink-overflow` 终止该流而不撕毁整条套接字。

[P15] 同时，`dsh-api-gateway` 的“已知局限”暴露了两条极其珍贵的生产踩坑经验（本地证据：`dsh-api-gateway/README.md#L95-L99`）。第一，**压缩写完成不等于对端已收到数据**：未压缩写队列完成意味着 TCP 对端内核已确认数据，而启用 `permessage-deflate` 后，回调完成仅证明本地 `ws` 压缩管道排空；若中间经过带缓冲的反向代理，代理吃下缓冲后即使真实 Guest 已断网消失，Host 在代理缓冲塞满前也完全察觉不到。第二，**Gateway 自身不发放上行信用额度（credits）**，且断线重连不会自动重放上行流帧。因此 `dsh-live-share` 如果允许 Guest 发送大段文本或分块上传文件，必须自己实现应用层确认游标、显式分块窗口与速率限制，绝不能假设 WebSocket 底层会优雅兜底慢消费或突发灌水。

---

## 5. `dsh-agent`：轮次调度、作用域隔离与进程内归因边界

[P16] `@deepseek-ai/dsh-agent`（本地证据：`.scratch/asar/dsh/node_modules/@deepseek-ai/dsh-agent/README.md#L31-L107, L195-L203`）将公共 Agent 控制句柄与具体循环驱动（`dsh-agent-loop`）解耦。面向并发发言与协作仲裁（`G5`），它提供了四种语义截然不同的输入与控制原语：`followup()` 向 `next-turn` 队列追加下一轮用户输入并唤醒驱动，天然对应先进先出排队（`G5=A`）；`steer()` 向 `next-step` 队列注入下一步转向指令并唤醒驱动，不产生新的 Turn 边界；`inject()` 仅向模型可见上下文追加信息而不唤醒空闲驱动；`cancel(cause, { keepInbox? })` 中止当前活跃轮次，默认连带清空全部待处理收件箱（除非显式传入 `{ keepInbox: true }`），且文档明示**不存在“只中止当前单个 step 而保持 turn 继续”的原语**。这一底层事实对 `G5=B`（允许打断当前生成）构成关键约束：若允许 Guest 随意触发 `cancel()`，默认行为不仅会掐断 Host 正在跑的工具步，还会顺手把 Host 排在收件箱里的后续指令一并清空，造成隐蔽的数据丢失。

[P17] `Agent.ctx` 是 DSH 实现按会话粒度定制权限与工具集的利器（本地证据：`dsh-agent/README.md#L42, L73, L161-L163`）。凡在某 Agent 专属 `agent.ctx` 上注册的工具、提示词段落、事件监听器与限制策略，只作用于该单一会话并在 Agent 卸载时自动回滚，绝不波及同进程内的其他会话。进一步地，每一步模型推理前均会触发 `agent/pre-step` 拦截事件，返回 `{ kind: 'reject' }` 即可在调用大模型之前无成本阻断该步骤，返回 `{ kind: 'enter', messages }` 则可审阅冻结后的完整消息批次；而 `agent/assistant-stream` 以从零开始的稠密整数下标派发当前尝试的实时输出块。需要注意的是，文档第 203 行特别提示：**每条 `UserMessage` 仅携带单个 `MessageSource`**，如果多个插件向同一条用户消息合并注入内容，最终会坍缩到同一个来源字段中。因此 `dsh-live-share` 绝不应把 Guest 的消息与 Host 本地插件的上下文拼合进同一条 `UserMessage`，必须保证每条 Guest 输入独立成事件，以维系 `INV-5` 的来源纯粹性。

[P18] 另一个容易被开发者误用的陷阱是 `dsh-agent` 的发起者作用域（`ctx.agents.withInitiator`，基于 Node.js `AsyncLocalStorage`；本地证据：`dsh-agent/README.md#L131, L195-L197`）。官方 README 严肃告诫：**该作用域仅限进程内归因，既不构成存活证明，也不构成授权凭证，且无法自动跨越 Worker、子进程、HTTP 边界、持久化队列或进程重启**。在构建 `dsh-live-share` 的工具权限拦截门（`G3`）时，绝不能依赖隐式环境上下文猜测“当前是谁触发了工具”，必须在会话事件、收件箱负载与工具拦截点之间显式传递经过 Host 签认的 `provenance`（如 `{ origin: 'guest', guestId, tokenId, seq }`），并在任何边界丢失归因时一律按高风险不可信来源“失效关闭”。

---

## 6. 远程访问、官方存根审读、兄弟插件对照与 AgentOS 正交边界

[P19] `@deepseek-ai/dsh-api-remote-access` 与 `@deepseek-ai/dsh-client-remote-connection`（本地证据：`.scratch/current/dsh/node_modules/@deepseek-ai/dsh-api-remote-access/README.md#L28-L86` 与 `dsh-client-remote-connection/README.md#L30-L76, L160-L162`）展示了 DSH 官方在多端远程接入上的架构思路与未尽边界。前者实现了针对非 owner 主体的同步内存 RBAC 引擎，每次 `decide()` 与 `allows()` 均实时计算不跨调用缓存，支持资源隔离（`global` 权限不隐含任何具体 `session` 权限），并通过 `webserver/index-inject` 注入 `__DSH_REMOTE_ACCESS__` 权限快照，使非 owner 页面在首屏挂载时即知晓可见边界；同时它明确限制**交互瀑布流（回答审批弹窗等）仅限 owner 参与**，非 owner 只能接收经策略允许的广播事件且 `$events/result` 回复直接返回 `gateway/invocation-unavailable`。但值得注意的是，文档第 86 行坦承 `$events` 的 `ready` 帧依然会向非 owner 暴露包含 `home` 在内的完整 `host` 路径信息，且 `api-session/added` 会携带 `parentSessionId`，这意味着面向外部协作者时，直接复用原生全量前端仍存在宿主机路径元数据外泄面。

[P20] 后者（`dsh-client-remote-connection`）则提供了一套极佳的浏览器配对协议样板与一条致命的反面教训：它用 URL Fragment（`#` 而非 `?` 查询串）承载 256 位一次性二维码凭据（`ticketLifetimeMs = 120000 ms`），由页面脚本抹除 Fragment 后走同源 POST 兑换，服务端只保存摘要而不留明文，并支持申请方自生成秘钥与宿主核对展示码的双通道审批式配对；但它的设计前提是**把远程登录的浏览器直接授为完整 Owner 身份**（`A signed-in browser has owner access`），且明确记录了一个急停盲区——**Cookie 过期只阻止新请求准入，已建立的 WebSocket 连接会一直存活到主动关闭、显式登出或插件卸载**（`README.md#L162`）。因此 `dsh-live-share` 可以借鉴其 Fragment 一次性票据与“先写吊销记录、再强杀 Peer 与 WebSocket”的注销顺序，但绝不能套用其“远程浏览器等同 Owner”的信任假设。

[P21] 对 `.scratch` 中零散 `liveshare` 存根的深度挖掘进一步印证了自研边界的必要性。在 `.scratch/asar/dsh/node_modules/@deepseek-ai/dsh-api-session-controller/lib/typert.host.js#L3718` 的 `RemoteErrorDetailsMap` 中，虽未附带可运行模块，却保留了 29 个生成期错误码（包括 `liveshareShares/audit-unavailable`、`invalid-access-mode`、`invalid-allows-fork`、`invalid-capabilities`、`invalid-relay`、`invalid-session-mode`、`session-not-in-share`、`session-workspace-mismatch`、`share-expired`、`unknown-plugin` 等），印证了上游团队同样把*访问模式、能力集合、审计可用性、会话与工作区归属一致性、TTL 过期与可选中继*视为共享协议的核心不变量；而 `.scratch/asar/dsh/node_modules/@deepseek-ai/dsh-api-remotes/lib/client.js#L2` 的注释更点破一条极易忽略的提权暗道——`A LiveShare reader reaches it through the Session read role, which is safe only while an approval question cannot become continued`，警示只读观察者一旦能对挂起的审批问题触发继续态，只读边界即刻溃堤。反观同库中已落地的兄弟方案 `dsh-sync-kit`（本地证据：`C:\Git-repo-AI\YuHang_AI_Repo_Vault\modules\agents\dsh-sync-kit\plugin\DESIGN.md` 与 `plugin\shadow\src\session-bridge.js#L139-L148`），其目标定位与 `dsh-live-share` 截然不同：`dsh-sync` 面向“两台都安装 DSH 与同步插件、登录同一账号、靠 UDP `0.0.0.0:47821` 组播发现的文件级最终一致同步”，且因内存序号与文件句柄冲突刻意延后打开中会话的同步（`hooks.isSessionLive`，`DESIGN.md#L139`）；但其 `shadow` 子插件中“按单个 `agent.ctx` 挂载 `prepend: true` 监听器做会话级拦截、用每会话独立 `EventLog` 镜像 `session/event` 与 `agent/assistant-stream`、对上传文件做 Windows 保留字与严格路径校验”的工程实践，为 `dsh-live-share` 提供了宝贵的本地代码参照。

[P22] 最后，从系统架构边界看，`dsh-live-share` 必须与 `dsh-agentos`（AgentOS）保持严格正交（依据 `VISION.md#L33-L73`）。AgentOS 的五条支柱（`L1–L4` 组织投入层级、Project WS DAG 编排、版本归档与 RSI、单文件 HTML 监控台工作台、长期记忆总管 Avatar）全部聚焦于*单一 CEO 在本机指挥多智能体组织*，不引入任何跨机网络监听、远端访客鉴权或外部文件落地；而 `dsh-live-share` 恰恰引入了网络传输面、远端身份面与外部输入面三大高危攻击面。将两者拆分为同级独立插件，不仅能把安全爆破半径严格封锁在 `dsh-live-share` 边界内（停用插件即瞬间切断所有跨机网络入口而不损及 AgentOS 与 DSH 主体），还能实现无耦合叠加：Host 单独装 `dsh-live-share` 可共享原生 DSH 会话，同时运行 `dsh-agentos` 时 Guest 依然只需零插件极简对话框，不把 Guest 本地插件与配置污染带入 Host，从而完美守住 `INV-2` 与系统可演进性。

---

> 核查与引用声明：本档案所有 DSH 内部机制与风险结论均基于工作区 `.scratch/{current,asar,asar3}` 与 `dsh-sync-kit` 一手本地文档/源码核实；标注为 `未核实` 的运行态事项在两台真机探针完成前不构成工程事实。本文仅用于 `dsh-live-share` 架构决策支撑，不构成任何外部平台 SLA 承诺。
