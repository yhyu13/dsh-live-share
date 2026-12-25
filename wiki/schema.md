# OpenLLM-Wiki 元数据与内容规范 (Schema Contract · dsh-live-share 知识库)

本文档承袭 `YuHang-OpenLLMWiki` 模板契约，定义了 `dsh-live-share/wiki/` 中各级知识卡片的元数据格式（YAML Frontmatter）、正文必选结构及 `bin/wiki-lint.mjs` 刚性校验约束。所有在此知识库中读取、编译或扩充内容的 AI Agent 与人类协作者均必须遵循本规范。

---

## 0. 原始专家档案 (raw/documents/*.md)

`raw/documents/` 存放经过源码核对与权威文献交叉验证的高密度原始研究档案，是全部实体卡、综合卡与原子推论的唯一溯源底层：

- 必须采用段落编号 `[P01]`、`[P02]`、… 以便下游按精确段落与行号引用（供 `conclusion/*.md` 的 `evidence_sources` 以及 `expert-thinking-distiller` 逐段拆解）。
- 本地 DSH 事实必须附带真实本地路径与行号；外部标准与安全文献必须附带核实过的规范 URL 与来源分级标记 `[来源: 级-标识]`（0 级数学/公认定律、1 级标准/RFC/规范、2 级权威安全/厂商文档/学术论文、3 级官方博客与交叉验证文档）。
- 凡未经实机命令或一手源码证实的条目，必须显式标注 `未核实`。
- 不替用户提前拍板 `../USER_DECISIONS.md` 中处于 `PENDING` 状态的 `G0–G8` 闸门，仅提供决策所需的机理、反例与权衡依据。

---

## 1. 概念实体 (entity/*.md)

实体卡是知识库中的原子概念定义，并与 `canonical-terms.json` 中的 `canonical` 标识保持严格 1:1 对齐。

### Frontmatter 约束
```yaml
---
type: entity
category: architecture   # 枚举: concept | architecture | pattern | tool | problem
aliases:                 # 别名列表，供双链消歧并与 canonical-terms.json 同步
  - 单写者定序
  - Single-Writer Sequencer
status: solid            # 枚举: provisional | solid | contested | archived
created: 2026-12-25
updated: 2026-12-25
---
```

### 必须包含的正文结构
```markdown
# 实体名称

### 定义 (Definition)
一到两句话直述其本质属性（属 + 种差），杜绝模糊修辞与溢美之词。

### 核心机制与特征 (Mechanisms & Properties)
- 特征 1：...
- 特征 2：...

### 边界与典型误区 (Boundaries & Common Fallacies)
- **典型混淆**：不要与 [[entity/xxx]] 混为一谈，其根本区别在于...
- **适用边界**：仅在...条件下成立。

### 关联实体 (Related Entities)
- 前置依赖: [[entity/yyy]]
- 对立概念: [[entity/zzz]]
```

---

## 2. 论题综合网络 (synthesis/*.md)

综合卡是中观论题与知识图谱的枢纽（MOC - Map of Content），用于剖析 3 至 7 个实体交汇时产生的系统级架构张力与决策权衡（严格遵守 Miller's Law）。

### Frontmatter 约束
```yaml
---
type: synthesis
topic: "论题主题（简练明确）"
entities:                # 关联的核心实体，刚性约束: 必须为 3 ~ 7 个之间
  - "[[entity/host-authoritative-sequencer]]"
  - "[[entity/append-only-event-sourced-session]]"
  - "[[entity/idempotent-cursor-gap-replay]]"
status: solid            # provisional | solid | contested | archived
updated: 2026-12-25
---
```

### 必须包含的正文结构
```markdown
# 论题名称

### 核心张力与权衡 (Core Tension & Trade-offs)
阐述这些实体交汇时不可调和的工程或安全冲突。

### 交互动力学分析 (Interaction Dynamics)
详细剖析各实体之间的制约、放大与失衡传导路径。

### 模式矩阵 / 方案对比 (Matrix & Comparative Analysis)
| 维度 | 方案 A ([[entity/xxx]]) | 方案 B ([[entity/yyy]]) |
| --- | --- | --- |
| 优势 | ... | ... |
| 代价 | ... | ... |

### 衍生原子推论 (Derived Conclusions)
- 见推论: [[conclusion/zzz]]
```

---

## 3. 原子推论 (conclusion/*.md)

结论卡是经过批判性审查后沉淀的高密度抗脆弱工程认知，必须遵循**“一文一主张”（Single Atomic Claim）**原则。

### Frontmatter 约束
```yaml
---
type: conclusion
claim: "原子化单一主张，5 ~ 50 字符（建议不超过 35 字）"
status: solid            # provisional | solid | contested | archived
confidence: high-inference # fact | high-inference | hypothesis
evidence_sources:        # 溯源反链，必须至少包含一个指向 raw/ 的真实精确行号区间
  - "[[raw/documents/01-dsh-host-session-and-remote-architecture.md#L10-L40]]"
related_entities:        # 涉及的实体定义
  - "[[entity/host-authoritative-sequencer]]"
falsification_condition: "陈述在何种具体条件发生变化时，此结论彻底失效（至少 10 字符）"
strongest_dissent: "铁人辩护：反方立场的最强论据 Steel-man（至少 10 字符）"
updated: 2026-12-25
---
```

### 必须包含的正文结构
```markdown
# 结论标题

### 核心主张声明 (Claim Statement)
用精炼、客观、明确的断言陈述结论本身。

### 论证链条 (Chain of Reasoning)
1. **经验现象 (Observation)**：来自原始档案或本地源码核查的明确事实。
2. **机制演绎 (Deduction)**：结合相关实体的底层机理解析因果关联。
3. **备选解释排除 (Alternative Rejection)**：为何该现象不能由其他因素单独解释。

### 证伪条件与失效边界 (Falsification Boundary)
明确指出该主张的有效域。一旦超越此边界或前置假设变更，该推论自动退化为失效。

### 铁人反方论据 (Steel-man Counter-Argument)
客观记录反对此观点的最强反证与潜在漏洞，绝不自欺欺人。

### 采纳代价与代偿 (Cost & Trade-offs)
在 `dsh-live-share` 工程落地中采纳该结论所必须承受的系统开销或体验代价。
```
