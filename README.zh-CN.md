<div align="center">

<img src="assets/logo.svg" alt="BatonHook Logo" width="96" />

# BatonHook

**旗舰主控架构师 + 轻量并发助手** — 面向 **Antigravity**（主力 `L2`）及 **Claude Code / Codex CLI / Cursor / 通用 Agent** 的物理 Hook 工程编排引擎

[![Version: v1.1.1](https://img.shields.io/badge/Version-v1.1.1-375FB1.svg)](https://github.com/demgkp1/BatonHook/releases/tag/v1.1.1)
[![Zero Dependencies: Node.js >= 20](https://img.shields.io/badge/Zero%20Dependencies-Node.js%20%3E%3D%2020-2E7D32.svg)](#快速开始)
[![Multi-Platform](https://img.shields.io/badge/Multi--Platform-AGY%20%C2%B7%20Claude%20%C2%B7%20Codex%20%C2%B7%20Cursor-555555.svg)](#多平台适配矩阵)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

[English](README.md) | 简体中文

[v1.1.1 核心更新](#v111-核心更新) · [工作原理](#核心原理与三明治协同) · [快速开始](#快速开始) · [侧边栏面板](#侧边栏控制面板) · [核心守门](#核心物理守门机制) · [多平台适配](#多平台适配矩阵) · [环境变量](#环境变量与快捷标记速查表) · [发布说明](docs/releases/v1.1.1.md)

</div>

---

## 为什么选择 BatonHook？

纯 Prompt 规则在长对话中极易遗忘漂移。BatonHook 将编排约束沉降到确定性的生命周期物理 Hook 中：让旗舰模型专注架构决策、标杆示范与切片验收，将探路调研、批量扩写与局部自测并发外派给轻量云端助手、外部 Agent CLI 或本地大模型。

| 痛点场景 | 纯 Prompt 软约束 | BatonHook 物理 Hook 强守门 |
| :--- | :--- | :--- |
| **盲读烧 Token** | 长对话遗忘规则，整文件倾倒迅速耗尽配额与上下文 | `PreToolUse` 硬拦截 `>=3` 文件直读，未切片读取收窄至 `[1, 150]` 行并阻断大文件倾倒 |
| **并发冲突与构建踩踏** | 多子代理改同一文件互相覆盖，同时跑全量构建抢锁卡死 | `batchFileClaims` 原子互斥锁拒写冲突，`>1` 批次禁跑全量构建并由 `20s` `build.lock` 串行保护 |
| **死循环与路由失效** | 子代理报错后死磕同一命令，或模型 slug 失效导致主额度空烧 | `BATON_THRASH_LIMIT=3` 物理熔断重复命令，`PostToolUse` 追踪 `exitOk` 并执行两级路由自愈 |
| **外部/本地算力割裂** | 切换 CLI 或本地大模型需改配置重开，服务离线直接卡死 | 侧边栏热切 **7 后端外部 CLI / 本地端点**，未安装或离线时自动平滑回退原生云端模型 |

---

## v1.1.1 核心更新

> 完整变更与升级说明请见 [docs/releases/v1.1.1.md](docs/releases/v1.1.1.md)。

1. **Antigravity 原生侧边栏重绘与主题插件实时联动（`sidecars/panel/*`）**
   - 全面迁移至 AGY 原生 `aux_pane` 设计令牌，建立无冲突 `--bh-*` 语义层直连宿主 `--background`、`--card`、`--foreground`、`--primary`、`--font-family`、`--editor-font-family` 等变量。
   - 在 `<head>` 提前加载 `/preload.js` 并在 `app.js` 中打通带安全校验的 `theme-change` `postMessage` 桥接与 `MutationObserver` 亮度判定（`html[data-theme="dark"|"light"]`），切换内置主题、第三方主题插件（Catppuccin、Dracula、Everforest、Nord、Tokyo Night、Strong Contrast 等）或外观字体时**免刷新即时同步**。
   - 采用 AGY 4px 间距网格、吸顶标题栏与 `320px+` 窄侧栏零横向溢出布局，同步启用全新钴蓝银灰纯矢量 [`assets/logo.svg`](assets/logo.svg)。
2. **内置零依赖 OpenAI 兼容本地大模型运行时（`scripts/local-agent.mjs`）**
   - 原生直连 **Ollama、LM Studio、vLLM、llama.cpp** 等本地 OpenAI 兼容端点，零第三方 npm 依赖。
   - 支持自定义 Base URL、API Key、自动模型发现（`/v1/models`）、`localMaxConcurrency` 跨进程显存并发上限（`1`/`2`/`4`）、上下文预算控制与压缩（`16K–128K`）、思维链标签清洗（`--no-strip-thinking`）以及工作区边界与 8 文件 S1 沙箱保护。
3. **7 后端外部 Agent CLI 与离线自动回退（`scripts/external-agent.mjs`、`scripts/guard-subagent.mjs`）**
   - 外部后端扩展至 **7 类**：`Claude Code`、`CodeBuddy`、`Codex CLI`、`Gemini CLI`、`Qwen Code`、`OpenCode` 与 `Local` 本地端点。
   - 延续分角色安全默认权限（`research` 只读 / `self` 受控编辑，可独立开启全自动放行）与 `[NATIVE-SUBAGENT]` 单轮逃生阀；当所选 CLI 未安装或本地端点离线时，自动注入 `fallbackNotice` 并记录 `external-agent-fallback` 遥测，平滑降级回原生云端模型不中断任务。
4. **验证与发布门禁升级**
   - 新增 `scripts/test-local-agent.mjs`、`/preload.js` 主题变量安全单测与 Playwright 实时明暗主题切换断言，并将外部与本地代理测试全量接入 `.github/workflows/release.yml` CI 门禁。

---

## 核心原理与三明治协同

```mermaid
flowchart LR
    A["1. 探路阶段\nresearch 提取清单与精确行号"] --> B["2. 标杆 + 同轮扇出\n主控写 <=2 个标杆文件\n并发派发 self (硬顶 <=10)"]
    B --> C["物理 Hook 强守门\n原子互斥锁 · 构建锁 · 熔断\n两级自愈 · 7 后端/离线回退"]
    C --> D["3. 抽检验收\nAudit 切片 (<=80 行)\n运行一条统一验证"]
```

- **标准三明治流程**：在对话中输入 `/baton 重构鉴权中间件并补全单测` *（保留 `/flash-dev` 兼容别名）*。主控先派 `research` 摸清依赖与行号，再落盘 `1–2` 个标杆文件并同轮并发扇出专属文件严格互斥的 `self` 子代理；收到四列表格汇报后，使用动态 Audit 切片额度抽检并跑一条最终验证。
- **双轨验收契约**：工程实现（`self`）仅回传四列表格（`| 文件绝对路径 | 起止行号 | 核心变更 | 自检命令与结果 |`），连续失败 `>=2` 次或触发死循环熔断立即按 `[ESCALATE]` 交回主控；调研任务（`research`）输出带行号实证的结构化研报，多路并发调研严禁写文件与贴大段源码。

---

## 快速开始

### Antigravity（`L2` 主力支持）

- **方式一：Release ZIP 免 Git 安装（推荐）**
  1. 从 [GitHub Releases](https://github.com/demgkp1/BatonHook/releases/tag/v1.1.1) 下载 [`batonhook-antigravity-v1.1.1.zip`](https://github.com/demgkp1/BatonHook/releases/download/v1.1.1/batonhook-antigravity-v1.1.1.zip)。
  2. 解压至 `~/.gemini/config/plugins/batonhook/`（Windows 为 `%USERPROFILE%\.gemini\config\plugins\batonhook\`），确认根目录包含 `plugin.json`。
  3. 重启或重载一次 Antigravity 插件，状态卡与原生侧边栏面板即刻激活。
- **方式二：从源码安装**
  ```bash
  git clone https://github.com/demgkp1/BatonHook.git && cd BatonHook
  node scripts/install.mjs          # 支持 --target <dir> 与 --dry-run 预览
  ```
- **免 Git 原地升级**：在侧边栏面板点击 **检查更新**，或运行：
  ```bash
  node ~/.gemini/config/plugins/batonhook/scripts/update.mjs   # 支持 --zip <file> 离线包与 --dry-run
  ```
  升级过程完整保留 `.state/` 下 8 个受保护状态文件；从 `v1.1.0` 升级至 `v1.1.1` 后重启或重开一次插件即可激活 `<head>` 实时主题桥接。
- **卸载**：在 Antigravity 插件管理中禁用并删除 `~/.gemini/config/plugins/batonhook`。

<details>
<summary>从旧版 v0.9.x（<code>pro-flash-orchestrator</code>）或 v1.0.x 迁移说明</summary>

- **`v0.9.x` 迁移**：因 `v1.0.0+` 将插件 slug 更名为 `batonhook`，请直接运行 `node scripts/install.mjs`（或解压 `v1.1.1` ZIP 后手动删除 `~/.gemini/config/plugins/pro-flash-orchestrator`）。安装器会只迁不覆地迁移 `.state/` 与 `plugin_data/pro-flash-orchestrator/*.json` 并清理旧目录以防双 Hook 冲突。
- **向下兼容**：所有 `PRO_*` / `ARGON_*` 环境变量、`/flash-dev` 命令别名、`[PRO-CONTRACT]` / `[FLASH-WORKER]` / `[FORCE-ARGON]` 标记及旧 `worker-settings.json` 均保持只读或等价兼容。详情参见 [`docs/releases/v1.0.0.md`](docs/releases/v1.0.0.md) 与 [`docs/releases/v1.0.1.md`](docs/releases/v1.0.1.md)。

</details>

---

## 侧边栏控制面板

BatonHook 内置原生 Antigravity 侧边栏控制面板（本地预览：`node sidecars/panel/main.mjs --preview 4173`），所有设置改动在会话内实时热生效，无需重启宿主：

- **原生 AGY 视觉与实时主题联动**：直接消费宿主 `aux_pane` 语义变量与 `/preload.js` 的 `theme-change` 事件流，内置深浅主题与 Catppuccin / Dracula / Everforest / Nord / Tokyo Night / Strong Contrast 等第三方主题插件切换时零闪烁同步；`320px+` 窄栏下保持零横向溢出与 `中 / EN` 实时切换（键名 `baton.panel.lang`）。
- **7 后端外部 Agent CLI 与本地大模型配置**：
  - 统一开关 **外部 Agent**，可在 **Claude Code · CodeBuddy · Codex CLI · Gemini CLI · Qwen Code · OpenCode · Local** 间热切换并按角色设定范围（`all` / `self` / `research`）与独立 **允许全自动放行** 开关。
  - 自动探测本机 CLI 版本（5 分钟缓存）及本地服务端点（15 秒缓存）与模型列表，支持自定义 Base URL、API Key、模型 ID、本地显存并发上限（`1` / `2` / `4`）、上下文窗口（`16K`–`128K`）与思维链清洗开关；离线时顶部状态条清晰展示自动回退原生云端状态。
- **分角色路由与实验性精确模型 ID**：独立配置 `research` / `worker` 路由（`subagent-routing.json`），支持折叠展开实验性精确模型 ID（预设 `gemini-helium-high`、`gemini-helium-medium`、`gemini-4-hydrogen-high`），并实时展示 **Level 1 / Level 2** 自愈回退提示。
- **档位、并发、编排与 ROI 运维**：分段调整任务规模（`auto`/`S`/`M`/`L`/`XL`）、单批并发硬顶（`自动 (≤10)` / `5` / `8` / `10` / `12` / `16`）与原生 Orchestrator 共存模式（`coexist` / `lite-full`）；内置近 7 天省流 ROI 账单（`gemini-helium*` 与 `gemini-4-hydrogen*` 同计 `1.0x` 基准单价）、「本轮直通 Pro」（`bypass-turn.json`）、「清理残留文件锁」及一键「检查更新」。

---

## 核心物理守门机制

### 1. 主会话动态模型路由与 Orchestrator 共存

| 主会话模型 | 路由策略 | 配额与行为 | 默认 Worker 路由 |
| :--- | :--- | :--- | :--- |
| **`Neon` / `Argon` / `Carbon`** | 标准主控 | 执行当前档位直读/直改上限（`M` 档 `3` 读 / `2` 写） | `flash` |
| **`Hydrogen`** | `hydrogen-main` | 执行档位上限，子代理继承 Gemini 4 Hydrogen | `inherit` |
| **`Flash` / `Gemini Helium`** | `flash-main-relaxed` | 覆盖 `Flash`、`Gemini 3.8 Flash` 与 `Gemini Helium` 全档位（含 `xhigh`）；直读/直改配额 `2×`（`M` 档 `6` 读 / `4` 写） | `flash` |
| **`Orchestrator (Neon/Argon)`** | `coexist` *（默认，会话粘性）* | 放行主控写码、原生路由与多批次派发；保留 `research` 读卸载、大文件防洪、互斥锁、熔断与构建锁 | 原生编排路由 |
| **`Orchestrator (Neon/Argon)`** | `lite-full` *（会话粘性）* | 在 `coexist` 基础上额外豁免主控读取配额与数量漂移催派 | 原生编排路由 |

> **分角色路由优先级**：`BATON_RESEARCH_MODEL` / `BATON_SELF_MODEL` > `BATON_WORKER_MODEL` > `subagent-routing.json` > 旧 `worker-settings.json` > `BATON_HYDROGEN_ID` > 自动路由。如需强制用 **Gemini Helium** 写代码，可在 AGY `Orchestrator Settings` 将 Executor 设为 **Gemini Helium** 并搭配 `coexist` 模式。

### 2. 动态任务档位（`S` / `M` / `L` / `XL`）

| 档位 | 直读上限（宽松模式） | 直改上限（宽松模式） | 标杆上限 | 同轮并发硬顶 | 每轮批次数 | Audit 切片基线 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **S** | `2`（`4`） | `1`（`2`） | `1` | `<=10`（可配 `1–16`） | `1` | `6`（实际 `max(基线, fanout * 2)`） |
| **M** | `3`（`6`） | `2`（`4`） | `2` | `<=10`（可配 `1–16`） | `1` | `10`（实际 `max(基线, fanout * 2)`） |
| **L** | `5`（`10`） | `3`（`6`） | `2` | `<=10`（可配 `1–16`） | `2` | `14`（实际 `max(基线, fanout * 2)`） |
| **XL** | `8`（`16`） | `4`（`8`） | `2` | `<=10`（可配 `1–16`） | `3` | `20`（实际 `max(基线, fanout * 2)`） |

> 判定优先级：`[SCALE=S|M|L|XL]` > `BATON_TASK_TIER` > 面板设置 > `auto` 启发式判定（触发读写或批次上限时每轮最多自动升一档）。

### 3. 7 后端外部 Agent 与本地运行时

| 后端 | 接入方式 | 权限与安全模型 | 自定义 Endpoint / 特性 |
| :--- | :--- | :--- | :--- |
| **Claude Code** (`claude`) | `scripts/external-agent.mjs` | `research`: `plan`（始终只读）；`self`: `acceptEdits` / 可选 `--dangerously-skip-permissions` | 支持自定义 Base URL、模型 ID、stdin 传 Prompt、stderr 透传 |
| **CodeBuddy** (`codebuddy`) | `scripts/external-agent.mjs` | `research`: `plan`（启用 `allowBypass` 时 `-y` + 前置只读硬约束）；`self`: `acceptEdits` / `-y` | 支持模型 ID 覆盖与非零/空输出 stderr 透传 |
| **Codex CLI** (`codex`) | `scripts/external-agent.mjs` | 非交互模式按角色注入只读或工作区写权限策略 | 支持自定义 Base URL、API Key 与模型 ID |
| **Gemini CLI** (`gemini`) | `scripts/external-agent.mjs` | 分角色安全审批模式（可选全自动放行） | 支持模型 ID 覆盖与非交互输出截断保护 |
| **Qwen Code** (`qwen`) | `scripts/external-agent.mjs` | 分角色审批与只读前置约束 | 支持自定义 Base URL、API Key 与模型 ID |
| **OpenCode** (`opencode`) | `scripts/external-agent.mjs` | 分角色非交互调用与安全参数白名单 | 支持模型 ID 覆盖与超时/轮次管控 |
| **Local 本地端点** (`local`) | `scripts/local-agent.mjs` | 内置双角色沙箱工具集（`research` 纯只读 / `self` 受控写）+ 工作区/符号链接边界与 S1 拦截 | 零依赖对接 Ollama / LM Studio / vLLM / llama.cpp，内置显存并发锁（`1/2/4`）、上下文压缩与思维链清洗 |

> 当目标 CLI 未安装或本地端点不可达时，`guard-subagent.mjs` 自动放行原生云端 `invoke_subagent` 并注入 `fallbackNotice`（记入 `external-agent-fallback` 遥测），不阻断开发流。

### 4. 四阶段生命周期闭环与关键安全防线

| 钩子阶段 | 核心脚本 | 核心职责 |
| :--- | :--- | :--- |
| **`SessionStart`** | `session-start.mjs` | 注入常驻架构师规范、渲染零 Token 状态卡、探测 `agy models` 缓存至 `capabilities.json`（同 PPID 12h / 跨终端 1h）并触发后台零阻塞版本检测。 |
| **`PreInvocation`** | `pre-invocation.mjs` | 判定任务档位、配额满额 `[BUDGET FULL]` 事前预警、消费 `[DIRECT]` / `bypass-turn.json`、比对外部 Agent 配置签名实现会话内热切换提醒。 |
| **`PreToolUse`** | `guard-{subagent,read-file,write-file,command}.mjs` | 防嵌套与禁轮询；`[1, 150]` 切片与 `<=80` 行 Audit 抽检；非高危胶水小 Diff 豁免（`<=15` 行 / `<=2` 文件）；`batchFileClaims` 原子互斥锁；外部/本地 Agent 物理重定向与离线回退；**8 文件 S1 物理保护**（`mode.json`、`bypass-turn.json`、`fanout-settings.json`、`task-tier.json`、`orchestrator-mode.json`、`worker-settings.json`、`subagent-routing.json`、`external-agent.json`）；Shell 旁路解包、`20s` `build.lock` 串行保护与 `BATON_THRASH_LIMIT=3` 死循环熔断。 |
| **`PostToolUse`** | `post-tool-use.mjs` | **两级路由自愈**（Level 1 实验性自定义 slug 被拒时按角色回退 `flash_lite`/`flash`；Level 2 标准别名遇平台路由错且非 429/quota/cancel 时回退 `inherit`）、释放 `build.lock`、记录真实 `exitOk` 并在连续失败 `>=2` 次触发 `[ESCALATE]` 建议。 |

---

## 多平台适配矩阵

| 平台 | 能力等级 | 守门边界 | Release ZIP (`v1.1.1`) / 文档 |
| :--- | :--- | :--- | :--- |
| **Antigravity** | **L2**（原生强守门） | 完整四阶段 Hook、动态模型路由、7 后端外部/本地派单、Audit 切片与原生主题侧边栏 | [`batonhook-antigravity-v1.1.1.zip`](https://github.com/demgkp1/BatonHook/releases/download/v1.1.1/batonhook-antigravity-v1.1.1.zip) · [快速开始](#快速开始) |
| **Claude Code** | **L2**（原生强守门） | `settings.json` + `CLAUDE.md` 全套 Hook、`PostToolUse` 自愈与离线 L2 自检 | [`batonhook-claude-v1.1.1.zip`](https://github.com/demgkp1/BatonHook/releases/download/v1.1.1/batonhook-claude-v1.1.1.zip) · [`adapters/claude/README.md`](adapters/claude/README.md) |
| **OpenAI Codex CLI** | **L2**（原生强守门） | 6 项原生 Hook、`codex-marketplace` 与本地安装器（`batonhook@batonhook-local`） | [`batonhook-codex-v1.1.1.zip`](https://github.com/demgkp1/BatonHook/releases/download/v1.1.1/batonhook-codex-v1.1.1.zip) · [`adapters/codex/README.md`](adapters/codex/README.md) |
| **Cursor** | **L1**（Hook + 规则） | Hook 拦截 Shell、工具拒绝、扇出与大文件读；契约、互斥与模型选择由规则与子代理定义承载 | [`batonhook-cursor-v1.1.1.zip`](https://github.com/demgkp1/BatonHook/releases/download/v1.1.1/batonhook-cursor-v1.1.1.zip) · [`adapters/cursor/README.md`](adapters/cursor/README.md) |
| **通用 Skill 包** | **L0**（软约束规范） | 面向 Windsurf / Cline / Roo Code / Gemini CLI / Aider / Copilot 的独立 `SKILL.md` | [`batonhook-skill-pack-v1.1.1.zip`](https://github.com/demgkp1/BatonHook/releases/download/v1.1.1/batonhook-skill-pack-v1.1.1.zip) · [`skill-pack/README.md`](skill-pack/README.md) |

<details>
<summary>展开各平台安装、校验与卸载命令</summary>

- **Claude Code（L2）**
  ```bash
  node adapters/claude/install.mjs             # 合并 Hook 并自动清理旧 pro-flash-orchestrator 规则块
  node adapters/claude/doctor.mjs              # 离线 L2 自检（支持 --dry-run / --uninstall）
  node adapters/claude/report.mjs              # 决策与 ROI 统计
  ```
- **OpenAI Codex CLI（L2）** · [验收证据](docs/codex-acceptance-v0.5.2.md)
  ```bash
  node scripts/install.mjs --platform codex --git    # 从稳定 codex-marketplace ref 安装
  node scripts/install.mjs --platform codex --local  # 本地安装（解压 ZIP 后可运行 node install.mjs --local）
  node doctor.mjs --verify-worker && node doctor.mjs # 校验；卸载：node install.mjs --uninstall
  ```
- **Cursor（L1）** · [能力说明](docs/cursor-capabilities.md)
  ```bash
  node scripts/install.mjs --platform cursor         # 安装至 ~/.cursor（或 $CURSOR_HOME）并清理旧 .mdc
  node adapters/cursor/doctor.mjs && node adapters/cursor/report.mjs
  node scripts/install.mjs --platform cursor --uninstall
  ```
- **通用 Skill 包（L0）**：解压 `batonhook-skill-pack-v1.1.1.zip` 后，按 [`skill-pack/README.md`](skill-pack/README.md) 放入对应宿主技能目录。

</details>

---

## 环境变量与快捷标记速查表

### 轮内快捷标记（须由用户原话输入）

| 快捷标记 | 生效范围 | 作用与安全边界 |
| :--- | :--- | :--- |
| `[DIRECT]` | 仅当前轮次 | 放行主控直读/直改文件数上限；大文件防洪切片与 8 文件 S1 保护依然生效。 |
| `[SCALE=S\|M\|L\|XL]` | 仅当前轮次 | 最高优先级锁定本轮任务档位，覆盖环境变量、面板设置与 `auto` 启发式判定。 |
| `[FORCE-BATON]` / `[FORCE-PRO]` | 仅当前轮次 | 授权本轮子代理使用 `Model="pro"`（兼容 `[FORCE-ARGON]`；派单 Prompt/环境/面板内伪造无效）。 |
| `[NATIVE-SUBAGENT]` | 仅当前轮次 | 外部/本地 Agent 重定向开启时，仅本轮临时回退至宿主原生 `invoke_subagent`。 |

### 环境变量参考（主前缀 `BATON_*`，向下兼容 `PRO_*` / `ARGON_*`）

| 分类 | 变量名 | 说明与可选值 |
| :--- | :--- | :--- |
| **核心运行与档位** | `BATON_MODE` | `enforce`（默认）/ `shadow`（仅观测不拦截）/ `off`（旁路） |
| | `BATON_TASK_TIER` / `BATON_TIER_AUTO` | 固定档位 `S`/`M`/`L`/`XL`；`BATON_TIER_AUTO=0` 关闭启发式并固定 `M` |
| | `BATON_MAX_FANOUT` | 单批并发上限：`auto`（默认 `<=10`）或 `1–16` |
| | `BATON_ORCHESTRATOR_MODE` / `BATON_NATIVE_ORCHESTRATOR` | 原生编排共存模式 `coexist` / `lite-full`；`1`/`0` 强制开关 |
| **模型与分角色路由** | `BATON_RESEARCH_MODEL` / `BATON_SELF_MODEL` / `BATON_WORKER_MODEL` | 分角色或全局覆盖子代理档位 / 实验性精确模型 ID |
| | `BATON_HYDROGEN_ID` | Hydrogen 能力探测可用时的覆盖模型标识 |
| **外部 CLI 与本地端点** | `BATON_EXTERNAL_AGENT` / `BATON_EXTERNAL_CLI` | `1`/`0` 开关外部派单；CLI 取值 `claude`/`codebuddy`/`codex`/`gemini`/`qwen`/`opencode`/`local` |
| | `BATON_EXTERNAL_SCOPE` / `BATON_EXTERNAL_ALLOW_BYPASS` | 外派范围 `all`/`self`/`research`；`1`/`0` 允许全自动放行 |
| | `BATON_LOCAL_BASE_URL` / `BATON_LOCAL_MODEL` | 本地 OpenAI 兼容端点地址（默认 `http://127.0.0.1:8080`）与模型名 |
| | `BATON_LOCAL_MAX_CONCURRENCY` / `BATON_LOCAL_CONTEXT_TOKENS` / `BATON_LOCAL_STRIP_THINKING` | 本地显存并发上限（`1`/`2`/`4`）、上下文窗口（`16384`–`131072`）与思维链清洗（`1`/`0`） |
| | `BATON_CLAUDE_BASE_URL` / `BATON_CODEX_BASE_URL` / `BATON_QWEN_BASE_URL` | 自定义 Claude / Codex / Qwen 兼容接口 Base URL |

<details>
<summary>展开高级调优与路径类环境变量（12 项）</summary>

`BATON_THRASH_LIMIT`（死循环熔断阈值，默认 `3`，最低 `2`） · `BATON_GLUE_MAX_LINES`（胶水小 Diff 行数上限，默认 `15`） · `BATON_GLUE_MAX_FILES`（胶水文件数上限，默认 `2`） · `BATON_GLUE_ALLOWLIST`（胶水路径白名单） · `BATON_BUILD_LOCK_WAIT_MS`（`build.lock` 等待 ms，默认 `20000`） · `BATON_LOCK_TIMEOUT_MS`（状态锁超时 ms，默认 `4000`） · `BATON_STATE_DIR`（自定义状态目录） · `BATON_LOG_PASS`（`1` 记录放行日志） · `BATON_NO_UPDATE_CHECK`（`1` 禁用后台版本检测） · `BATON_UPDATE_API_URL`（自定义更新检测接口） · `BATON_HARNESS`（强制适配器上下文） · `BATON_CODEX_MARKETPLACE_SOURCE`（`git`/`local`） · 平台目录覆盖：`CURSOR_HOME` / `CODEX_HOME` / `CLAUDE_HOME` / `PLUGIN_DATA`。

</details>

---

## 诊断、ROI 报告与测试命令

```bash
# 全量健康诊断与配置/守门自检
node scripts/doctor.mjs

# 近 7 天卸载派单、拦截统计与估算省流 ROI 报告（Helium/Hydrogen 同按 1.0x 基准计价）
node scripts/report.mjs --days 7

# 外部 Agent CLI、本地大模型运行时与侧边栏面板专项测试
node --test scripts/test-external-agent.mjs scripts/test-local-agent.mjs
node --test scripts/test-panel-settings.mjs scripts/test-panel-api.mjs
node --test scripts/test-panel-ui.mjs   # 可选：Playwright 侧边栏与明暗主题联动 E2E
```

<details>
<summary>多平台运行包构建命令与常见排查 FAQ</summary>

- **多平台打包**：
  ```bash
  node scripts/package.mjs --runtime --platform antigravity --worktree
  node scripts/package.mjs --runtime --platform claude --worktree
  node scripts/package.mjs --runtime --platform codex --worktree
  node scripts/package.mjs --runtime --platform cursor --worktree
  node scripts/package.mjs --runtime --platform skill-pack --worktree
  ```
- **如何临时只观测不拦截？** 设置 `BATON_MODE=shadow`（或 `off` 旁路），或编辑 `.state/mode.json`；单轮临时放行主控读写请在消息中添加 `[DIRECT]` 或在面板点击「本轮直通 Pro」。
- **异常中断留下过期锁文件？** 在侧边栏点击「清理残留文件锁」，或手动删除 `.state/` 下过期的 `*.lock` 文件。
- **外部 CLI 显示未检测到或本地端点离线？** 确认 CLI 已在 `PATH` 或本地推理服务已启动（如 Ollama / LM Studio / llama.cpp），随后点击面板「重新检测」；未就绪期间 BatonHook 会自动回退原生云端模型，不阻断当前会话。

</details>

---

## 仓库目录结构与版本发布

<details>
<summary>展开仓库目录结构</summary>

```text
BatonHook/
├── adapters/{claude,codex,cursor}/ # 多平台独立适配器、安装器、doctor 与 report
├── assets/                         # 纯矢量钴蓝银灰主图标 logo.svg
├── docs/releases/                  # 各版本发布说明（v1.1.1 / v1.1.0 / v1.0.1 / v1.0.0 / v0.9.2）
├── hooks/                          # Claude Code、Codex CLI 与 Cursor Hook 配置
├── hooks.json & plugin.json        # Antigravity Hook 路由与插件清单 (batonhook v1.1.1)
├── rules/AGENTS.md                 # 常驻主控与子代理规范（根目录镜像 AGENTS.md）
├── runtime-files.json              # 运行时打包白名单
├── sidecars/panel/                 # AGY 原生主题联动侧边栏面板 (/preload.js, app.js, style.css)
├── skill-pack/                     # 通用 L0 Agent Skills 包
├── skills/baton/SKILL.md           # 主技能 /baton（镜像 SKILL.md；保留 /flash-dev 别名）
└── scripts/
    ├── env.mjs & lib.mjs           # 品牌常量、环境解析、锁、路由、7 后端探测与 8 文件 S1 保护
    ├── session-start.mjs           # 启动规则注入、状态卡与后台更新检测触发
    ├── pre-invocation.mjs          # 档位解析、[BUDGET FULL] 预警与外部 Agent 热切换提示
    ├── guard-{subagent,read-file,write-file,command}.mjs # 四大 PreToolUse 物理守门
    ├── external-agent.mjs          # 7 后端受控包装脚本（白名单参数、stdin 传参、stderr 透传）
    ├── local-agent.mjs             # 零依赖 OpenAI 兼容本地大模型运行时（显存并发锁 + 沙箱工具）
    ├── post-tool-use.mjs           # 两级路由自愈、build.lock 释放与 exitOk 熔断追踪
    ├── check-update-worker.mjs & update.mjs # 后台版本检测与免 Git 原地升级
    ├── install.mjs & package.mjs   # 多平台部署与运行包构建
    ├── doctor.mjs & report.mjs     # 全量诊断与省流 ROI 遥测
    └── test-*.mjs                  # 全套单元测试与 CI 发布门禁
```

</details>

- **最新版本发布说明**：[**`docs/releases/v1.1.1.md`**](docs/releases/v1.1.1.md) · [GitHub Releases](https://github.com/demgkp1/BatonHook/releases) · [历史版本目录](docs/releases/)（[v1.1.0](docs/releases/v1.1.0.md) · [v1.0.1](docs/releases/v1.0.1.md) · [v1.0.0](docs/releases/v1.0.0.md)）
- **已知边界**：常见 Shell 读写（`cat`/`head`/`tail`/`sed`/`awk`/`Get-Content`/`>`/`sed -i`/`tee` 等）已纳入配额与互斥守门，但动态求值脚本（如 `node -e`、`python -c` 或变量拼接路径）超出静态词法分析范围；Codex Hosted tools 与已批准交互 Shell 的后续输入可能不受原生 Hook 覆盖。
- **开源协议**：本项目基于 [MIT 许可证](LICENSE) 发布。
