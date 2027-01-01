# Prompt-Pro Brief — `dsh-live-share` 白话解释、提示词教程与互动拍板单页 HTML

## 原始提示词诊断（为什么原话容易让 AI 跑偏）

用户原话：
> 解释一下，或者我要如何写提示词让你能给我解释清楚？
> Please use a single HTML to show me examples like what we have done now, and ask me questions and let me pick answers or fill in my own answers
> use prompt-pro to refactor this prompt, then apply revised professional and critic thinking prompt, use any skill

原话同时包含三个真实诉求，但有四处易引发“AI 写长文/套旧模板”的缺口：
1. 未锁定“解释对象”：是指本轮刚建好的 4 层仓内资产（`VISION.md` / `USER_DECISIONS.md` / `wiki/` / `skills/dsh-live-share-expert/`），还是泛泛讲概念。
2. 未定义“什么叫解释清楚”：缺少禁黑话、先给直观两机例子、再给互动对照的硬门槛。
3. 未区分“新单页”与历史 `specs/014-liveshare-share/decision-workbench.html` 的冲突：旧页沿用 `G1–G5` 捆绑题且留有测试导出，直接照抄会把刚消除的编号冲突重新带回新仓库。
4. 未写清页面出口与验收标准：只说“let me pick answers or fill in my own answers”，未规定空态诚实度、导出格式、离线零外链、真实浏览器交互验收与负向用例。

---

## Prompt-Pro 五槽任务包

- **目标**：先以 `prompt-pro` + 批判性思维模板把用户诉求重构为无歧义执行指令，再应用该指令交付一份*单文件离线 HTML*（`docs/explainer/dsh-live-share-explainer-and-decisions.html`），同时达成三件事：
  1. 用白话、真实数字与可点击 SVG 图，把本轮在 `dsh-live-share` 已完成的 4 层工作及 4 个高危实证翻车例子讲透；
  2. 用“烂提示词 vs 重构提示词”对照 + 可实时勾选/编辑的提示词组装器，教会用户以后如何写提示词让 AI 讲清楚；
  3. 提供诚实空态的互动问答区（`E1–E3` 理解与偏好校准 + 与 `USER_DECISIONS.md` 1:1 对齐的 `G0–G8` 正式拍板区），每题支持点选或自由填写，并一键复制 Markdown / 一行拍板 / 下载 JSON。
- **验收**：
  1. 单文件 HTML 零外部 URL（无 CDN CSS/JS/字体）、零相对资源依赖，直接用 `file://` 离线打开可完整运行；
  2. 所有展示数字与仓库实测严格一致（`17,734` 纯汉字原始档案、`32,614` 全库纯汉字、`12` 实体、`3` 综合、`6` 推论、`20` 术语、`67` 段落、`9` 项 `G0–G8` 均以 `0 / 9` 空态起步），零编造数据；
  3. 真实 Playwright 无头浏览器自动化验证通过：首屏数字与流程图交互、4 个翻车例子“天真做法 vs 专家防线”切换、20 术语白话检索、提示词组装器实时渲染、全部 `E1–E3` + `G0–G8` 点选与自定义覆盖、复制摘要、下载 JSON、刷新 `localStorage` 恢复、清空归零、暗/亮主题切换、移动端 `390px` 零横向溢出、零 `pageerror`；
  4. 截取真实桌面端与移动端截图并由人工/视觉直接读图检查排版与可读性；
  5. 验收脚本附 `--negative` 故意失败用例且稳定返回非零退出码。
- **范围**：在 `dsh-live-share` 当前分支 `feat/openllm-wiki-expert-skill` 新增 `docs/explainer/prompt-pro-brief.md`、`docs/explainer/critical-prompt.md`、`docs/explainer/dsh-live-share-explainer-and-decisions.html`，并更新 `README.md` 索引行；临时验收脚本与截图落于对话临时目录/产物目录，不污染插件仓库。
- **不碰**：`VISION.md`、`USER_DECISIONS.md`、`wiki/`、`skills/dsh-live-share-expert/`、`specs/014-liveshare-share/`、`main` 分支、任何远端仓库，且不提前写任何插件业务源码。
- **输出**：`prompt-pro-brief.md` + `critical-prompt.md` + 单文件交互 HTML + Playwright 验收脚本（含正负例）与视觉检查确认 + 正文白话总览。

---

## 批判自审（先抓自己的 6 个潜在漏洞）

1. **绝不复用旧 `014` 的 `G1–G5` 编号**：必须 1:1 严格对齐 `dsh-live-share/USER_DECISIONS.md` 的 `G0–G8`，防止用户在网页里选完 `G1` 复制出来却与文档错位。
2. **绝不把“做成 HTML”当成“把 Markdown 粘进网页”**：必须用空间结构（架构图、双机翻车对比 SVG、实时提示词组装器、折叠术语译码器）替代大段文字墙；每一屏先给一句话结论与图，再给细节。
3. **绝不把建议阈值吹成实测结果**：`256 KiB`、`1 MiB`、`20 MB`、`<= 5 s` 等数字在页面中必须标注「来源/建议门槛，真机未测」；`dsh-live-share-expert` 状态必须诚实标注「结构就绪，能力增益未测」。
4. **绝不预填任何用户决定**：页面首次打开必须显示 `0 / 9`（`G0–G8`）与 `0 / 3`（`E1–E3`），不得读取或注入历史测试夹具 `decisions-export.json`。
5. **绝不为了炫技引入外链或文字乱飞**：遵循离线单文件原则，背景仅用极克制的低频呼吸/数据流点动画，文字与控件保持稳定可读，并尊重 `prefers-reduced-motion`。
6. **绝不跳过真浏览器验证与看图**：必须运行真实 Playwright 交互用例、负向用例，并实际打开截图检查有无重叠、截断或对比度问题。
