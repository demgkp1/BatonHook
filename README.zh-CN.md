<div align="center">

<img src="assets/logo.svg" alt="BatonHook Logo" width="96" />

# BatonHook

*原名 `pro-flash-orchestrator`*

面向 **Antigravity**（主力 `L2`）的物理 Hook 强守门 **「旗舰主控架构 + 轻量并发助手」** 工程编排引擎，同时提供 **Claude Code / Codex / Cursor / 通用 Agent** 多平台适配。

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Version: v1.0.1](https://img.shields.io/badge/Version-v1.0.1-blue.svg)](https://github.com/demgkp1/BatonHook/releases/tag/v1.0.1)
[![Platform](https://img.shields.io/badge/Platform-Antigravity%20%7C%20Claude%20Code%20%7C%20Codex%20%7C%20Cursor-lightgrey.svg)](#多平台支持)
[![Doctor v1.0.1: 117/117 Passed](https://img.shields.io/badge/Doctor%20v1.0.1-117%2F117%20Passed-green.svg)](#诊断与开发者指南)

[English](README.md) | 简体中文

[快速开始](#快速开始) · [v1.0.1 更新亮点](#v101-更新亮点) · [工作原理](#工作原理) · [侧边栏面板](#侧边栏控制面板) · [多平台支持](#多平台支持) · [核心守门](#核心守门与策略) · [版本历史](docs/releases/)

</div>

---

## 为什么需要 BatonHook？

纯 Prompt 规则在长对话中极易遗忘漂移。BatonHook 将约束沉降到确定性的生命周期物理 Hook 中，让旗舰模型专注架构决策与验收，将探路、并发扩写与局部测试交给轻量助手。

| 痛点场景 | 纯 Prompt 软约束 | BatonHook 物理 Hook 强守门 |
| :--- | :--- | :--- |
| **盲读烧 Token** | 长对话易忘规则，整文件倾倒迅速耗尽配额与上下文 | `PreToolUse` 硬拦截 `>=3` 文件直读，未切片读取收窄至 `[1, 150]` 行并阻断大文件倾倒 |
| **并发覆盖与构建踩踏** | 多助手改同一文件互相覆盖，同时跑全量构建抢锁卡死 | `batchFileClaims` 原子互斥锁拒写冲突，`>1` 批次禁跑全量构建并由 `20s` `build.lock` 串行保护 |
| **死循环与路由漂移** | 子代理报错后死磕同一命令，或模型别名失效导致主额度空烧 | `BATON_THRASH_LIMIT=3` 物理熔断重复命令，`PostToolUse` 记录 `exitOk` 并执行安全两级自愈回退 |
| **小改摩擦过大** | 机械限制导致改几行胶水代码也要被迫派发子代理 | 非高危文件 `<=15` 行 / `<=2` 文件胶水小 Diff 豁免，`[DIRECT]` 单轮逃生阀不降防洪与 S1 保护 |

---

## 工作原理

```mermaid
flowchart LR
    A["1. research (Worker) 探路拿清单与行号"] --> B["2. 主控写标杆 (<=2 文件) + 同轮并发扇出 self (硬顶 <=10)"]
    B --> C["物理 Hook 守门: 原子互斥锁 + 构建锁 + 两级自愈与熔断"]
    C --> D["3. 主控 Audit 切片抽检 (<=80 行) 与统一验证"]
```

**`/baton` 实战示例**：在对话中输入 `/baton 重构鉴权中间件并补全单测` *（保留旧 `/flash-dev` 兼容别名）*。主控首轮先派 `research` 提取目标文件与精确行号；随后亲自落盘 1–2 个标杆文件，同轮并发扇出多个互斥 `self` 子代理并行改码与跑局部单测；收到四列表格汇报后，使用 Audit 切片配额抽检确认并运行一条统一验证命令。

### 轮内快捷指令

| 轮内快捷指令 | 生效范围 | 作用与边界 |
| :--- | :--- | :--- |
| `[DIRECT]` | 仅当前轮次 | 放行主控读写文件数上限；大文件防洪切片与 S1 状态文件禁写保护依然生效。 |
| `[SCALE=S\|M\|L\|XL]` | 仅当前轮次 | 最高优先级锁定本轮任务规模档位，覆盖环境变量、面板设置与 `auto` 启发式判定。 |
| `[FORCE-BATON]` / `[FORCE-PRO]` | 仅当前轮次 | 授权本轮子代理使用 `Model="pro"`；仅用户原话携带有效（兼容 `[FORCE-ARGON]`，Prompt/环境/面板内伪造无效）。 |

---

## 快速开始

### Antigravity（`L2`，主力支持）

- **方式一：Release ZIP 首次安装（免 Git，推荐）**
  1. 下载 [`batonhook-antigravity-v1.0.1.zip`](https://github.com/demgkp1/BatonHook/releases/download/v1.0.1/batonhook-antigravity-v1.0.1.zip)（或访问 [GitHub Releases](https://github.com/demgkp1/BatonHook/releases)）。
  2. 解压并确保 `plugin.json` 位于 `~/.gemini/config/plugins/batonhook/plugin.json`（Windows 为 `%USERPROFILE%\.gemini\config\plugins\batonhook\plugin.json`）。
  3. 重启或重载 Antigravity 插件，状态卡与侧边栏面板自动激活。
- **方式二：从源码安装**
  ```bash
  git clone https://github.com/demgkp1/BatonHook.git && cd BatonHook
  node scripts/install.mjs   # 支持 --target <dir> 与 --dry-run 预览
  ```

> **从 `v0.9.x`（`pro-flash-orchestrator`）迁移？** 因 `v1.0.0+` 更名了插件 slug，请运行 `node scripts/install.mjs`（或解压 `v1.0.1` ZIP 后删除 `~/.gemini/config/plugins/pro-flash-orchestrator`），安装器会自动只迁不覆地迁移 `.state/` 与 `plugin_data/pro-flash-orchestrator/*.json` 并清理旧目录防双 Hook；所有 `PRO_*` / `ARGON_*` 环境变量与 `/flash-dev` / `[PRO-CONTRACT]` / `[FLASH-WORKER]` 标记均向下兼容（[迁移细节](docs/releases/v1.0.0.md)）。

- **免 Git 一键升级**：在侧边栏面板点击 **检查更新**，或执行 `node ~/.gemini/config/plugins/batonhook/scripts/update.mjs`（支持 `--zip <file>` 离线升级与 `--dry-run`，完整保留 `.state/`）。
- **卸载**：在 Antigravity 插件管理中禁用并删除 `~/.gemini/config/plugins/batonhook`。

> 使用 Claude Code、Codex CLI、Cursor 或其他通用 Agent，请参见下方 [多平台支持](#多平台支持)。

---

## v1.0.1 更新亮点

- **Gemini Helium 全档位识别与 `1.0x` 基准计费**：容错正则 `HELIUM_MODEL_RE` 与 `isLightMainModel()` 精确识别 `gemini-helium`、`gemini-helium-{low,medium,high,xhigh}`（兼容 `gemini-4-helium*` 与空格显示名 `Gemini Helium (High)`），`xhigh` 亦归入 `flash-main-relaxed`（`M` 档 `6` 读 / `4` 写）；`report.mjs` 新增 `MODEL_UNIT_PRICE` / `modelUnitPrice()`，将 `gemini-helium*` 与 `gemini-4-hydrogen*` 同计为 `1.0x` 基准单价。
- **AGY 分角色子代理路由（`subagent-routing.json`）**：独立持久化 `researchModel` 与 `workerModel`（只读兼容旧 `worker-settings.json`），支持 `auto` / `flash` / `flash_lite` / `pro` / `inherit` 及格式校验后的实验性精确模型 ID（`/^[a-z0-9][a-z0-9._-]{1,63}$/i`）。
- **安全两级 `PostToolUse` 自愈回退**：**Level 1**（仅 AGY 接口级）在自定义 slug 触发 `unsupported model` / schema / enum 拒绝时按角色回退（`research` → `flash_lite`，`worker`/`self` → `flash`），不误伤 Neon/Carbon 主模型额度；**Level 2** 仅在标准层级别名或非 AGY 平台模型（如 Claude `haiku` / Codex `gpt-5-mini`）遇路由错且非 `429`/quota/`cancel`/`aborted` 时回退 `inherit`。
- **7 文件 S1 物理保护**：`isProtectedStateFile()` 与 `PROTECTED_STATE_RE` 同步锁死 `mode.json`、`bypass-turn.json`、`fanout-settings.json`、`task-tier.json`、`orchestrator-mode.json`、`worker-settings.json` 与 `subagent-routing.json`。
- **版本记录**：[docs/releases/](docs/releases/)（[v1.0.1](docs/releases/v1.0.1.md) · [v1.0.0](docs/releases/v1.0.0.md) · [v0.9.2](docs/releases/v0.9.2.md)）。

---

## 侧边栏控制面板

<div align="center">

<img src="assets/panel-preview-zh.png" alt="BatonHook 侧边栏控制面板" width="400" />

</div>

- **双角色下拉与实验性精确模型 ID**：独立切换 `research` / `worker` 子代理模型（`subagent-routing.json`），提供可折叠实验性精确模型 ID 区（预设 `gemini-helium-high`、`gemini-helium-medium`、`gemini-4-hydrogen-high`），并在顶部实时展示「当前生效」状态条与 **Level 1 / Level 2** 自愈回退告警条。
- **档位、并发与编排控制**：分段切换任务规模（`auto`/`S`/`M`/`L`/`XL`）、单批并发上限（`自动 (≤10)` / `5` / `8` / `10` / `12` / `16`）以及原生 Orchestrator 模式（`coexist` / `lite-full`）。
- **近 7 天 ROI 账单与一键应急**：统计卸载派单数、风险拦截、胶水豁免与估算省流 Token（`gemini-helium*` 与 `gemini-4-hydrogen*` 同按 `1.0x` 计价）；内置「本轮直通 Pro」（`bypass-turn.json`）与「清理残留文件锁」。
- **免 Git 更新与 `中 / EN` 切换**：一键「检查更新」原地升级并支持双语实时切换（本地键 `baton.panel.lang`，回退兼容 `pfo.panel.lang`）。本地预览命令：`node sidecars/panel/main.mjs --preview 4173`。

---

## 多平台支持

| 平台 | 能力等级 | 守门边界 | 安装与文档 |
| :--- | :--- | :--- | :--- |
| **Antigravity** | **L2**（硬守门） | 完整四阶段生命周期 Hook、AGY 分角色路由、Audit 切片与侧边栏面板 | [快速开始](#快速开始) |
| **Claude Code** | **L2**（硬守门） | `settings.json` + `CLAUDE.md` 全套 Hook、`PostToolUse` 自愈与 6/6 离线自检 | [`adapters/claude/README.md`](adapters/claude/README.md) |
| **OpenAI Codex CLI** | **L2**（分阶段验收） | 6 项原生 Hook、`codex-marketplace` 与本地安装器（`batonhook@batonhook-local`） | [`adapters/codex/README.md`](adapters/codex/README.md) |
| **Cursor** | **L1**（部分硬守门） | Hook 拦截 Shell、工具 deny、扇出与大文件读；契约/互斥/模型选择靠规则 | [`adapters/cursor/README.md`](adapters/cursor/README.md) |
| **通用 Skill 包** | **L0**（纯软约束） | 适用于 Windsurf / Cline / Roo Code / Gemini CLI / Aider / Copilot 的 `SKILL.md` | [`skill-pack/README.md`](skill-pack/README.md) |

<details>
<summary>展开各平台安装、验证与卸载命令（Claude Code / Codex / Cursor / L0 Skill 包）</summary>

- **Claude Code（L2）** — [`batonhook-claude-v1.0.1.zip`](https://github.com/demgkp1/BatonHook/releases/download/v1.0.1/batonhook-claude-v1.0.1.zip)
  ```bash
  node adapters/claude/install.mjs             # 合并 Hook 并自动清理旧 pro-flash-orchestrator 规则块
  node adapters/claude/doctor.mjs              # 离线 6 项 L2 校验（支持 --dry-run / --uninstall）
  node adapters/claude/report.mjs              # 决策与 ROI 统计
  ```
- **OpenAI Codex CLI（L2）** — [`batonhook-codex-v1.0.1.zip`](https://github.com/demgkp1/BatonHook/releases/download/v1.0.1/batonhook-codex-v1.0.1.zip) · [验收证据](docs/codex-acceptance-v0.5.2.md)
  ```bash
  node scripts/install.mjs --platform codex --git    # 从稳定 codex-marketplace ref 安装
  node scripts/install.mjs --platform codex --local  # 显式本地安装（解压 ZIP 后可运行 node install.mjs --local）
  node doctor.mjs --verify-worker && node doctor.mjs # 信任 Hook 后验证；卸载：node install.mjs --uninstall
  ```
- **Cursor（L1）** — [`batonhook-cursor-v1.0.1.zip`](https://github.com/demgkp1/BatonHook/releases/download/v1.0.1/batonhook-cursor-v1.0.1.zip) · [能力说明](docs/cursor-capabilities.md)
  ```bash
  node scripts/install.mjs --platform cursor         # 安装至 ~/.cursor（或 $CURSOR_HOME）并清理旧 .mdc
  node adapters/cursor/doctor.mjs && node adapters/cursor/report.mjs
  node scripts/install.mjs --platform cursor --uninstall
  ```
- **通用 Skill 包（L0）** — [`batonhook-skill-pack-v1.0.1.zip`](https://github.com/demgkp1/BatonHook/releases/download/v1.0.1/batonhook-skill-pack-v1.0.1.zip)，解压按 [`skill-pack/README.md`](skill-pack/README.md) 放入对应宿主技能目录。

</details>

---

## 核心守门与策略

### 主会话路由策略矩阵

| 主会话模型 | 策略名 | 配额与行为 | 默认 Worker 路由 |
| :--- | :--- | :--- | :--- |
| **`Neon` / `Argon` / `Carbon`** | 标准主控 | 执行当前档位直读/直改上限（`M` 档 `3` 读 / `2` 写） | `flash` |
| **`Hydrogen`** | `hydrogen-main` | 执行档位上限，保持子代理继承 Gemini 4 Hydrogen | `inherit` |
| **`Flash` / `Gemini Helium`** | `flash-main-relaxed` | 覆盖 `Flash`、`Gemini 3.8 Flash` 与 `Gemini Helium` 全档位（含 `xhigh`）；直读/直改配额 `2×`（`M` 档 `6` 读 / `4` 写） | `flash`（Hydrogen 主会话为 `inherit`） |
| **`Orchestrator (Neon/Argon)`** | `coexist` *（默认，会话粘性）* | 放行主控写码、原生路由与多批次派发；保留 `research` 读卸载、大文件切片、互斥锁、熔断与构建锁 | 原生编排路由 |
| **`Orchestrator (Neon/Argon)`** | `lite-full` *（会话粘性）* | 在 `coexist` 基础上额外豁免主控读取配额与数量漂移催派 | 原生编排路由 |

> **Gemini Helium Executor 实用提示**：如需立即强制使用 **Gemini Helium** 写代码，可在 AGY `Orchestrator Settings` 将 **Executor** 设为 **Gemini Helium**，配合 `coexist` 模式保留探索卸载、文件互斥锁、熔断器与 ROI 统计。

**分角色路由优先级公式**：
`BATON_RESEARCH_MODEL` / `BATON_SELF_MODEL` > `BATON_WORKER_MODEL` > `subagent-routing.json` > 旧 `worker-settings.json` > `BATON_HYDROGEN_ID` > 自动路由 *（所有 `BATON_*` 变量向下兼容 `PRO_*`）*。

### 任务规模动态档位（`S` / `M` / `L` / `XL`）

| 档位 | 直读上限 | 直改上限 | 标杆上限 | 同轮并发扇出 | 每轮批次数 | Audit 切片上限（基线） |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **S** | **2**（`4` 宽松） | **1**（`2` 宽松） | **1** | `<=10`（可配 `1–16`） | **1** | **6**（`max(基线, fanout * 2)`） |
| **M** | **3**（`6` 宽松） | **2**（`4` 宽松） | **2** | `<=10`（可配 `1–16`） | **1** | **10**（`max(基线, fanout * 2)`） |
| **L** | **5**（`10` 宽松） | **3**（`6` 宽松） | **2** | `<=10`（可配 `1–16`） | **2** | **14**（`max(基线, fanout * 2)`） |
| **XL** | **8**（`16` 宽松） | **4**（`8` 宽松） | **2** | `<=10`（可配 `1–16`） | **3** | **20**（`max(基线, fanout * 2)`） |

> 判定优先级：`[SCALE=X]` > `BATON_TASK_TIER` > 侧边栏面板设置 > `auto` 启发式判定（触发读写或批次上限时每轮最多自动升一档）。

### 四阶段物理 Hook 闭环

| 钩子阶段 | 核心脚本 | 核心职责 |
| :--- | :--- | :--- |
| **`SessionStart`** | `session-start.mjs` | 主会话注入常驻规则、渲染零 Token 状态卡、探测 `agy models` 缓存至 `capabilities.json`（同 PPID 12h / 跨终端 1h）并触发异步更新检测。 |
| **`PreInvocation`** | `pre-invocation.mjs` | 解析任务档位、长会话唤醒、配额满额 `[BUDGET FULL]` 预警、消费 `[DIRECT]` / `bypass-turn.json` 与上下文升级提醒。 |
| **`PreToolUse`** | `guard-subagent`, `guard-read-file`, `guard-write-file`, `guard-command` | 强制防嵌套、禁轮询、分角色路由与双轨契约；`[1, 150]` 切片与 `<=80` 行 Audit 额度；胶水豁免（`<=15` 行/`<=2` 文件）；`batchFileClaims` 原子互斥；7 文件 S1 保护（`isProtectedStateFile()` / `PROTECTED_STATE_RE`：`mode.json`、`bypass-turn.json`、`fanout-settings.json`、`task-tier.json`、`orchestrator-mode.json`、`worker-settings.json`、`subagent-routing.json`）；`analyzeShellIntent` 解包、`20000ms` `build.lock` 与 `BATON_THRASH_LIMIT=3` 熔断。 |
| **`PostToolUse`** | `post-tool-use.mjs` | 执行安全两级自愈（Level 1 自定义 slug 被拒按角色回退 `flash_lite`/`flash`；Level 2 仅标准/非 AGY 模型路由错且非 429/quota/cancel/aborted 时回退 `inherit`）、释放 `build.lock`、记录真实 `exitOk` 并在连续失败 `>=2` 次建议 `[ESCALATE]`。 |

---

## 诊断与开发者指南

<details>
<summary>1. 环境变量完整参考（主前缀 BATON_*，向下兼容 PRO_* / ARGON_*）</summary>

**常用 10 项**：
`BATON_MODE`（`enforce`/`shadow`/`off`） · `BATON_TASK_TIER`（`S`/`M`/`L`/`XL`） · `BATON_TIER_AUTO`（`0` 固定 `M`） · `BATON_MAX_FANOUT`（`auto` 或 `1–16`） · `BATON_ORCHESTRATOR_MODE`（`coexist`/`lite-full`） · `BATON_NATIVE_ORCHESTRATOR`（`1` 强制启用/`0` 关闭） · `BATON_WORKER_MODEL`（统一覆盖子代理档位） · `BATON_RESEARCH_MODEL`（覆盖 `research`） · `BATON_SELF_MODEL`（覆盖 `self`） · `BATON_NO_UPDATE_CHECK`（`1` 禁用后台更新检测）

**高级 14 项**：
`BATON_HYDROGEN_ID`（Hydrogen 探测可用时的覆盖档位） · `BATON_THRASH_LIMIT`（熔断阈值，默认 `3`，最低 `2`） · `BATON_GLUE_MAX_LINES`（胶水豁免行数，默认 `15`） · `BATON_GLUE_MAX_FILES`（胶水豁免文件数，默认 `2`） · `BATON_GLUE_ALLOWLIST`（胶水路径白名单） · `BATON_BUILD_LOCK_WAIT_MS`（`build.lock` 等待 ms，默认 `20000`） · `BATON_LOCK_TIMEOUT_MS`（`acquireLock` 超时 ms，默认 `4000`） · `BATON_STATE_DIR`（自定义状态目录） · `BATON_LOG_PASS`（`1` 记录放行日志） · `BATON_HARNESS`（强制适配器上下文） · `BATON_UPDATE_API_URL`（自定义更新检测 API） · `BATON_CODEX_MARKETPLACE_SOURCE`（`git`/`local`） · `CURSOR_HOME`（Cursor 目录） · `CODEX_HOME`（Codex 目录；`PLUGIN_DATA`/`CLAUDE_HOME` 同理）

</details>

<details>
<summary>2. 常见问题与故障排查 FAQ</summary>

- **如何临时放行主控直接读写？** 在本轮用户消息中加入 `[DIRECT]`，或点击侧边栏「本轮直通 Pro」（`bypass-turn.json`；大文件切片防洪与 S1 保护依然生效）。
- **如何切换观测模式或临时停用？** 设置 `BATON_MODE=shadow`（仅记录不拦截）或 `BATON_MODE=off`（旁路），或手动编辑 `.state/mode.json`（`{ "mode": "shadow" }` / `"off"`）。
- **如何清理异常中断留下的文件锁？** 在侧边栏点击「清理残留文件锁」，或删除状态目录下的过期 `*.lock` 文件。
- **如何调大并发上限或配额？** 设置 `BATON_MAX_FANOUT=16`（或在面板选 `12`/`16`），单轮可在消息中添加 `[SCALE=XL]` 锁定最大读写批次数。

</details>

<details>
<summary>3. 自动化测试与多平台打包（v1.0.1）</summary>

- **诊断与统计**：`node scripts/doctor.mjs`（**117/117** 项检查全绿） · `node scripts/report.mjs [--days 7]`（近 7 天策略与省流 ROI 报告）。
- **CI 门禁全集**：GitHub Release 工作流（`.github/workflows/release.yml`）运行 **22 条 CI 门禁命令**，覆盖 **23 个脚本**（`doctor.mjs` + 含 `test-helium-routing.mjs` 在内的 20 个独立 `test-*.mjs` 套件 + `node --test scripts/test-panel-settings.mjs scripts/test-panel-api.mjs`）；另提供可选 Playwright UI 套件 `node --test scripts/test-panel-ui.mjs`。
- **多平台打包命令**：
  ```bash
  node scripts/package.mjs --runtime --platform antigravity --worktree
  node scripts/package.mjs --runtime --platform claude --worktree
  node scripts/package.mjs --runtime --platform codex --worktree
  node scripts/package.mjs --runtime --platform cursor --worktree
  node scripts/package.mjs --runtime --platform skill-pack --worktree
  ```

</details>

<details>
<summary>4. 项目目录结构</summary>

```text
BatonHook/
├── adapters/{claude,codex,cursor}/ # 多平台独立适配器、安装器、doctor 与 report
├── assets/                         # 纯矢量 logo.svg (1.96 KB) 与侧边栏面板预览图
├── docs/                           # 发布说明 (releases/)、设计规范与验收证据
├── hooks/                          # Claude Code、Codex CLI 与 Cursor Hook 配置
├── hooks.json & plugin.json        # Antigravity Hook 路由与插件清单 (batonhook v1.0.1)
├── rules/AGENTS.md                 # 常驻架构师与助手规范（根目录镜像 AGENTS.md）
├── runtime-files.json              # 运行时打包白名单
├── sidecars/panel/                 # Antigravity 双语控制 (subagent-routing.json)、ROI 与更新面板
├── skill-pack/                     # 通用 L0 Agent Skills 包
├── skills/baton/SKILL.md           # 主技能 /baton（镜像 SKILL.md；保留 /flash-dev 别名）
└── scripts/
    ├── env.mjs                     # 品牌常量与 BATON_* > PRO_* > ARGON_* 解析
    ├── lib.mjs                     # 共享工具、锁、Helium 识别、分角色路由与 S1 保护
    ├── session-start.mjs           # 启动规则注入、状态卡与后台更新检测触发
    ├── pre-invocation.mjs          # 轮次唤醒、漂移告警与 [BUDGET FULL] 预警
    ├── guard-{subagent,read-file,write-file,command}.mjs # 四大核心 PreToolUse 守门
    ├── post-tool-use.mjs           # 两级路由自愈、build.lock 释放与 exitOk 追踪
    ├── check-update-worker.mjs & update.mjs # 后台更新检测与免 Git 原地升级
    ├── install.mjs & package.mjs   # 多平台部署与运行包构建
    ├── doctor.mjs & report.mjs     # 117 项全量自检与省流遥测 (1.0x Helium 计费)
    ├── codex-*.mjs & cursor-hook.mjs # Codex / Cursor 适配桥接入口
    ├── test-helium-routing.mjs     # Helium 识别计费、分角色路由、两级自愈与 7 文件 S1 测试
    └── test-*.mjs                  # 22 条 CI 门禁覆盖 23 个脚本
```

</details>

---

## 已知局限与开源协议

- **动态 Shell 与不透明脚本（S5）**：常见 Shell 读写（`cat`/`head`/`tail`/`sed`/`awk`/`Get-Content`/`>`/`>>`/`sed -i`/`tee` 等）已纳入配额与互斥管控；动态求值脚本（`node -e`、`python -c`、变量拼接目标路径）超出词法分析范围。
- **Codex 与 Claude Code 边界**：Codex Hosted tools 与已批准交互 Shell 的后续输入可能不受原生 Hook 覆盖；Claude Code 已完成离线 L2 验证，真实账号会话验证需显式运行 `scripts/test-claude-live.mjs --run`。
- **开源协议**：本项目基于 [MIT 许可证](LICENSE) 发布。
