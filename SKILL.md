---
name: baton
description: >-
  启用 BatonHook v1.1.0「旗舰主控架构师 + 轻量并发助手」全场景通用分流工作流，支持多平台适配器契约（Antigravity/Claude/Codex L2、Cursor L1、通用 L0 Skill 包）、模型自主并发与安全硬顶、S/M/L/XL 任务规模动态配额、原生 Orchestrator 共存与降摩擦三件套。Whenever the task involves reading >=3 files, exploring an unfamiliar codebase, debugging/fixing multi-file issues, code review, refactoring, writing tests, or building any feature/script/UI/backend/algorithm (>50 lines or >=2 files), use this workflow to delegate exploration and implementation to lightweight workers. 派单契约由 Hook 自动注入（[BATON-CONTRACT]）。
---

# `/baton` (v1.1.0)：主控标杆 + 轻量助手并发工作流

> 原 `/flash-dev` 保留为兼容别名。模型路由、防嵌套、写入与切片守门均由 Hook 兜底。Hook 根据启动探测结果、主模型与任务配置自动路由最佳可用 Worker：自动路由时 `Hydrogen` 主会话使用 `Model="inherit"`，`Gemini 4 Neon`/`Argon`/`Carbon` 等其他主会话默认使用 `Model="flash"`（High）。派单后静默等待，严禁 `manage_subagents` 轮询。BatonHook `v1.0.1` 在 `v0.9.2` 模型自主并发（默认安全硬顶 10，最高 16）、原生 Orchestrator 粘性双策略共存（`coexist` / `lite-full`）、降摩擦三件套、`PostToolUse` 路由自愈、Shell 旁路治理与并发构建锁（20s）及多平台 `L2/L1/L0` 适配器的基础上，完成正式品牌升级，统一采用 `BATON_*` 环境变量前缀（向下兼容 `PRO_*` / `ARGON_*`）与四平台旧版自动迁移清理。

## 1. 三明治协同四步法

1. **探路（`research`）**：目标未知、查 ≥3 文件或长代码时派发，提取结构与根因，严禁切片连读。
2. **标杆（主控直写）**：主控亲自落盘核心接口、数据结构、算法或标杆组件（≤2 文件）。
3. **外派（`self`）**：同轮并发发出 `invoke_subagent`（建议附带 `[SHARED-BRIEF]` 公共接口契约）派发外围模块与测试，零等待外派。
4. **终审（Audit）**：`git status --porcelain` 查范围，按汇报行号抽检 20–60 行，复跑集成验证。

## 原生 Orchestrator、共存模式与终审额度

`Orchestrator (Neon)` / `Orchestrator (Argon)`（`modelName` / `model` 匹配 `/orchestrator/i`）或 `BATON_NATIVE_ORCHESTRATOR=1`（兼容 `PRO_*`）启用原生编排共存（支持会话粘性，可在面板或通过 `BATON_ORCHESTRATOR_MODE` 切换 `coexist` / `lite-full`）：
- **`coexist`（默认，共存增强）**：放行主控写码、原生模型路由与多批次派发，同时保留探索期 `research` 读卸载（主控读配额仍生效）、大文件切片防洪、并行文件互斥锁、死循环熔断与并发构建管控。如需今天立即强制使用 **Gemini Helium** 写代码，可在 AGY `Orchestrator Settings` 将 Executor 设为 **Gemini Helium**，配合 `coexist` 模式同时保留探索卸载、文件互斥锁、熔断器与 ROI 统计。
- **`lite-full`（全豁免轻量模式）**：额外豁免主控读取配额拦截与数量漂移催派；超大文件切片、防嵌套、禁轮询、派单契约、命令守门和子代理文件互斥锁继续生效。

会话初始为 `explore`。每次放行 `self` 派单进入 `audit` 并增加 2 次切片额度，上限为当前档位动态 `auditCap`（`max(档位基线, fanoutCap * 2)`，默认安全硬顶 10 下为 20）；明确起止行号且 ≤80 行时优先消耗额度，支持跨文件连读抽检。子代理完成后的 Audit 唤醒保留阶段与额度，普通新用户轮次重置；额度耗尽后恢复普通读取配额。

- **事前配额预警与胶水小 Diff 豁免**：`PreInvocation` 在直读/直改配额满额时注入 `[BUDGET FULL]` 预警，引导附带 `[SHARED-BRIEF]` 扇出外派；非高危路径单文件微小胶水改动（默认单文件/累计 ≤15 行、最多 2 个胶水文件，可通过 `BATON_GLUE_MAX_LINES` / `BATON_GLUE_MAX_FILES` / `BATON_GLUE_ALLOWLIST` 调节，兼容 `PRO_*`）不计入连续直改上限。
- **`[DIRECT]` 单轮逃生阀与 S1 状态保护**：用户原话含 `[DIRECT]` 或面板武装单轮旁路（`bypass-turn.json`）时，仅本轮放行主控直读/直改配额，大文件防洪与 S1 安全保护仍有效；`isProtectedStateFile()` 与 `PROTECTED_STATE_RE` 物理保护 7 个状态文件：`mode.json`、`bypass-turn.json`、`fanout-settings.json`、`task-tier.json`、`orchestrator-mode.json`、`worker-settings.json`、`subagent-routing.json`，禁止任何工具或命令修改。
- **两级运行时路由自愈与命令/构建管控**：`PostToolUse` 提供两级路由自愈——Level 1（接口级生效）：实验性自定义 slug 触发 `unsupported model` / schema/enum 拒绝时，本会话所有角色自定义 slug 自动按角色回退（`research` → `flash_lite`，`worker`/`self` → `flash`），不误伤 Neon/Carbon 主模型额度；Level 2：仅当标准层级别名自身触发平台路由错误（排除 429/quota/cancel）时，才写入 `routeFallback` 回退 `inherit`。父子会话保留脱敏命令记录并追踪真实 `exitOk`；`PreToolUse` 放行不等于执行成功，四列表格仍须提供真实测试结果。子代理连续失败 ≥2 次触发 `[ESCALATE]` 建议，连续重复执行相同命令满 3 次触发死循环熔断并强制按 `[ESCALATE]` 交回主控接管。主控通过 Shell 读写工作区文件同样受读/写配额与 150 行上限约束；子代理 Shell 写入参与 `batchFileClaims` 互斥，并发批次（`>1`）禁止全量构建且局部共享缓存构建须申请 `build.lock` 短锁（默认 20s）。

AGY 分角色子代理模型优先级：`BATON_RESEARCH_MODEL` / `BATON_SELF_MODEL` > `BATON_WORKER_MODEL` > `subagent-routing.json`（`{ researchModel, workerModel }` 分角色持久化配置）> 旧 `worker-settings.json`（只读兼容）> `BATON_HYDROGEN_ID` > 自动路由（环境变量均兼容 `PRO_*` 前缀）。默认 Claude 为 `haiku`、Codex 为 `gpt-5-mini`。Codex 原生入口继续验证实际选中模型的提供方与证明，已有用户配置保留。

## AGY 启动探测与动态策略

AGY 代号与计费：`Gemini 4 Neon`（`gemini-4-neon-low/medium/high/xhigh`）为 Pro/Ultra/Enterprise 默认主力主模型，`Argon` / `Carbon` 为 Gemini 4 主模型，`Hydrogen` 为 Gemini 4 轻量 Worker，`Orchestrator (Neon)` / `Orchestrator (Argon)` 为原生编排入口（支持 `coexist` / `lite-full` 共存模式）；`Gemini Helium`（精确代号去掉 `-4-` 中缀：`gemini-helium`、`gemini-helium-low`、`gemini-helium-medium`、`gemini-helium-high`（默认）、`gemini-helium-xhigh`；容错正则兼容 `gemini-4-helium*` 与空格显示名 `Gemini Helium (High)`）及 `Gemini 3.8 Flash` / `Flash` 为轻量主模型或降级 Worker。`report.mjs` 通过 `MODEL_UNIT_PRICE` 与 `modelUnitPrice()` 将 `gemini-helium*` 与 `gemini-4-hydrogen*` 同计为 `1.0x` 基准单价。

仅主会话 `SessionStart` 执行有界的 `agy models` 探测，结果写入 `STATE_DIR/capabilities.json`。相同 AGY 父进程内复用不足 12 小时的结果，跨终端复用不足 1 小时的结果；后续 PreInvocation / PreToolUse 只读缓存。桌面端 CLI 不可用时从 Neon / Argon / Carbon / Hydrogen / Helium / Orchestrator 主模型推断权限；明确 CLI 无 Hydrogen 权限时保持 Flash 回退。

当前 Antigravity 的 `invoke_subagent.Model` 仅接受 4 个层级别名（`inherit` | `flash_lite` | `flash` | `pro`）；面板支持可选的实验性精确模型 ID（如 `gemini-helium-high` / `gemini-helium-medium` / `gemini-4-hydrogen-high`，严格格式校验 `/^[a-z0-9][a-z0-9._-]{1,63}$/i`）。`TypeName` 由主模型按任务决定，不另传推理参数。`pro` 仅在本轮用户原话含 `[FORCE-BATON]` / `[FORCE-PRO]`（兼容 `[FORCE-ARGON]`）时放行（原生编排同样适用），面板、环境变量和派单 Prompt 不能代替授权。Hydrogen 主会话识别为 `hydrogen-main`，默认使用 `inherit` 让子代理继承 Gemini 4 Hydrogen；其他重型主会话（含 `Gemini 4 Neon`、`Argon`、`Carbon`）默认使用合法的 `flash`；`hydrogen-worker` 表示探测到 Hydrogen 能力，`flash-fallback` 表示按 Flash 回退，两者保持严格分流。启动卡片显示实际推荐的 research / self 参数。

`BATON_HYDROGEN_ID`（兼容 `PRO_HYDROGEN_ID`）可显式配置；仅在 `hasHydrogen === true` 且取值合法时生效，任务与通用模型环境变量、`subagent-routing.json` 与旧 `worker-settings.json` 仍优先。当前模板使用合法枚举，避免直接传入未获 Schema 支持的 `hydrogen`。

AGY 非子代理主模型为 `Flash` / `Gemini 3.8 Flash` 或 `Gemini Helium` 全档位（含 `xhigh`，均不误判为重型旗舰 Pro 模型）时启用 `flash-main-relaxed`：普通读取最多 6 个文件、源码直改最多 4 个文件，避免小任务派生同级 Worker；子代理不触发此策略。Audit 的 ≤80 行切片额度、大文件保护与原生编排豁免继续生效。

## 2. 并发三铁律（Fan-out Swarm）

跨模块、前后端或多维调研时，按独立模块合理并发扇出轻量 Worker 并行（避免为微小改动细碎拆单）：
1. **同轮扇出（Fan-out）**：单批默认由主控模型按独立模块自主决策并发数、安全硬顶 10 个（侧边栏面板可配 `auto(≤10)` / `5` / `8` / `10` / `12` / `16`，亦可用 `BATON_MAX_FANOUT` / `PRO_MAX_FANOUT` 覆盖；`auto` 档位遇批次上限时自动触发一次升档）。同轮并发派发全部子代理（建议附带 `[SHARED-BRIEF]` 锁定公共接口/类型/标杆行号），严禁串行等待；派完立即静默等待唤醒。
2. **互斥分区（Disjoint Sets）**：专属修改文件严格互斥，严禁重叠；自检仅限单文件局部测试，严禁全量构建。
3. **聚合终审（Audit）**：按四列表格汇报后，主控统一通过 `git status --porcelain` 与抽检验收。

非豁免源码写入（含 Shell 写旁路）由父 Session 的 `batchFileClaims` 执行同批次文件互斥：Hook 在物理 Session 锁内按归一化路径原子认领，Windows 路径忽略大小写。同一子代理可重复修改已认领文件；其他子代理命中同一文件会被拒绝，应将所需变更列入最终四列表格交主控统一合并。多文件操作先检查全部目标，冲突时不新增任何认领；新批次或新 `auditBatchId` 清空认领，同批次续派保留。Artifact 与依赖等豁免路径不参与认领。

派单契约携带 `[BATON-PARENT:<id>]`（兼容旧 `[PRO-PARENT:<id>]`），无需依赖 payload 始终提供父 ID。父子关联优先采用显式父 ID、转录或契约标识；`last_spawn.json` 只在角色已确认后恢复已认领记录或唯一候选父会话，多个候选父会话不按时间猜选。无法关联或状态持久化失败时拒绝 AGY 源码写入，将需求交主控合并。根目录 `SKILL.md` / `AGENTS.md` 分别是 `skills/baton/SKILL.md` / `rules/AGENTS.md` 的同步镜像，`test-v060.mjs` 检查一致性。

## 3. 标准派单模板

> **跨平台等价调用**：Antigravity: `invoke_subagent(Model="flash")`（自动路由时 `Hydrogen` 主会话使用 `Model="inherit"`，其他主会话默认 `flash`） / Claude Code: `Agent` 或 `Task(model="haiku")` / Codex CLI: `spawn_agent(model="gpt-5-mini")`（Hook 自动归一化各平台工具并注入对应轻量模型与契约）。Cursor: Task 子代理（`flash-research` / `flash-worker`，L1 混合等级：`subagentStart` 拦截扇出，契约预置于 `.cursor/agents/` 与 rules，不由 Hook 注入）。
> 建议在并行 `self` 派单中附带 `[SHARED-BRIEF]`（公共接口签名、类型契约或标杆文件行号），避免子代理对共享契约产生猜测偏差或交叉改文件。

### 探路调研（`TypeName="research"`, `Model="flash"`，自动路由时 `Hydrogen` 主会话用 `Model="inherit"`，由 Hook 自动路由）
```text
[BATON-WORKER] 调研：<路径/目录/代码库/日志>
提取功能清单、关键行号、根因与受影响文件列表，直接在消息中返回，严禁粘贴长源码。
```

### 工程实现（`TypeName="self"`, `Model="flash"`，自动路由时 `Hydrogen` 主会话用 `Model="inherit"`，由 Hook 自动路由）
```text
[BATON-WORKER] 严格基于标杆实现（禁止再派单）：
1. 必读标杆：<主控写入的核心文件绝对路径>
2. 专属修改（互斥红线）：<目标文件路径与实现要求>
3. 局部自测：仅运行单模块测试 <npm test path/to/test>，报错自行闭环。
```

## 4. 汇报契约（Hook 自动追加）

### A. 工程实现契约（`self` / `[BATON-WORKER]`）

| 文件绝对路径 | 起止行号 | 核心变更 | 自检命令与结果 |
| :--- | :--- | :--- | :--- |

- 完整分析写入 artifact 目录，聊天仅回四列表格。
- 严禁粘贴 >10 行源码；自检命令必须真实执行并提供明确结果。
- **遇阻升级格式（`[ESCALATE]`）**：连续 2 次命令/验证失败、触发死循环熔断，或发现架构/接口（含 `[SHARED-BRIEF]`）假设与代码冲突时，立即停止重试并按 5 项回报交回主控接管：`阻塞点 | 失败命令 | 最后20行关键报错 | 已修改文件清单 | 建议架构调整方案`。

### B. 深度研报契约（`research` / 典范模式）

- **废除字数限制**：彻底废除旧版 ≤30 行限制，直接交付高信息密度结构化研报。
- **四大核心要素**：
  1. **关键模块/任务深度剖析**：系统架构梳理、核心数据流与关键业务逻辑剖析。
  2. **事实与代码行号实证**：每项结论必须附带具体文件路径、精确行号（`file:line`）及代码证据。
  3. **核心薄弱环节与风险瓶颈**：诊断潜在边界缺陷、性能瓶颈、死锁或并发隐患。
  4. **Top 优化建议**：提供最有落地价值的高优先级改进与重构建议。
- **单/并发分级交付**：
  - 单代理探路调研：调研结果直接在消息中完整结构化输出。
  - 多并发扇出调研：保持只读不写文件，仅输出高密度精要矩阵与索引（核心结论、file:line 证据、风险、Top 建议）防止上下文洪泛（首单并发可标注 `[MULTI-RESEARCH]`）；如需完整归档由主控或写权限代理汇总落盘。
- **源码回贴红线**：严禁回贴无关大段源码（单段 ≤10 行）。
