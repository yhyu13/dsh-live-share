# dsh-live-share 愿景与架构边界（VISION）

> 文档状态：愿景已对齐，且 `G0–G8` 已于 `2026-12-26` 全部签字冻结（正式产品需求见 [PRD.md](./PRD.md)）
> 插件定位：独立、正交、可组合的 DeepSeek Harness（DSH）插件 `dsh-live-share`
> 配套决策清单：[USER_DECISIONS.md](./USER_DECISIONS.md)（`G0–G8` 均已 `SIGNED_OFF`）

---

## 1. 一句话愿景与用户原始表述

### 一句话愿景

`dsh-live-share` 让一台运行 DeepSeek Harness（Host，宿主电脑）的机器，把受控范围内的 workspace 会话实时共享给另一台电脑（Guest，访客电脑），使对方在不携带本地插件与配置的前提下，通过极简对话框直接加入同一会话并发起受控的文字、多模态与文件交互。

### 用户原始表述（逐字保留）

> DSH插件，自动share workspace下所有session live到另一台设备的dsh，我正好有两台电脑可以测试，另一台电脑用户可以加入session直接会话，不带ta的plugin，仅仅是对话框，可以有多模态和文件输入，prd清楚了吗，这是我的vision，现在我们grill with doc ok?

### 对齐声明：方向清晰，张力待拍板

这段原始表述把*目标体验*说得很直白：两台真实电脑互联、Host 负责承载完整会话能力、Guest 零插件只看极简对话框、且期待支持多模态与文件输入。

同时，这段愿景里天然包含几组必须先说透的工程与安全张力：例如「自动共享 workspace 下所有 session」与历史敏感信息防泄露之间的张力、「Guest 不带插件直接对话」与远端输入间接驱动 Host 工具执行之间的张力，以及「多模态与文件上传」与宿主源码目录安全之间的张力。本文件负责把*愿景北极星、归属边界、不可妥协的架构底线与已核实证据*钉死，而不替用户拍板任何未决选项；所有开放选择统一收口于 [USER_DECISIONS.md](./USER_DECISIONS.md) 的 `G0–G8`。

---

## 2. 归属定位：为什么独立于 AgentOS

`dsh-live-share` *不属于* AgentOS 内核，而是与 `dsh-agentos`（工作区对应 `AgentOS` 仓库、包名 `@vibe-x/agentos-dsh`）并列于 `DSH_Plugin` 的*同级独立插件*；未来可按 Git submodule 方式与 `dsh-path-links`、`dsh-session-minimap`、`dsh-auto-restart`、`dsh-composer-ai` 等同级插件一起汇聚至 `YuHang-DSH-Plugin-Repo`。

### 对照 AgentOS 的真实支柱

根据工作区 `AgentOS_USER/VISION.md` 与 `AgentOS_USER/VISION_V2.md`，AgentOS 围绕*单一 CEO 视角的多智能体组织操作系统*建立，包含五条明确支柱：

1. 支柱 1 · `L1–L4` 组织投入层级：把单一模型的推理深度调节，升级为从 L1 批判性思维顾问、L2 领域专家、L3 专家协作小组到 L4 CEO 指挥模式的动态组织升降级。
2. 支柱 2 · Project Workspace 树/DAG 编排：DAG（有向无环图，即无循环依赖的层级与协作拓扑）承载 `WS 1–5` 各层编排器，并通过结构化信封支持跨工作区会话通信（如 `Session 1 ↔ Session 3`、`Session 4 ↔ Session 10`）。
3. 支柱 3 · 归档与递归自我改进（RSI）：`VISION.md` 中标为 TODO，`VISION_V2.md` 将其界定为只读版本化交付物归档与人工闸门控制的三阶段循环（采集摩擦 → 提炼候选规则 → 配对回归验证并经人工批准晋升）。
4. 支柱 4 · 单文件 HTML 监控台工作台（Surveillance-Cam Workbench）：以单个自包含 HTML 汇总所有活跃与归档智能体的状态、工作日记、交接卡与截图/录屏/可选实时视口。
5. 支柱 5 · 长期记忆总管智能体（Chief of Staff Avatar）：每个 `Project WS` 配备一位持久化总管，持有跨周期记忆、直接向 CEO 汇报并主动协调各 `WS` 编排器。

上述五条支柱全部服务于「单人指挥多智能体组织并沉淀交付物」，*均不涉及*跨设备网络暴露、远端访客接入、Guest 零插件对话框隔离或跨机文件上传隔离。

### 独立建仓的三项核心理由

| 维度 | `dsh-agentos`（AgentOS） | `dsh-live-share` | 独立拆分的收益 |
|---|---|---|---|
| 核心职责 | 单一 CEO 视角的多智能体组织编排、审查与长期记忆 | 跨设备会话实时投影、Guest 零插件对话接入与远端输入防护 | 职责正交，避免组织编排逻辑与网络同步协议互相绑架 |
| 安全爆破半径 | 本机单人受控执行，关注模型幻觉、规则退化与预算失控 | 引入跨机网络入口、远端鉴权、他人输入与远程文件落地 | 把高风险网络与输入面关进独立插件边界，防止扩张 AgentOS 攻击面 |
| 状态复杂度 | 多层级编排状态、版本归档与跨 Session 交接状态 | 连接态、配对凭据、事件序号流、背压与断线补齐状态 | 各自独立演进与测试，不让两套复杂状态机纠缠 |
| 部署与组合 | Host 可单独使用，无需开启任何跨机分享 | Host 可单独使用原生 DSH 会话共享，也可与 `dsh-agentos` 同机叠加 | 双插件可自由插拔，按需组合 |

> 术语说明：*爆破半径（blast radius）*指某一模块出现故障、越权或被恶意输入利用时，可能波及的最大数据与系统权限范围。把跨机共享放在独立插件内，意味着即使停用或卸载 `dsh-live-share`，AgentOS 与 DSH 主体能力不受影响；反之关闭网络共享就能把远端入口瞬间切断。

### 双插件组合关系

```mermaid
flowchart LR
  subgraph Host["Host 电脑（完整 DSH 运行时与单一权威执行面）"]
    Core["DSH 核心运行时（Session / Agent / Tools / Workspace）"]
    AgentOS["dsh-agentos（可选：L1-L4 组织编排与监控台）"]
    LiveShare["dsh-live-share（独立插件：会话共享、鉴权与输入隔离）"]
    Core <--> AgentOS
    Core <--> LiveShare
  end

  subgraph Guest["Guest 电脑（零插件纯对话框）"]
    Dialog["极简对话界面（无 Guest 插件 / 无本地工具）"]
  end

  LiveShare <-->|"受控传输通道（网络与加密按 G1/G7 拍板）"| Dialog
```

当 Host *未安装* `dsh-agentos` 时，`dsh-live-share` 依然可以独立工作，把原生 DSH 会话共享给 Guest；当 Host *同时运行* `dsh-agentos` 时，Guest 仍然只需零插件极简对话框，就能在 Host 允许的权限范围内与 Host 上的 AgentOS 会话互动，而不会把 Guest 本机的任何插件污染带入 Host。

---

## 3. 目标场景与核心体验

### 两台真实电脑的典型使用场景

1. *本人双机跨屏续聊*：同一位开发者在主力工作站（Host）上运行完整 DSH、持有代码仓库与模型密钥，同时在另一台笔记本或测试机（Guest）上打开极简对话框，随时查看进度、追问问题或发送另一台机器上的截图与文档，无需在第二台机器重新部署整套插件和本地环境。
2. *临时邀请同伴加入会话*：Host 持有者邀请另一台电脑上的协作者加入当前工作会话，共同与 Agent 讨论问题、补充参考图片或资料。协作者端不携带其自有插件，也不会默认获得修改 Host 本机文件或执行终端命令的权限。

### 端到端交互心智模型

```mermaid
sequenceDiagram
  participant H as Host（宿主 DSH + dsh-live-share）
  participant G as Guest（另一台电脑 · 零插件对话框）

  H->>H: 1. 开启共享（范围按 G4 拍板）并准备接入入口与凭据（按 G7 拍板）
  G->>H: 2. 凭邀请入口与凭证发起接入请求（形态按 G2、网络按 G1 拍板）
  H->>G: 3. 校验通过，下发会话快照并建立实时事件订阅（携带单调序号 seq）
  H-->>G: 4. Host 本地消息与 Agent 流式输出实时投影至 Guest，标注 [Host] / [Agent]
  G->>H: 5. Guest 发送文本（及按 G6/G8 启用的图片/文件），携带幂等键 clientMsgId
  H->>H: 6. Host 校验权限与来源（G3）、隔离校验附件（G6）、定序落库并驱动执行
  H-->>G: 7. Host 将带 [Guest] 徽章的权威消息与新回复实时广播至两端
  H->>G: 8. 任一时刻 Host 触发一键停止/踢出，立即断连并吊销该会话访问权
```

### 核心体验原则

- *纯净零插件感*：Guest 打开即是一个干净的对话框，只包含会话列表或当前会话切换（范围受 `G4` 约束）、消息流、输入框与状态栏（显示连接状态、当前权限档位及共享是否活跃），绝不注入 Guest 本地插件 UI 或提示词。
- *来源一眼可辨*：每一条进入对话的消息在两端都展示清晰的发送者标记（如 `[Host]`、`[Guest]`），防止双人或双机交替发言时混淆上下文归属。
- *多模态与文件交互可控可见*：当 `G6` 与 `G8` 确认纳入图片与文件输入后，Guest 可粘贴截图或拖拽文件；界面需直观反馈上传进度、大小/类型校验结果以及 Host 是否接收，而非静默失败或静默越权落盘。
- *Host 始终掌握主权*：Host 侧常驻共享状态提示、在线 Guest 标识与一键急停按钮，任何时候都能在不重启 DSH 的前提下立刻终止共享。

*明确边界*：Guest 端究竟是浏览器静态页还是原生 DSH 轻量客户端（`G2`）、两机走局域网直连还是中继（`G1`）、是否全量自动共享历史会话（`G4`）、Guest 是否能直接触发写工具（`G3`），以及多模态是否与首版同步上线（`G6`、`G8`），均属于待用户拍板的体验与风险权衡，本节刻意保留接口弹性，不提前写死单一答案。

---

## 4. 概念架构与不可妥协的架构不变量

无论 `G0–G8` 最终选择哪一条实现路线，以下五条架构不变量均不可妥协。任何违反其中任一条的方案，都会在并发、隔离或安全上产生可复现的事故。

### 概念分层图

```mermaid
flowchart TD
  subgraph HostPlane["Host 权威平面（唯一可信边界）"]
    Auth["准入控制与一键急停闸门（鉴权按 G7 / 急停必选）"]
    Scope["共享范围过滤器（Session Allowlist / 历史隔离）"]
    AuthWriter["权威定序写者（clientMsgId 去重 + 单调 seq + Provenance 标记）"]
    Policy["工具与权限策略闸门（按 G3 决定执行或弹窗审批）"]
    Inbox["物理隔离收件箱（Quarantine Inbox：类型/体积/禁符号链接/禁执行）"]
    Store["DSH Append-Only Session 事件日志与 Agent 运行时"]
  end

  subgraph GuestPlane["Guest 零插件薄客户端（不可信输入边界）"]
    UI["纯对话框 UI（渲染事件流 + 提交发言/附件意图 + 断线按 last-seq 追赶）"]
  end

  UI -->|"接入凭证 + 消息/附件意图"| Auth
  Auth --> Scope
  Scope --> AuthWriter
  AuthWriter --> Inbox
  AuthWriter --> Policy
  Policy --> Store
  Store -->|"带单调 seq 的只读投影事件流"| UI
```

### 五条不可妥协的架构不变量

| 编号 | 不变量名称 | 工程含义与普通话解释 | 违反它的直接后果（可证伪反例） |
|---|---|---|---|
| INV-1 | Host 单一权威写者与执行面 | 所有对话消息的最终顺序、Agent 调度与工具执行只在 Host 端完成；Guest 永远只提交带 *幂等键*（`clientMsgId`，用于在网络抖动重发时识别「这是同一条消息」的唯一编号）的发言意图，由 Host 统一分配单调递增序号 `seq` 后再广播给两端 | 两台 DSH 各自往本地会话日志追加消息时，消息顺序分叉、同一条重试消息重复触发模型，工具副作用无法回滚或对账 |
| INV-2 | Guest 零插件隔离 | Guest 端严格作为薄交互层，只负责展示会话内容和采集用户输入，绝不加载、执行或回传 Guest 设备本地的 DSH 插件、自定义工具、MCP 配置或系统提示词 | Guest 本机插件与 Host 插件发生冲突、私密配置泄露，或 Guest 端工具在错误机器上产生不可控副作用 |
| INV-3 | 权限显式边界与一键急停 | 「不带插件」不等于「没有权限」——只要 Guest 的文本进入 Host 的 Agent 循环，就可能通过自然语言间接驱使 Host 执行文件写入或终端命令。因此权限档位必须显式配置并在 Host 侧强制执行，且 Host 必须拥有立即可达的一键停止共享与一键踢出能力（触发后立即断连并令旧令牌失效） | 未设边界时，Guest 一句普通提示词即可让 Host 的 Agent 修改代码或读取敏感文件；没有急停开关时，Host 发现异常无法瞬间止损 |
| INV-4 | 文件上传物理隔离 | Guest 上传的图片或文件绝不能直接写入 Host 的 workspace 源代码目录，必须落入 Host 管理的独立隔离收件箱（如按会话切分的隔离目录），并强制校验路径防穿越（阻断 `../` 等逃逸路径）、禁止符号链接（symlink，防止指向宿主敏感文件的快捷方式）、禁止可执行位、执行大小与类型白名单 | 恶意或误操作文件名覆盖 workspace 源码、通过符号链接读出宿主目录外文件，或上传超大文件撑爆 Host 磁盘 |
| INV-5 | 可审计来源标记与可回放事件流 | 每条消息与附件在写入 Host 日志前必须绑定 *来源标记*（provenance，标明该输入来自本机 Host 还是哪一台远端 Guest 的不可伪造元数据）；实时推送流携带单调序号，并配合速率限制与 *背压*（backpressure，当 Guest 接收慢于 Host 产出时控制缓冲与降载的保护机制），支持断线后按最后已确认序号 `last-seq` 精确补齐 | 事后无法区分哪次代码改动由本机还是远端触发；网络闪断后 Guest 丢失半段流式输出或因重连出现历史回退与重复渲染 |

---

## 5. 平台现状与先例证据

为防止把「听说有」或「设计文档写过」误当成本机现成能力，以下严格按*已核实事实*与*未核实项*分账记录。

### A. 已核实事实（本地文件与源码拆包证据）

| 类别 | 已核实事实 | 本地证据与来源 |
|---|---|---|
| 历史草稿与测试夹具溯源 | 工作区存在早期探索草稿 `prd-draft.md`（状态 `DRAFT / BLOCKED_BY_RISKS`），尚无冻结 PRD；同目录下 `evidence/decisions-export.json` 经核对为 Playwright 自动化测试脚本自动点击各闸门首选项并填入固定字符串后导出的*测试夹具*，*不是*用户真实拍板 | `specs/014-liveshare-share/prd-draft.md`；`specs/014-liveshare-share/verify_workbench.py`（L36–L56）；`specs/014-liveshare-share/evidence/decisions-export.json` |
| DSH 会话存储扩展点 | 本地已拆包的 `dsh-session`（`asar` 中为 `0.2.2-rc.5`）提供 `ctx.sessions` *追加写事件溯源存储*（append-only event-sourced store，即只追加历史事件、按事件推导消息视图），暴露 `create` / `get` / `list` / `fork` / `flush`、`session.append`、`session.seq` 与 `deriveMessages` | `.scratch/asar/dsh/node_modules/@deepseek-ai/dsh-session/` |
| DSH 会话控制器扩展点与附件风险 | `dsh-api-session-controller`（`asar` 中为 `0.3.0-rc.4`，`asar3` 中为 `0.2.2-rc.5`）提供 `ctx.sessionController` 及远端 `session` / `skills` / `fileReferences` 命名空间；`session/prompt` 已支持在 `user-rpc` 来源中记录非 owner 的 `principal`（调用主体身份）并消费 `fileUploads` 收据；`session/follow` 与 `SessionEventStream` 支持实时跟随与尾部缺口补齐。*重要安全发现*：该包 README 明确警示，只要在任意 Session 上授予 `session/attachment` 读取权，调用方就能读取整个 Host 附件存储库——后续实现必须显式收窄或绕开这一跨会话读取放大面 | `.scratch/asar/dsh/node_modules/@deepseek-ai/dsh-api-session-controller/`；`.scratch/asar3/dsh/node_modules/@deepseek-ai/dsh-api-session-controller/` |
| DSH Host Web 服务扩展点 | `dsh-host-webserver`（`current` 与 `asar` 中为 `0.3.0-rc.4`）提供 `ctx.webServer`，支持 HTTP 与可选 TLS（传输层加密）、`register(route)`、`registerUpgrade(route)`（WebSocket 升级）、三种鉴权模式（`required` / `anonymous` / `deny`）、`webserver/index-inject` 与 `registerFallback`；显式拒绝通配地址绑定（`0.0.0.0` / `::`），要求绑定具体本机网卡 IP 字面量 | `.scratch/current/dsh/node_modules/@deepseek-ai/dsh-host-webserver/`；`.scratch/asar/dsh/node_modules/@deepseek-ai/dsh-host-webserver/` |
| DSH Agent 运行时扩展点 | `dsh-agent`（`asar` 中为 `0.2.2-rc.5`）提供 `ctx.agents`（`create` / `resume` / `get` / `list`）、`followup` / `steer` / `inject` / `cancel` / `whenIdle`、隔离的 `Agent.ctx` 及 `agent/*` 事件（`agent/pre-step`、`agent/assistant-stream`、`agent/inbox/*`、`agent/status`） | `.scratch/asar/dsh/node_modules/@deepseek-ai/dsh-agent/` |
| DSH 远程访问与配对组件 | `current`（`0.3.0-rc.4`）中存在 `dsh-api-remote-access`（提供 `ctx.remoteAccess` 逐对端 *RBAC* 即基于角色的访问控制策略与 `__DSH_REMOTE_ACCESS__` 页面注入）及 `dsh-client-remote-connection`（提供二维码登录、私有链接与 Host 审批式浏览器配对） | `.scratch/current/dsh/node_modules/@deepseek-ai/dsh-api-remote-access/`；`.scratch/current/dsh/node_modules/@deepseek-ai/dsh-client-remote-connection/` |
| 本地 `.scratch` 中 `liveshare` 现状 | 在 `.scratch/{current,asar,asar3}/dsh/node_modules/` 全树中，匹配 `live*share` 或 `shared*session` 的可运行包、目录或文件数为 *0*；仅见少量间接文档提及与协议错误类型存根（`dsh-api-gateway/README.md` L93 提及 `LiveShare carriers`、`dsh-api-remote-access/README.md` L48 提及 `liveshare viewer page rendered on the owner Host`、`dsh-api-remotes/lib/client.js` 提及 `LiveShare reader ... Session read role`、以及 `dsh-api-session-controller/lib/typert.host.js` 中 `RemoteErrorDetailsMap` 里的 `'liveshareShares/*'` 错误定义） | `.scratch/{current,asar,asar3}/dsh/node_modules/@deepseek-ai/` 实查记录 |
| 历史草稿收录的外部先例线索 | 早期草稿记录了两处公开参考：（1）官方仓库设计笔记 `2026-09-13-liveshare-protocol-and-owner-surfaces.md` 记述了 owner 侧分享、view/write 两档沙箱与默认隐藏 bundle 的设计；（2）社区仓库 `caimc21069065-prog/dsh-shared-session` 展示了 `/share` 邀请链接、Guest 通过 `/ask` 注入 prompt、写操作需 Host 审批与非端到端加密公共中继的思路 | 转引自 `specs/014-liveshare-share/prd-draft.md`（仅作先例参考，不视作本机已验证运行能力） |

### B. 明确标注「未核实」的事项

以下事项尚未通过实机命令或源码验证，在用户拍板与技术探针（spike）完成前不得假设为真：

1. *两台实测电脑当前安装的 DSH 真实版本与官方 liveshare 可用性*：历史排查仅检查过 `app.asar.unpacked` 与工作区 `.scratch/{current,asar,asar3}`，尚未检查两台测试机上正在运行的 DSH 实际版本号及其打包体内部是否已自带可启用的官方 `liveshare` 模块（未核实）。
2. *官方 liveshare 是否存在可公开调用的第三方扩展接口*：`.scratch` 中仅见零散存根，未见到可运行包与公开 API 契约（未核实）。
3. *两台测试电脑的实际网络可达性与防火墙环境*：是否同局域网、路由器是否开启 AP 隔离、Windows 防火墙是否放行本机监听端口、以及两机是否已配置 Tailscale/ZeroTier 组网（未核实，交 `G1` 确认并在实现前实测）。
4. *社区项目 `LingFengZZZ/dsh-shared-workspaces`*：先前调研中其 README 返回 404，真实实现与可用性均未核实。
5. *端到端延迟、并发吞吐与断线恢复的量化基线*：尚未在两台真实机器上执行压测，当前不存在可信实测数值（验收门槛待 `G8` 拍板后以真机测量为准）。

---

## 6. 显式非目标（v1 Non-Goals）与演进视角

### v1 显式非目标（Non-Goals）

为保证 v1 能在两台真实电脑上快速收敛并达到高可信安全水准，以下能力明确排除在 v1 范围之外：

- *独立账号体系与云端多租户认证*：不建设注册、登录、好友列表或云端权限中心。
- *局域网无感广播自动发现*：不通过 mDNS/SSDP 等明文广播把本机 workspace 名称、目录路径或会话标题暴露给同网段未知设备。
- *多 Guest 并发扇出房间*：v1 聚焦 1 台 Host 与 1 台 Guest 的清晰闭环，不做多人同时编辑/同时抢话的群聊仲裁。
- *离线写入与分布式冲突合并*：不做 Guest 离线缓存写操作、不做 CRDT（无冲突复制数据类型）或双端日志合并。
- *云端消息存储与历史同步*：会话真相只留存于 Host 本地，不新增云端数据库备份。
- *实时桌面投屏、远程控制与音视频转码*：不构建类 VNC/RDP 桌面控制，也不做媒体服务端转码。
- *Guest 插件同步与工作区镜像*：绝不把 Guest 本机插件迁移到 Host，也不在 Guest 侧同步 Host 源码文件树。
- *公网中继服务器（默认非目标）*：默认按零公网后端设计，*仅当*用户在 `G1` 显式选择跨公网中继方案时，才单列中继服务端架构与安全评估。

### 演进视角（三阶段推进）

| 阶段 | 核心目标 | 交付边界与前提 |
|---|---|---|
| 阶段 1 · 双机受控实时对话闭环（MVP） | 在两台真实电脑之间跑通受控配对、共享范围过滤、Host 单一权威消息同步、Guest 零插件极简对话框、明确权限边界、一键急停与断线按 `last-seq` 补齐 | 依赖 `G0–G8` 全部拍板；若 `G8` 选择「首版先纯文本」，则本阶段先收敛文字闭环 |
| 阶段 2 · 多模态与文件隔离输入增强 | 支持 Guest 粘贴截图、上传图片与常见文档至 Host 物理隔离收件箱，完成大小/类型白名单校验、禁符号链接、禁执行与生命周期清理，并按拍板策略接入模型上下文 | 若 `G6` 与 `G8` 拍板要求首版即包含图片/文件输入，则本阶段并入阶段 1 同批交付并同步纳入双机验收 |
| 阶段 3 · 与 AgentOS（`dsh-agentos`）正交协同 | Host 同时运行 `dsh-agentos` 时，在不破坏 Guest 零插件极简界面的前提下，可选向 Guest 投影只读上下文提示（如当前阶段、审批等待态），同时维持双插件完全解耦安装与独立安全边界 | 在 `dsh-live-share` 独立稳定运行后按需扩展，不反向污染 AgentOS 内核 |

---

## 7. 两机真实验收北极星与待拍板索引

### 两机真实验收北极星

只在一台机器开两个窗口、或在两台电脑上发通一句「hello」，都*不算*验收完成。未来进入实现并交付前，必须在两台真实电脑（Host + Guest）上用可复现的实测证据验证以下六项北极星判据（具体量化指标由 `G8` 拍板锁定）：

1. *零插件隔离判据*：Guest 电脑仅安装 `dsh-live-share`（Client 模式），不加载、不触发 Guest 本机任何其他插件、本地 Agent 与模型密钥，即可顺利加入并完成多轮对话；Host 与 Guest 运行日志确认零其他本地插件介入。
2. *权威一致性判据*：Host 与 Guest 交替发言及近同时并发发言时，两端最终展示的消息序列、角色徽章与流式补全结果完全一致，无丢消息、无乱序、无重发重复。
3. *权限边界与一键急停判据*：未持有有效凭证的第三设备或篡改凭证的请求被明确拒绝；Guest 发起超出 `G3` 拍板档位的操作（如未授权文件写入或 shell 执行）被拦截或按规则阻断待审批；Host 触发一键停止共享或踢出后，Guest 立即断连且后续所有请求均被拒绝。
4. *断线恢复判据*：在 Host 持续流式输出期间切断 Guest 网络，恢复连接后 Guest 按 `last-seq` 自动补齐断网期间遗漏的全部事件，历史记录无回退、无重复段。
5. *共享范围与附件越权防护判据*：处于 `G4` 授权范围之外的历史会话与本地文件对 Guest 不可见；特别验证针对 `session/attachment` 的访问隔离，确保 Guest 无法借已授权会话越权读取 Host 其他会话的附件。
6. *多模态与文件隔离判据（纳入交付范围时必验）*：合法图片与文件可正确送达 Host 隔离收件箱并在两端对话中按规则呈现；超限文件、非法类型、路径穿越（`../`）与符号链接尝试均被拒绝，且 Host 的 workspace 源码目录保持零写入。

### 用户拍板索引（`G0–G8` · 已于 2026-12-26 全部签字冻结）

以下九项关键决策已于 `2026-12-26` 在 [USER_DECISIONS.md](./USER_DECISIONS.md) 完成签字并沉淀为冻结版 [PRD.md](./PRD.md)：

| 闸门 | 议题 | 最终拍板结论 | 当前状态 | 详细依据 |
|---|---|---|---|---|
| `G0` | 技术路线 | `A`：完全自研 `dsh-live-share` 一体插件（Host + Client 双模式） | `SIGNED_OFF` | [USER_DECISIONS.md](./USER_DECISIONS.md) |
| `G1` | 两机网络连接方式 | `A（增强）`：局域网直连 + Tailscale/ZeroTier 组网直连，发起者设备直接当唯一入口/中继 | `SIGNED_OFF` | [USER_DECISIONS.md](./USER_DECISIONS.md) |
| `G2` | Guest 纯对话框形态 | `B（插件独立 Client 面板）`：须装本插件以 Client 模式接入，仅开独立远端对话面板，不触碰 Guest 其他插件 | `SIGNED_OFF` | [USER_DECISIONS.md](./USER_DECISIONS.md) |
| `G3` | Guest 触发 Host 的权限边界 | `A（同等权限）`：Guest 与 Host 同等权限，配以强加密配对、常驻警示与一键急停兜底 | `SIGNED_OFF` | [USER_DECISIONS.md](./USER_DECISIONS.md) |
| `G4` | workspace 自动共享的隐私边界 | `A（全量自动，脱敏归 DSH）`：自动共享当前 workspace 全部历史与新建 session；附件代理严限当前 workspace 内 | `SIGNED_OFF` | [USER_DECISIONS.md](./USER_DECISIONS.md) |
| `G5` | 双端并发发言仲裁 | `B（透传原生 DSH）`：双方自由发言与打断交由 Host 原生 DSH 处理，插件仅保 `clientMsgId` 幂等防重发 | `SIGNED_OFF` | [USER_DECISIONS.md](./USER_DECISIONS.md) |
| `G6` | 多模态与文件上传落盘规则 | `C（全部输出并保留在 Host）`：统一落盘保留于 Host `<workspace>/.dsh-live-inbox/<sessionId>/`，强制路径/符号链接/像素防爆底线 | `SIGNED_OFF` | [USER_DECISIONS.md](./USER_DECISIONS.md) |
| `G7` | 配对鉴权、加密、重连与急停 | `A（最开放但是安全）`：256-bit 一次性配对串 + 设备密钥无感重连 + TOFU TLS / WireGuard + `last-seq` 补洞 + 原子一键急停 | `SIGNED_OFF` | [USER_DECISIONS.md](./USER_DECISIONS.md) |
| `G8` | v1 发布节奏与两机量化验收门槛 | `B（一次性交付完整多模态）`：`v1` 一次含文本与多模态文件，按两台真实电脑跑完量化与安全负向验收 | `SIGNED_OFF` | [USER_DECISIONS.md](./USER_DECISIONS.md) |

> 协同入口：仓库概览见 [README.md](./README.md)；正式冻结需求见 [PRD.md](./PRD.md)。
