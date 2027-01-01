# dsh-live-share v1.0.1 — 真实 DSH 适配层修复交接

> 分支：`feat/v1.0.1-real-dsh-adapter`（基线 `ce8ee90`，`main` 与 `deliverables/v1.0.0/` 未触碰）
> 状态：Gate 1 全部通过（单机真实 DSH 0.3.0-rc.4）；**物理双机 AC-01–AC-09 仍待实测**

## 1. 五个 P0 的改动与验证

| 项 | 改动文件 | 关键修复 | 真实验证 |
|---|---|---|---|
| P0-1 | `src/host-service.js`, `src/attachment-proxy.js` | `await sessionQuery.listSessions()`、`SessionRecord.header.id/cwd` 识别、按需 `readSession` 水合、workspace 严格过滤、图片附件代理支持 `fetchBuffer` | 新增回归测试：冷会话发现/跨 workspace 0 泄漏/按需 2 条历史 |
| P0-2 | `lib/index.js`, `lib/client.js` | `webserver/index-inject` 推 `__DSH_LIVE_SHARE_MODE__`、client/host URL；`SidebarNavEntry` 换成收 `{size,active}` 的 SVG | 真实 DSH 浏览器 `mode=host` 注入通过，左侧栏 Live Share 图标可见 |
| P0-3 | `src/host-service.js` | Guest→Host 图片以原生 image 内容块入 `sessionController.prompt`；Host→Guest 原生事件图片附件投影并保留 | 新增回归测试：image content part、native image ref → attachments |
| P0-4 | `src/host-service.js`, `lib/index.js`, `src/guest-dialog-html.js` | `createSessionWithinDsh` 调 `sessionController.create({cwd})`；默认 workspace 取 `workspaceRegistry.list()[0].path` 而非 `process.cwd()`；`GET /control/workspaces` + `POST /control/workspace` + Host UI 下拉切换器 | 新增回归测试：真实 create 调用与 cwd 对齐；Host UI 切换器已挂载 |
| P0-5 | `src/host-service.js`, `src/guest-dialog-html.js`, `scripts/verify-all.mjs` | 多 SAN 证书（含全部本机 LAN/Tailscale IP）+ SAN 覆盖判定复用；`createPairing` 拒绝未绑定本地 IP；移除假二维码改指纹核对卡；skill checker 路径改 `os.homedir()` + env 兜底；证据写 `deliverables/v1.0.1/evidence` 不污染 v1.0.0 | 新增回归测试：多 SAN 复用同指纹、未绑定 IP 拒绝 `PAIRING_HOST_NOT_BOUND` |

## 2. 验收命令与真实退出码

| 命令 | 退出码 | 关键数字 |
|---|---|---|
| `node --test test/*.test.mjs` | 0 | 44/44 pass（含 6 条 v1.0.1 P0 回归） |
| `node scripts/verify-all.mjs` | 0 | 17 pass / 3 skip / 0 fail |
| `node scripts/verify-all.mjs --negative` | 1 | 故意失败 1 项，证明验收脚本会 fail |
| `node test/real-dsh-gate1-smoke.mjs` | 0 | 13/13 check pass（真实 DSH 0.3.0-rc.4 隔离 profile + Playwright） |
| `node test/orchestrator-two-cli.mjs` | 0 | 22 pass / 1 honest skip / 0 fail（两份隔离 DSH 进程：配对 → WSS → 真实建会话 → 真模型回复 seq=2 → 双向 PNG 图片上传/代理取回/带图真模型回复 → 断开/重连/解绑；冷历史水合在隔离 profile 因 sessionQuery 未挂载而 skip） |

## 3. 真机 Gate 1 已证实项

- 隔离 `DSH_HOME` / `e2e` profile 成功挂载本插件（host 模式），`--dump-config` 可见
- 真实 DSH web 启动、浏览器 UI 渲染、左侧栏出现 Live Share 图标、0 uncaught JS 错误
- `webserver/index-inject` 在真实浏览器注入 `__DSH_LIVE_SHARE_MODE__=host`、client/host URL
- `/live-share/status` 返回 `ok=true, mode=host, listening=true`
- 真实模型对话：提示词提交后收到模型回复（关闭首启「预览版说明」弹窗后）

## 4. 诚实边界（未完成 / 待物理双机）

- 同一台机器上的两份隔离 DSH 进程已完整跑通共享会话（证据 `orchestrator-two-cli.json`）；但仍不等同于两台物理电脑的 AC-01–AC-09 量化验收，物理双机未执行
- 冷历史真实持久化会话水合在隔离 profile 中诚实 skip：真实 DSH 0.3.0-rc.4 的 `dsh-session-query-sqlite` 未声明 `dsh.bundle`，无法作为 profile bundle 挂载；冷历史发现/水合/跨 workspace 过滤逻辑已由单测与 `coldDiagnostics` 计数器证实
- P1-1–P1-5 代码已落：Guest 发送成功后清空、disconnect/reconnect/unpair 控制、`MAX_BACKFILL_PAGES` 游标停滞守卫、events limit 夹紧、可选 `localAuthToken` loopback 鉴权、工具调用投影与结构化错误日志；双进程 orchestrator 真机验证了断开/重连/解绑。冷历史水合因隔离 profile 无法挂载 `session-query-sqlite` 仍诚实 skip，物理双机 AC-01–AC-09 仍未执行
- 外部 `expert-thinking-distiller/check.py` 在本机已归档，verify-all 如实 skip（可用 `DSH_LIVE_SHARE_SKILL_CHECK` 指定路径）

## 5. 产物清单

- 证据：`deliverables/v1.0.1/evidence/real-dsh-gate1-smoke.json`
- 真机截图：`deliverables/v1.0.1/evidence/screenshots/real-dsh-gate1.png`
- 本地校验：`deliverables/v1.0.1/evidence/verify-all.json`、`verify-negative.json`
- 双进程 orchestrator 证据：`deliverables/v1.0.1/evidence/orchestrator-two-cli.json`
- 新增回归：`test/v1.0.1-adapter-p0.test.mjs`
- 双进程 orchestrator：`test/orchestrator-two-cli.mjs` + `test/host-ui-prepare.py`
- 真机脚本：`test/real-dsh-gate1-smoke.mjs`、`test/real-dsh-gate1-ui.py`
- 发布：`https://github.com/yhyu13/dsh-live-share`（PR #1 → main `f1afadb`）；home repo 子模块 PR #20 已合入 `YuHang-DSH-Plugin-Repo`
- 两机同步记录：`deliverables/v1.0.1/evidence/two-pc-lan-probe.json` 与 `TWO-PC-LAN-GUIDE.md`
