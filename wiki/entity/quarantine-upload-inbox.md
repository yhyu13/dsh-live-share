---
type: entity
category: architecture
aliases:
  - 隔离收件箱
  - .dsh-live-inbox
  - 多模态文件消毒区
  - Upload Quarantine Boundary
status: solid
created: 2026-12-25
updated: 2026-12-25
---

# 物理隔离上传收件箱 (Quarantine Upload Inbox)

### 定义 (Definition)
指 Host 专门为远端 Guest 多模态图片与文件输入划定的物理隔离暂存与消毒边界（如按会话切分的 `.dsh-live-inbox/<sessionId>/` 或工作区外受控隔离目录），强制保证 Guest 上传字节流与 Host workspace 源代码目录零混写、全链路校验并受配额与生命周期管控（`INV-4`）。

### 核心机制与特征 (Mechanisms & Properties)
- **路径与命名彻底去信任**：服务端使用随机 UUID 搭配内容核验后的安全后缀生成磁盘文件名，拒绝路径穿越（`../`）、控制字符、盘符与 Windows 保留设备名（`CON`/`NUL`/`AUX` 等）及尾点截断，结合 `lstat`/`realpath` 封杀符号链接与目录联接（Junction），并剥离可执行权限位。
- **内容魔数、主动脚本与像素炸弹预检**：按 OWASP File Upload Cheat Sheet 校验真实二进制魔数（PNG/JPEG/PDF/严格 UTF-8）而非信任扩展名与 `Content-Type`；禁止同源内联渲染 SVG/HTML 防 Stored XSS，禁止递归解压防 Zip Bomb，且在解码前解析图片头校验宽高与总像素上限，弥补 `dsh-api-session-controller` 不校验像素总数的 OOM 盲区。
- **原子提交、配额限流与清理闭环**：先写临时 `.part` 并校验总字节与 SHA-256 后原子重命名，执行单文件（默认 ≤ 20 MB）与单会话累计配额、并发上传上限；消费边界（仅进模型上下文 vs 允许工具只读白名单）及断链清理策略按 `G6` 拍板严格执行，审计日志仅记元数据不记文件内容。

### 边界与典型误区 (Boundaries & Common Fallacies)
- **典型混淆**：切勿把“检查前端 `accept='image/*'` 和扩展名白名单”当成上传安全；任何客户端校验均可绕过，且合法 PNG/Markdown 仍可能携带像素炸弹或间接提示词注入。
- **适用边界**：物理隔离收件箱解决文件系统破坏与解析器 DoS，但不能单独消除文件内容里的语义提示词注入，必须与 [[entity/provenance-taint-and-capability-gate]] 及 [[entity/action-bound-hitl-approval]] 串联形成纵深防御。

### 关联实体 (Related Entities)
- 语义注入下游防线: [[entity/provenance-taint-and-capability-gate]]
- 读侧越权对偶风险: [[entity/cross-session-attachment-blast-radius]]
- 代理越权威胁: [[entity/confused-deputy-agent-escalation]]
