# 给另一台机器（DESKTOP-5PU99GC · Guest）的操作指令

> 发送方：DESKTOP-QE51K9H（Host，192.168.1.80）
> 日期：2027-01-01 · dsh-live-share v1.0.1（main = d45c369）

## 当前 Host 状态（已实测）
- Host 服务运行中：https://192.168.1.80:8930（TLS 指纹不变，无需重新配对）
- 共享工作区：DSH-LiveShare-Demo，已有 1 个预置会话「历史工作会话（Host 预置）」
- 你的设备（dev_6dfeb3d68006dd7d6797f8dc）在 Host 侧显示为 active

## 你现在要做的（按顺序）

1. 确认 Guest 桥接在跑：浏览器打开 http://127.0.0.1:8932/ ，或 GET http://127.0.0.1:8932/local/status
   期望：paired=true, connected=true。若 connected=false，等 5 秒它会自动重连（Host 刚重启过）。
2. 刷新会话列表（UI 上点刷新，或 GET http://127.0.0.1:8932/local/sessions）
   期望：看到 1 个会话，标题「历史工作会话（Host 预置）」，含 2 条历史消息。
3. 拉取该会话事件（GET /local/sessions/<sessionId>/events?afterSeq=0）
   期望：seq 1 = user 欢迎消息，seq 2 = assistant 消息。
4. 【AC-05 验收】在该会话里发一条消息（POST /local/sessions/<sid>/prompt，body {"text":"GUEST_AC05_OK <时间戳>"}）
   然后轮询 events，确认你的 user 消息 seq 已出现，并回报给 Host 侧。
5. 【AC-06 验收·可选】上传一张小 PNG（POST /local/sessions/<sid>/upload，Content-Type: image/png，
   header x-dshls-filename: ac06.png），带 attachment id 发 prompt，确认 Host 真模型能收到图。
6. 每完成一步，把命令与返回 JSON 的关键字段（connected / events 长度 / seq）回报给 Host 侧会话。

## 注意
- 配对已持久化：重启 Guest 或 Host 都不用再输配对串。
- Guest 桥接只监听 127.0.0.1，不要暴露到局域网。
- 遇到 TLS_FINGERPRINT_MISMATCH 说明 Host 证书变了，立即停止并告知 Host 侧。
