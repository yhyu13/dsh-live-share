---
type: conclusion
claim: "局域网明文 HTTP 阻断浏览器安全上下文并迫使配对降级"
status: solid
confidence: fact
evidence_sources:
  - "[[raw/documents/02-realtime-authority-transport-and-backpressure.md#L67-L79]]"
  - "[[raw/documents/01-dsh-host-session-and-remote-architecture.md#L47-L49]]"
related_entities:
  - "[[entity/concrete-interface-and-secure-context]]"
  - "[[entity/ephemeral-pairing-and-revocation]]"
  - "[[entity/zero-plugin-guest-isolation]]"
falsification_condition: "当 Guest 放弃标准浏览器形态改用不受 W3C Secure Contexts 限制的原生桌面客户端，或浏览器标准将私有局域网 IP 纳入潜在可信源时，该结论失效"
strongest_dissent: "家庭可信内网下明文 HTTP 虽缺失部分浏览器 API，但免除了自签证书浏览器红屏警告或强制安装 Tailscale 的门槛，可通过降级粘贴事件与禁用 WebCrypto 维持基本纯文本可用"
updated: 2026-12-25
---

# 局域网明文 HTTP 阻断浏览器安全上下文并迫使配对降级

### 核心主张声明 (Claim Statement)
采用浏览器极简对话框进行跨机局域网直连时，明文 `http://192.168.x.x` 会触发 W3C 非安全上下文拦截，瘫痪 Web Crypto、`navigator.clipboard`、`Secure` Cookie 与 `wss://`，必须通过 Tailscale HTTPS 证书或带 TOFU 核验的 LAN TLS 解决，或在低安全模式下显式降级。

### 论证链条 (Chain of Reasoning)
1. **经验现象 (Observation)**：W3C Secure Contexts 与 MDN 规范仅将 `localhost`/`127.0.0.1` 列为明文豁免的潜在可信源，而把 `http://192.168.x.x` 判为 `isSecureContext === false`；同时本地 `dsh-host-webserver` 禁止绑定通配地址且启用 TLS 时不自动签发证书（见 [[raw/documents/02-realtime-authority-transport-and-backpressure.md#L67-L79]] 与 [[raw/documents/01-dsh-host-session-and-remote-architecture.md#L47-L49]]）。
2. **机制演绎 (Deduction)**：在 [[entity/concrete-interface-and-secure-context]] 断裂状态下，依赖 `window.crypto.subtle` 的前端配对密码学逻辑与依赖 `navigator.clipboard` 的截图/代码复制交互直接报错不可用，且 `dsh-client-remote-connection` 亦被迫剥离 Cookie 的 `Secure` 标志，导致 [[entity/ephemeral-pairing-and-revocation]] 面临局域网被动窃听风险。
3. **备选解释排除 (Alternative Rejection)**：该故障并非具体前端框架 Bug，也不会在本机 `http://127.0.0.1` 双窗口测试中复现，纯粹源于浏览器跨非回环源的安全基线强制执行。

### 证伪条件与失效边界 (Falsification Boundary)
若 `G2` 拍板为原生桌面客户端且自带 TLS/WireGuard 隧道与系统剪贴板权限，或测试环境强制通过浏览器调试参数 `--unsafely-treat-insecure-origin-as-secure` 人工放行，则浏览器端 API 阻断现象不复出现。

### 铁人反方论据 (Steel-man Counter-Argument)
反方最强观点认为：在家庭可信 Wi-Fi 中，要求普通用户安装 Tailscale 或点击自签证书的“高级 → 继续前往”红屏告警会显著劝退体验；若只做纯文本对话并利用 DOM `paste` 事件与服务端会话 Cookie 兜底，明文 HTTP 仍可跑通最低限度演示。然而该妥协明确放弃了防局域网窃听与现代前端加密能力，无法满足 `G7=A`。

### 采纳代价与代偿 (Cost & Trade-offs)
采用 Tailscale MagicDNS + `tailscale cert` 需两台电脑安装组网客户端；采用 LAN 自签 TLS + TOFU 需维护含具体 LAN IP SAN 的证书生成与首次指纹确认引导，并在切换网卡 IP 后重载 `dsh-host-webserver` TLS 配置。
