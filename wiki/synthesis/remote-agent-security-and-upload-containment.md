---
type: synthesis
topic: "远端智能体权限边界、审批防伪与上传隔离纵深防御"
entities:
  - "[[entity/zero-plugin-guest-isolation]]"
  - "[[entity/confused-deputy-agent-escalation]]"
  - "[[entity/provenance-taint-and-capability-gate]]"
  - "[[entity/action-bound-hitl-approval]]"
  - "[[entity/quarantine-upload-inbox]]"
status: solid
updated: 2026-12-25
---

# 远端智能体权限边界、审批防伪与上传隔离纵深防御

### 核心张力与权衡 (Core Tension & Trade-offs)
当外部设备通过极简对话框接入一台手握本地文件系统与 Shell 执行权的 Host Agent 时，系统面对安全领域最难调和的三重张力：
- **协作顺滑度 vs 困惑代理人爆破半径**：让 Guest 像本人一样流畅驱动 Agent 改代码、跑测试效率最高，但会彻底暴露 [[entity/confused-deputy-agent-escalation]]（映射 `G3`）；
- **人工审批安全性 vs 宿主认知疲劳**：对每次工具调用无差别弹窗确认会导致严重的审批疲劳与盲点橡皮图章，唯有分层自治结合 [[entity/action-bound-hitl-approval]] 才能兼顾效率与防篡改；
- **多模态文件实用性 vs 宿主机磁盘/解析器/注入三重威胁**：支持发截图与文档极大提升协作价值，却同时引入路径逃逸、SVG XSS、像素洪水 OOM 与二阶间接提示词注入，必须由 [[entity/quarantine-upload-inbox]] 与污点策略联合兜底（映射 `G6`）。

### 交互动力学分析 (Interaction Dynamics)
[[entity/zero-plugin-guest-isolation]] 只封死了 Guest 本地插件向 Host 的反向污染，但只要 Guest 文本或通过 [[entity/quarantine-upload-inbox]] 消毒后进入上下文的图片/文档被送进 Host 模型循环，就立即构成了 [[entity/confused-deputy-agent-escalation]] 的触发链条——不仅包括直接指令诱导，还包括沉淀进对话历史并在后续 Host 发言轮次发作的二阶间接提示词注入。为阻断这一链条，系统必须在模型之外以 [[entity/provenance-taint-and-capability-gate]] 为每条外部输入打上不可伪造的 `provenance` 来源标签并显式跨轮次、跨子智能体传播污点；当受污上下文试图调用写文件、跑 Shell 或外部网络工具时，策略闸门强制把执行权升级至 [[entity/action-bound-hitl-approval]]，要求 Owner 在 Host 本地核验差分影响并签发绑定精确参数哈希的一次性放行凭证，同时从协议层彻底禁止 Guest 回答审批瀑布流。

### 模式矩阵 / 方案对比 (Matrix & Comparative Analysis)
| 维度 | 全权遥控 (对应 `G3=A`) | 分级污点 + 动作绑定审批 ([[entity/action-bound-hitl-approval]]) | 只读沙箱 / Fork 子会话 (对应 `G3=C`) |
| --- | --- | --- | --- |
| 适用前提 | 100% 本人独占双机 + 加密配对 | 通用默认安全档，兼顾本人防误触与他人协作 | 高敏仓库只读讨论或严防主会话污染 |
| 抗直接/间接注入能力 | 极弱：恶意文档可直接触发写盘与 Shell | 强：高危写入被参数哈希锁定并须 Owner 本地确认 | 极强：彻底无写盘/Shell 工具或仅改子分支 |
| 与上传隔离区协同 | 上传文件内嵌指令风险极高 | [[entity/quarantine-upload-inbox]] 挡住文件层攻击，污点闸门挡住语义提权 | 上传仅作只读上下文分析，无宿主机副作用 |
| 宿主交互摩擦 | 零弹窗打断 | 仅在写盘/Shell 等临界操作时弹窗确认 | 零弹窗，但无法由 Guest 协作落地代码修改 |

### 衍生原子推论 (Derived Conclusions)
- 见推论: [[conclusion/zero-plugin-guest-still-triggers-confused-deputy]]
- 见推论: [[conclusion/upload-quarantine-must-verify-bytes-and-isolate-dir]]
