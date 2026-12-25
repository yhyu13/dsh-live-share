# dsh-live-share 产品使用手册（v1.0.0）

> 版本：`v1.0.0`（不可变交付目录） · 协议版本：`v1`
> 配套文档：[技术参考手册（TECHNICAL-MANUAL.md）](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/deliverables/v1.0.0/TECHNICAL-MANUAL.md) · [项目交接文档（HANDOFF.md）](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/deliverables/v1.0.0/HANDOFF.md) · [三模型会审账本（COUNCIL-REVIEW.md）](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/deliverables/v1.0.0/COUNCIL-REVIEW.md) · [离线交互验收台（workbench.html）](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/deliverables/v1.0.0/workbench.html) · [冻结产品需求（PRD.md）](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/PRD.md)

---

## 1. 一句话看懂 `dsh-live-share`

`dsh-live-share` 是一款*双模式一体*的 DeepSeek Harness（DSH）独立插件：在主力电脑（Host）上开启某一个工作区（workspace）的实时共享后，该工作区下的*全部历史会话与新建会话*会自动实时同步到另一台安装了本插件的电脑（Guest）；Guest 只需打开纯净的远端对话框即可直接发文字、粘贴截图或上传文件，*完全不触发 Guest 本机的 Agent、工作区与其他任何本地插件*，且所有图片、文件与产物统一持久化保存在 Host 电脑。

### 与 AgentOS（`dsh-agentos`）的解耦关系

`dsh-live-share` 不是 AgentOS 的一部分，而是与 `dsh-agentos` 并列、职责正交的同级 DSH 插件：

| 对比项 | `dsh-agentos`（AgentOS） | `dsh-live-share`（本插件） |
|---|---|---|
| 核心职责 | 单人 CEO 视角的多智能体组织编排、审查与长期记忆 | 两台电脑之间的实时会话共享、零插件纯对话接入与跨机安全防护 |
| 依赖关系 | 独立运行，不依赖 `dsh-live-share` | 独立运行，不依赖 `dsh-agentos` |
| 组合方式 | Host 可以只装原生 DSH + `dsh-live-share`；若 Host 同时运行 `dsh-agentos`，Guest 依然只需纯净对话框即可与 Host 上的 AgentOS 协作，不把 Guest 本地插件带入 Host | 停用或卸载 `dsh-live-share` 时，Host 的 AgentOS 与本地会话完全不受影响 |

### 适用与不适用场景

- *最适用场景*：
  1. 本人双机跨屏续聊：台式主力机（Host）保存完整代码库、密钥与 DSH 插件生态，笔记本或副机（Guest）开一个干净的对话窗随时发指令、贴截图或传参考文档。
  2. 与完全可信的同伴现场结对协作：同伴电脑只需安装本插件并以 Client 模式连入，不用在同伴机器复刻你的代码环境和插件配置。
- *明确不适用场景*（`v1.0.0` 边界）：
  1. 不可向不信任的陌生人、公共群聊分发配对串（Guest 拥有与 Host 同等的操作权限）。
  2. 不支持未安装本插件的普通浏览器直连，也不提供云端账号、云端聊天存档或第三方公网中继服务器。
  3. 不做远程桌面投屏（VNC/RDP）、音视频通话或局域网明文免密广播。

---

## 2. 两台电脑零废话上手教程（PC-A Host + PC-B Guest）

### 开始前只需确认两件事

1. *运行环境*：两台电脑均安装 `Node.js >= 22`（本插件*零第三方 npm 运行时依赖*，不需要 `npm install` 任何外部包）。
2. *网络连通方式（二选一）*：
   - *同局域网（LAN）*：两台电脑连在同一路由器或 Wi-Fi 下，且路由器未开启「AP 隔离」（设备间允许互访），PC-A 防火墙放行选定端口（默认 `8930`）。
   - *跨公网虚拟组网（推荐）*：两台电脑登录同一 Tailscale 或 ZeroTier 账号，互相能看到分配给虚拟网卡的专属地址（Tailscale 为 `100.64.0.0/10` 网段，如 `100.88.12.34`）。

> 说明：什么是 *TOFU-TLS*？全称「首次信任加密通道（Trust On First Use）」。局域网内不需要手动买域名或装证书，Host 会自动生成一把本地加密证书并把它的「数字指纹」塞进一次性配对串；Guest 首次配对时会把这把指纹永久锁死在本地，此后每次通信既全链路加密，又防局域网中间人冒充，而且全程零证书红屏弹窗。

---

### 第一步：在 PC-A（Host 主力机）启动共享并拿到配对串

打开终端，进入 `dsh-live-share` 目录，任选下面一种网络方式启动：

#### 方式 A · 同局域网（LAN）启动

先查清 PC-A 的局域网 IP（例如 `192.168.1.80`），执行：

```powershell
node scripts/start-host.mjs --host 192.168.1.80 --workspace "C:\path\to\your-project" --port 8930 --control-port 8931 --name "MyProject"
```

#### 方式 B · Tailscale / ZeroTier 跨网直连启动

先确认 PC-A 的 Tailscale 已登录并拿到 `100.x.y.z` 地址，执行：

```powershell
node scripts/start-host.mjs --host 100.x.y.z --workspace "C:\path\to\your-project" --port 8930 --control-port 8931 --name "MyProject"
```

> 提示：
> - 如果第一次演练想自动预置一条演示历史会话，可以在命令末尾追加 `--seed-demo`。
> - *严禁填写 `--host 0.0.0.0` 或 `--host ::`*——为防止误把共享端口暴露到所有未知网卡，程序会立即报错拒绝启动。
> - 启动成功后，终端会直接打印 4 项核心信息：共享工作区、`Host HTTPS/WSS` 监听地址、`Host Control UI`（默认 `http://127.0.0.1:8931/`，仅 PC-A 本机可访问），以及一串以 `dshls://v1/...` 开头的 *256-bit 一次性配对串*（默认 `120 s` 内有效，用过一次即废）。
> - 如果 `120 s` 过期了，不用重启进程：直接在 PC-A 浏览器打开 `http://127.0.0.1:8931/`，点「生成一次性配对串」再点「一键复制配对串」即可重新生成。

---

### 第二步：在 PC-B（Guest 访客机）配对并接入纯对话框

在 PC-B 打开终端，进入 `dsh-live-share` 目录，任选以下两种接入方式之一：

#### 方式 A · 命令行一步配对（最快）

把 PC-A 生成的 `dshls://v1/...` 完整粘贴到 `--pair` 参数中：

```powershell
node scripts/start-guest.mjs --pair "dshls://v1/..." --port 8932 --device-name "Guest-Laptop"
```

#### 方式 B · 先启动面板，在界面粘贴配对串

```powershell
node scripts/start-guest.mjs --port 8932 --device-name "Guest-Laptop"
```

启动后，在 PC-B 打开 `http://127.0.0.1:8932/`（或在已挂载本插件的 DSH 桌面端右侧栏点击 `Live Share` 标签页），把 `dshls://v1/...` 粘贴到顶部输入框并点击「配对并连接」。

#### 配对一次，后续自动无感续连

首次兑换成功后，PC-B 会把锁定的 TLS 证书指纹与专属设备令牌保存在本地配置目录状态文件（默认 `~/.dsh/live-share/guest-state.json`，不污染当前项目仓库，也可通过 `--state` 指定位置）。同时，PC-A 的证书与配对表也持久化保存在 `~/.dsh/live-share/<workspaceId>/`（同 IP 下重启 PC-A 会自动复用同一证书指纹）。之后你重启 PC-B、重启 PC-A 或切换 Wi-Fi，只要 PC-A 没有踢出该设备，直接运行 `node scripts/start-guest.mjs` 就会自动无感重连并补齐断网期间的消息，*不需要再次输入配对串*。

#### 在 DSH 桌面端以插件形态挂载（Cordis 模式）

插件根目录的 [cordis.patch.yml](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/cordis.patch.yml) 出于安全默认原则，预设为 `mode: client` 且 `autoStartHost: false`（确保在 Guest 电脑安装后绝不会误启 Host 或触碰 Guest 本地工作区）：

- 在 PC-B（仅作 Guest）保持默认 `mode: client`，无需打开任何本地工作区或本地会话，直接点击左侧栏 `Live Share` 入口即可打开隔离的纯对话框面板（指向本机 `http://127.0.0.1:8932/`），设置页也会自动隐藏 Host 控制面板，*结构上完全不接触 PC-B 的本地会话、本地 Agent 与其他已装插件*。
- 在 PC-A（作为 Host）将配置切为 `mode: host`（或 `mode: dual` 且 `autoStartHost: true`）并指定 `host` 为具体网卡 IP，通过 DSH 设置页的「Live Share 共享控制」管理在线切换网卡、生成配对串与一键急停。
- 本地私有仓库试用提示：在发布到公共插件源之前，可在真实 DSH CLI 中通过 `dsh headless --patch <本地路径>/lib/index.js`（或本地 patch 清单）直接挂载调试；待后续发布后才使用 `dsh plugin add` 安装。

---

### 第三步：日常协作（发消息、粘贴截图、传文件到 Host）

连上后，PC-B 的界面只保留最干净的对话操作：

1. *自动同步全部会话*：左侧会话栏会立即列出 PC-A 当前共享工作区的*全部历史会话*；如果 PC-A 现场新建了一条会话，PC-B 会在 `<= 2 s` 内自动刷新出现。PC-B 也可以点击 `+ 新建会话` 直接在 Host 创建新会话。
2. *收发文字与来源辨认*：输入框按 `Enter` 发送、`Shift + Enter` 换行。每条消息卡片左上角都会带不可伪造的来源徽章——`[Host]` 代表主机本地发言，`[Guest]` 代表远端设备发言，谁说了什么一目了然。
3. *粘贴截图与上传文件（全部落盘 Host）*：
   - 截图后在输入框直接按 `Ctrl + V` 粘贴；
   - 或点击「上传图片/文件」按钮选择文件；
   - 或直接把文件从文件夹拖进输入框虚线区域。
   - 合法文件上传后，界面会提示「已落盘 Host」并显示相对路径；所有文件统一持久化保留在 PC-A 的 `<workspace>/.dsh-live-inbox/<sessionId>/` 目录中，Host 的 Agent 与工具可直接读取，*断开连接后也不会被自动删除*。
4. *随时打断生成*：Host 正在输出长回复或跑任务时，双方都可以直接发新指令或点击「打断 / 停止」透传原生 DSH 中止逻辑。若打断瞬间正好有工具在执行中，消息卡片会醒目标出 `TOOL_OUTCOME_UNKNOWN` 徽章，提醒你核查工具实际落盘状态。

---

### 第四步：Host 一键急停与踢出单个设备

随时在 PC-A 打开 `http://127.0.0.1:8931/`（Host 共享控制台）：

1. *常驻态势警示*：只要有 Guest 连入，顶部醒目警示条会立刻切换为「同等权限已连入」并显示活跃连接数。
2. *踢出单个设备*：在「已配对与在线 Guest 设备」列表中找到目标设备，点击右侧红色「踢出设备」按钮，仅断开并作废该台设备，不影响其他已配对设备。
3. *原子一键急停*：点击页面下方「一键急停（停止共享）」红钮，系统会在 `<= 1 s` 内严格按四步止损：
   - 先把全部设备令牌与未用配对串写入本地吊销表并落盘；
   - 立即强杀所有在线 WebSocket 连接与正在传输的上传流；
   - 拦截所有使用旧令牌的新连接与自动重连尝试；
   - 记录仅含时间、动作与设备编号的精简审计日志（不记录密码与聊天正文）。

急停后 Guest 顶部状态胶囊会立即变红并提示「连接已停止（被 Host 急停或踢出）」；若以后需要重新开启共享，可在 PC-A 控制台点击恢复共享（或调用 `POST /control/restart` / 重启 Host 服务）并生成新配对串。

---

## 3. 安全须知与不可妥协的红线提示

### 使用前必须了解的两项高便利决策

按用户已签字的 [USER_DECISIONS.md](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/USER_DECISIONS.md) 规范，本插件为你选择了*最顺手但高信任*的协作档位：

1. *同等权限（`G3=A`）*：已配对的 Guest 在当前工作区拥有与 Host 本人*完全同等*的触发权限——不仅能聊天，还能让 Host Agent 读写工作区文件、运行 Shell 命令、调用 Host 已装插件（含 `dsh-agentos`）。
2. *全量自动共享当前工作区（`G4=A`）*：共享开启后，当前工作区下的全部历史会话和新建会话会自动同步给已配对 Guest，插件层不对聊天文本做内容脱敏（脱敏归 DSH 自身）。

### 系统为你兜底的 6 条硬红线

即使在高权限协作模式下，以下 6 条底线由代码强制执行、绝不可绕过：

1. *严禁裸奔监听*：拒绝 `0.0.0.0` 和 `::`，拒绝未配对设备接入，拒绝 URL 查询串带 `?token=`。
2. *全程加密防窃听*：局域网强制走证书指纹锁定的 TOFU-TLS，跨网复用 Tailscale WireGuard，防局域网中间人冒充。
3. *绝不跨工作区串库*：Guest 只能读取当前共享工作区内的附件；任何指向 Host 其他未共享工作区的附件请求一律返回 `403` 拒绝。
4. *上传绝不污染源码目录*：Guest 上传的文件只允许写入 `<workspace>/.dsh-live-inbox/<sessionId>/`，强制拦截 `../` 路径穿越、Windows 保留名、符号链接逃逸、超过 `20 MB` 的文件、伪装扩展名、可执行脚本/SVG/HTML，以及超 `8192 px` 或 `25,000,000 px` 总像素的图片炸弹。
5. *Guest 零本地插件污染*：PC-B 只运行隔离对话框与回环桥，绝不唤醒 PC-B 本地 Agent 或其他插件。
6. *急停必杀活连接*：点击急停或踢人绝不只作废令牌，而是同步撕毁底层网络连接和在途上传流。

### 日常使用三条铁律

- *只给可信人*：把 `dshls://v1/...` 当作你主力电脑的临时遥控钥匙，只发给自己第二台设备或完全可信的搭档。
- *不发公共频道*：不要把配对串截图或粘贴到公开群聊；即使单次兑换即废，暴露在 `120 s` 窗口内仍可能被抢先兑换。
- *离席即急停*：协作结束或切换至咖啡厅/公司公共 Wi-Fi 前，点一下「一键急停」或 `Ctrl+C` 关闭 Host 服务。

---

## 4. 常见问题排查（FAQ）

| 常见现象 | 原因说明 | 解决办法 |
|---|---|---|
| Host 启动报错 `WILDCARD_BIND_FORBIDDEN` | 传入了 `--host 0.0.0.0`、`::` 或 `*` | 改填具体网卡 IP（例如局域网 `192.168.1.80` 或 Tailscale `100.x.y.z`），启动日志底部也会列出本机候选网卡列表 |
| Tailscale 网卡显示 `169.254.x.x` 且未被默认选中 | `169.254.0.0/16` 是 Windows 链路本地占位地址（APIPA），说明 Tailscale 尚未登录或未连接成功 | 在 PC-A 与 PC-B 登录并启用 Tailscale，确认拿到 `100.64.0.0/10` 网段 IP 后再绑定；或改用局域网 IP |
| 配对提示 `TICKET_EXPIRED` 或 `TICKET_ALREADY_USED` | 一次性配对串默认 `120 s` 过期，且兑换一次立即作废 | 在 PC-A 控制台 `http://127.0.0.1:8931/` 点「生成一次性配对串」重新获取 |
| 配对或重连报 `TLS_FINGERPRINT_MISMATCH` | Host 更换了绑定的 IP 重新生成了证书，或当前网络存在中间人篡改连接 | 若是你本人主动切换了 Host 网卡 IP 或清除了 `~/.dsh/live-share/<workspaceId>/tls-cert.json`，请在 PC-A 重新生成配对串并在 PC-B 顶部点「配对设置」重新配对；若未做上述改动却出现此报错，请立即检查当前 Wi-Fi 安全并停止连接 |
| 局域网两台电脑连不上（超时） | 常见于 PC-A Windows 防火墙拦住了入站端口 `8930`，或路由器开了 AP 隔离 | 在 PC-A 防火墙放行 TCP `8930` 入站（仅限专用网络），或改用 Tailscale 组网直连 |
| 上传图片或文件提示被拒绝 | 触发了上传隔离防线：单文件超过 `20 MB`、文件是 `.svg`/`.html`/`.exe`/`.sh`/`.ps1` 等活跃或可执行内容、修改了后缀伪装成图片、文件名是 `CON.txt` 等 Windows 保留名、或图片尺寸超过 `8192 px` / `25M` 像素 | 检查文件大小与真实格式；需要传网页源码或脚本片段时，可改用纯文本 `.txt`/`.md`/`.js`/`.py` 或直接在对话框粘贴代码块 |
| 笔记本合盖或 Wi-Fi 断了 10 秒，会丢消息吗？ | 不会。Guest 端内置按最后确认序号（`lastDurableSeq`）自动重连补洞机制 | 网络恢复后等待数秒自动重连，断网期间 Host 产出的完整消息会自动按顺序无缝补齐，零丢字、零重复 |
| 怎么确认 PC-B 本机装的其他 DSH 插件没有被误触发？ | PC-B 的插件客户端在代码结构上仅注册右侧栏独立 iframe 槽位，不注入 `sessions` 或 `conversation`，也不接触 PC-B 本地 Agent | 也可参考 [技术参考手册](file:///C:/Git-repo-AI/6_Dev/DSH_Plugin/dsh-live-share/deliverables/v1.0.0/TECHNICAL-MANUAL.md) 运行 `npm test` 查看 `test/cordis-plugin.test.mjs` 中的零触发陷阱断言，并在真机实测时检查 PC-B 本地插件日志 |
