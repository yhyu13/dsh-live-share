---
type: conclusion
claim: "远端上传必须落物理隔离区并按魔数与尺寸上限校验防逃逸"
status: solid
confidence: fact
evidence_sources:
  - "[[raw/documents/03-remote-agent-security-and-upload-quarantine.md#L65-L79]]"
  - "[[raw/documents/01-dsh-host-session-and-remote-architecture.md#L37-L39]]"
related_entities:
  - "[[entity/quarantine-upload-inbox]]"
  - "[[entity/cross-session-attachment-blast-radius]]"
  - "[[entity/provenance-taint-and-capability-gate]]"
falsification_condition: "当 v1 范围完全关闭多模态与文件上传功能（仅允许纯文本输入），或上传字节流完全停留在无磁盘落盘的内存中且由独立隔离沙箱进程解析解码时，本落盘隔离约束部分变更"
strongest_dissent: "在仅需向视觉大模型传几张屏幕截图的简单场景中，直接将小体积内存 Buffer 经安全校验后喂给模型而不落盘，可比维护本地隔离收件箱更轻量且零磁盘残留"
updated: 2026-12-25
---

# 远端上传必须落物理隔离区并按魔数与尺寸上限校验防逃逸

### 核心主张声明 (Claim Statement)
凡开放 Guest 多模态与文件上传（`G6`），字节流必须落入与 workspace 源码树物理隔离的专属收件箱，由服务端随机重命名、封杀符号链接与 Windows 保留名、核验二进制魔数与解码前图像像素上限，并禁止同源渲染 SVG/HTML。

### 论证链条 (Chain of Reasoning)
1. **经验现象 (Observation)**：OWASP File Upload Cheat Sheet 系统记录了扩展名/MIME 伪造、路径穿越、符号链接逃逸、SVG Stored XSS、解压炸弹与图像像素洪水 OOM 六大高危攻击面；本地 `dsh-api-session-controller/README.md#L140` 明确承认原生图片字节限制不校验解码宽高与像素总数，而本地 `dsh-sync-kit/plugin/shadow/src/uploads.js` 亦暴露了 Windows 尾点剥离与 `CON/NUL` 设备名陷阱（见 [[raw/documents/03-remote-agent-security-and-upload-quarantine.md#L65-L79]] 与 [[raw/documents/01-dsh-host-session-and-remote-architecture.md#L37-L39]]）。
2. **机制演绎 (Deduction)**：若上传文件直写 Host workspace 源码目录或轻信客户端文件名与 `Content-Type`，单次构造的 `../.git/hooks/`、`.svg` 或 `50 KB` 超大分辨率 PNG 即可造成源码覆写、同源 XSS 或宿主 OOM 崩盘；只有 [[entity/quarantine-upload-inbox]] 的七道纵深边界联动 [[entity/provenance-taint-and-capability-gate]] 才能同时守住磁盘安全与解析稳定。
3. **备选解释排除 (Alternative Rejection)**：仅限制单文件体积上限（如 `≤ 20 MB`）完全防不住几十 KB 级别的 SVG XSS、路径穿越覆盖、Zip Bomb 与图像像素洪水炸弹。

### 证伪条件与失效边界 (Falsification Boundary)
若 `G6`/`G8` 决定 v1 首版仅交付纯文本闭环而彻底关闭文件与图片上传端点，则文件落盘攻击面暂不激活；若仅支持小尺寸图片纯内存透传不写磁盘，可免除磁盘路径穿越项，但二进制魔数校验、像素上限预检、SVG 禁直显与内容污点标记依然不可豁免。

### 铁人反方论据 (Steel-man Counter-Argument)
反方最强辩护指出：对于只需上传一张剪贴板截图的轻量多模态需求，直接在内存中完成 PNG/JPEG 头魔数与像素尺寸校验后转交模型接口，不仅比在本地磁盘建 `.dsh-live-inbox/<sessionId>/` 更简单，还天然避免了磁盘路径逃逸与断链残留垃圾清理问题。该思路非常适合 `G6=A` 的“仅进模型上下文”模式；但一旦需求包含需供 Host 工具只读读取的大文档/日志（`G6=B`/`C`），物理隔离收件箱即成为不可妥协的硬前提。

### 采纳代价与代偿 (Cost & Trade-offs)
必须引入服务端流式接收、临时 `.part` + SHA-256 原子提交、魔数与图像头解析器、单会话配额限制以及含八类恶意样本的自动化负向验收测试，显著增加首次上线的研发与安全验证投入。
