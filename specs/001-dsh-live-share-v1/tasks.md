# `dsh-live-share` v1 任务与双轨验收矩阵（SpecKit `tasks.md`）

> 规格编号：`001-dsh-live-share-v1`
> 文档状态：`COUNCIL_PASSED_LOCAL_COMPLETE_PENDING_2PC`（3/3 异构三席一致 `PASS` `#46`/`#52`/`#59`、`38/38` 测试全绿、真实 `dsh.cmd 0.3.0-rc.4` 实机双跑通过；物理第二台电脑实测待现场执行）
> 上游文档：[spec.md](./spec.md) · [plan.md](./plan.md) · [PRD.md](../../PRD.md)
> 统计口径：严格区分*交付完成度（产物是否存在）*、*本地双进程与真实 DSH CLI 自动化验收完成度（本机命令是否全绿）*与*物理第二台电脑真机验收完成度（真实两机现场实测是否签收）*。

---

## 1. 终态双轨进度快照（本地范围已闭环，物理双机诚实待测）

| 指标维度 | 当前分子 / 分母 | 口径说明 |
|---|---|---|
| 任务交付完成度（`T01`–`T16`） | `15.5 / 16`（`96.9%`：`T01`–`T15` 全部完成，`T16a` 本地干净提交就绪；仅 `T16b` 物理第二台电脑现场报告待测） | 全部规范、零三方依赖源码、单测/E2E、3-Council 两轮账本、验收台与双机手册均已落地 |
| 本地双进程 + 真实 DSH `0.3.0-rc.4` + 浏览器自动化验收完成度（`V01`–`V16_COMMIT`） | `15 / 16` 总体任务就绪（本地门禁 `100%`：`node --test` `38/38 pass`、3/3 异构三席一致 `PASS`、真实 `dsh.cmd 0.3.0-rc.4` 双跑 `RSI_R4_LIVE_AGENT_OK` + 同指纹重启自动续连、`wiki-lint` 0/0、`check.py` pass、`verify-all.mjs` + `--negative` + Playwright 实况校验） | Phase B 终验刷新并执行 `T16a` 本地提交后本地 17/17 门禁收口 |
| 物理第二台电脑真机验收完成度（`T16b` / `V16_PHYSICAL_2PC`） | `0 / 9`（`AC-01`–`AC-09` 物理跨机项全部 `PHYSICAL_2PC_PENDING`） | 未连接物理第二台电脑实测前，绝不标为真机已通过 |

---

## 2. 全量任务分解主表（`T01`–`T16`）

| Task ID | 会话 | 负责角色 | 产出 / 修改文件 | 对应 `FR` / `AC` | 验收检查 ID | 验证环境层级 | 最终状态 |
|---|---|---|---|---|---|---|---|
| `T01` | `S0` | `scout-repo` | 分支 `feat/spec-001-live-share-v1`；北极星对照记录（`#20`） | 前置治理 | `V01_GIT_NS` | `LOCAL_REPO` | `DONE` |
| `T02` | `S0` | `scout-repo` | DSH Cordis/Client UI 扩展点与本机 Node/Playwright/NIC 只读探针（`#20`） | `FR-01`、`FR-03` | `V02_ENV_PROBE` | `LOCAL_HOST` | `DONE` |
| `T03` | `S1` | `spec-architect` | `specs/001-dsh-live-share-v1/prompt-pro-brief.md`、`critical-prompt.md` | 前置治理 | `V03_PROMPT_PRO` | `LOCAL_DOC` | `DONE` |
| `T04` | `S1` | `spec-architect` | `specs/001-dsh-live-share-v1/spec.md`、`plan.md`、`tasks.md`（同步 `B01`–`B11` 与 `P0-1..R3-P1-1`） | `FR-01`–`FR-10`、`AC-01`–`AC-09` | `V04_SPECKIT_SDD` | `LOCAL_DOC` | `DONE` |
| `T05` | `S2` | `core-proto-sec` | `src/protocol.js`、`test/protocol.test.mjs`（含 `B04`/`B05` 回归，`10/10` pass） | `FR-04`、`FR-08`、`FR-10` / `AC-04`、`AC-06`、`AC-07` | `V05_UNIT_PROTO` | `LOCAL_UNIT` | `DONE` |
| `T06` | `S2` | `core-proto-sec` | `src/security.js`、`test/security.test.mjs`（含 `B01`/`B09` 回归，`7/7` pass） | `FR-01`、`FR-07`、`FR-09` / `AC-02`、`AC-07`、`AC-09` | `V06_UNIT_SEC` | `LOCAL_UNIT` | `DONE` |
| `T07` | `S2` | `core-proto-sec` | `src/upload-quarantine.js`、`test/upload-quarantine.test.mjs`（`4/4` pass） | `FR-05` / `AC-05`、`AC-08` | `V07_UNIT_UPLOAD` | `LOCAL_UNIT` | `DONE` |
| `T08` | `S2` | `core-proto-sec` | `src/attachment-proxy.js`、`test/attachment-proxy.test.mjs`（含 `B02` 回归，`3/3` pass） | `FR-06` / `AC-07` | `V08_UNIT_PROXY` | `LOCAL_UNIT` | `DONE` |
| `T09` | `S3` | `runtime-host-client` | `package.json`、`cordis.patch.yml`、`lib/index.js`、`lib/client.js`、`test/cordis-plugin.test.mjs`（含 `P0-1`/`B07`/`B08`/`B09` 与真 `dsh 0.3.0-rc.4` 验证） | `FR-03` / `AC-01` | `V09_CORDIS_PKG` | `LOCAL_UNIT` + `REAL_DSH_CLI` | `DONE` |
| `T10` | `S3` | `runtime-host-client` | `src/host-service.js`、`scripts/start-host.mjs`（含 `B01`/`B02`/`B04`/`B05`/`B07`/`B09`/`B10`/`B11` 与 `P0-2..R3-P1-1`） | `FR-01`、`FR-02`、`FR-04`–`FR-10` / `AC-02`–`AC-09` | `V10_HOST_SVC` | `LOCAL_DUAL_PROCESS` + `REAL_DSH_CLI` | `DONE` |
| `T11` | `S3` | `runtime-host-client` | `src/client-bridge.js`、`src/guest-dialog-html.js`、`scripts/start-guest.mjs`（含 `B03`/`B05`/`B06`/`B09`/`B10`/`P0-4`/`UI-BUG-01`） | `FR-03`、`FR-05`、`FR-07`、`FR-08` / `AC-01`–`AC-06` | `V11_CLIENT_UI` | `LOCAL_DUAL_PROCESS` + `BROWSER_PW` | `DONE` |
| `T12` | `S3` | `runtime-host-client` | `test/e2e-two-peer.test.mjs`（`node --test test/*.test.mjs` 总计 `38/38` pass、`0` fail） | `FR-01`–`FR-10` / `AC-01`–`AC-09` | `V12_E2E_LOCAL` | `LOCAL_DUAL_PROCESS` | `DONE` |
| `T13` | `S4` | `3-Council` 异构三席（Opus 5.5 / Sonnet 5.5 / Hydrogen） | 两轮独立异构会审：Round 1 (`BLOCK`×3) -> Wave 3/R3 修复 -> Round 2 一致 `PASS` (`#46`/`#52`/`#59`)，全部 `B01`–`B11` + `P0-1..R3-P1-1` `CLOSED` | 全局安全与契约红线 | `V13_COUNCIL_GATE` | `LOCAL_REVIEW` + `REAL_DSH_CLI` | `DONE`（3/3 `PASS`） |
| `T14` | `S5` | `verifier` | `scripts/verify-all.mjs`、`deliverables/v1.0.0/evidence/*`、Playwright 桌面/390px 截图与 `--negative` 阴性自证 | `AC-01`–`AC-09`（本机+浏览器部分） | `V14_VERIFY_ALL` + `V14_NEG` | `LOCAL_DUAL_PROCESS` + `BROWSER_PW` | `DONE` |
| `T15` | `S6` | `docs-manuals` + `workbench-builder` | `deliverables/v1.0.0/` 离线单文件 Workbench HTML、架构/DAG 矢量与光栅图、`PRODUCT-MANUAL.md`、`TECHNICAL-MANUAL.md`、`HANDOFF.md`、`COUNCIL-REVIEW.md` + 根 `README.md` 索引 | 交付打包与可复核证据 | `V15_DELIVERABLES` | `LOCAL_DOC` + `BROWSER_PW` | `DONE` |
| `T16a` | `S7` | `scout-repo` | 分支 `feat/spec-001-live-share-v1` 零杂文件干净本地提交（`main` 保持 `d0cc491`，不推远端） | 本地发布收口 | `V16_COMMIT` | `LOCAL_REPO` | `READY_FOR_COMMIT` |
| `T16b` | `S7` | 用户双机现场 | 物理第二台电脑（PC-A Host + PC-B Guest）按 `AC-01`–`AC-09` 实测跨机 LAN/Tailscale 连通、延迟 `P95 <= 500 ms` 与日志回填 | `AC-01`–`AC-09`（物理双机终验） | `V16_PHYSICAL_2PC` | `PHYSICAL_2PC` | `PHYSICAL_2PC_PENDING` |

---

## 3. 验证环境分层硬界线：本机自动化与真 DSH CLI vs 物理第二台电脑真机实测

为彻底杜绝把“本机双进程及本机 DSH CLI 跑通”误报成“两台真实物理电脑已签收”，下表逐条钉死两种环境的证据能力边界：

| 验收项 | 本机双进程 + 真实 `dsh.cmd 0.3.0-rc.4` + Playwright 已证明什么（`LOCAL_VERIFIED`） | 本机自动化*无法*替代、必须由物理第二台电脑实测证明什么（`PHYSICAL_2PC_PENDING`） |
|---|---|---|
| `AC-01` 零其他插件隔离 | `lib/index.js` `export const inject = []` 在真 Cordis 4 激活零告警；默认 `mode: "client"` 零触碰 Guest 宿主；`lib/client.js` 零注 `sessions`/`conversation`；真实陷阱上下文触发 `=== 0` | 物理第二台电脑真实 DSH Desktop 加载 `dsh-live-share` Client 插件，且该机真实安装至少 1 款第三方 DSH 插件时，完成多轮对话期间第三方插件零触发 |
| `AC-02` 网络双模式连通 | 拒 `0.0.0.0`/`::`；`169.254.x.x` APIPA 归 `other`；真实 Node `https`/`tls` 自签证书持久化与 Host 重启同指纹 `fingerprintSha256` 自动续连；MITM 零凭据拒斥；控制面回环 `remoteAddress` 保护与 `rebind` | 两台真实电脑经物理 Wi-Fi/以太网具体网卡 IP（穿过两机防火墙与路由器，无 AP 隔离阻断）以及激活后的 Tailscale `100.64.0.0/10` 均成功建立加密通道，并实测跨机延迟 `P95 <= 500 ms` |
| `AC-03` Workspace 全量同步 | 历史全量立即可见，Host 新建 session `<= 2 s` 收到 `session/added`；真实 `dsh 0.3.0-rc.4` 双跑验证 `session/event` 与真实大模型回合 `RSI_R4_LIVE_AGENT_OK` 直播同步且过滤系统提示块 | 真实 Host DSH workspace 中既有历史会话与现场新建会话在物理 Guest 电脑界面 `<= 2 s` 自动出现 |
| `AC-04` 同等权限与打断透传 | Guest 触发 Host 工具回调执行成功（含 `path.relative` 防逃逸）；并发 `>= 20` 条 + 中途打断（`TOOL_OUTCOME_UNKNOWN`）+ `clientMsgId >= 8` 必填、`409 PROMPT_IN_PROGRESS`、失败 `abort()` 后重试成功，重复执行 `0` | 两台真实电脑上由人/脚本同时打字、触发 Host 真实代码读写/命令与中途打断，确认两端 `[Host]`/`[Guest]` 徽章与状态一致 |
| `AC-05` 多模态持久化落盘 | 真实 PNG、PDF 与 UTF-8 文本经 HTTP 上传（`x-dshls-filename` / `x-file-name`）持久化落入 `<workspace>/.dsh-live-inbox/<sid>/`，Host 可读且断链重连后文件字节完好 | 物理 Guest 电脑真实剪贴板粘贴截图与拖拽本地文件，Host 真实磁盘收件箱保留完整字节并被 Host 真实 Agent 读取分析 |
| `AC-06` 断线补洞与背压 | 断链重连 `lastDurableSeq` 无损补齐、补洞异常不崩进程、`>256 KiB` 大持久帧走 `event-ref`（含 `needsRefetch`）不误杀健康连接、`64 KiB @ 1 B` `32 ms` 解析、慢消费者驱逐、`stop()` 无套接字泄漏、`/local/disconnect` + `/local/reconnect` 实测通过 | 物理 Guest 电脑在 Host 持续长输出期间真实断开 Wi-Fi 或拔网线 `10 s`，恢复后 `<= 5 s` 自动无感续连且零丢字零重复 |
| `AC-07` 跨区附件与未授权拒绝 | 未配对/过期/篡改/缺失或错版 `/ws` 协议头 `426`（终端停重连）100% 拒斥；外区 `attachmentId` 与 prompt 伪造附件 ID 返回 `403`；`absolutePath` 剥离；合法附件支持 `GET`/`HEAD` 且含 `no-store`、`nosniff` 与回环 `CSP sandbox` | 第三台未配对真实设备探测 Host 实际监听 IP 确认 100% 拒绝，复核跨 workspace 附件 `403` |
| `AC-08` 8 类恶意上传防御 | `../`、`/etc/passwd`、`CON.txt`、尾点空格、ADS `:`、符号链接/junction、`> 20 MB`、伪造 `.png` 脚本、50 KB PNG 像素头炸弹、活跃 SVG/HTML 100% 拒绝，源码目录变更 `= 0` | 物理 Guest 电脑向 Host 实际仓库运行恶意样本集，复核 Host 源码目录 `git status` 严格干净 |
| `AC-09` 原子急停与自证 | `AtomicKillSwitch` 实测 `<= 1 s` 写吊销表并强杀存量 WS/上传流/在途 REST（`OPUS-01` held-body kill-race PoC 复测 `destroyedRequests=1, executedPrompts=0`）、被杀在途上传即时 `unlink` 清理、支持 `/control/restart`；总验收器 `--negative` 稳定返回非零退出码 | 物理 Host 屏幕点击红色「一键急停」按钮，物理 Guest 屏幕在 `<= 1 s` 内断开并彻底无法用旧设备令牌重连 |

---

## 4. 验收检查 ID 与命令索引（`V01`–`V16`）

| Check ID | 对应 Task | 验证方式 / 命令 | 通过条件与现状 |
|---|---|---|---|
| `V01_GIT_NS` | `T01` | `scout-repo` 核验分支 `feat/spec-001-live-share-v1`、`main` 在 `d0cc491` 及历史交接对比（`#20`） | `PASS`：分支隔离干净，`main` 未动 |
| `V02_ENV_PROBE` | `T02` | `scout-repo` 只读探针输出 Node/Python/Playwright/NIC 与 DSH API（`#20`） | `PASS`：关键路径与版本号均有实测输出 |
| `V03_PROMPT_PRO` | `T03` | 回读 `prompt-pro-brief.md` 与 `critical-prompt.md`（UTF-8/LF、五槽与 6 区块齐全、零断链） | `PASS`：字节/行数可打印，零断链 |
| `V04_SPECKIT_SDD` | `T04` | 回读 `spec.md`、`plan.md`、`tasks.md`（覆盖 `FR-01`–`FR-10`、`AC-01`–`AC-09`、`B01`–`B11`、`P0-1..R3-P1-1`、`S0`–`S7`、`T01`–`T16`） | `PASS`：字节/行数可打印，零断链、零冲突 |
| `V05_UNIT_PROTO` | `T05` | `node --test test/protocol.test.mjs` | `PASS`（`10/10`，含 `B04`/`B05` 回归） |
| `V06_UNIT_SEC` | `T06` | `node --test test/security.test.mjs` | `PASS`（`7/7`，含真实 TLS、`B01` 请求强杀与急停计时） |
| `V07_UNIT_UPLOAD` | `T07` | `node --test test/upload-quarantine.test.mjs` | `PASS`（`4/4`，含 50 KB PNG 炸弹、junction、保留名） |
| `V08_UNIT_PROXY` | `T08` | `node --test test/attachment-proxy.test.mjs` | `PASS`（`3/3`，含外区 `403`、`no-store` 与 `B02` `absolutePath` 剥离） |
| `V09_CORDIS_PKG` | `T09` | `node --test test/cordis-plugin.test.mjs` + 真实 `dsh.cmd 0.3.0-rc.4 headless --patch` | `PASS`（`38/38` 总套件通过 + 真实 DSH CLI 零告警激活与实时回合 `RSI_R4_LIVE_AGENT_OK`） |
| `V10_HOST_SVC` | `T10` | `V12_E2E_LOCAL` + `node scripts/start-host.mjs --host 0.0.0.0` 拒斥冒烟 + 真实 DSH CLI 重启同指纹验证 | `PASS`（退出码 `0` / `0.0.0.0` 拒斥 `exit=1`） |
| `V11_CLIENT_UI` | `T11` | `V12_E2E_LOCAL` + Playwright 双 UI 实况交互（零外链、零 `pageerror`、1280/390px 零溢出） | `PASS`（含 `UI-BUG-01` 修复后复测） |
| `V12_E2E_LOCAL` | `T12` | `node --test test/e2e-two-peer.test.mjs` | `PASS`（`38/38` 全套件 `exit=0`，含 `B01`–`B10` 全量回归） |
| `V13_COUNCIL_GATE` | `T13` | 审查 3-Council 两轮账本 `deliverables/v1.0.0/COUNCIL-REVIEW.md`（3 异构模型逐条对账 `B01`–`B11` + `P0-1..R3-P1-1`） | `PASS`（3/3 异构一致 `PASS`：`#46`/`#52`/`#59`，全部阻断 `CLOSED`） |
| `V14_VERIFY_ALL` | `T14` | `node scripts/verify-all.mjs` + Playwright Phase B（双 UI + Workbench 桌面/390px 截图与读图） | `PASS`（Phase B 刷新终态证据，`V16_PHYSICAL_2PC` 诚实标 `skip`） |
| `V14_NEG` | `T14` | `node scripts/verify-all.mjs --negative` | `PASS`（稳定返回退出码 `1`，准确检出故意破坏项） |
| `V15_DELIVERABLES` | `T15` | 核验 `deliverables/v1.0.0/` 离线 Workbench HTML、SVG/PNG 图、产品/技术/交接/评审手册与根 `README.md` | `PASS`（双轨验收状态清晰无虚报，零外链） |
| `V16_COMMIT` | `T16a` | `scout-repo` 核验 `git status --short` 为空、`git branch --show-current` 为 `feat/spec-001-live-share-v1`、`git remote -v` 无推送 | `READY_FOR_COMMIT`（`T14`/`T15` Phase B 完成后即执行本地干净提交） |
| `V16_PHYSICAL_2PC` | `T16b` | 用户在物理第二台电脑运行 `scripts/start-host.mjs` 与 `scripts/start-guest.mjs` 并逐条回填 `AC-01`–`AC-09` 原始日志 | `PHYSICAL_2PC_PENDING`（待现场实机执行） |

---

## 5. 3-Council 异构三席评审阻断项收敛闭环表（`T13` · 3/3 UNANIMOUS `PASS`）

> 评审阵容（真正异构三模型，首轮严格隔离盲审，次轮按同一批编号实测复核）：
> - Seat 1 `council-opus`（Claude Opus 5.5 High）：Round 1 `BLOCK`（`#31`）-> Round 2 `PASS`（`#46`）
> - Seat 2 `council-sonnet`（Claude Sonnet 5.5 High）：Round 1 `BLOCK`（`#32`）-> Round 2 `PASS`（`#52`）
> - Seat 3 `council-hydrogen`（Gemini Hydrogen XHigh）：Round 1 `BLOCK`（`#34`）-> Round 2 `PASS`（`#59`）
> - 叠加真实 `dsh.cmd 0.3.0-rc.4 headless` 实机双跑探针（`#38`/`#55`/`#60`）：实测零警告加载、真实大模型回合 `RSI_R4_LIVE_AGENT_OK` 直播与 Host 重启同 `fingerprintSha256` 无感续连通过。

### 5.1 全部阻断项闭环账本（`B01`–`B11` + `P0-1..R3-P1-1`）

| Blocker ID | 原始发现来源 | 缺陷摘要 | 落地修复与回归验证证据 | Round 2 最终状态 |
|---|---|---|---|---|
| `B01` | `OPUS-01` | 在途已认证 REST 请求（先发请求头、急停后再发请求体）可绕过 `AtomicKillSwitch` | `security.js` 追踪在途 REST 套接字（`trackRequest`）+ `host-service.js` 读体后与每次副作用前复检 + 踢出中止运行中任务 + 被杀在途上传 `fs.unlink` 清理；Opus 复跑 `kill-race-poc.mjs` 得 `destroyedRequests=1, executedPrompts=0`（`#46`、`#55`） | `CLOSED（已解决）` |
| `B02` | `OPUS-02` | Guest 在 `body.attachments` 伪造 `absolutePath` 或外区 ID 绕过 `FR-06` 且向其他 Guest 回放 | `/prompt` 仅接收附件 ID 并经 `_resolveGuestAttachmentsOrThrow` 服务端解析（外区/带路径返 `403`）；`sanitizeSessionEvent` 递归剥离 `absolutePath`/`filePath`；Opus 复跑 `poc2`/`poc3-b02.mjs` 通过（`#46`） | `CLOSED（已解决）` |
| `B03` | `SONNET-01` + `HYDROGEN-04` | `_backfillAllSessions()` 缺 `.catch` 引发 Node 22 未捕获拒绝崩溃，且失败后 `st.backfilling` 永锁并丢缓冲 | `_backfillSession` 包裹 `try/catch/finally`、不提前 `splice`、非 200/上限抛错、`event-ref` 置 `needsRefetch`；`ready` 串联 `.catch` 干净关闭连接（`#48`/`#52`/`#56`） | `CLOSED（已解决）` |
| `B04` | `SONNET-02` | 幂等 `begin()` 异常无回滚导致重试丢消息；进行中重复返回假 `200`；全局键跨设备碰撞 | 增 `abort(key)` 与 `inProgress`、按 `${deviceId}:${sessionId}:${clientMsgId}` 隔离、进行中冲突返 `409 PROMPT_IN_PROGRESS`、FIFO 保护进行中条目、持久化 fsync + 损坏 JSON 容错（`#39`/`#52`） | `CLOSED（已解决）` |
| `B05` | `SONNET-03` + `SONNET-06` + `SONNET-07` | 空缓冲单条大帧误杀健康 Guest；`WsFrameParser` `O(n²)` 慢滴 DoS；未强制 `requireMasked`/`64 KiB`；`1005` 关闭码与 `close()` 缺超时 | 仅按积压驱逐 + `>= 256 KiB`（`softLimitBytes`）大持久帧走 `event-ref` 降级；`O(n)` chunk 解析实测 `64 KiB @ 1 B` `32 ms`（原 `9979 ms`）、`4 MiB @ 1460 B` `21 ms`；Host `requireMasked: true`（`1002`）+ `64 KiB` + 禁 `1005` + `3000 ms` 强拆（`#39`/`#52`/`#55`） | `CLOSED（已解决）` |
| `B06` | `SONNET-04` + `SONNET-05` + `SONNET-08` + `P0-4` | `stop()` 竞态漏套接字；退避过早重置且 `426` 无限重连；`/local/disconnect` 自动复连且缺 `/local/reconnect` | 单飞锁 + 代际号 + `await` 后状态复检；`8s`/`15s`/`15s` 超时；`ready`+补洞后重置、`30s` 全抖动、`400`/`401`/`403`/`426` 停连；`POST /local/disconnect` 持久保持断开 + `POST /local/reconnect` 显式复连（`#48`/`#52`） | `CLOSED（已解决）` |
| `B07` | `HYDROGEN-01` + `HYDROGEN-05` + `P0-1` + `P0-2` + `R3-P0-1` + `R3-P1-1` | 真实 Cordis 4 不支持 `{ optional: [...] }`；`createCordisWorkspaceRuntime` 签名/早绑定/异步拒斥与真实 `dsh 0.3.0-rc.4` 错位；系统提示块泄入 Guest | `lib/index.js` 改 `export const inject = []` + Proxy 安全懒查服务 + `ctx.effect` 彻底释句柄；对齐真 `sessions.list()`、`sessionController.prompt(req, abortController.signal)`、`agent.followup/steer/cancel`、`session/event` + `agent/assistant-stream`、过滤 `system/message` 与 `<system-reminder>`、零未捕获拒斥；`38/38` 通过且真 `dsh 0.3.0-rc.4` 跑通 `RSI_R4_LIVE_AGENT_OK`（`#58`/`#59`/`#60`） | `CLOSED（已解决）` |
| `B08` | `HYDROGEN-02` | `cordis.patch.yml` 默认 `dual` 触碰 Guest 宿主；Guest 侧栏需先开本地会话才可见；`HostControlSection` 暴露给 Guest；`dsh.client.inject` 缺包 | 默认安全 `mode: "client"`；`dsh.client.inject` 补齐 `sidebar-right`/`settings`（0 `sessions`/`conversation`）；无本地会话依赖挂载 `sidebar.panellist` + `main` 且 `client` 模式隐藏 Host 设置（`#59`） | `CLOSED（已解决）` |
| `B09` | `HYDROGEN-03` + `P0-3` | Cordis 默认绑 `127.0.0.1` 且无法在线重绑或急停后恢复；Host 重启换证书破坏自动续连；缺离线二维码；`controlServer` 失败漏 `httpsServer`；`webServer.register` 缺 `auth` | 新增 `POST /control/rebind` 与 `POST /control/restart`；原子持久化复用 `tls-cert.json` 且真 DSH 双跑验证重启同 `fingerprintSha256` 无感自动续连；内联离线 SVG 卡片；失败关闭 `httpsServer`；显式 `auth: "anonymous"`（`#59`/`#60`） | `CLOSED（已解决）` |
| `B10` | `OPUS-03/05/06/07` + `HYDROGEN-05` + `UI-BUG-01` + `P1-1` + `P1-2` | `write_file` 前缀绕过；状态污染共享区；控制面仅查 `Host` 头；`/local/attachments` 缺 CSP 且未支 `HEAD`；`/ws` 缺版本头未拒 `426`；E2E 假 spy；`.audit-row` 溢屏 `+225px` | `path.relative` 校验；状态与证书迁至 `~/.dsh/live-share/<wsId>`；控制面强制回环 `controlHost` + `remoteAddress`；附件设 `CSP sandbox` 并支持 `GET`/`HEAD`；`/ws` 缺失版本头返 `426`；真陷阱 spy；修 `.audit-row` 换行与时间格式（`#46`/`#59`） | `CLOSED（已解决）` |
| `B11` | `HYDROGEN-06` + `HYDROGEN-07` + `OPUS-08` | 规格与实现线缆头/字段漂移、`clientMsgId` 未强制 `>=8`、缺 `G3=A` 威胁前提显式声明 | `spec.md`、`plan.md`、`tasks.md` 与源码完全对齐 `x-dshls-filename`/`x-file-name`、`lastDurableSeq`/`lastSeq`、`provenance`、`event-ref`、`409`、`400 clientMsgId >= 8`、`requireMasked`/`64 KiB`、`OPUS-08` 威胁前提（`spec.md` §2.3）与 `P0-1..R3-P1-1`（`#40`/`#46`/`#59`） | `CLOSED（已解决）` |

### 5.2 `v1.1` 非阻断遗留跟踪清单（Tracking-Only Backlog）

以下均为三席明确标为 `NON-BLOCKER`、不影响 `v1.0.0` 交付的后续演进项，纳入 `v1.1` 待办并如实同步于 `deliverables/v1.0.0/COUNCIL-REVIEW.md`：

1. `OPUS-04`：为 Guest 本地回环桥增设每次启动随机能力令牌（防同机其他本地 OS 进程直接调用 `/local/prompt`）。
2. `OPUS-05`（非阻断部分）：为设备令牌增加可配置 TTL / 轮换周期，并在 Windows/macOS 接入 DPAPI / Keychain 加密落盘。
3. `SONNET`（非阻断部分）：重连计数重置增加最小稳定在线时长门槛（min-stable-uptime），以及将 `IdempotencyLedger` 持久化由逐次同步全量重写优化为异步/追加写。
4. `HYDROGEN`（非阻断部分）：将 Host 控制面板离线确定性 SVG 卡片升级为可手机相机扫描的 ISO 18004 标准二维码，并在 Guest UI 增加显式 `/local/disconnect` 与 `/local/reconnect` 按钮。
