---
type: conclusion
claim: "访客零插件不等于零权限，纯文本仍可触发宿主困惑代理人越权"
status: solid
confidence: fact
evidence_sources:
  - "[[raw/documents/03-remote-agent-security-and-upload-quarantine.md#L13-L33]]"
  - "[[raw/documents/01-dsh-host-session-and-remote-architecture.md#L59-L63]]"
related_entities:
  - "[[entity/zero-plugin-guest-isolation]]"
  - "[[entity/confused-deputy-agent-escalation]]"
  - "[[entity/provenance-taint-and-capability-gate]]"
  - "[[entity/action-bound-hitl-approval]]"
falsification_condition: "当 Host Agent 在共享会话中彻底卸载一切本地读写、Shell、网络与 MCP 工具，沦为无任何宿主机执行能力的纯对话问答模型时，该越权链条失效"
strongest_dissent: "如果该插件 100% 仅在本人名下两台可信电脑间经加密通道自用，Host 与 Guest 本质上是同一安全主体，此时强制逐次工具审批反而损害双机无缝遥控体验"
updated: 2026-12-25
---

# 访客零插件不等于零权限，纯文本仍可触发宿主困惑代理人越权

### 核心主张声明 (Claim Statement)
禁止 Guest 携带本地插件（`INV-2`）仅解决客户端污染，绝不构成宿主机权限隔离；只要 Guest 的纯文本或上传文档进入 Host Agent 推理循环，就必须由模型外部的来源污点闸门与动作绑定审批阻断困惑代理人越权。

### 论证链条 (Chain of Reasoning)
1. **经验现象 (Observation)**：Norm Hardy（1988）的困惑代理人理论、OWASP LLM01/LLM06 以及 DeepMind CaMeL（arXiv:2503.18813）共同证明，当持有环境权威的执行代理消费不可信外部输入且未分离数据与指令时，外部输入即可借代理身份执行越权动作；且本地 `dsh-agent` 明确警示 `AsyncLocalStorage` 发起者作用域不构成授权且跨进程失效（见 [[raw/documents/03-remote-agent-security-and-upload-quarantine.md#L13-L33]] 与 [[raw/documents/01-dsh-host-session-and-remote-architecture.md#L59-L63]]）。
2. **机制演绎 (Deduction)**：[[entity/zero-plugin-guest-isolation]] 并未剥夺 Host Agent 手中的本地文件写入、Shell 执行与凭据读取权限，Guest 直接提示或文档内嵌的二阶间接提示词注入都会诱发 [[entity/confused-deputy-agent-escalation]]；唯有通过 [[entity/provenance-taint-and-capability-gate]] 显式标记污点并在工具派发前结合 [[entity/action-bound-hitl-approval]] 校验，才能建立硬安全边界。
3. **备选解释排除 (Alternative Rejection)**：单纯在系统提示词中要求模型“不要替访客执行危险操作”属于概率性软约束，无法抵御提示词注入、长上下文稀释或后续轮次 Host 触发的二阶污染。

### 证伪条件与失效边界 (Falsification Boundary)
若共享模式硬编码禁用全部宿主机工具（纯模型文本聊天、无文件读取与命令执行能力），则 Host Agent 不再持有任何环境权威，困惑代理人越权条件不再成立。

### 铁人反方论据 (Steel-man Counter-Argument)
反方最强辩护指出：对于开发者“主力工作站 + 随身笔记本”的纯本人双机场景，Host 与 Guest 的操作者本就是同一人，不存在恶意协作者威胁模型，强制开启高频审批只会制造无意义阻断。但即便在自用场景下，一旦共享给他人或导入外部报错日志/截图，二阶间接提示词注入风险立即重现，因此默认安全档（`G3=B`）与显式可切换的“全权自用模式警示（`G3=A`）”必须明确区分。

### 采纳代价与代偿 (Cost & Trade-offs)
需在 `agent/pre-step` 与工具执行拦截点维护显式 `provenance` 污点传播逻辑，并承受在写文件/跑 Shell 临界操作时由 Host 持有者在屏确认的交互摩擦。
