---
type: entity
category: problem
aliases:
  - Confused Deputy
  - 自然语言间接提权
  - Host 工具越权执行
  - LLM 代理混淆
status: solid
created: 2026-12-25
updated: 2026-12-25
---

# 困惑代理人式智能体越权 (Confused Deputy Agent Escalation)

### 定义 (Definition)
指源自 Norm Hardy（1988）经典的权限错配缺陷在 AI 智能体上的结构性复现：持有宿主机环境权威（文件系统、Shell、凭据、MCP 工具）的 Host Agent 在消费来自低信任度 Guest 的自然语言或上传文档后，因无法在 token 流中区分数据与指令，被诱导代客执行超出访客授权范围的破坏性或泄密操作。

### 核心机制与特征 (Mechanisms & Properties)
- **环境权威放大**：Host DSH Agent 进程继承了宿主机开发者的本机操作系统用户权限与已装插件能力（对应 OWASP LLM01 Prompt Injection 与 LLM06 Excessive Agency）。
- **直接与二阶间接注入并存**：除 Guest 直接发送“清理缓存并重启”或“打印 `.env`”外，Guest 上传的第三方日志、PDF 或截图中的隐藏恶意指令还可能污染会话历史，在后续轮次由 Host 亲自发言时触发二阶劫持。
- **提示词防线不可靠**：单纯在系统提示词中声明“拒绝帮 Guest 跑危险命令”属于概率性软约束，无法抵御对抗改写或上下文稀释，必须由模型外部的确定性策略闸门拦截。

### 边界与典型误区 (Boundaries & Common Fallacies)
- **典型混淆**：不要认为“协作者是熟人就不会触发困惑代理人”——即便是善意同伴随口提出的操作，或其转发的外部报错日志中夹带的隐蔽指令，同样会在无闸门保护下导致删文件或泄密。
- **适用边界**：仅当两台设备 100% 为同一信任主体独占操控且传输信道防窃听防冒用时（如用户显式选择 `G3=A` 自用全权遥控），直接委托风险才转为个人防误触问题，但二阶外部文档注入风险依然存在。

### 关联实体 (Related Entities)
- 常见误解来源: [[entity/zero-plugin-guest-isolation]]
- 架构级防御: [[entity/provenance-taint-and-capability-gate]]
- 人工闸门防线: [[entity/action-bound-hitl-approval]]
- 间接注入入口: [[entity/quarantine-upload-inbox]]
