---
type: entity
category: problem
aliases:
  - LAN Secure Context 缺失
  - Non-Wildcard Bind
  - HTTP LAN 降级
  - Concrete Interface Binding
status: solid
created: 2026-12-25
updated: 2026-12-25
---

# 具体网卡绑定与浏览器安全上下文断裂 (Concrete Interface Binding & Browser Secure Context Split)

### 定义 (Definition)
指在两台真实电脑跨机直连场景中，DSH 宿主服务器强制拒绝 `0.0.0.0`/`::` 通配绑定与 W3C 浏览器安全上下文（Secure Contexts）仅豁免 `localhost`/`127.0.0.1` 而将局域网明文 `http://192.168.x.x` 判为非安全源的双重约束叠加所导致的部署与功能断裂问题。

### 核心机制与特征 (Mechanisms & Properties)
- **DSH 具体网卡硬约束**：`dsh-host-webserver` 启动期即拒绝通配地址（含 IPv4 映射形态），强制绑定单一具体网卡 IP 字面量；且启用 `tls` 时若 PEM 证书损坏直接 fail-closed，不自动签发证书也不回退 HTTP。
- **非回环 HTTP 能力瘫痪**：根据 W3C Secure Contexts 与 MDN 规范，`http://192.168.x.x` 下 `window.isSecureContext === false`，直接导致 `window.crypto.subtle`（Web Crypto）与 `navigator.clipboard`（现代剪贴板 API）变为 `undefined`，并禁用 `Secure` Cookie 与 `wss://`。
- **真机网络隐藏摩擦**：除安全上下文断裂外，纯 LAN 直连还会遭遇多网卡歧义（Wi-Fi / WSL / Docker / VPN）、路由器 AP 隔离、Windows 公用网络入站防火墙拦截以及 DHCP IP 漂移。

### 边界与典型误区 (Boundaries & Common Fallacies)
- **典型混淆**：单机双窗口用 `http://127.0.0.1` 或 `http://localhost` 测通绝不代表两台真实电脑局域网可用；回环豁免会完美掩盖安全上下文断裂与网卡防火墙问题。
- **适用边界**：使用 Tailscale MagicDNS 搭配 `tailscale cert` 可信 HTTPS 证书，或使用绑定 LAN IP SAN 的自签 TLS 证书配 TOFU 指纹核对，可完整恢复安全上下文（涉及 `G1` 与 `G7` 的运维与体验权衡）。

### 关联实体 (Related Entities)
- 配对与加密协同: [[entity/ephemeral-pairing-and-revocation]]
- 浏览器形态关联: [[entity/zero-plugin-guest-isolation]]
- 流式载体制约: [[entity/stream-backpressure-and-slow-consumer]]
