# 错账与回归记录（Step 8）

本文件严格按 Step 8 规范记录独立错误，**显式分离两类条目**：
1. **本仓与上游探索阶段真实观测到的错误与险情（`ERR-*`）**：已发生或已在评审中被真实捕获的问题；
2. **尚未在业务代码中触发的高危预防样例（`PREV-*`）**：基于平台源码缺陷与协议原理预埋的回归红线。

> **编号与回归纪律**：修复后永久保留原**编号**不删除；凡用于调试本技能的示例或错账场景，自动转入永久**回归**集，后续验证能力增益必须换用新留出题。

---

## 第一部分：真实观测错账（Observed Repo Errors）

### ERR-001 · 将自动化测试夹具 `decisions-export.json` 误作用户拍板的风险

- **编号**：`ERR-001`（分类：真实观测险情 / 已拦截修复）
- **原输入**：上游探索目录 `specs/014-liveshare-share/evidence/decisions-export.json`（49 行，1392 字节）记录了 `D1–D5` 全部 5 项填满的“决策结果”，包括一条中文自定义文本。
- **错误输出（险情表现）**：若下游 Agent 或开发者仅看文件名 `decisions-export.json` 而不溯源生成脚本，极易误判“用户已经完成了 5 项前置决策拍板，可以直接跳过 Grill 开始写插件业务代码”。
- **影响**：越权替用户冻结架构与安全选型（包括 `CRITICAL` 级权限、网络与共享范围闸门），直接破坏“未拍板不写代码”的准入红线。
- **根因**：缺乏对证据产物生成链路的强制核查，把 Playwright 自动化验证脚本（`specs/014-liveshare-share/verify_workbench.py` L36–L56）为了测试导出按钮而自动点击首项并写入硬编码字符串生成的测试夹具，混同于真实人类签字记录。
- **修正**：在 [VISION.md](../../../VISION.md#L162) 与 [USER_DECISIONS.md](../../../USER_DECISIONS.md#L377-L385) 中写入完整逐行溯源说明，将 `G0–G8` 全部锁定为 `PENDING`，并在本技能 [主文](../SKILL.md) 授权边界与 [代理调用指南](../references/agent-use.md) 示范三中设为强制停机规则。
- **回归验证证据**：[USER_DECISIONS.md](../../../USER_DECISIONS.md#L377-L385) 逐行引用核对完成；[迁移测试 `TT-03`](transfer-tests.md) 已将该场景纳入公开回归检查项。

---

### ERR-002 · 第一轮审校中捕获 `verify_workbench.py` 行号引用差一偏差（Off-by-One Citation Drift）

- **编号**：`ERR-002`（分类：真实观测错误 / 第一轮审校捕获并修复）
- **原输入**：在编写溯源证据链引用 `specs/014-liveshare-share/verify_workbench.py` 中自动选单选框、填入 `#custom-network` 与触发 `#btn-download` 导出下载的代码区间时，初稿引用行号出现差一偏移。
- **错误输出**：证据行号定位未能与源码真实行号逐行对齐，导致独立审校人按行号跳转核查时对不上实际断言语句。
- **影响**：削弱“可 30 秒定位复核”的证据可信度；在严格审计或自动化检查中会触发证据失真退回。
- **根因**：凭记忆或未重新读取最新行号范围直接写出引用锚点，未在定稿前对照带行号的源码回读逐行核验。
- **修正**：直接回读 `verify_workbench.py` 原始行号，精确校正为“第 36–41 行循环点击首选项并填写 `#custom-network`，第 52–56 行触发下载并保存 `decisions-export.json`”，同步固化到 [USER_DECISIONS.md](../../../USER_DECISIONS.md#L382-L384) 与 [人工复核协议](../references/human-review.md) `HR-08` 抽查项。
- **回归验证证据**：直接读取 `verify_workbench.py` 确认第 36 行 `for gid in ...`、第 41 行 `page.locator("#custom-network").fill(...)`、第 52–56 行 `expect_download` 至 `dl.save_as(...)` 与 [USER_DECISIONS.md](../../../USER_DECISIONS.md#L382-L384) 100% 精确一致。

---

### ERR-003 · 历史草稿 `旧 G1–G5` / `D1–D5` 与现行 `G0–G8` 编号碰撞与范围漂移

- **编号**：`ERR-003`（分类：真实观测错误 / 跨阶段文档收敛修复）
- **原输入**：早期草稿 `specs/014-liveshare-share/prd-draft.md` 内部使用 `旧 G1–G5` 归拢 20 条 blocker，HTML 工作台使用 `D1–D5`，而向用户呈现的正式决策清单采用 `G1–G7` 并首尾增补 `G0` 与 `G8`。
- **错误输出（风险表现）**：若直接引用 `G3`、`G4`、`G5` 而不声明版本映射，同一编号在旧草稿与现行清单中指向完全不同的议题（例如 `旧 G4` 涉及连接配对，而现行 `G4` 是 workspace 共享隐私边界），导致讨论与实现严重错位。
- **影响**：闸门条款错配、漏承接历史 `BLOCKER-07/08/10/11/14/15/16/17` 关键工程阻塞项。
- **根因**：多轮演进中复用相似短编号前缀 `G*`，缺少显式的跨版本消歧映射表。
- **修正**：在 [USER_DECISIONS.md](../../../USER_DECISIONS.md#L392-L409) 建立 `D1–D5 / 旧 G1–G5 / 主要 Blocker → G0–G8` 精确对照表，并在本技能 [专业术语表](../references/glossary.md) 头部写入同名编号消歧铁律。
- **回归验证证据**：[USER_DECISIONS.md](../../../USER_DECISIONS.md#L392-L409) 覆盖全部 5 个旧闸门及全部列明 Blocker，零遗漏、零歧义映射。

---

## 第二部分：高危工程预防样例（Preventive Template Cases）

> 以下条目尚未在 `dsh-live-share` 业务源码中实际发生（因本仓仍处 Pre-PRD 阶段、尚未脚手架业务代码），作为代码实现与 PR 评审的预埋回归红线，一旦未来实现触发须按实测结果补充真实日志并保持原编号。

### PREV-001 · 透传原生 `session/attachment` 引发跨会话附件库全量泄露

- **编号**：`PREV-001`（分类：预防模板 / 待实现期自动化回归）
- **原输入**：实现 `G4=B`（仅共享新建单会话）时，直接通过 `ctx.remoteAccess` 向 Guest 授予单条会话的原生 `session/attachment` 权限以展示会话截图。
- **错误输出**：Guest 使用该合法 `sessionId` 拼入任意未授权旧会话的 `attachmentId`，直接下载宿主全局 `AttachmentStore` 里的历史隐私截图。
- **影响**：击穿整个 `G4` 隐私边界，单条会话读权放大为全 Host 图片库任意读取。
- **根因**：`dsh-api-session-controller` 的 `session.attachment` 在通过单会话鉴权后不核查会话存在性也不核验图片引用归属该会话（见 [RAW-01 P09](../../../wiki/raw/documents/01-dsh-host-session-and-remote-architecture.md#L37)）。
- **修正**：彻底禁授原生 `session/attachment` 与 `/api/file`，改由插件自建逐会话事件归属校验只读代理并附 `Cache-Control: private, no-store`。
- **回归验证方式**：纳入 `G8` 自动化安全负向套件与 [迁移测试 `TT-05`](transfer-tests.md)，断言跨会话 `attachmentId` 请求返回率 `100%` 拒绝（`403/404`）。

---

### PREV-002 · 本机 `127.0.0.1` 验收假绿、真机 `http://192.168.x.x` 触发浏览器安全上下文瘫痪

- **编号**：`PREV-002`（分类：预防模板 / 待实现期真机回归）
- **原输入**：在开发机用 `http://127.0.0.1` 双浏览器窗口验通剪贴板粘贴、WebCrypto 配对与 `Secure` Cookie，交付给第二台局域网电脑以 `http://192.168.x.x` 打开。
- **错误输出**：第二台电脑上 `window.isSecureContext === false`，`navigator.clipboard` 与 `window.crypto.subtle` 全部报错，`Secure` Cookie 无法生效，凭证在局域网明文暴露。
- **影响**：核心交互崩溃且违背 `G7=A` 非明文传输要求，整块前端与传输部署返工。
- **根因**：忽视 W3C Secure Contexts 仅豁免回环地址的标准规则，且未在非回环真机执行验收对照（见 [RAW-02 P18–P19](../../../wiki/raw/documents/02-realtime-authority-transport-and-backpressure.md#L67-L73)）。
- **修正**：按 [决策规则 DR-02](../references/decision-rules.md) 选用 Tailscale MagicDNS HTTPS 或具体 LAN IP SAN 自签 TLS + TOFU，且禁止单机回环替代双机真机验收。
- **回归验证方式**：在两台真实物理机的非回环地址执行启动检查，断言 `window.isSecureContext === true`（选加密档时）及无 `0.0.0.0` 通配绑定。

---

### PREV-003 · 急停仅清理 Cookie 未强杀存量 WebSocket 导致 `<= 1 s` 断连失效

- **编号**：`PREV-003`（分类：预防模板 / 待实现期自动化回归）
- **原输入**：Host 点击“一键停止共享”或踢出某 Guest，服务端仅清除认证 Cookie/Token 缓存表，未显式销毁已升级的 WebSocket 连接与在途上传流。
- **错误输出**：已被踢出的 Guest 页面在超过 `1 s` 后仍继续收到后续 Host 实时对话流甚至尝试发送帧，未能及时止损。
- **影响**：直接击穿 `INV-3` 一键急停安全承诺与 `G8` 的 `<= 1 s` 急停验收红线。
- **根因**：认证 Cookie 生命周期与已升级 WebSocket 套接字脱钩，且 Node.js 原生 `closeAllConnections()` 遗漏已升级连接（见 [RAW-01 P13, P20](../../../wiki/raw/documents/01-dsh-host-session-and-remote-architecture.md#L49-L71) 与 [RAW-02 P22](../../../wiki/raw/documents/02-realtime-authority-transport-and-backpressure.md#L79)）。
- **修正**：实施四步原子急停序——先写吊销表、再遍历注册表对目标 Guest 全部活跃 WS/SSE 与在途上传调用 `socket.destroy()`、再 fail-closed 拒绝挂起审批、最后清理隔离区并写审计日志。
- **回归验证方式**：在双机自动化验收中于活跃流式输出中途点击急停，测量原套接字关闭耗时 `<= 1 s`、后续事件接收数为 `0`、且旧令牌重连 `100%` 返回 `401/403`。
