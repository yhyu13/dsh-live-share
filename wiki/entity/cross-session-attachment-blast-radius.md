---
type: entity
category: problem
aliases:
  - session/attachment 全库越权
  - 历史会话凭据外泄
  - Historical Secret Leakage
  - Cross-Session Read Amplification
status: solid
created: 2026-12-25
updated: 2026-12-25
---

# 跨会话附件存储爆破半径 (Cross-Session Attachment Blast Radius)

### 定义 (Definition)
指在 DSH 原生会话与媒体访问模型中，由于共享范围过宽（默认暴露历史会话）或直接透传 `session/attachment`、`/api/file` 等原生读接口，导致原本仅授权单条会话的 Guest 能够越权读取宿主历史对话密钥、全局附件仓库中其他会话图片乃至任意本地文件的权限放大缺陷。

### 核心机制与特征 (Mechanisms & Properties)
- **原生 `session/attachment` 全库读放大**：本地源码核实 `dsh-api-session-controller` 的 `session.attachment` 仅用 `sessionId` 通过 Gateway 资源检查，随后既不校验 Session 存在性也不验证图片引用归属该 Session，直接读取全局 `AttachmentStore`，使单个 Session 读权放大为全 Host 图片库读权。
- **`SessionMediaReferences` 无目录约束与磁盘缓存残留**：`/api/file?path=<abs>` 无目录 Containment 且对版本化响应下发 `max-age=31536000, immutable`，一旦被误放行给非 owner，将造成任意文件读取与 Guest 浏览器持久化缓存外泄。
- **历史会话明文凭据堆积**：长期使用的 workspace 历史会话普遍残留 API Key、`.env` 片段、本机路径与线上报错日志，直接全量自动共享（`G4=A`）会在连接瞬间完成不可逆外泄；且正则/熵值密钥扫描器存在固有漏报率，无法替代默认白名单隔离。

### 边界与典型误区 (Boundaries & Common Fallacies)
- **典型混淆**：不要以为在 `session/list` 里隐藏了旧会话，Guest 就拿不到旧会话的附件或元数据——只要原生 `session/attachment` 权限未收回或未在代理层校验附件事件归属，Guest 仍可跨会话拉取全局附件库。
- **适用边界**：消除该爆破半径的确定性手段是在 `dsh-live-share` 内自建受控附件只读代理（核验白名单会话 + 事件内引用存在性 + `no-store` 响应头），并配合 `G4` 的显式共享范围治理与 `$events` 路径元数据裁剪。

### 关联实体 (Related Entities)
- 日志底层结构: [[entity/append-only-event-sourced-session]]
- 上传隔离对偶面: [[entity/quarantine-upload-inbox]]
- 身份与范围守门: [[entity/ephemeral-pairing-and-revocation]]
