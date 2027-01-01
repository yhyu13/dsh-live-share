# dsh-live-share 产品需求文档（PRD v1 · FROZEN）

> 文档状态：`FROZEN_V1`（冻结日期：`2026-12-26`）
> 签字基线：[USER_DECISIONS.md](./USER_DECISIONS.md)（`G0–G8` 全部 `SIGNED_OFF`）
> 上游愿景：[VISION.md](./VISION.md) · 领域知识库：[wiki/README.md](./wiki/README.md) · 仓内专家规则：[skills/dsh-live-share-expert/SKILL.md](./skills/dsh-live-share-expert/SKILL.md)
> 独立归属：`dsh-live-share` 是独立于 `dsh-agentos`（AgentOS）的同级 DSH 插件，支持在 Host 上单独运行或与 `dsh-agentos` 正交组合。

---

## 1. 产品定位与核心目标

`dsh-live-share` 是一款*自研双模式一体 DSH 插件*（同时包含 `Host` 共享服务端与 `Client` 远端对话客户端）。用户在主力电脑（Host）上开启某一个 workspace 的实时共享后，该 workspace 下全部历史与新建会话自动实时同步至另一台同样安装了 `dsh-live-share` 插件的电脑（Guest）。

Guest 在自己的 DSH 内打开 `dsh-live-share` 提供的独立远端对话面板即可直接加入会话，*完全不触发 Guest 本机的 Agent、工作区与其他任何本地插件*；Guest 与 Host 享有同等会话与工具触发权限，双方均可直接发送文本、图片与文件，且所有多模态输入与产出统一落盘保留在 Host 机器。

---

## 2. 已签字核心决策矩阵（G0–G8）

> 下表完整继承 [USER_DECISIONS.md](./USER_DECISIONS.md) 于 `2026-12-26` 签字的 9 项决定；若后续需推翻任一 `CRITICAL` 项，必须先重开决策文档并经用户重新确认。

| 闸门 | 锁定结论 | 工程落地含义 | 被否决选项备案 |
|---|---|---|---|
| `G0` 技术路线 | `A`：完全自研 `dsh-live-share` 一体插件（Host + Client 双模式） | 单仓库同时交付 Cordis 宿主侧模块与 DSH Client UI 模块，直接复用已核实的 DSH 本地扩展点 | 否决 `B`（薄封装未核实官方包）、`C`（改带公共中继的社区仓） |
| `G1` 网络拓扑 | `A（增强）`：LAN 直连 + Tailscale/ZeroTier 组网直连，发起者设备充当唯一入口/中继 | 绑定具体网卡 IP（严禁 `0.0.0.0`/`::`）；局域网内直连，跨公网复用 Tailscale/ZeroTier 虚拟网直连发起者（兼容发起者自有公网/隧道地址），零第三方独立中继 | 否决 `B`（自建或依赖第三方独立公网中继） |
| `G2` Guest 形态 | `B`：必须安装本插件以 Client 模式接入（独立纯对话面板） | Guest 在 DSH 内仅通过本插件注册的独立面板直连 Host，不经 Guest 本地 Agent 与其他插件 | 否决 `A`（通用浏览器页）、`C`（独立 Electron 壳） |
| `G3` Host 权限 | `A`：同等权限（Guest 与 Host 具备同等触发权限） | Guest 消息直接进入 Host 原生会话执行链路（可读写、跑 Shell、调用 Host 已装插件如 `dsh-agentos`）；靠 `G7` 强加密配对、界面常驻警示与一键急停兜底 | 否决 `B`（写操作逐次弹窗）、`C`（只读沙箱或 Fork） |
| `G4` 共享范围 | `A`：自动共享当前 workspace 下全部历史与新建 session，脱敏归 DSH | 开启共享后自动投影当前 workspace 全量会话且不做内容脱敏；附件代理仍严限*当前共享 workspace*，防止越界读取 Host 其他无关 workspace | 否决 `B`（默认仅共享新建/手动勾选） |
| `G5` 并发仲裁 | `B`：双方自由发言与打断，透传 Host 原生 DSH 语义 | 插件不自造排队队列或打断拦截，直接转发至 Host 原生 `dsh-api-session-controller` / `dsh-agent`；仅附 `clientMsgId` 防网络抖动重复投递 | 否决 `A`（插件侧强行排队禁止打断） |
| `G6` 文件落盘 | `C`：多模态与文件输入输出全部落盘并持久化保留在 Host 机器 | 统一落盘至 Host `<workspace>/.dsh-live-inbox/<sessionId>/`（或 Host 配置目录），Host Agent 与工具可直接读取，断链不擅自删除；保留防穿越/禁符号链接/像素防爆底线 | 否决 `A`/`B`（延后至 v1.1 或断链自动清空） |
| `G7` 配对/重连/急停 | `A`（委托按「最开放但是安全」定案） | 256-bit 一次性配对串 + 首次绑定设备密钥后同设备无感续连 + LAN TOFU TLS / Tailscale WireGuard 加密 + `last-seq` 先跟后页补洞与单连接背压 + 原子一键急停 | 否决 `B`（局域网明文免密）、`C`（每次重连弹窗审批） |
| `G8` 发布与验收 | `B`：`v1` 一次性交付完整文本 + 多模态与文件能力 | 单里程碑覆盖文字、图片、文件全链路，在两台真实电脑完成量化验收、安全负向测试与故意失败自证 | 否决 `A`（v1 仅文本） |

---

## 3. 系统架构与双模式运行边界

### 双模式单插件拓扑

```mermaid
flowchart LR
  subgraph Host["Host 电脑（发起者 · 唯一服务端与权威执行面）"]
    HDSH["DSH 核心运行时（dsh-session / session-controller / dsh-agent / Host 已装插件）"]
    HSrv["dsh-live-share Host 服务（具体网卡 IP + TOFU TLS / WireGuard）"]
    HProxy["工作区范围附件代理 + 隔离落盘器（.dsh-live-inbox/<sid>/）"]
    HBar["Host 控制栏（一键配对串 / 已连设备同等权限警示 / 原子急停）"]
    HDSH <--> HSrv
    HSrv <--> HProxy
    HBar <--> HSrv
  end

  subgraph Guest["Guest 电脑（仅运行 dsh-live-share Client 模式）"]
    GPanel["Guest DSH 独立远端对话面板（仅 UI，不触碰 Guest 本地 Agent 与其他插件）"]
    GBridge["dsh-live-share 本地回环桥（127.0.0.1 · Node >= 22）"]
    GPanel <-->|"本地回环 HTTP/WS"| GBridge
  end

  GBridge <-->|"LAN TOFU-TLS 或 Tailscale WireGuard（WSS + HTTPS）"| HSrv
```

### 为什么 Guest 侧采用「独立面板 + 本地回环桥」

1. *彻底零其他插件污染*：已核实同工作区兄弟插件 `dsh-decision-tree` 通过 `dsh.client.inject` 注入 `@deepseek-ai/dsh-client-ui-layout` 与 `@deepseek-ai/dsh-client-ui-sidebar` 在 DSH 内渲染独立面板。`dsh-live-share` 的 Client 面板只与本插件的本地回环桥通信，数据流完全绕开 Guest 本地 `dsh-agent`、`dsh-session` 与 Guest 已安装的其他插件或 MCP 工具。
2. *绕开浏览器局域网安全上下文陷阱*：已核实浏览器访问 `http://192.168.x.x` 会触发 `window.isSecureContext === false`（禁用剪贴板与 WebCrypto）或自签证书拦截页。由 Guest 插件的 Node 层（`Node >= 22`）直接与 Host 建立证书指纹锁定的 TOFU TLS（首次信任后固定指纹）或 Tailscale 加密连接，UI 面板通过 Guest 本地回环与桥接层通信，既无证书红屏，又全程加密。

---

## 4. 功能需求（Functional Requirements）

### FR-01 · Host 共享启停与具体网卡绑定
- Host 用户可在目标 workspace 内一键开启/关闭实时共享。
- 严格遵守已核实的 `dsh-host-webserver` 约束：*严禁监听通配地址 `0.0.0.0` 或 `::`*；自动枚举本机可用网卡（优先识别 Tailscale/ZeroTier 虚拟网卡 IP `100.x.y.z` 与局域网物理网卡 IP `192.168.x.x` / `10.x.x.x`），允许用户点选绑定地址，并可选支持用户手工填入自有公网/隧道入口地址。
- 开启后即时生成 256-bit 一次性配对串（包含入口地址、TLS 证书指纹摘要、协议版本与一次性票据，支持一键复制与二维码展示）。

### FR-02 · 当前 Workspace 全量会话自动实时同步（`G4=A`）
- 共享开启后，自动发现并实时同步当前共享 workspace 下*全部历史 session 与后续新建 session*（包含标题、更新时间、运行状态与完整事件流）。
- 会话列表与历史消息严格采用轮次对齐分页与增量 `session/follow`，*禁止调用已弃用的同步全量快照接口 `snapshotEvents()`*，防止大历史拖垮主进程或错误唤醒冷 Agent。
- 插件不对聊天文本或工具输出做内容脱敏（脱敏责任归 DSH 自身）。

### FR-03 · Guest 插件 Client 独立纯对话面板（`G2=B`）
- 仅当 Guest 电脑安装 `dsh-live-share` 插件并完成配对后才可接入；未安装插件或未配对请求一律拒绝。
- Guest 端提供简洁的纯对话框交互：左侧/顶部切换当前共享 workspace 的 session 列表（含新建 session 入口），主区域呈现完整多轮消息、流式输出、工具调用状态、图片/文件预览以及多模态输入框（支持文本、粘贴截图、拖拽/选择文件）。
- Client 面板内所有操作只经插件回环桥发往 Host，*绝不读写 Guest 本地 workspace、绝不触发 Guest 本地 Agent 或 Guest 其他已装插件*。

### FR-04 · 同等权限交互与原生打断透传（`G3=A` + `G5=B`）
- Guest 在任意共享 session 发出的消息与指令，在 Host 侧以与 Host 同等的执行权限调用原生 `dsh-api-session-controller` / `dsh-agent`（包含触发 Host 文件读写、Shell 与 Host 已装插件如 `dsh-agentos`）。
- 双方随时可发送消息或发起中止/打断，并发与打断行为直接透传 Host 原生 DSH 语义；若原生成过程存在未闭合工具步，原样透传 DSH 返回的状态（如 `TOOL_OUTCOME_UNKNOWN`），插件不隐藏也不自行重跑。
- 插件层为每条 Guest 发起的请求附带高熵幂等键 `clientMsgId`（跨出队及异步附件就绪后二次复检去重，防网络抖动造成同一指令执行两遍），并在每条消息旁展示清晰的 `[Host]` / `[Guest]` 审计来源标识。

### FR-05 · 完整多模态与文件输入输出落盘 Host（`G6=C` + `G8=B`）
- 支持 Guest 在 `v1` 首发即发送图片（粘贴截图或选图）与常见文档/代码/数据文件；所有上传文件与对话生成产物均*统一落盘并持久化保留在 Host 机器*（默认目录 `<workspace>/.dsh-live-inbox/<sessionId>/`，允许 Host 在插件配置中调整目录位置，断链不自动清理）。
- Host Agent 与 Host 工具可直接读取上述落盘文件以参与分析、编程与多模态推理。
- 为防止意外或异常文件破坏宿主机系统，落盘器强制执行以下最小硬安全底线（不限制正常开发协作，但堵死致命漏洞）：
  1. 路径安全：清洗 `../` 路径穿越与 Windows 保留文件名（`CON`/`PRN`/`NUL`/`COM1` 等及尾随空格/点），对落盘目录做 `realpath` / `lstat` 校验，*禁止写入或穿透符号链接（symlink）*，确保绝不越出目标收件目录覆写 `.git/` 或源码文件。
  2. 防爆限流：单文件默认上限 `20 MB`（可在 Host 配置上调），单会话流式上传采用 `.part` 临时文件原子落盘，防止半截损坏文件或无界内存缓冲。
  3. 解码防炸弹：图片上传在送入解码或模型前先校验文件头魔数与图像宽高/总像素上限（建议上限 `<= 8192 px` 边长且 `<= 25M` 像素，弥补原生 `dsh-api-session-controller` 不校验像素总数的缺口），防止 50 KB 恶意 PNG 像素洪水打爆 Host 内存；禁止将 SVG/HTML 以可执行的同源文档形式渲染。

### FR-06 · 当前 Workspace 范围附件代理与元数据裁剪
- 即使在 `G4=A` 全量共享当前 workspace 的前提下，*严禁向 Guest 开放或透传 Host 原生的 `session/attachment` 与 `/api/file` 端点*（已核实原生 `session/attachment` 授权单会话即放大为读取整个 Host 全局附件库，且 `/api/file` 无目录约束）。
- 插件自建只读媒体代理：严格校验所请求的附件 ID 确实属于*当前共享 workspace 下某条会话的可见事件*，并强制返回 `Cache-Control: private, no-store` 与 `X-Content-Type-Options: nosniff`。
- 握手帧与会话事件发往 Guest 前，裁剪 Host 敏感系统路径元数据（如 `$events` 中的 `host.home` 与不属于当前 workspace 的 `parentSessionId`）。

### FR-07 · 「最开放但是安全」的配对、加密与无感续连（`G7=A`）
- *首次配对（一次性、零密码记忆）*：Host 生成包含 256-bit 一次性票据（默认有效期 `120 s`，单次兑换即废）、入口地址与 TLS 指纹的配对串；Guest 插件输入一次完成兑换，Host 为该 Guest 设备颁发独立设备令牌（Device Token），Host 仅持久化其 SHA-256 摘要，绝不落盘明文令牌，也不在任何 URL 查询串（`?token=`）中传递凭据。
- *后续重连（最开放体验）*：已绑定的 Guest 设备在未被 Host 吊销前，重启 DSH 或切换网络后自动无感重连，无需反复输入配对码。
- *全程加密*：通过 Tailscale/ZeroTier 连接时由 WireGuard 提供端到端加密；纯局域网连接时由 Host 自动生成本地自签证书（含绑定网卡 IP SAN）并通过配对串下发证书指纹，Guest 插件 Client 在首次配对时自动锁定指纹（TOFU TLS），零弹窗、防局域网窃听与中间人攻击。

### FR-08 · 断线重连 `last-seq` 补洞与单连接背压保护
- 订阅与重连严格采用*先跟后页*状态机：先建立实时 `follow` 缓冲流，再携带上次确认的持久化序号 `lastDurableSeq` 拉取缺失尾页并按 `seq === expectedSeq` 无缝拼接，确保断网恢复后零丢字、零重复、不回退。
- 区分持久事件序号流与瞬时打字流（`assistant/live-chunk`），禁止把每个流式 token 写入持久事件日志。
- 为每个 Guest 连接维护独立出站背压水位线（建议软阈值 `256 KiB` 合并/丢弃瞬时打字帧，硬阈值 `1 MiB` 或阻塞 `> 5 s` 主动驱逐慢连接，待 Guest 重连后按 `lastDurableSeq` 无损追平），并结合周期心跳 Ping/Pong 与应用层 `ackSeq` 破除 `permessage-deflate` 压缩假排空，确保慢 Guest 绝不拖垮 Host 主进程。

### FR-09 · Host 态势警示与原子一键急停/踢人
- Host DSH 界面常驻清晰状态指示：显示当前共享的 workspace、接入的 Guest 设备名与数量，并醒目标注「同等权限已连入」。
- 提供*一键停止共享*与*一键踢出指定设备*按钮，点击后按四步原子顺序执行：
  1. 先将对应设备令牌或全部会话写入吊销表并落盘；
  2. 立即遍历并强杀该设备关联的全部存量 WebSocket / SSE 连接及在途上传流（显式 `socket.destroy()`，杜绝 Cookie/令牌过期却不断旧 WebSocket 的盲区）；
  3. 拦截并拒绝后续所有使用旧令牌的新连接与重连尝试；
  4. 写入简洁的本地审计日志（仅记录时间、设备、动作与文件元数据，不记录敏感正文）。

### FR-10 · 协议版本协商
- Guest Client 与 Host 握手时必须交换 `protocolVersion` 与插件版本号；当主版本不兼容时立即返回明确可读的升级提示错误并断开，严禁静默降级或解析错位。

---

## 5. 安全不变量与风险登记表

### 不可打破的 6 条硬红线
1. *Host 单一写入真相*：只有 Host 侧原生 `dsh-session` 落盘写事件并分配单调 `seq`，Guest 绝不本地写入或合并日志。
2. *Guest 零其他插件污染*：Guest 侧仅运行 `dsh-live-share` Client 面板与回环桥，绝不触发 Guest 本地 Agent 或其他插件。
3. *严禁跨 Workspace 附件越权*：绝不透传原生全局 `session/attachment` 与 `/api/file`。
4. *上传落盘绝不越界污染源码/系统*：强制防 `../`、禁符号链接、清洗 Windows 保留名、像素头防爆预检。
5. *严禁明文免密暴露*：无有效配对凭证的第三设备 100% 拒绝；严禁绑定 `0.0.0.0`/`::` 或在未鉴权广播中暴露目录名。
6. *急停必杀存量套接字*：先写吊销表再 `socket.destroy()`，严禁只清令牌/Cookie 留活连接。

### 用户已确认接受的显式风险边界
- *`G3=A` 同等权限风险*：任何已配对的 Guest 设备均可在 Host 上触发读写、Shell 与 Host 插件，等价于本人遥控；本插件面向本人双机或完全可信协作者，不可向不信任人员分发配对串。
- *`G4=A` 同 Workspace 全量历史风险*：当前共享 workspace 下历史会话中的路径、日志或敏感文本将同步给已配对 Guest，插件不负责脱敏。
- *`G5=B` 双方随时打断风险*：打断正在执行的 Host 工具步可能触发原生 DSH 的 `TOOL_OUTCOME_UNKNOWN` 或收件箱行为，由原生 DSH 与用户自行处理。

---

## 6. v1 显式非目标（Non-Goals）

- 不建设独立账号体系、云端数据库、云端聊天历史存储或第三方公共中继服务器；
- 不支持无本插件的通用浏览器免安装接入（按 `G2=B` 锁定须由本插件 Client 接入）；
- 不做局域网 mDNS/SSDP 无感自动发现广播；
- 不做 `> 1` 台以上多 Guest 复杂多人抢话治理与 CRDT 冲突合并（协议预留多设备结构，但 `v1` 核心验收聚焦 1 台 Host + 1 台 Guest）；
- 不做远程桌面投屏（VNC/RDP）、音视频通话或服务端媒体转码；
- 不把 Guest 本机插件同步给 Host，也不在插件层内置内容脱敏扫描引擎。

---

## 7. 两台真实电脑量化验收标准（v1 Acceptance Criteria）

> 说明：以下数值门槛为 `v1` 冻结验收标准，*目前尚未在真机实测*；正式交付前必须在两台真实电脑（Host + Guest）上逐条跑通自动化脚本并保存退出码与日志，同时附至少 1 条故意失败用例证明验收脚本本身有效。

| 编号 | 验收维度 | 通过门槛 | 验证方法 |
|---|---|---|---|
| `AC-01` | 双模式插件安装与零其他插件隔离 | Host 与 Guest 为两台真实电脑且均安装 `dsh-live-share`；Guest 预装至少 1 个其他本地插件/钩子，在 Client 面板完成多轮对话期间，Guest 其他插件与本地 Agent 触发次数严格为 `0` | 双机运行日志审计 + Guest 端钩子零触发断言 |
| `AC-02` | 网络双模式连通 | 同局域网具体网卡 IP（TOFU TLS）与 Tailscale/ZeroTier 组网直连两种路径均可建立加密通道；尝试绑定 `0.0.0.0` 时启动配置被明确拒绝 | 双机真实网络探针 + 绑定校验单测 |
| `AC-03` | 当前 Workspace 全量自动同步 | 开启共享后，Guest 立即看到该 workspace 下全部既有历史 session，Host 新建 1 条 session 后 `<= 2 s` 内自动出现在 Guest 列表且两端事件序一致 | 双机自动化脚本 + 双端事件 `seq` 比对 |
| `AC-04` | 同等权限执行与原生打断透传 | Guest 发送触发 Host 写文件/命令的指令可正常在 Host 执行并返回结果；双方交替与并发发送 `>= 20` 条消息（含 1 次中途打断与 2 次模拟网络重传相同 `clientMsgId`），丢失率 `0%`、幂等重复执行数 `0` | 双机并发与幂等重试脚本 + Host 文件/事件日志核验 |
| `AC-05` | 完整多模态与文件落盘 Host | Guest 上传合法 PNG 截图、PDF 与文本/代码文件均成功送达并持久化保存在 Host `<workspace>/.dsh-live-inbox/<sessionId>/`，Host Agent 可直接读取分析，断链重连后文件仍在 Host 保留 | 双机多模态端到端用例 + Host 目录文件字节核验 |
| `AC-06` | 断线重连补洞与慢连接背压 | Host 持续流式输出期间切断 Guest 网络 `10 s`，恢复后 `<= 5 s` 自动无感重连并按 `last-seq` 补齐全部内容（丢字 `0`、重复 `0`）；模拟 Guest 挂起阻塞读取 `> 5 MiB` 流数据时触发单连接降载/驱逐且 Host 本地 UI 不卡顿、RSS 无无界增长 | 断网恢复脚本 + 慢消费压力脚本 |
| `AC-07` | 跨 Workspace 附件与未授权拒绝 | 未配对第三设备、过期一次性票据、篡改令牌拒绝率 `100%`；Guest 携带 Host *其他未共享 workspace* 历史附件 ID 请求代理接口拒绝率 `100%`（返回 `403/404`），合法附件响应头必含 `no-store` | 安全负向自动化套件 |
| `AC-08` | 恶意文件上传防线 | 越界路径（`../`）、Windows 保留名（`CON.txt`）、符号链接、超限文件（`> 20 MB`）、50 KB 超大像素头炸弹 PNG、同源可执行 SVG 拒绝率 `100%`；源码目录（非收件箱）未发生非预期写入 | 恶意上传样本负向套件 + 目录 diff 检查 |
| `AC-09` | 原子一键急停与验收脚本自证 | Host 点击一键停止共享或踢出后 `<= 1 s` 强杀 Guest 存量 WebSocket 并使旧令牌永久失效；验收脚本运行 `--negative` 故意失败模式稳定返回非零退出码 | 急停计时用例 + 验收器负向自证 |

---

## 8. 下一步：进入 Spec / Plan 前的前置只读探针

本 PRD 冻结后，进入正式技术规格（Spec/Plan）与源码脚手架前的第一步，是在本机执行一次轻量只读探针（不改宿主配置）：

1. 核查两台真实测试机当前安装的 DSH 桌面版版本号与插件加载目录结构；
2. 核查本机 DSH Client UI 扩展点（参考同工作区 `dsh-decision-tree` 的 `@deepseek-ai/dsh-client-ui-layout` / `dsh-client-ui-sidebar` 与 `spikes/sidebar-iframe`），确认 Guest 独立远端对话面板的最佳挂载方式；
3. 核查两台测试机当前局域网端口可达性与 Tailscale/ZeroTier 网卡状态，确保架构规格直接锚定真机环境。
