---
type: entity
category: pattern
aliases:
  - HITL 动作绑定
  - 审批疲劳防御
  - Approval Fatigue Mitigation
  - Tool Payload Binding
status: solid
created: 2026-12-25
updated: 2026-12-25
---

# 参数绑定式人工审批 (Action-Bound Human-in-the-Loop Approval)

### 定义 (Definition)
指在远端输入触发 Host 侧高危工具调用前，将宿主机所有者的明确批准凭证与待执行工具的规范化参数哈希强绑定、仅限 Owner 本地独占决策并在超时或参数发生任何漂移时一律失效关闭的人工在环控制模式。

### 核心机制与特征 (Mechanisms & Properties)
- **规范化载荷哈希绑定（Action Binding）**：审批签发的一次性凭证精确绑定 `{ sessionId, turnId, stepId, toolName, canonicalArgs, targetPaths, provenance, nonce, expiresAt }`，执行前二次复算哈希，彻底阻止审批通过后被竞态篡改路径或重放用于其他命令。
- **抗审批疲劳分层呈现**：配合只读免扰分层自治策略，减少低危弹窗噪声；弹窗直出人类可读的影响范围、精确文件 Diff 或完整 Shell 命令及醒目的 `[Guest 触发]` 标识，防止宿主沦为盲点确认的橡皮图章。
- **Owner 独占瀑布流与超时拒收**：严格遵循 `dsh-api-remote-access` 的交互瀑布流 Owner 独占红线，绝不向 Guest 开放审批回复接口，防止 Guest 自批或把只读审批视图推进 `continued` 状态；等待超时、断链或急停一律归一化为拒绝。

### 边界与典型误区 (Boundaries & Common Fallacies)
- **典型混淆**：不要把“点击一次‘本次会话信任该工具’”当作等价于动作绑定审批；宽泛的按工具名放行一旦生效，后续间接提示词注入即可借同一个 `shell` 或 `write_file` 工具执行完全不同的破坏操作。
- **适用边界**：审批防线依赖 Host 持有者在屏审阅；在无人值守双机场景（如仅本人异地远程遥控自己电脑）下，纯逐次弹窗会阻塞流程，此时须由用户在 `G3` 显式权衡全权遥控与受控只读之间的取舍。

### 关联实体 (Related Entities)
- 触发上游闸门: [[entity/provenance-taint-and-capability-gate]]
- 防御核心风险: [[entity/confused-deputy-agent-escalation]]
- 急停拒绝联动: [[entity/ephemeral-pairing-and-revocation]]
