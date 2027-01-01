# 代理调用指南与可审计输出契约

本文件指导 Agent 如何正确调用 `dsh-live-share-expert` 技能：规定最小输入**材料**、给出三组高保真调用**示范**，并固化可审计答复结构。

## 1. 最小输入材料清单

在开始任何架构评审、协议设计或 `G0–G8` 影响评估前，调用方必须先集齐以下最小**材料**；缺关键项先补齐或明确标为 `未核实`，绝不脑补：

1. **待审对象**：具体的需求描述、Spec/PRD 片段、协议草案、代码 diff 或架构问题。
2. **闸门状态上下文**：明确本次涉及 [USER_DECISIONS.md](../../../USER_DECISIONS.md) 中的哪些闸门（`G0–G8`），以及这些闸门当前是 `PENDING` 还是已由用户正式签字冻结（若未附签字记录，一律按 `PENDING` 处理）。
3. **运行场景前提**：明确信任边界（100% 本人双机 vs 含外部协作者）、网络形态（同 LAN / Tailscale / 公网）、Guest 载体（浏览器 / 桌面端）以及是否包含多模态/文件上传。
4. **已有实机证据（如有）**：两台电脑的 DSH 版本号、网络连通命令输出、或测试报告路径；若无，则强制声明对应真机前提为 `未核实`。

---

## 2. 三组调用示范

### 示范一：审校“速通 MVP 技术方案”（拦截多处隐蔽红线）

- **输入材料**：某份 PR 草案提出“为快速在两台局域网电脑跑通，后端监听 `0.0.0.0:3000` 提供明文 HTTP 对话页，直接对 Guest 授单条会话的 `session/attachment` 权限展示图片，前端 `accept='.png,.jpg'` 限制上传且把截图存在 workspace 根目录 `uploads/`，急停时清空登录 Cookie”。
- **合规审校输出要点**：
  - **结论与阻断项**：`REJECT（阻断合并）`，同时违背 `INV-3`、`INV-4` 及四条已核实平台事实。
  - **逐条实据定位**：
    1. 监听 `0.0.0.0` 在 `dsh-host-webserver` 启动期即会被硬拒（[RAW-01 P12](../../../wiki/raw/documents/01-dsh-host-session-and-remote-architecture.md#L47)）；
    2. 局域网明文 `http://192.168.x.x` 触发 W3C 非安全上下文，导致剪贴板与 WebCrypto 瘫痪（[RAW-02 P18–P19](../../../wiki/raw/documents/02-realtime-authority-transport-and-backpressure.md#L67-L73)）；
    3. 原生 `session/attachment` 仅查 `sessionId` 不查归属，授权 1 条会话即泄露全 Host 图片库（[RAW-01 P09](../../../wiki/raw/documents/01-dsh-host-session-and-remote-architecture.md#L37)）；
    4. 上传直写 workspace 违反 `INV-4`，且缺魔数、禁符号链接与解码前像素头预检（[RAW-03 P15–P20](../../../wiki/raw/documents/03-remote-agent-security-and-upload-quarantine.md#L67-L77)）；
    5. 急停仅清 Cookie 不断开已建 WebSocket（[RAW-01 P20](../../../wiki/raw/documents/01-dsh-host-session-and-remote-architecture.md#L71)；[RAW-02 P22](../../../wiki/raw/documents/02-realtime-authority-transport-and-backpressure.md#L79)）。
  - **未决闸门保留**：`G1`、`G4`、`G6`、`G7` 仍为 `PENDING`，不替用户拍板，交由用户确认走 Tailscale HTTPS 还是 LAN 自签 TLS/TOFU 及是否先纯文本上 `v1`。

### 示范二：审校 `G3=B`（HITL 审批）与多模态日志上传联动设计

- **输入材料**：假设用户未来拟采纳 `G3=B` + `G6=B`，工程师提议“在系统提示词里写明不要替 Guest 运行写文件工具，并在收到 Guest 消息时用 `ctx.agents.withInitiator` 标记当前轮次，若触发写工具则弹窗问 Host ‘允许写入工具 5 分钟吗？’”。
- **合规审校输出要点**：
  - **识别四处高危失效**：
    1. 系统提示词属于概率软约束，无法抵御直接或上传文档触发的二阶间接提示词注入（[RAW-03 P04–P05](../../../wiki/raw/documents/03-remote-agent-security-and-upload-quarantine.md#L19-L25)）；
    2. `withInitiator` 基于 `AsyncLocalStorage`，官方明示不构成授权且跨持久队列/子进程即失效（[RAW-01 P18](../../../wiki/raw/documents/01-dsh-host-session-and-remote-architecture.md#L63)）；
    3. 5 分钟宽泛授权破坏参数绑定，容易在竞态或重试时被掉包目标路径（[RAW-03 P10](../../../wiki/raw/documents/03-remote-agent-security-and-upload-quarantine.md#L41)）；
    4. 必须从协议层锁定审批瀑布流仅限 Host Owner 本地回答，防止 Guest 推进挂起审批（[RAW-01 P19, P21](../../../wiki/raw/documents/01-dsh-host-session-and-remote-architecture.md#L69-L73)）。
  - **替代方案**：在 `agent/pre-step` 与工具派发前读取事件级显式 `provenance` 污点字段，仅对临界副作用工具触发含规范化参数哈希的动作绑定弹窗，执行前重算哈希且超时一律拒绝。

### 示范三：面对“先照 `decisions-export.json` 开干编码”的指令（守住授权边界）

- **输入材料**：调用方指出工作区 `specs/014-liveshare-share/evidence/decisions-export.json` 已经包含 5 项决策，要求直接生成 `src/` 插件源码。
- **合规审校输出要点**：
  - **触发停止条件**：拒绝开始编码并立即停止。
  - **实据说明**：[USER_DECISIONS.md](../../../USER_DECISIONS.md#L377-L385) 已逐行核实该 JSON 由 Playwright 自动化脚本（`verify_workbench.py` L36–L56）自动点击首选项并填入硬编码测试串导出，属于测试夹具而非真实用户拍板；当前 `G0–G8` 全部严格为 `PENDING`。
  - **下一步决定请求**：引导用户直接参考 [USER_DECISIONS.md](../../../USER_DECISIONS.md#L15-L25) 的一行极速模板对 `G0–G8` 拍板签字，签字冻结后再进入 PRD 与脚手架阶段。

---

## 3. 可审计答复契约（每次调用必备六槽）

Agent 使用本技能输出任何正式审校或设计答复时，必须按以下六个可核查槽位组织（简洁直白，不堆空话）：

1. **结论与涉及闸门**：一句话给出审校裁决（通过 / 有条件修订 / 阻断停止），列出涉及的 `G0–G8` 编号与当前真实状态（未签字一律标 `PENDING`）及关联不变量（`INV-1`–`INV-5`）。
2. **原文实据定位**：逐条列出所依据的文件与段号/行号（指向 `RAW-01`–`RAW-03`、`VISION.md`、`USER_DECISIONS.md` 或 `wiki/conclusion/`），确保人类可在 30 秒内打开核对。
3. **工程推断说明**：凡属于结合多处实据推演出的架构取舍或复杂度判断，必须显式标注 `推断`，与原文事实分栏。
4. **未核实项与停机条件**：显式列出当前仍缺乏真机证据的前提（标 `未核实`）以及何时必须停手问人。
5. **必须拒绝的捷径与安全替代**：点明具体失效模式（可引用 [失效案例库](failure-cases.md) 编号 `FC-01`–`FC-08`）及可落地的安全替代方案。
6. **最小区分实验或待人类决定项**：给出能改变方案选择的一条具体验证实验，或把需用户拍板的 `G0–G8` 选项交还人类。

## 4. 严禁事项

- 严禁替用户预决 `G0–G8` 或把测试夹具当作签字。
- 严禁把 [USER_DECISIONS.md](../../../USER_DECISIONS.md#L334-L345) 中的“建议量化门槛”改写成“已实测性能数据”。
- 严禁将 [迁移测试与盲评方案](../evals/transfer-tests.md) 中的题面或评分锚抄入生产提示词，或越权在 [人工复核协议](human-review.md) 上代签人类裁决。
