# Prompt-Pro Brief — `001-dsh-live-share-v1` 端到端交付重构

> 文档角色：`S1` 阶段入口任务包（Prompt-Pro Refactor + 批判自审）
> 所属分支：`feat/spec-001-live-share-v1`（基于已核验提交 `39467d6`，`main` 保持 `d0cc491` 不动）
> 唯一产品真源：[PRD.md](../../PRD.md)（`FROZEN_V1`、`G0–G8` 全量 `SIGNED_OFF`）与 [USER_DECISIONS.md](../../USER_DECISIONS.md)

---

## 1. 原始复合诉求诊断（为何未经重构直接开工必然翻车）

用户在 [PRD.md](../../PRD.md) 冻结后发起本轮全链路实施，期望把冻结需求经由 SpecKit 规格驱动开发（SDD：先锁规格、架构与任务矩阵，再进入实现与验收）、Zerg 多智能体并行波次、3-Council 三席独立会审、离线单文件验收 Workbench 与 Host/Guest 双机操作手册一次走通，交付可安装、可实测的 `dsh-live-share` `v1` 双模式一体插件。

若不先做 Prompt-Pro 约束重构就直接拆任务编码，存在五处高概率失真风险：

1. *验证层级混账风险*：本机自动化环境可以启动真实的双进程 HTTPS/WSS 节点与无头 Chromium 浏览器，但当前会话现场没有第二台物理电脑实时联机。若不把「本机双进程自动化验证」与「物理第二台电脑真机实测」严格拆账，很容易把本机自连绿灯冒充为两台真实物理电脑已通过 `P95 <= 500 ms` 与真实跨机网络验收。
2. *旧建议覆盖已签字决策风险*：仓库内 [decision-rules.md](../../skills/dsh-live-share-expert/references/decision-rules.md) 与历史草稿 `specs/014-liveshare-share/` 曾默认推荐「浏览器免装接入（`G2=A`）」「写操作逐次弹窗审批（`G3=B`）」「默认拒绝历史（`G4=B`）」「严格 FIFO 禁止打断（`G5=A`）」「断链自动删除上传（`G6=A/B`）」。但用户已于 `2026-12-26` 正式签字锁定 `G2=B`、`G3=A`、`G4=A`、`G5=B`、`G6=C`、`G8=B`。未经显式裁决说明，实现者或评审席极易按旧默认反推代码，导致实现偏离冻结 PRD。
3. *本机探针环境盲区风险*：`S0` 只读探针已查明本机 `Tailscale` 网卡当前处于 `169.254.83.107/16`（APIPA，即操作系统未拿到有效路由地址时自动分配的链路本地占位地址），而非可用的 `100.64.0.0/10` 网段；且本地 `spikes/sidebar-iframe/probe-plugin` 已证明 Guest 侧栏隔离面板只需注入 `['slots', 'sidebarRightTabs', 'sidebarRight']` 即可在结构上绕开本地会话与插件。若不把这两项实证写入冻结规格，网卡枚举会误推不可路由 IP，Client 端也可能误注 `sessions` 破坏零插件隔离。
4. *并行波次接口漂移与 ESM 阻塞风险*：Zerg 并行波次中，`core-proto-sec`（`S2`）与 `runtime-host-client`（`S3`）并行开发 8 个核心模块。若不先在 `plan.md` 冻结模块导出名、方法签名、常量阈值与 `"type": "module"` 落地顺序，双线合流必然出现字段错位或 `node --test` 无法解析 ESM `.js` 的阻塞。
5. *评审与验收走过场风险*：3-Council 若退化为单模型复述或各提各的意见不按同一批 blocker 收敛，评审等于无效；验收脚本若不内置故意失败负向用例（`--negative`），则无法证明绿灯不是假绿。

---

## 2. Prompt-Pro 五槽任务包

### 槽 1 · 输入（Input）

- 已冻结产品真源：[PRD.md](../../PRD.md)（`FR-01`–`FR-10`、`AC-01`–`AC-09`、6 条不可打破红线、Non-Goals）。
- 上游愿景与签字决策：[VISION.md](../../VISION.md)（`INV-1`–`INV-5` 与 `dsh-agentos` 独立正交边界）、[USER_DECISIONS.md](../../USER_DECISIONS.md)（`G0–G8` 全部 `SIGNED_OFF`）。
- 领域专家规则与反例库：[SKILL.md](../../skills/dsh-live-share-expert/SKILL.md)、[decision-rules.md](../../skills/dsh-live-share-expert/references/decision-rules.md)、[failure-cases.md](../../skills/dsh-live-share-expert/references/failure-cases.md)（`FC-01`–`FC-08`）、[glossary.md](../../skills/dsh-live-share-expert/references/glossary.md)。
- `S0` 实机只读探针事实（来自消息板 `#20`）：
  - 工作分支 `feat/spec-001-live-share-v1`（基于 `39467d6`），`main` 保持 `d0cc491`；
  - 历史工作区交接文档属于正交兄弟插件（`dsh-auto-restart`、`dsh-human-deep-thinking`、`dsh-agentos`），确立「保留工程治理纪律 + 采纳 `PRD.md` 产品北极星」；
  - 本机 Node `v22.16.0`、Python `3.13.12`、Playwright Chromium 可执行文件就绪；
  - 网卡实况：`以太网` `192.168.1.80/24`（LAN）、`Tailscale` `169.254.83.107/16`（APIPA 链路本地地址，未连入 `100.64.0.0/10`）、`127.0.0.1/8`（回环）、Hyper-V/WSL 虚拟网段；
  - `dsh-decision-tree` 与 `spikes/sidebar-iframe/probe-plugin` 已核实的 Cordis 宿主导出与 Client 侧栏 iframe 最小注入接口。

### 槽 2 · 输出（Output）

全部交付落盘在分支 `feat/spec-001-live-share-v1` 的以下目录边界内：

1. SpecKit 规格族（`specs/001-dsh-live-share-v1/`）：`prompt-pro-brief.md`、`critical-prompt.md`、`spec.md`、`plan.md`、`tasks.md`。
2. 零三方依赖插件源码（Node `>=22` 纯 ESM）：
   - 核心协议与安全隔离层：`src/protocol.js`、`src/security.js`、`src/upload-quarantine.js`、`src/attachment-proxy.js`；
   - 运行时与界面层：`src/host-service.js`、`src/client-bridge.js`、`src/guest-dialog-html.js`；
   - Cordis DSH 插件封装与双机启动脚本：`package.json`、`cordis.patch.yml`、`lib/index.js`、`lib/client.js`、`scripts/start-host.mjs`、`scripts/start-guest.mjs`。
3. 分层自动化测试套件（`test/`）：4 份核心单元测试 + `test/cordis-plugin.test.mjs` + `test/e2e-two-peer.test.mjs`。
4. 3-Council 两轮会审账本与独立总验收证据（含 Playwright 真浏览器交互与截图、故意失败 `--negative` 阴性自证）。
5. 不可变版本交付包（`deliverables/v1/`）：单文件离线验收 Workbench HTML + Host/Guest 双机安装配置与排障手册 + 物理第二台电脑真机实测执行清单。

### 槽 3 · 验收命令（Acceptance Commands）

以下每条命令必须真实运行并留存退出码与结构化输出，任何一条未通过均不得宣告阶段完成：

1. 核心单元与双进程 E2E 全量测试：
   - 命令：`node --test test/protocol.test.mjs test/security.test.mjs test/upload-quarantine.test.mjs test/attachment-proxy.test.mjs test/cordis-plugin.test.mjs test/e2e-two-peer.test.mjs`
   - 门槛：退出码 `0`，失败数 `0`，覆盖纯 Node 22 TLS 证书自签与指纹校验、50 KB PNG 像素头炸弹、符号链接逃逸、`CON.txt` 保留名、跨 workspace 附件 `403`、慢消费者 `256 KiB` 软降载与 `1 MiB` 硬驱逐、断网 `lastDurableSeq` 补洞、`<= 1 s` 原子急停与协议版本不匹配拒连。
2. 独立总验收器（正向 + 真浏览器 Playwright UI 交互 + 静态链接与编码核验）：
   - 命令：由 `S5` 独立验收脚本输出逐条 `{id, status, detail, evidence}`（涵盖 SpecKit 文档回读、源码/测试结果、Playwright 真实 Chromium 驱动 Guest 对话框与 Host 控制栏交互/上传/急停/390px 移动端零溢出及截屏尺寸字节门限）。
   - 门槛：正向模式退出码 `0`，零 `fail`，任何未实测项（如物理第二台电脑实测）明确标 `skip` 并附理由，严禁标 `pass`。
3. 验收脚本阴性自证（故意失败模式）：
   - 命令：同一总验收脚本以 `--negative` 故意破坏夹具模式运行。
   - 门槛：稳定返回非零退出码（`!= 0`）且准确报告预期 `fail` 项。
4. 物理第二台电脑现场验收（`T16b`，明确与本机验证隔离）：
   - 命令：在两台真实电脑分别执行 `node scripts/start-host.mjs --host <LAN_OR_TAILSCALE_IP> --workspace <dir>` 与 `node scripts/start-guest.mjs --pair <dshls://...>`，按 [tasks.md](./tasks.md) 中 `AC-01`–`AC-09` 物理真机清单采证。
   - 门槛：实机未运行前保持 `PHYSICAL_2PC_PENDING`，绝不冒充已签收。

### 槽 4 · 不碰（Out of Scope / Must Not Touch）

- 绝不修改已冻结的 [PRD.md](../../PRD.md)、[VISION.md](../../VISION.md)、[USER_DECISIONS.md](../../USER_DECISIONS.md) 与 `main` 分支（`d0cc491`）。
- 绝不修改用户真实 DSH 桌面配置目录（`C:\Users\yuhang\.dsh\profiles\desktop`）与宿主安装目录。
- 绝不修改同工作区兄弟仓库（`AgentOS`、`YuHang-DSH-Plugin-Repo`、`dsh-decision-tree`、`specs/014-liveshare-share` 等）。
- 绝不引入任何第三方 `npm` 运行时依赖或任何外部 CDN 资源（CSS/JS/字体）。
- 绝不执行 `git push` 推送远端，且 `git` 命令仅允许由 `scout-repo` 独占执行。

### 槽 5 · 失败预案（Top 3 Failure Modes & Detection）

| 编号 | 最可能失败的情形 | 现场检查方式 | 止损与处理动作 |
|---|---|---|---|
| `F1` | 纯 Node 22 手写 ASN.1 DER X.509 自签证书在 `tls.createServer` / `tls.connect` 握手时因编码细节（如整数补零、IPv4 4 字节 OctetString SAN、ECDSA DER 签名位串）被 OpenSSL 拒绝 | 在 `test/security.test.mjs` 中直接把生成的 `{ keyPem, certPem }` 载入真实 `tls.createServer` 并用 `tls.connect` 校验 `getPeerCertificate(true).fingerprint256` 一致性与伪造证书拒斥 | 立即用真实 TLS 握手错误码定位具体 DER 标签，修复并通过单测后才允许 `S3` 联调；连续 3 次失败则按停止规则冻结并上报诊断 |
| `F2` | Windows 环境下 `UploadQuarantine` 的符号链接测试因缺少管理员权限无法创建目录 symlink，或文件路径规范化在反斜杠与驱动器号上失效 | 在 `test/upload-quarantine.test.mjs` 中使用无需提权的 Windows Directory Junction（`fs.symlink(..., "junction")`）或预置逃逸路径夹具，同时检验 `lstat` + `realpath` 相对前缀断言 | 严禁用 `skip` 悄悄绕过符号链接防御验证；在 Windows 优先使用 junction 验证 `lstat().isSymbolicLink()` 与 `realpath` 逃逸拦截，并保留 Linux/POSIX 路径单元测试 |
| `F3` | `S2` 与 `S3` 并行实现出现导出名、字段名或错误码不匹配，导致 `e2e-two-peer.test.mjs` 集成失败 | 在 `plan.md` 锁定精确导出符号与入参/出参字典；`S3` 在 `S2` 发出 `[done-S2]` 后立即跑全量 `node --test` 暴露全部契约偏差 | 凡发现接口差异，先核对 `plan.md` 冻结契约，由违背契约一方修正；确需改契约时须经 `@coordinator` 与 `@spec-architect` 同步修订并 `@all` 通告 |

---

## 3. 批判自审（先抓自己的 6 条潜在漏洞）

1. *绝不把本机双进程通过说成物理两机通过*：即使本机用 `192.168.1.80` 启了两个独立 Node 进程跑完真实 HTTPS/WSS 与 Playwright，仍未经过真实路由器二层/AP 隔离、另一台机器的 Windows 防火墙与真实 Tailscale `100.64.0.0/10` 链路。本轮全部规格、任务表与验收台必须双轨分账：`LOCAL_VERIFIED` 与 `PHYSICAL_2PC_PENDING` 永远分离展示。
2. *绝不擅自违背用户已签字的 `G3=A` / `G4=A` / `G5=B` / `G6=C`*：虽然专家知识库默认倾向更保守的 `G3=B`（逐次弹窗）与 `G4=B`（默认藏历史），但用户已明示知晓并签字锁定同等权限、全量当前 workspace 同步、透传原生打断与 Host 持久化落盘。规格必须忠实实现用户签字意图，同时死守六条绝不可破的安全底线（禁通配绑定、禁明文免密、禁跨 workspace 附件泄露、禁上传越界污染源码/像素炸弹/SVG XSS、Guest 零其他插件污染、急停原子杀存量套接字）并在 Host UI 常驻「同等权限已连入」强警示。
3. *绝不漏掉 `S0` 探针刚抓到的 `169.254.83.107` APIPA 陷阱*：用户本机虽装了 Tailscale 虚拟网卡，但当前地址为 `169.254.83.107`（链路本地未就绪地址）。`listCandidateInterfaces()` 必须显式按 CIDR 判定：仅把 `100.64.0.0/10` 标为可用 `tailscale`，把 RFC1918 私网标为 `lan`，将 `169.254.0.0/16` 排除在默认可绑推荐之外，避免用户一键误选死地址。
4. *绝不让 Guest Client UI 通过「约定俗成」保证零插件*：必须利用 `S0` 从 `spikes/sidebar-iframe/probe-plugin` 核实的机制，在 `lib/client.js` 中把 Guest 面板的注入依赖硬性收窄为 `['slots', 'sidebarRightTabs', 'sidebarRight']`，绝不注入 `sessions` 或 `conversation`，并把全部对话渲染和网络请求隔离在指向 `127.0.0.1` 的独立 iframe 与回环桥内，做到结构级零污染。
5. *绝不省略 `permessage-deflate` 假排空、游标差一与异步上传二次幂等复检*：这三类隐蔽缺陷（对应 `FC-04`、`FC-08` 与 `RAW-02 P07`）不会在简单冒烟测试暴露，必须同时写死在 `spec.md` 协议层、`plan.md` 接口层与 `test/protocol.test.mjs` 单元测试中。
6. *绝不把 3-Council 做成形式主义*：评审必须按同一批 blocker 编号做首轮盲审与次轮逐条对账；若受宿主可用模型限制无法凑齐 3 个异构模型，必须在评审账本中诚实标注同源多视角警示，绝不冒充异构三模型共识。
