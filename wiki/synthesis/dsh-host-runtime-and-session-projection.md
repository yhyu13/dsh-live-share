---
type: synthesis
topic: "DSH 宿主运行时、事件投影与跨会话附件隔离张力"
entities:
  - "[[entity/append-only-event-sourced-session]]"
  - "[[entity/host-authoritative-sequencer]]"
  - "[[entity/zero-plugin-guest-isolation]]"
  - "[[entity/cross-session-attachment-blast-radius]]"
  - "[[entity/idempotent-cursor-gap-replay]]"
status: solid
updated: 2026-12-25
---

# DSH 宿主运行时、事件投影与跨会话附件隔离张力

### 核心张力与权衡 (Core Tension & Trade-offs)
在将 DSH 本地工作区会话向另一台电脑实时投影时，系统同时面对三组无法仅靠单一接口调通解决的结构性张力：
- **零摩擦全自动共享 vs 历史敏感数据与附件全库放大**：直接复用原生控制器权限可以极快拉通列表与附件展示，但会同时引爆 [[entity/cross-session-attachment-blast-radius]] 与历史凭据外泄风险（映射 `G4`）；
- **原生事件溯源复用 vs 瞬时流式与冷会话激活边界**：[[entity/append-only-event-sourced-session]] 天然提供不可变序号日志，但列表查询不可唤醒冷 Agent、同步读取 API 已被弃用、瞬时打字机流不能写进持久序号；
- **复用官方生态 vs 零插件薄客户端边界**：`.scratch` 拆包树中可运行的官方 `liveshare` 包为 `0`，且浏览器远程连接组件默认授以完整 Owner 身份，直接套用会击穿 [[entity/zero-plugin-guest-isolation]]（映射 `G0` 与 `G2`）。

### 交互动力学分析 (Interaction Dynamics)
[[entity/append-only-event-sourced-session]] 的追加日志与 `SessionSeq` 单调坐标为 [[entity/host-authoritative-sequencer]] 提供了天然的线性定序底盘，并经由 [[entity/idempotent-cursor-gap-replay]] 的“先订阅缓冲、后尾页补洞”模式向 [[entity/zero-plugin-guest-isolation]] 投射一致视图。然而，一旦实现方为贪图开发捷径将原生 `session/attachment` 或 `SessionMediaReferences` 透传给 Guest，原本在会话列表层精心构建的白名单隔离会被瞬间绕过——单个会话权限即等价于整个 Host 图片附件仓库的任意读取权，形成严重的 [[entity/cross-session-attachment-blast-radius]]。因此，共享插件必须在 `dsh-live-share` 边界内重封受控的会话级媒体只读代理，同时与 `dsh-agentos` 保持独立同级插拔关系，防止跨机网络攻击面反向污染组织编排内核。

### 模式矩阵 / 方案对比 (Matrix & Comparative Analysis)
| 维度 | 自研薄共享平面 + 受控代理 ([[entity/host-authoritative-sequencer]]) | 直接透传原生远端控制接口 ([[entity/cross-session-attachment-blast-radius]]) |
| --- | --- | --- |
| 附件与历史隔离 | 按白名单会话事件校验归属，彻底切断跨会话全库读取 | 授予任一会话 `session/attachment` 即暴露全 Host 图片仓库 |
| Guest 零插件保障 | Host 输出专用极简对话页，天然零本地插件污染 | 依赖未核实的官方包或原生桌面端静默插件开关 |
| 冷热会话性能 | 复用 `session.list` 缓存头，不唤醒冷 Agent；按 `last-seq` 补洞 | 若误调已弃用 `snapshotEvents()` 易引发大历史内存抖动 |
| 维护代价 | 需独立维护共享路由、受控前端页与协议版本握手 | 前期少写样板代码，但高危策略粒度受上游黑盒限制 |

### 衍生原子推论 (Derived Conclusions)
- 见推论: [[conclusion/side-effectful-agent-requires-single-writer]]
- 见推论: [[conclusion/session-attachment-rbac-leaks-across-sessions]]
