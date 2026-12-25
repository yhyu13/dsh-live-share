# dsh-live-share v1.0.0 项目交接文档（HANDOFF）

> 文档版本：`v1.0.0`（不可变交付目录 · 终版）
> 特性分支：`feat/spec-001-live-share-v1`（`main` 保持在 `d0cc491` 未动，不直推远端）
> 交付状态：`本地实现、3/3 异构三模型会审（UNANIMOUS PASS）、38/38 自动化测试与真实 dsh.cmd 0.3.0-rc.4 双跑联调全部通过；物理第二台电脑现场实测（T16b）显式保留为 PHYSICAL_2PC_PENDING`
> 核心入口：[离线验收工作台（workbench.html）](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/deliverables/v1.0.0/workbench.html) · [产品使用手册（PRODUCT-MANUAL.md）](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/deliverables/v1.0.0/PRODUCT-MANUAL.md) · [技术参考手册（TECHNICAL-MANUAL.md）](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/deliverables/v1.0.0/TECHNICAL-MANUAL.md) · [三模型会审账本（COUNCIL-REVIEW.md）](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/deliverables/v1.0.0/COUNCIL-REVIEW.md)

---

## 1. 北极星裁决（North Star Decision）

经 `S0`（`#20`）对父工作区既有三份历史 `HANDOFF` 只读比对后，明确并全周期贯彻本仓库唯一北极星：

- *与兄弟插件严格正交*：父工作区既有交接分属 `dsh-auto-restart`（宿主自动重启看护）、`dsh-human-deep-thinking`（客户端输入自审闸门）与 `dsh-agentos`（单一 CEO 多智能体组织操作系统 `L1–L4`）。`dsh-live-share` 作为独立同级插件运行，不侵入任何兄弟插件内核，并可与 `dsh-agentos` 自由组合。
- *保留的工程纪律*：Node `>= 22` 纯 ESM、零第三方运行时 npm 依赖、单元测试 + 双进程 E2E + Playwright 真浏览器 + 真实 `dsh.cmd 0.3.0-rc.4` 联调 + `--negative` 故意失败自证、不可变版本化交付目录（`deliverables/v1.0.0/`）、严守「本机实证 vs 物理第二台电脑现场实测」诚实分账、零改动用户真实 DSH Desktop 配置。
- *采纳的产品北极星*：完整交付冻结版 [PRD.md](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/PRD.md)（`G0–G8` 全部 `SIGNED_OFF`）：双模式一体插件（安全默认 `mode: "client"` + 显式 Host 共享）、具体网卡 IP 绑定与持久化 DER TOFU-TLS / Tailscale WireGuard、当前 workspace 全量历史与新建会话自动同步（`G4=A`）、Guest 无本地会话依赖纯对话框与零其他插件污染（`G2=B`）、同等 Host 权限与原生打断透传（`G3=A` + `G5=B`）、多模态与文件持久化落盘 Host 隔离收件箱（`G6=C` + `G8=B`）、工作区范围附件代理与服务端附件解析（`FR-06`）、256-bit 一次性配对与跨重启无感续连（`G7=A`）以及四步原子一键急停（`FR-09`）。

---

## 2. Progress Dump（交付完成度 vs 验收完成度严格分账）

> 诚实原则：严格分开核算*交付完成度（产物是否存在）*与*验收完成度（实测闸门是否全绿）*，并把「本机自动化 + 真实 `dsh.cmd 0.3.0-rc.4` 本地双跑」与「物理第二台电脑现场实测（`T16b`）」清晰拆账，绝不混写。

### 2.1 Before vs After 全量量化对照

| 量化维度 | Before（进入 `S0` 前 · 基线 `39467d6`） | After（`v1.0.0` 终版实证态） | 验证依据与口径 |
|---|---|---|---|
| Git 分支与状态 | `feat/openllm-wiki-expert-skill`（`main` @ `d0cc491`） | `feat/spec-001-live-share-v1`（`main` 保持 `d0cc491`，绝不推远端） | `V01_GIT_NS` 实证；`T16a` 由 `scout-repo` 执行最终干净提交 |
| SpecKit 五件套规范 | `0 / 5` 文件 | `5 / 5` 文件完稿且与 Wave-3 / 实机探针完全对齐 | `V03`/`V04` 退出码 `0`，零断链 |
| 插件核心源码与封装 | `0` 个源码/封装/CLI 文件 | `7` 个 `src/*.js` + `lib/{index,client}.js` + `package.json` + `cordis.patch.yml` + `3` 个 `scripts/*.mjs`（零三方依赖） | 全部 UTF-8/LF，实测行数字节已入账 [TECHNICAL-MANUAL.md](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/deliverables/v1.0.0/TECHNICAL-MANUAL.md) |
| 自动化测试套件（`node --test`） | `0` 个用例 | `38 / 38` 全部通过（`fail 0`, `skipped 0`, `EXIT_CODE=0`；含 `S2` `25` 项 + `S3` Cordis `6` 项 + 双进程 E2E `7` 项） | `#55`/`#58`/`#59` 复跑实证（`~4.7–5.0 s`） |
| 3-Council 三模型异构会审（`S4`） | `0 / 2` 轮 | `3 / 3 UNANIMOUS PASS`（Round 1 `BLOCK/BLOCK/BLOCK` -> Round 2 `PASS/PASS/PASS`；`B01`–`B11` + `P0-1..R3-P1-1` 全部 `已解决`） | 详账见 [COUNCIL-REVIEW.md](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/deliverables/v1.0.0/COUNCIL-REVIEW.md)（`#46`/`#52`/`#59`） |
| 真实 `dsh.cmd 0.3.0-rc.4` 双跑联调 | `0` 次实机运行 | `PASS`：零告警加载 `lib/index.js`（`inject = []`）、完成真实 LLM 回合 `RSI_R4_LIVE_AGENT_OK`、验证 Host 重启复用 `tls-cert.json` 相同 `fingerprintSha256` 无感自动续连 | `#50`/`#60`/`#61` 真机 CLI 双跑实证 |
| 知识库、技能与总验收器（`S5`） | 仅初版未集成 | `wiki-lint` `0/0`、`check.py` `pass`、Playwright 实况双 UI 零报错与急停 `215.2 ms`、`verify-all.mjs --negative` 稳定退出码 `1` | `#30` 实证 + Phase B `--strict-deliverables` 终核 |
| 不可变交付包 `deliverables/v1.0.0/`（`S6`/`S7`） | `0` 个文件 | `4` 份手册/账本 + `1` 份零外链 `workbench.html` + `3` 张独立 SVG（及 Phase B 光栅 PNG + 全套 `evidence/*`） | 本轮终版落盘，待 `@verifier` Phase B 终核 |
| 交付完成度（`T01`–`T16` 总计 `16` 项） | `0 / 16`（`0%`） | `15.5 / 16`（`96.9%`：`T01`–`T15` + `T16a` 本地交付就绪，仅 `T16b` 物理第二台电脑现场报告待执行） | 仅按产物存在性核算 |
| 本地自动化与真实 DSH 验收完成度 | `0%` | `100%`（所有单机可运行闸门均达绿灯标准；最终 `V15`/`V16_COMMIT` 由 Phase B `@verifier` + `scout-repo` 收口签出） | 仅计具备退出码与实证的本地闸门 |
| 总体端到端验收完成度（含物理双机 `T16b`） | `0 / 16`（`0%`） | `15 / 16`（`93.8%`；`T16b` / `V16_PHYSICAL_2PC` 物理两机 `AC-01`–`AC-09` 为 `0 / 9` `PHYSICAL_2PC_PENDING`） | 未在第二台物理电脑实跑前绝不虚报 `100%` |

---

## 3. 全量任务状态矩阵（`T01`–`T16`）

| Task ID | 会话 | 负责角色 | 核心产物 | 检查 ID | 环境层级 | 终版状态 |
|---|---|---|---|---|---|---|
| `T01` | `S0` | `scout-repo` | 分支 `feat/spec-001-live-share-v1` 与北极星裁决（`#20`） | `V01_GIT_NS` | `LOCAL_REPO` | `DONE` |
| `T02` | `S0` | `scout-repo` | Node `v22.16.0`/Python `3.13.12`/Playwright/NIC 探针（捕获 `169.254.83.107` APIPA）与 DSH 扩展点核实 | `V02_ENV_PROBE` | `LOCAL_HOST` | `DONE` |
| `T03` | `S1` | `spec-architect` | `specs/001-dsh-live-share-v1/{prompt-pro-brief,critical-prompt}.md` | `V03_PROMPT_PRO` | `LOCAL_DOC` | `DONE` |
| `T04` | `S1` | `spec-architect` | `specs/001-dsh-live-share-v1/{spec,plan,tasks}.md`（已对齐 `B01`–`B11` 与真机探针） | `V04_SPECKIT_SDD` | `LOCAL_DOC` | `DONE` |
| `T05` | `S2` | `core-proto-sec` | `src/protocol.js` + `test/protocol.test.mjs`（`10/10`，含 `O(1)` 解析器 `32 ms` 与 `abort()`/崩溃清理） | `V05_UNIT_PROTO` | `LOCAL_UNIT` | `DONE` |
| `T06` | `S2` | `core-proto-sec` | `src/security.js` + `test/security.test.mjs`（含 `trackRequest` 急停强杀与 DER TOFU-TLS） | `V06_UNIT_SEC` | `LOCAL_UNIT` | `DONE` |
| `T07` | `S2` | `core-proto-sec` | `src/upload-quarantine.js` + `test/upload-quarantine.test.mjs`（7 道上传防线） | `V07_UNIT_UPLOAD` | `LOCAL_UNIT` | `DONE` |
| `T08` | `S2` | `core-proto-sec` | `src/attachment-proxy.js` + `test/attachment-proxy.test.mjs`（外区 `403` + 递归路径裁剪） | `V08_UNIT_PROXY` | `LOCAL_UNIT` | `DONE` |
| `T09` | `S3` | `runtime-host-client` | `package.json`、`cordis.patch.yml`、`lib/{index,client}.js`、`test/cordis-plugin.test.mjs`（`inject=[]`、安全默认 `client`、无会话挂载） | `V09_CORDIS_PKG` | `LOCAL_UNIT` | `DONE` |
| `T10` | `S3` | `runtime-host-client` | `src/host-service.js`、`scripts/start-host.mjs`（懒查找 Cordis 运行时、持久化 `tls-cert.json`、`/control/rebind` & `restart`） | `V10_HOST_SVC` | `LOCAL_DUAL_PROCESS` | `DONE` |
| `T11` | `S3` | `runtime-host-client` | `src/client-bridge.js`、`src/guest-dialog-html.js`、`scripts/start-guest.mjs`（单飞重连、粘性断连、离线 UI 零溢屏） | `V11_CLIENT_UI` | `LOCAL_DUAL_PROCESS` | `DONE` |
| `T12` | `S3` | `runtime-host-client` | `test/e2e-two-peer.test.mjs`（`7/7` 综合套件 + 真实双进程 CLI + `OPUS-01`/`OPUS-02`/`SONNET`/`P0-3` 回归） | `V12_E2E_LOCAL` | `LOCAL_DUAL_PROCESS` | `DONE` |
| `T13` | `S4` | 3-Council 三模型 | `Claude Opus 5.5` + `Claude Sonnet 5.5` + `Gemini Hydrogen XHigh` 两轮收敛 `3/3 PASS` + `COUNCIL-REVIEW.md` | `V13_COUNCIL_GATE` | `LOCAL_REVIEW` | `DONE` |
| `T14` | `S5` | `verifier` | `scripts/verify-all.mjs` + `--negative` + Playwright 实况双 UI / Workbench 截图与 SVG 转 PNG | `V14_VERIFY_ALL` + `V14_NEG` | `LOCAL_DUAL_PROCESS` + `BROWSER_PW` | `DONE（Phase B 终跑收口中）` |
| `T15` | `S6`/`S7` | `docs-manuals` + `workbench-builder` | `deliverables/v1.0.0/{PRODUCT-MANUAL,TECHNICAL-MANUAL,HANDOFF,COUNCIL-REVIEW}.md` + `workbench.html` + `diagrams/*.svg` + `README.md` | `V15_DELIVERABLES` | `LOCAL_DOC` + `BROWSER_PW` | `DONE` |
| `T16a` | `S7` | `scout-repo` | 分支 `feat/spec-001-live-share-v1` 干净本地提交（零杂文件，不推远端） | `V16_COMMIT` | `LOCAL_REPO` | `READY_FOR_COMMIT` |
| `T16b` | 现场 | 用户 + PC-A/PC-B | 物理两台电脑实测 `AC-01`–`AC-09` 日志回填与最终签收 | `V16_PHYSICAL_2PC` | `PHYSICAL_2PC` | `PHYSICAL_2PC_PENDING` |

---

## 4. 剩余待物理第二台电脑现场实测清单（`T16b`）

单机双进程、Playwright 与本机 `dsh.cmd 0.3.0-rc.4` 双跑*无法替代*真实两台物理电脑跨网卡、穿防火墙、经路由器/Tailscale 与第二台真机加载其他第三方插件的现场实测。请按以下 9 项逐条实测并留存退出码与日志：

1. *网络前置准备*：若测 Tailscale 路径，先在 PC-A 与 PC-B 登录激活 Tailscale（`S0` 探针发现本机 Tailscale 此前为 `169.254.83.107/16` 未登录 APIPA，激活后应获取 `100.64.0.0/10` 地址）；若测局域网路径，确认 PC-A 防火墙放行 TCP `8930` 入站且路由无 AP 隔离。
2. *`AC-01`（零其他插件隔离）*：在 PC-B 真实 DSH Desktop 预装至少 1 款第三方插件（本插件保持默认 `mode: client`），在 `Live Share` 纯对话框完成多轮对话，核验 PC-B 本地 Agent 与其他插件触发数为 `0`。
3. *`AC-02`（双网络连通与重启续连）*：分别跑通 LAN 具体 IP（TOFU-TLS）与 Tailscale `100.x.y.z` 直连，采样 20 轮首字节同步延迟 `P95 <= 500 ms`；重启 PC-A Host 验证同指纹无感重连；验证 `--host 0.0.0.0` 被拒。
4. *`AC-03`（全量自动同步）*：确认 PC-A 既有历史会话立即可见，PC-A 现场新建会话 `<= 2 s` 同步出现且双端 `seq` 一致。
5. *`AC-04`（同等权限与打断）*：从 PC-B 触发 Host 写文件或命令，双机交替并发发 `>= 20` 条消息 + `1` 次中途打断，确认零丢消息、零重复执行、`[Host]`/`[Guest]` 徽章清晰且打断透传 `TOOL_OUTCOME_UNKNOWN`。
6. *`AC-05`（多模态落盘 Host）*：从 PC-B 粘贴截图并上传 PDF 与代码文件，核对 PC-A `<workspace>/.dsh-live-inbox/<sid>/` 字节完整、Host Agent 可读、断网重连后文件仍在。
7. *`AC-06`（真实断网 10s 补洞）*：PC-A 持续长输出时断开 PC-B Wi-Fi `10 s` 再恢复，实测 `<= 5 s` 无感重连零丢字零重复。
8. *`AC-07` & `AC-08`（跨机安全负向）*：未配对第三设备探测 100% 拒绝；外区附件返回 `403`；运行 8 类恶意样本后复核 PC-A 源码目录 `git status` 严格干净。
9. *`AC-09`（现场一键急停）*：在 PC-A 控制台点击「一键急停」，实测 `<= 1 s` 切断 PC-B 屏幕且旧令牌永久被拒。

---

## 5. 全仓交付物与关键产物总索引（完整可点击 `file:///` 路径）

### 5.1 不可变交付目录 `deliverables/v1.0.0/`

- 离线单文件交互验收工作台：[workbench.html](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/deliverables/v1.0.0/workbench.html)
- 产品使用手册：[PRODUCT-MANUAL.md](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/deliverables/v1.0.0/PRODUCT-MANUAL.md)
- 技术参考手册：[TECHNICAL-MANUAL.md](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/deliverables/v1.0.0/TECHNICAL-MANUAL.md)
- 项目交接文档：[HANDOFF.md](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/deliverables/v1.0.0/HANDOFF.md)
- 三模型异构会审账本：[COUNCIL-REVIEW.md](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/deliverables/v1.0.0/COUNCIL-REVIEW.md)
- 独立架构与编排矢量图（及 Phase B 光栅图）：
  - [dependency-graph.svg](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/deliverables/v1.0.0/diagrams/dependency-graph.svg) · [dependency-graph.png](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/deliverables/v1.0.0/diagrams/dependency-graph.png)
  - [session-plan.svg](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/deliverables/v1.0.0/diagrams/session-plan.svg) · [session-plan.png](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/deliverables/v1.0.0/diagrams/session-plan.png)
  - [data-flow.svg](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/deliverables/v1.0.0/diagrams/data-flow.svg) · [data-flow.png](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/deliverables/v1.0.0/diagrams/data-flow.png)
- 自动化与 Playwright 实屏证据目录：
  - [verify-all.json](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/deliverables/v1.0.0/evidence/verify-all.json) · [verify-negative.json](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/deliverables/v1.0.0/evidence/verify-negative.json) · [workbench-verify.json](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/deliverables/v1.0.0/evidence/workbench-verify.json)
  - [host-control-live.png](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/deliverables/v1.0.0/evidence/host-control-live.png) · [guest-dialog-live.png](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/deliverables/v1.0.0/evidence/guest-dialog-live.png) · [workbench-desktop.png](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/deliverables/v1.0.0/evidence/workbench-desktop.png) · [workbench-mobile.png](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/deliverables/v1.0.0/evidence/workbench-mobile.png)

### 5.2 上游真源与 SpecKit 五件套

- 真源文档：[README.md](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/README.md) · [PRD.md](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/PRD.md) · [VISION.md](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/VISION.md) · [USER_DECISIONS.md](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/USER_DECISIONS.md)
- SpecKit 规范（`001-dsh-live-share-v1`）：[prompt-pro-brief.md](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/specs/001-dsh-live-share-v1/prompt-pro-brief.md) · [critical-prompt.md](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/specs/001-dsh-live-share-v1/critical-prompt.md) · [spec.md](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/specs/001-dsh-live-share-v1/spec.md) · [plan.md](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/specs/001-dsh-live-share-v1/plan.md) · [tasks.md](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/specs/001-dsh-live-share-v1/tasks.md)
- 领域知识库、专家技能与早期图解：[wiki/README.md](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/wiki/README.md) · [skills/dsh-live-share-expert/SKILL.md](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/skills/dsh-live-share-expert/SKILL.md) · [dsh-live-share-explainer-and-decisions.html](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/docs/explainer/dsh-live-share-explainer-and-decisions.html)

### 5.3 插件源码、脚本与测试套件

- 插件封装：[package.json](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/package.json) · [cordis.patch.yml](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/cordis.patch.yml) · [lib/index.js](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/lib/index.js) · [lib/client.js](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/lib/client.js)
- 核心模块：[src/protocol.js](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/src/protocol.js) · [src/security.js](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/src/security.js) · [src/upload-quarantine.js](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/src/upload-quarantine.js) · [src/attachment-proxy.js](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/src/attachment-proxy.js) · [src/host-service.js](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/src/host-service.js) · [src/client-bridge.js](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/src/client-bridge.js) · [src/guest-dialog-html.js](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/src/guest-dialog-html.js)
- 运行与总验收脚本：[scripts/start-host.mjs](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/scripts/start-host.mjs) · [scripts/start-guest.mjs](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/scripts/start-guest.mjs) · [scripts/verify-all.mjs](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/scripts/verify-all.mjs)
- 测试套件：[test/protocol.test.mjs](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/test/protocol.test.mjs) · [test/security.test.mjs](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/test/security.test.mjs) · [test/upload-quarantine.test.mjs](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/test/upload-quarantine.test.mjs) · [test/attachment-proxy.test.mjs](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/test/attachment-proxy.test.mjs) · [test/cordis-plugin.test.mjs](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/test/cordis-plugin.test.mjs) · [test/e2e-two-peer.test.mjs](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/test/e2e-two-peer.test.mjs)

---

## 6. 下一会话与物理双机现场实测接手命令（Copy-Paste 即跑）

```powershell
# 1. 进入仓库并确认分支与工作树状态
Set-Location 'c:\Git-repo-AI\6_Dev\DSH_Plugin\dsh-live-share'
git branch --show-current
git status --short

# 2. 复跑全部自动化单测、Cordis 集成与双进程 E2E（预期 38/38 pass，退出码 0）
npm test

# 3. 复跑总验收脚本严格模式与故意失败负向自证（正向退出码 0，--negative 退出码 1）
node scripts/verify-all.mjs --strict-deliverables
node scripts/verify-all.mjs --negative

# 4. 物理双机实测 · PC-A（Host）启动命令（请替换为实际 LAN 或已激活 Tailscale 100.x IP）
node scripts/start-host.mjs --host 192.168.1.80 --workspace "c:\Git-repo-AI\6_Dev\DSH_Plugin\dsh-live-share" --port 8930 --control-port 8931 --seed-demo
# 打开 PC-A 控制台：http://127.0.0.1:8931/

# 5. 物理双机实测 · PC-B（Guest）粘贴 PC-A 输出的 dshls://v1/... 配对串启动
node scripts/start-guest.mjs --pair "dshls://v1/..." --port 8932 --device-name "PC-B-Guest"
# 打开 PC-B 独立纯对话框：http://127.0.0.1:8932/
# 后续重启 PC-B 无需再传 --pair，直接运行 `node scripts/start-guest.mjs` 即可用 ~/.dsh/live-share/guest-state.json 无感自动续连
```
