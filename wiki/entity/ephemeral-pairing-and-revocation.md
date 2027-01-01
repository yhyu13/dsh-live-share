---
type: entity
category: pattern
aliases:
  - 一次性配对码
  - SPAKE2 局域网配对
  - TOFU 信任锚
  - Kill-Switch 急停吊销
status: solid
created: 2026-12-25
updated: 2026-12-25
---

# 短生命周期配对与即时吊销 (Ephemeral Pairing & Immediate Revocation)

### 定义 (Definition)
指无中心云账号体系下，通过高熵一次性票据或抗离线字典攻击的口令认证密钥交换（PAKE）建立每设备独立短生命周期访问令牌，并在 Host 触发急停或踢出时先落盘吊销再原子销毁所有活跃连接的零信任本地接入模式。

### 核心机制与特征 (Mechanisms & Properties)
- **安全引导凭证**：短人工配对码可通过 RFC 9382（SPAKE2）阻止被动窃听者离线穷举；扫码或链接配对则将 ≥ 256-bit 一次性票据放进 URL Fragment（`#` 而非 `?` 查询串），由前端立即抹除地址栏并经同源 POST 兑换为 `HttpOnly`、`SameSite=Strict` 会话令牌，Host 仅持久化令牌单向摘要。
- **TOFU 信任锚定**：在无公网 PKI 的局域网环境中，首次配对核验宿主公钥/证书短指纹后建立 Trust On First Use（TOFU）锚点，后续连接若指纹突变则立即告警阻断中间人攻击。
- **先吊销后强杀的急停序**：鉴于 `dsh-client-remote-connection` 明确记录“Cookie 过期不会中断已建立 WebSocket”的隐患，Kill-Switch 必须先原子写入吊销表/递增共享纪元，再强杀全部匹配 WebSocket/SSE 套接字与在途上传流，并立即拒绝该 Guest 触发的挂起审批。

### 边界与典型误区 (Boundaries & Common Fallacies)
- **典型混淆**：切勿将静态长效 Token 放入 `?token=...` URL 参数（会泄露至代理日志、浏览器历史与 `Referer`），也切勿误以为仅删除浏览器 Cookie 或令令牌过期就能立刻踢出已连接的 WebSocket 会话。
- **适用边界**：高强度配对与加密传输依赖 TLS 或 WireGuard/Tailscale 加密信道支撑（见 `G1`/`G7`）；在未加密局域网免密档位下，防窃听与防冒用保障随之降级。

### 关联实体 (Related Entities)
- 传输安全前置: [[entity/concrete-interface-and-secure-context]]
- 慢连接与回收联动: [[entity/stream-backpressure-and-slow-consumer]]
- 权限边界配套: [[entity/provenance-taint-and-capability-gate]]
