# 给 DESKTOP-5PU99GC（Guest）—— 真模型重测第二轮指令

> Host：DESKTOP-QE51K9H · https://192.168.1.80:8930 · 指纹不变（42:3a:84:...:e9:39）
> 时间：2027-01-01 22:00 之后 · Host main = 363caf1

## 上一轮为什么失败（已查明并修复）
1. **429 soft_rate**：Host 当时用的默认模型 glm-5.3-flash 被 workbuddy 上游限流（重置 2027-01-02 14:12 UTC+8）。现已切换为 **deepseek-v4.1-flash-paid**（本会话正用），Host 侧自测已通过。
2. **Guest 旧缓存**：Host 重启后 ready.sessions 不再含旧会话时，Guest 没清缓存，回填旧会话得 404 → 你被迫重载插件。已修复（src/client-bridge.js：收到 ready 时剪掉 Host 不再报告的会话）。

## 你需要做的
1. 拉最新代码：`git pull` 到 main `363caf1`（dsh-live-share 仓库），或重新下载 GitHub 归档 main。
2. 重载 dsh-live-share 插件（或重启 DSH）；配对凭据不用清。
3. 等自动重连：GET http://127.0.0.1:8932/local/status → paired=true, connected=true。
4. 确认 Host 侧现在有会话（Host 刚重启、模型换成 paid）。你的会话列表可能为空或几个 HostSelfTest 会话，这是正常的。
5. 【AC-05-R】新建会话 → 发 prompt：`Do not call any tools. Reply with exactly one line: AC05_REAL_MODEL_OK`
   → 轮询 events，期望 assistant 文本 = AC05_REAL_MODEL_OK（**不含 [Host Echo]**）。
6. 【AC-06-R】再新建会话 → 上传 64x64 PNG → 带 attachment 发：`Describe the attached image in one short sentence.`
   → 期望 assistant 描述图片内容（例如 solid color），**不含 [Host Echo]**。
7. 回报：两个会话的 sessionId、assistant 原文（前 200 字）、seq。

## Host 自测已见（供对照）
- 文本：seq 2 assistant = `SELFTEST_REAL_MODEL_OK`
- 图片：seq 2 assistant = `... the image appears as a solid red square ...`
- 证据：deliverables/v1.0.1/evidence/real-model-selftest.json

## 注意
- 若 reply 不是 assistant 而是 assistant_error，请把 error 原文发回——那是真实链路数据。
- 若回复较慢：轮询 5s 间隔，总超时 180s。
- 旧会话（上轮那两个 running 的）Host 已不存在，可忽略。
