# 人工复核协议与空白裁决表（Step 6）

> **强制铁律：禁止代理签字。** 本文件用于由*未参与本技能撰写的独立人类复核人*核验术语忠实度、证据真实性与决策规则可反驳性。任何 AI Agent 均严禁填写“复核人”“复核日期”“独立复核发现”或最终“裁决”栏位。

## 1. 独立人工复核操作步骤

1. **独立抽样**：复核人从 [专业术语表](glossary.md) 中任选 `>= 2` 个术语，并从 [决策规则](decision-rules.md) 中任选 `>= 1` 条规则。
2. **溯源核查**：脱离本技能转述，直接打开下方预索引的原始研究档案、`VISION.md`、`USER_DECISIONS.md` 或底层源码文档，核对原句、数值、边界与上下文是否一致。
3. **主动尝试反驳**：针对所选规则，刻意寻找能推翻该建议的真实反例、未覆盖前提或过度外推之处。
4. **分级处置**：
   - 有依据支持的结论标为通过；
   - 缺乏原始实据支撑的支持意见或反驳猜想均不得拍脑袋定性，一律记入 **`待补`**；
   - 出现事实失真、偷换口径、越权预决或遗漏高危漏洞时记为 **`退回`**，并同步记入 [错账与回归记录](../evals/error-ledger.md)。

---

## 2. 预索引原句与证据定位表

以下精选 8 条支撑本技能核心判断的关键主张及其精确**证据定位**，供复核人快速抽查起跳：

| 抽查编号 | 技能内核心主张 / 关键原句摘录 | 证据定位（直接打开核对） | 推荐反驳测试方向 |
|---|---|---|---|
| `HR-01` | 本地 `.scratch` 拆包树中可运行的官方 `liveshare` 包数为 `0`，但具备六大底层原语包；两机真实运行态版本仍属 `未核实` | [RAW-01 P01–P02](../../../wiki/raw/documents/01-dsh-host-session-and-remote-architecture.md#L13-L15)；[VISION.md](../../../VISION.md#L168-L175) | 核对两台实测电脑是否已安装新版桌面 DSH 且实际内置可启用 `liveshare` |
| `HR-02` | 原生 `session.attachment` 过单会话权限检查后既不校验会话存在也不校验附件归属，直接读全局 `AttachmentStore`；`/api/file` 无目录限制且发 `immutable` | [RAW-01 P09–P10](../../../wiki/raw/documents/01-dsh-host-session-and-remote-architecture.md#L37-L39)；[推论：透传附件引发全库泄露](../../../wiki/conclusion/session-attachment-rbac-leaks-across-sessions.md) | 核对上游最新 `dsh-api-session-controller` 是否已修复按会话校验附件归属 |
| `HR-03` | `dsh-host-webserver` 严禁绑定通配地址 `0.0.0.0`/`::`，TLS 缺失或密钥不匹配时 fail-closed 不降明文，且不自动签发证书 | [RAW-01 P12–P13](../../../wiki/raw/documents/01-dsh-host-session-and-remote-architecture.md#L47-L49) | 核对多网卡与 IPv4 映射通配地址边界描述是否与宿主文档一致 |
| `HR-04` | 有副作用的智能体协作违背 CRDT 交换律与并半格前提，必须采用 Host 单一权威写者定序器（`INV-1`） | [RAW-02 P01–P05](../../../wiki/raw/documents/02-realtime-authority-transport-and-backpressure.md#L13-L21)；[推论：有副作用智能体必须采用单写者](../../../wiki/conclusion/side-effectful-agent-requires-single-writer.md) | 尝试构造“仅纯文本无工具或仅客户端草稿合并”的边界，检查规则是否明确说明失效范围 |
| `HR-05` | 局域网明文 `http://192.168.x.x` 触发 W3C 非安全上下文，瘫痪 `navigator.clipboard`、`crypto.subtle`、`Secure` Cookie 与 `wss://` | [RAW-02 P18–P20](../../../wiki/raw/documents/02-realtime-authority-transport-and-backpressure.md#L67-L75)；[推论：LAN HTTP 阻断安全上下文](../../../wiki/conclusion/lan-http-breaks-browser-secure-context.md) | 核对 DOM `paste` 事件降级与非浏览器桌面客户端（`G2=B`）下的边界是否表述公允 |
| `HR-06` | `permessage-deflate` 写回调完成不代表对端收到；Cookie 过期只阻新请求、已建 WebSocket 会一直存活，急停须先写吊销表再 `socket.destroy()` | [RAW-01 P15, P20](../../../wiki/raw/documents/01-dsh-host-session-and-remote-architecture.md#L53-L71)；[RAW-02 P13, P22](../../../wiki/raw/documents/02-realtime-authority-transport-and-backpressure.md#L45-L79) | 核对 `dsh-api-gateway` 与 `dsh-client-remote-connection` 原始文档中的已知局限表述 |
| `HR-07` | 零插件 Guest（`INV-2`）仍可经直接提示或上传文档二阶注入触发 Host 困惑代理人越权；`withInitiator` 不构成授权且跨边界失效；`UserMessage` 仅单 `MessageSource` | [RAW-01 P17–P18](../../../wiki/raw/documents/01-dsh-host-session-and-remote-architecture.md#L61-L63)；[RAW-03 P01–P10](../../../wiki/raw/documents/03-remote-agent-security-and-upload-quarantine.md#L13-L45) | 核对 100% 本人双机自用（`G3=A`）场景下是否被不合理地一刀切否定 |
| `HR-08` | 原生图片字节上限不校验解码宽高与像素总数；Windows 有尾点剥离与 `CON/NUL` 保留设备名；历史 `decisions-export.json` 为 Playwright 夹具而非用户拍板 | [RAW-01 P10](../../../wiki/raw/documents/01-dsh-host-session-and-remote-architecture.md#L39)；[RAW-03 P16, P20](../../../wiki/raw/documents/03-remote-agent-security-and-upload-quarantine.md#L69-L77)；[USER_DECISIONS.md](../../../USER_DECISIONS.md#L377-L385) | 核对 `USER_DECISIONS.md` 溯源行号与 `G0–G8` 全 `PENDING` 状态是否严格守住 |

---

## 3. `待补` 与 `退回` 判定标准

- **记为 `待补`（需补充证据或收窄表述后复核）**：
  - 技能中的某条工程推断缺乏清晰的“原文事实 vs 推断”分界标记；
  - 复核人提出合理竞争解释或边界反例，但手头尚无真机命令或源码证据证实，需补充最小区分实验后再定论；
  - 建议参数（如 `256 KiB` 软阈值、`8192 px` 分辨率上限）未显式标清“建议值/可调值”。
- **记为 `退回`（阻断生效，必须返工修订并记入错账）**：
  - 出现事实篡改、断章取义或将“未核实运行态事项”写成“已确认事实”；
  - 越权替用户拍板任一 `G0–G8` 闸门，或将测试夹具 `decisions-export.json` 视作用户签字；
  - 把建议量化验收门槛冒充为已跑出的真机实测结果；
  - 遗漏关键安全漏洞面（如放任原生 `session/attachment` 透传、忽略像素炸弹或急停未杀存量 WS）；
  - 将评测题面或评分细则泄露写入 [主文](../SKILL.md) 运行指令；
  - 出现代理代签本表或结构校验脚本 `check.py` 报错。

---

## 4. 空白人工抽查与裁决签字表（仅限人类填写）

> 以下栏位刻意保持空白待独立人类复核人填写；任何 Agent 不得填写或修改签字状态。

| 复核序号 | 抽查对象（术语名或规则编号） | 复核人 | 复核日期 | 独立溯源核查与反驳尝试记录 | 需收窄结论或待补证据 | 单项结论（通过 / 待补 / 退回） |
|---|---|---|---|---|---|---|
| 1 | `待人工填写（术语 #1）` | `待人工填写` | `待人工填写` | `待人工填写` | `待人工填写` | `待人工填写` |
| 2 | `待人工填写（术语 #2）` | `待人工填写` | `待人工填写` | `待人工填写` | `待人工填写` | `待人工填写` |
| 3 | `待人工填写（决策规则 #1）` | `待人工填写` | `待人工填写` | `待人工填写` | `待人工填写` | `待人工填写` |

### 最终复核裁决（空白待签）

- **总体裁决（勾选或填写：`通过` / `待补` / `退回`）**：`待人工填写`
- **需优先整改或收窄条款**：`待人工填写`
- **复核人签名与日期**：`待人工填写（严禁代理签字）`
