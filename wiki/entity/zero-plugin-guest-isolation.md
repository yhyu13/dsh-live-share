---
type: entity
category: architecture
aliases:
  - 薄对话框客户端
  - Guest Thin Client
  - 零本地插件边界
  - Browser Dialog Surface
status: solid
created: 2026-12-25
updated: 2026-12-25
---

# 访客零插件薄客户端隔离 (Zero-Plugin Guest Isolation)

### 定义 (Definition)
指将远端访客设备（Guest）严格限定为仅负责展示授权会话投影与采集受控用户输入的无状态/薄状态纯对话界面，彻底禁止加载、执行或向宿主机回传 Guest 本地插件、自定义工具、MCP 配置与模型密钥的客户端边界架构（`INV-2`）。

### 核心机制与特征 (Mechanisms & Properties)
- **单向能力投影**：Guest 仅呈现允许范围内的会话切换栏、带 `[Host]`/`[Guest]`/`[Agent]` 来源徽章的消息流、输入框（按 `G6`/`G8` 可选多模态上传）与连接/权限状态栏，一切推理与工具执行留在 Host。
- **形态与隔离强度差异（映射 `G2`）**：由 Host 通过 `dsh-host-webserver` 提供极简浏览器对话页时，浏览器沙箱天然实现零安装与 100% 零本地插件污染；若复用 Guest 桌面版 DSH 客户端，则高度依赖尚未证实存在且可靠的“远端房间静默全部本地插件”隔离开关（`未核实`）。
- **与 AgentOS 无缝解耦**：即使 Host 同时运行 `dsh-agentos` 多智能体组织编排，Guest 仍仅见极简对话框，不反向耦合 AgentOS 内核也不带入本地扩展冲突。

### 边界与典型误区 (Boundaries & Common Fallacies)
- **典型混淆**：最致命的安全误区是把“Guest 零插件”等同于“Guest 零权限”。零插件只阻断了 Guest 本机插件污染，完全无法阻止 Guest 通过自然语言提示词诱使 Host Agent 执行宿主机高危工具。
- **适用边界**：薄客户端不保留独立可写会话库，不镜像 Host 源码文件树，也不充当 Host 审批弹窗的批准端（交互审批必须保持 Owner 独占）。

### 关联实体 (Related Entities)
- 伴生核心威胁: [[entity/confused-deputy-agent-escalation]]
- 权威定序上游: [[entity/host-authoritative-sequencer]]
- 浏览器安全限制: [[entity/concrete-interface-and-secure-context]]
