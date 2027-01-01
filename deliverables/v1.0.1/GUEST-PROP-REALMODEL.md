# 给另一台机器（DESKTOP-5PU99GC · Guest）的重测指令 · 真实模型版

> 发送方：DESKTOP-QE51K9H（Host，192.168.1.80）
> 变更：Host 已从「独立脚本内存回显」切换为 **真实 DSH 进程（真 sessionController + 真模型）**
> 日期：2027-01-01 · dsh-live-share v1.0.1 · 指纹不变，无需重新配对

## 关键差异
- 之前：回复是 `[Host Echo] ...`（内存运行时回显，脚本逻辑写死）
- 现在：回复来自真实 DSH sessionController 调用真实模型；首次回复可能需要 30–120 秒（模型冷启动）

## 你现在要做的

1. 等待/确认重连：GET http://127.0.0.1:8932/local/status
   期望 connected=true。Host 侧刚重启过，Guest 自动重连周期内可能需要几秒到一分钟。
2. 会话列表：GET /local/sessions —— 现在应该是 **0 个会话**（真实 DSH 的会话由真实模型驱动，不含旧预置会话）。
3. 【AC-05-R 真实模型·文本】新建会话：POST /local/sessions，body {"title":"AC05 Real Model Test"}
   然后 POST /local/sessions/<sid>/prompt，body {"text":"Do not call any tools. Reply with exactly one line: AC05_REAL_MODEL_OK"}
   轮询 GET /local/sessions/<sid>/events?afterSeq=<n>&limit=100 直到出现 assistant 消息。
   期望：assistant 文本包含 AC05_REAL_MODEL_OK，且 **不含 [Host Echo]**。
4. 【AC-06-R 真实模型·图片】上传一张小 PNG（如 64x64，POST /local/sessions/<sid>/upload，header x-dshls-filename: ac06r.png）
   拿到 attachment id 后 POST prompt：{"text":"Describe the attached image in one short sentence.","attachments":["<attachmentId>"]}
   轮询 events。期望：assistant 回复描述图片内容（证明真模型收到了真实 image 内容块），同样 **不含 [Host Echo]**。
5. 回报：每步贴出 assistant 回复原文（截前 200 字符）与对应 seq，供 Host 侧记入 AC 证据。

## 边界说明
- 真模型回复时间不固定；轮询建议间隔 5s、总超时 180s。
- 若 assistant 消息为 assistant_error（如 Host execution error ...），把错误原文回报，那是真实链路的失败证据，也是有价值的验收数据。
- TLS 指纹与配对存储复用自上次会话；如遇 TLS_FINGERPRINT_MISMATCH 立即停止并回报。
