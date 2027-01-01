# 问题拆解、工程依赖与竞争解释（L3）

本文件把研究档案的“叙事阅读顺序”重新整理为“工程实现与架构审校的真实依赖顺序”，明确每一步必须先拿到什么**证据**才能做下一个**取舍**，并列出最容易误导工程师的竞争解释与实验对照。

## 1. 文章叙事顺序 vs 工程依赖顺序

三份原始档案按领域主题分册叙述：[RAW-01](../../../wiki/raw/documents/01-dsh-host-session-and-remote-architecture.md) 讲 DSH 宿主扩展点，[RAW-02](../../../wiki/raw/documents/02-realtime-authority-transport-and-backpressure.md) 讲定序/背压/局域网传输，[RAW-03](../../../wiki/raw/documents/03-remote-agent-security-and-upload-quarantine.md) 讲远端代理安全与上传隔离。

**推断（真实工程决策依赖顺序）**：在实际设计或审校 `dsh-live-share` 时，绝不能照着三份文档顺序先写同步代码再补安全，而必须严格按“先知道什么才能选下一步”的七级依赖链推进（任何上游依赖未厘清，下游取舍都会返工）：

```text
S1 信任主体与真机前置证据（本人双机 vs 含他人；两机 DSH 版本、网络互通、Tailscale 状态）
  ├─> S2 底座与 Guest 客户端形态（G0 + G2：自研/官方探针；浏览器页 vs 桌面端隔离）
  │     └─> S3 具体网卡绑定、传输加密与安全上下文（G1 + G7：Tailscale HTTPS vs LAN TLS/TOFU）
  │           └─> S4 单写者定序、幂等游标补洞与慢消费背压（G5 + G7 + INV-1/INV-5）
  ├─> S5 Workspace 共享范围与受控附件只读代理（G4：阻断 session/attachment 全库放大）
  ├─> S6 来源污点传播、确定性能力闸门与参数绑定审批（G3 + INV-3：阻断困惑代理人）
  └─> S7 多模态上传七道物理隔离边界与两机负向量化验收（G6 + G8 + INV-4）
```

| 依赖阶段 | 先决问题（必须先拿到什么证据） | 支撑该阶段的关键证据 | 若颠倒顺序的典型返工 |
|---|---|---|---|
| `S1` 信任主体与真机事实 | 是 100% 本人双机还是会分享给他人？两台真实电脑装了哪个版本的 DSH、局域网是否被 AP 隔离或已装 Tailscale？ | [RAW-01 P01–P02](../../../wiki/raw/documents/01-dsh-host-session-and-remote-architecture.md#L13-L15)；[RAW-02 P15–P16](../../../wiki/raw/documents/02-realtime-authority-transport-and-backpressure.md#L57-L59)；[USER_DECISIONS.md](../../../USER_DECISIONS.md#L53-L117) | 跳过信任主体直接做全权遥控或免密 LAN，分享他人即出安全事故；不查真机 DSH 版本直接写官方封装即导入报错 |
| `S2` 底座与 Guest 形态（`G0`/`G2`） | `.scratch` 官方 `liveshare` 为 `0` 包，桌面端是否具备可验证的禁插件开关？ | [RAW-01 P01, P20–P21](../../../wiki/raw/documents/01-dsh-host-session-and-remote-architecture.md#L13-L73)；[VISION.md](../../../VISION.md#L168) | 未核实桌面端禁插件开关就选 `G2=B`，真机触发 Guest 本地钩子直接违反 `INV-2` |
| `S3` 网卡绑定与安全上下文（`G1`/`G7`） | Guest 选浏览器时，非回环 HTTP 立即丧失 `isSecureContext`，且 `dsh-host-webserver` 禁绑 `0.0.0.0` | [RAW-01 P12–P13](../../../wiki/raw/documents/01-dsh-host-session-and-remote-architecture.md#L47-L49)；[RAW-02 P18–P21](../../../wiki/raw/documents/02-realtime-authority-transport-and-backpressure.md#L67-L77) | 按本机 `127.0.0.1` 写完剪贴板和 WebCrypto 逻辑，一上第二台电脑全线报错返工 |
| `S4` 单写者定序与背压（`G5`/`G7`） | 工具不可逆排除 CRDT；`dsh-agent` 缺单步中止且默认 `cancel()` 清空收件箱；RFC 6455 无应用层流控且压缩会假排空 | [RAW-01 P05–P08, P14–P16](../../../wiki/raw/documents/01-dsh-host-session-and-remote-architecture.md#L25-L59)；[RAW-02 P03–P13, P22](../../../wiki/raw/documents/02-realtime-authority-transport-and-backpressure.md#L17-L79) | 先拉快照后订阅丢事件；未按连接设出站上限被休眠 Guest 拖爆 OOM；急停只删 Cookie 不断 WS |
| `S5` 范围与附件隔离（`G4`） | 原生 `session/attachment` 放大为全库读，`/api/file` 无目录边界且下发 `immutable`，`$events` 暴露 `host.home` | [RAW-01 P09–P10, P19](../../../wiki/raw/documents/01-dsh-host-session-and-remote-architecture.md#L37-L69)；[RAW-03 P11–P13](../../../wiki/raw/documents/03-remote-agent-security-and-upload-quarantine.md#L51-L61) | 做了会话列表过滤却透传原生附件接口，导致 Guest 仍可拉取全部历史敏感截图 |
| `S6` 污点能力闸门与审批（`G3`） | 零插件 Guest 仍可通过直接提示或上传文档二阶注入驱动 Host 工具；`AsyncLocalStorage` 不跨边界；`UserMessage` 仅单来源 | [RAW-01 P17–P19, P21](../../../wiki/raw/documents/01-dsh-host-session-and-remote-architecture.md#L61-L73)；[RAW-03 P01–P10](../../../wiki/raw/documents/03-remote-agent-security-and-upload-quarantine.md#L13-L45) | 用 Prompt 约束或 UI 徽章代替运行时确定性拦截，被间接注入或参数篡改轻松击穿 |
| `S7` 上传消毒与两机验收（`G6`/`G8`） | 原生图片限制不查像素宽高；Windows 有保留名与尾点截断；SVG 可 Stored XSS；验收必须两台真机含负向用例与故意失败自检 | [RAW-01 P10](../../../wiki/raw/documents/01-dsh-host-session-and-remote-architecture.md#L39)；[RAW-02 P23](../../../wiki/raw/documents/02-realtime-authority-transport-and-backpressure.md#L81)；[RAW-03 P14–P22](../../../wiki/raw/documents/03-remote-agent-security-and-upload-quarantine.md#L65-L81) | 上传直写 workspace 覆写源码，或 50 KB PNG 像素炸弹打挂 Host，或单机冒烟假绿放行缺陷 |

## 2. 核心变量、边界与可控性

| 变量 | 典型取值范围 | 是否由插件可控 | 直接牵动的取舍 |
|---|---|---|---|
| 使用者信任边界 | 100% 本人双机 vs 临时协作者 vs 陌生半信任方 | 不可控（由用户场景决定） | 决定 `G3`（全权 vs 逐次审批 vs 只读）、`G4`（历史隔离强度）与 `G7`（是否叠加新设备人工放行） |
| 真实网络与防火墙环境 | 同 LAN 可直通 vs AP 隔离/防火墙阻断 vs Tailscale Mesh vs 公网无组网 | 部分可控（可引导选网卡与组网） | 决定 `G1` 是否需要中继、以及 `G7` 走 Tailscale HTTPS 还是 LAN 自签 TLS/TOFU |
| Host 本地工具暴露面 | 完整读写/Shell/MCP 工具 vs 只读检索 vs 无工具纯聊天 | 可控（Host `agent.ctx` 局部注册与 `agent/pre-step` 拦截） | 决定困惑代理人爆破半径及是否必须启用参数绑定 HITL |
| 会话历史与附件敏感度 | 全新空白 workspace vs 沉淀大量旧密钥、日志与截图的活跃 workspace | 不可控（属既有历史资产） | 决定 `G4` 是否必须默认拒绝历史全量并强制自建逐会话附件代理 |
| 输入模态复杂度 | 纯文本（`v1` 先行） vs 截图纯内存多模态 vs 供工具只读的大文件/文档 | 可控（由 `G6`/`G8` 拍板锁定） | 决定是否激活七道磁盘隔离边界、像素头预检与 8 类上传负向测试 |
| Guest 消费速率与网络稳定性 | 千兆稳态 vs 合盖休眠/切后台节流/Wi-Fi 10 秒闪断 | 不可控（物理与 OS 行为） | 决定单连接有界出站、瞬时帧降载驱逐与 `last-seq` 补洞的必要性 |

## 3. 必设实验对照（Controls）

审校或验收任何实现方案时，以下四组对照缺一不可，缺失对照组即不得宣称验证通过：

1. **回环 vs 真机非回环对照**：同一套浏览器前端分别在 Host 本机 `http://127.0.0.1` 与第二台真实电脑的非回环地址（`192.168.x.x` 或 Tailscale 域名）运行，专门暴露 `isSecureContext`、防火墙、多网卡绑定与真实 RTT 差异（证据：[RAW-02 P18–P19, P23](../../../wiki/raw/documents/02-realtime-authority-transport-and-backpressure.md#L67-L81)）。
2. **稳态流式 vs 慢消费者/断网对照**：对比正常接收与“Guest 挂起读取或断网 10 秒期间 Host 高速输出工具日志”，记录 Host RSS 内存曲线、是否出现 OOM 或本地 UI 卡顿，以及恢复后的事件序号连续性（证据：[RAW-02 P09, P12–P13](../../../wiki/raw/documents/02-realtime-authority-transport-and-backpressure.md#L33-L49)）。
3. **合法输入 vs 8 类恶意负向样本对照**：对比合法文本/图片与 8 类恶意样本（无效/已吊销令牌、越权历史附件 ID、写工具提示词诱导、`> 20 MB` 文件、伪造 `.png` 脚本、`../` 与 `CON.txt`、越界符号链接、50 KB 像素炸弹 PNG），确保负向拒绝率 100% 且 workspace 源码零变更（证据：[RAW-03 P22](../../../wiki/raw/documents/03-remote-agent-security-and-upload-quarantine.md#L81)）。
4. **验收脚本自身阴性对照（故意失败用例）**：验收脚本必须内置至少 1 条故意触发失败断言的用例，证明退出码非 `0` 且会报告 `fail`，杜绝“脚本永远打印 pass”的假验收（证据：[RAW-02 P23](../../../wiki/raw/documents/02-realtime-authority-transport-and-backpressure.md#L81) 与 [USER_DECISIONS.md](../../../USER_DECISIONS.md#L417)）。

## 4. 最可能的五大竞争解释与排查取舍

| 现场症状或常见论断 | 表面误判（容易走错的解释） | 真实根因（高概率竞争解释） | 决定性排查动作 |
|---|---|---|---|
| 第二台电脑打开页面后“复制代码/粘贴截图/前端加密”全部报错，但 Host 本机完全正常 | 误判为前端代码兼容性 Bug 或浏览器版本过旧 | 非回环明文 `http://192.168.x.x` 触发 W3C 非安全上下文（`isSecureContext === false`） | 在 Guest 浏览器控制台直接打印 `window.isSecureContext` 与 `location.origin`（见 [RAW-02 P18](../../../wiki/raw/documents/02-realtime-authority-transport-and-backpressure.md#L67)） |
| 已经在会话列表隐藏旧会话，Guest 却仍能拉出其他旧会话的截图 | 误判为前端缓存串台或列表筛选条件漏写 | 直接透传了 `dsh-api-session-controller` 的原生 `session/attachment`，其绕过会话归属直接读全局 `AttachmentStore` | 检查后端附件路由是否绑定了原生 `session/attachment` 权限，用非授权会话附件 ID 做越权测试（见 [RAW-01 P09](../../../wiki/raw/documents/01-dsh-host-session-and-remote-architecture.md#L37)） |
| 工具输出大段构建日志时 Host 内存飙升直至崩溃，而 `ws.send()` 回调显示全部成功 | 误判为大模型上下文内存泄漏或 GC 参数不当 | 慢消费者堆积 + `permessage-deflate` 假排空（或经过缓冲反代），缺乏单连接有界出站驱逐 | 检查套接字 `bufferedAmount`、出站缓冲队列字节数与心跳 Pong 延迟，关闭压缩复测（见 [RAW-01 P15](../../../wiki/raw/documents/01-dsh-host-session-and-remote-architecture.md#L53)；[RAW-02 P12–P13](../../../wiki/raw/documents/02-realtime-authority-transport-and-backpressure.md#L43-L49)） |
| Host 已经触发急停或清理了登录 Cookie，Guest 屏幕却仍在实时收到新输出 | 误判为浏览器缓存未刷新或异步延迟 | Cookie 过期只拦截新 HTTP 请求，不会自动断开已建立的 WebSocket 长连接 | 核查急停代码是否在写吊销表后立即遍历调用 `socket.destroy()` 强杀已升级套接字（见 [RAW-01 P20](../../../wiki/raw/documents/01-dsh-host-session-and-remote-architecture.md#L71)；[RAW-02 P22](../../../wiki/raw/documents/02-realtime-authority-transport-and-backpressure.md#L79)） |
| 仓库早期证据目录里已经有一份填满 5 题的 `decisions-export.json` | 误判为用户已经完成前置拍板、可以直接开始编码 | 该文件是 Playwright 自动化验证脚本自动点选各闸门首项并填入硬编码测试串生成的夹具，无任何用户签字效力 | 回查 [USER_DECISIONS.md](../../../USER_DECISIONS.md#L377-L385) 的逐行溯源证据，严守 `G0–G8` 全 `PENDING` 边界 |
