<div align="center">

<img src="assets/logo.svg" alt="BatonHook Logo" width="96" />

# BatonHook

*原名 `pro-flash-orchestrator`*

面向 **Antigravity**（主力 `L2`）的物理 Hook 强守门 **「旗舰主控架构 + 轻量并发助手」** 工程编排引擎，同时提供 **Claude Code / Codex / Cursor / 通用 Agent** 多平台适配。

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Version](https://img.shields.io/badge/Version-v1.0.0-blue.svg)](https://github.com/demgkp1/BatonHook/releases/tag/v1.0.0)
[![Platform](https://img.shields.io/badge/Platform-Antigravity%20%7C%20Claude%20Code%20%7C%20Codex%20%7C%20Cursor-lightgrey.svg)](#多平台支持)
[![Doctor v1.0.0](https://img.shields.io/badge/Doctor%20v1.0.0-117%2F117%20Passed-green.svg)](#诊断与开发者指南)

[English](README.md) | 简体中文

[快速开始](#快速开始) · [工作原理](#工作原理) · [侧边栏面板](#侧边栏控制面板) · [多平台支持](#多平台支持) · [核心守门](#核心守门与策略) · [版本历史](docs/releases/)

</div>

---

## 为什么需要 BatonHook？

| 痛点场景 | 纯 Prompt 软约束 | BatonHook 物理 Hook 强守门 |
| :--- | :--- | :--- |
| **主模型盲读烧 Token** | 长对话易忘规则，整文件倾倒迅速耗尽配额与上下文 | `PreToolUse` 硬拦截 ≥3 文件直读，大代码自动收窄至 150 行 |
| **并发覆盖与构建踩踏** | 多助手改同一文件互相覆盖，同时跑全量构建抢锁卡死 | `batchFileClaims` 原子互斥锁 + 并发全量构建拦截 + 20s `build.lock` |
| **死循环与路由漂移** | 子代理报错后死磕同一命令，或别名失效意外降级 | 连续 3 次重复命令物理熔断并 `[ESCALATE]`，`PostToolUse` 自动回退 `inherit` |
| **日常小改摩擦过大** | 机械限制导致改几行胶水代码也要被迫派发子代理 | 非高危文件 ≤15 行 / ≤2 文件胶水小 Diff 豁免 + `[DIRECT]` 单轮逃生阀 |

---

## 工作原理

通过 **三明治协同闭环** 将旗舰主控聚焦于核心决策与标杆落盘，将探路调研、外围扩写与单测分流给轻量助手（Flash / Hydrogen / Haiku / GPT-5-mini）：

```mermaid
flowchart LR
    A["1. research (Worker) 探路拿清单与行号"] --> B["2. 主控写标杆 (<=2 文件) + 同轮并发扇出 self (硬顶 <=10)"]
    B --> C["物理 Hook 守门: 互斥锁 + 构建锁 + 自愈熔断"]
    C --> D["3. 主控 Audit 切片抽检 (<=80 行) 与统一验证"]
```

**`/baton` 实战示例**：在对话中输入 `/baton 重构鉴权中间件并补全单测` *（保留旧 `/flash-dev` 兼容别名）*：主控首轮先派 `research` 提取目标文件与精确行号；随后亲自落盘 1 个标杆文件，同轮并发扇出多个 `self` 子代理并行修改互斥模块并跑局部单测；收到四列表格汇报后，借助 Audit 切片配额抽检确认并运行统一验证。

| 轮内快捷指令 | 作用说明 | 边界与生效范围 |
| :--- | :--- | :--- |
| `[DIRECT]` | 仅本轮放行主控读写文件数上限 | 保留大文件防洪切片与 S1 状态文件禁写保护 |
| `[SCALE=S\|M\|L\|XL]` | 以最高优先级锁定本轮任务规模档位 | 覆盖环境变量、面板设置与自动启发式判定 |
| `[FORCE-BATON]` / `[FORCE-PRO]` | 授权本轮子代理使用 `Model="pro"` | 仅本轮用户原话含该标记有效（兼容 `[FORCE-ARGON]`），Prompt 内伪造无效 |

---

## 快速开始

### Antigravity（`L2`，主力支持）— 60 秒上手

- **方式一：Release ZIP 首次安装（免 Git，推荐）**
  下载 [`batonhook-antigravity-v1.0.0.zip`](https://github.com/demgkp1/BatonHook/releases/download/v1.0.0/batonhook-antigravity-v1.0.0.zip)（或访问 [Releases 页](https://github.com/demgkp1/BatonHook/releases)），解压并确保 `plugin.json` 位于 `~/.gemini/config/plugins/batonhook/plugin.json`（Windows 为 `%USERPROFILE%\.gemini\config\plugins\batonhook\plugin.json`），重启或重载 Antigravity 插件即生效。
- **方式二：从源码安装**
  ```bash
  git clone https://github.com/demgkp1/BatonHook.git
  cd BatonHook
  node scripts/install.mjs   # 支持 --target <dir> 指定路径与 --dry-run 预览
  ```

> **从 `v0.9.x`（`pro-flash-orchestrator`）升级？** 因 `v1.0.0` 更名了仓库、插件 slug 与 Release ZIP，旧版 `update.mjs` 无法直连跨版本升级。请执行 `node scripts/install.mjs`（或解压新版 ZIP 并手动删除旧目录 `~/.gemini/config/plugins/pro-flash-orchestrator`）。新版安装器会自动将 `.state/` 与 `plugin_data/pro-flash-orchestrator/*.json` **只迁不覆**地迁移至 `batonhook`，并移除旧目录以防双重 Hook 冲突。所有旧 `PRO_*` / `ARGON_*` 环境变量与 `/flash-dev` / `[PRO-CONTRACT]` / `[FLASH-WORKER]` 标记均向下兼容。

- **免 Git 升级（`v1.0.0+`）**：在侧边栏面板点击「检查更新」，或执行 `node ~/.gemini/config/plugins/batonhook/scripts/update.mjs`（支持 `--zip <file>` 离线升级，完整保留 `.state/`）。
- **卸载**：在 Antigravity 插件管理中禁用并删除 `~/.gemini/config/plugins/batonhook`（注：`scripts/install.mjs` 暂不支持 Antigravity `--uninstall` 参数）。

> 使用 Claude Code、Codex CLI、Cursor 或其他通用 Agent，请直接查看下方 [多平台支持](#多平台支持)。

---

## 侧边栏控制面板

<div align="center">

<img src="assets/panel-preview-zh.png" alt="BatonHook 侧边栏控制面板" width="400" />

</div>

- **顶部「当前生效」状态条与分段控件**：实时查看生效策略与环境变量覆盖提示，直接切换子代理模型、任务规模（`auto`/`S`/`M`/`L`/`XL`）、单批并发（`自动 (≤10)` ~ `16`）及原生编排共存模式（`coexist` / `lite-full`）。
- **本会话与近 7 天省流账单**：汇总卸载派单数、风险拦截、胶水豁免、估算省流 Token 与拦截率。
- **一键应急控制**：提供「本轮直通 Pro」（武装单轮逃生阀）与「清理残留文件锁」按钮，异常中断后快速恢复。
- **免 Git 更新与双语界面**：点击「检查更新」原地升级，右上角支持 `中 / EN` 无缝切换（本地键 `baton.panel.lang`，自动兼容旧 `pfo.panel.lang`；本地预览：`node sidecars/panel/main.mjs --preview 4173`）。

---

## v1.0.0 核心亮点

- **正式品牌升级为 BatonHook 与 1.96 KB 纯矢量 Logo**：告别绑定特定模型的冗长命名，以手工精绘几何字母 `B` 纯矢量 SVG（`assets/logo.svg`）替换原 118 KB 内嵌 PNG 图标，并同步内联至侧边栏面板。
- **统一 `BATON_*` 环境变量前缀（`scripts/env.mjs`）**：按 `BATON_* > PRO_* > ARGON_*` 优先级解析（空值自动回退至下一级），既有 `PRO_*` / `ARGON_*` 配置零破坏继续生效。
- **全新 `/baton` 主技能与标记**：新增 `/baton`（`skills/baton/SKILL.md`）并保留 `/flash-dev` 兼容别名；默认契约与提权标记升级为 `[BATON-WORKER]` / `[BATON-CONTRACT]` / `[BATON-PARENT:<id>]` / `[FORCE-BATON]`，完整兼容旧版标记。
- **四平台安装器内置旧版迁移与防双 Hook 清理**：Antigravity、Claude Code、Codex、Cursor 安装器均支持自动迁移旧状态/配置并剥离旧 Hook/规则块，杜绝升级后双倍扣配额。
- **模型自主并发与高并发加固（承接 `v0.9.2`）**：单批安全硬顶 `<=10`（最高可调 `16`）、`auto` 档位批次自动升档、动态 `auditCap = max(基线, fanoutCap * 2)`、`20000ms` `build.lock` 与 `fanout-settings.json` S1 保护。

完整历代版本日志请见 [docs/releases/](docs/releases/)（[v1.0.0](docs/releases/v1.0.0.md) · [v0.9.2](docs/releases/v0.9.2.md) · [v0.9.1](docs/releases/v0.9.1.md)）。

---

## 多平台支持

| 平台 | 能力等级 | 守门边界 | 安装入口与文档 |
| :--- | :--- | :--- | :--- |
| **Antigravity** | **L2**（硬守门） | 完整生命周期 Hook 拦截/改写、AGY 档位路由、Audit 切片与侧边栏面板 | [快速开始](#快速开始) |
| **Claude Code** | **L2**（硬守门） | 独立适配器；覆盖 `PreToolUse` / `PostToolUse` 守门与路由自愈（离线自检 6/6） | [`adapters/claude/README.md`](adapters/claude/README.md) |
| **OpenAI Codex CLI** | **L2**（分阶段验收中） | 6 项原生 Hook（`batonhook@batonhook-local`），桌面端 `PreToolUse` 已观测，完整原生覆盖待验 | [`adapters/codex/README.md`](adapters/codex/README.md) |
| **Cursor** | **L1**（部分硬守门） | Hook 拦截 Shell、工具 deny、扇出与大文件读取；契约/互斥/模型选择靠规则 | [`adapters/cursor/README.md`](adapters/cursor/README.md) |
| **通用 Skill 包** | **L0**（纯软约束） | 适用于 Windsurf / Cline / Copilot 等 `SKILL.md` 宿主，无运行时 Hook 拦截 | [`skill-pack/README.md`](skill-pack/README.md) |

<details>
<summary>展开各平台安装、验证与卸载命令（Claude Code / Codex / Cursor / L0 Skill 包）</summary>

- **Claude Code（L2）** — Release 包：[`batonhook-claude-v1.0.0.zip`](https://github.com/demgkp1/BatonHook/releases/download/v1.0.0/batonhook-claude-v1.0.0.zip)
  ```bash
  node adapters/claude/install.mjs             # 合并 Hook 并自动清理旧 pro-flash-orchestrator 规则块
  node adapters/claude/doctor.mjs              # 离线 6 项 L2 校验（支持 --dry-run / --uninstall）
  node adapters/claude/report.mjs              # 决策与 ROI 统计
  ```
- **OpenAI Codex CLI（L2）** — Release 包：[`batonhook-codex-v1.0.0.zip`](https://github.com/demgkp1/BatonHook/releases/download/v1.0.0/batonhook-codex-v1.0.0.zip)
  ```bash
  node scripts/install.mjs --platform codex --git    # 从稳定 codex-marketplace ref 安装
  node scripts/install.mjs --platform codex --local  # 显式本地安装（解压 ZIP 后可运行 node install.mjs --local）
  node doctor.mjs --verify-worker && node doctor.mjs # 在 Settings > Hooks 信任 Hook 后验证；卸载：node install.mjs --uninstall
  ```
- **Cursor（L1）** — Release 包：[`batonhook-cursor-v1.0.0.zip`](https://github.com/demgkp1/BatonHook/releases/download/v1.0.0/batonhook-cursor-v1.0.0.zip)
  ```bash
  node scripts/install.mjs --platform cursor         # 安装至 ~/.cursor（或 $CURSOR_HOME）并清理旧 .mdc
  node adapters/cursor/doctor.mjs                    # 自检（JSON）；卸载加 --uninstall
  node adapters/cursor/report.mjs                    # 决策与档位统计
  ```
- **通用 Skill 包（L0）** — Release 包：[`batonhook-skill-pack-v1.0.0.zip`](https://github.com/demgkp1/BatonHook/releases/download/v1.0.0/batonhook-skill-pack-v1.0.0.zip)，解压按 [`skill-pack/README.md`](skill-pack/README.md) 放入对应宿主技能目录即可。

</details>

---

## 核心守门与策略

### 主会话路由与原生 Orchestrator 共存

- **标准主控（`Neon` / `Argon` / `Carbon`）**：基准直读 `3` 文件、标杆直改 `2` 源码文件；默认自动路由子代理至 `flash`，仅 `Hydrogen` 主会话默认使用 `inherit`（`flash_lite` 仅在手动显式配置时使用，不作自动回退）。
- **Flash 主会话（`flash-main-relaxed`）**：`Gemini 3.8 Flash` / `Flash` 主会话将直读与直改配额按当前档位乘以 `2`（`M` 档为 `6` 读 / `4` 写）。
- **原生 Orchestrator 共存（`coexist` / `lite-full`）**：识别 `Orchestrator (Neon/Argon)` 或 `BATON_NATIVE_ORCHESTRATOR=1` 并保持会话粘性。默认 **`coexist`** 放行主控写码、原生路由与多批次派发，同时保留探索期 `research` 读卸载、大文件防洪、互斥锁、熔断与构建锁；可切换 **`lite-full`** 额外豁免主控读配额与数量漂移催派。

### 任务规模动态档位（`S` / `M` / `L` / `XL`）

| 档位 | 直读上限 | 直改上限 | 标杆上限 | 同轮并发扇出 | 每轮批次数 | Audit 切片上限（基线） |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **S** | **2** | **1** | **1** | `<=10`（可配 `1–16`） | **1** | **6**（`max(基线, fanout * 2)`） |
| **M** | **3** | **2** | **2** | `<=10`（可配 `1–16`） | **1** | **10**（`max(基线, fanout * 2)`） |
| **L** | **5** | **3** | **2** | `<=10`（可配 `1–16`） | **2** | **14**（`max(基线, fanout * 2)`） |
| **XL** | **8** | **4** | **2** | `<=10`（可配 `1–16`） | **3** | **20**（`max(基线, fanout * 2)`） |

> 判定优先级：`[SCALE=X]` > `BATON_TASK_TIER` > 侧边栏面板设置 > `auto` 启发式判定。显式档位不自动升档；`auto` 触及读写或批次上限时每轮最多自动升一档。

### 四阶段物理 Hook 闭环

| 钩子阶段 | 核心守门模块与职责 |
| :--- | :--- |
| **`SessionStart`** | 主会话单次注入常驻规则、渲染零 Token 状态卡并触发后台零阻塞 GitHub Release 检测。 |
| **`PreInvocation`** | 轮次边界识别与任务档位解析、长会话唤醒、配额满额 `[BUDGET FULL]` 预警与 `[DIRECT]` 消费。 |
| **`PreToolUse`** | `guard-subagent`（防嵌套/禁轮询/路由/`[BATON-WORKER]` 与双轨契约注入）、`guard-read-file`（切片收窄/大文件防洪/Audit 额度优先）、`guard-write-file`（标杆写限、`batchFileClaims` 原子互斥、胶水 ≤15 行 ≤2 文件豁免、S1 三文件禁改）、`guard-command`（`analyzeShellIntent` 解包、并发全量构建拦截、20s `build.lock`、`BATON_THRASH_LIMIT=3` 熔断）。 |
| **`PostToolUse`** | 捕获模型路由报错自动写入 `routeFallback` 回退 `inherit`、即时释放 `build.lock`、记录真实 `exitOk` 并在连续失败 `>=2` 次时建议 `[ESCALATE]`。 |

---

## 诊断与开发者指南

<details>
<summary>1. 环境变量完整参考（主前缀 BATON_*，向下兼容 PRO_* / ARGON_*）</summary>

**常用 10 项**：
`BATON_MODE`（`enforce`/`shadow`/`off`） · `BATON_TASK_TIER`（`S`/`M`/`L`/`XL`） · `BATON_TIER_AUTO`（`0` 固定 `M`） · `BATON_MAX_FANOUT`（`auto` 或 `1–16`） · `BATON_WORKER_MODEL`（统一覆盖子代理档位） · `BATON_RESEARCH_MODEL`（覆盖 `research`） · `BATON_SELF_MODEL`（覆盖 `self`） · `BATON_ORCHESTRATOR_MODE`（`coexist`/`lite-full`） · `BATON_NATIVE_ORCHESTRATOR`（`1` 强制启用/`0` 关闭） · `BATON_STATE_DIR`（自定义状态目录）

**高级 14 项**：
`BATON_HYDROGEN_ID`（Hydrogen 探测可用时的覆盖档位） · `BATON_GLUE_MAX_LINES`（胶水豁免行数，默认 `15`） · `BATON_GLUE_MAX_FILES`（胶水豁免文件数，默认 `2`） · `BATON_GLUE_ALLOWLIST`（胶水路径白名单） · `BATON_THRASH_LIMIT`（熔断阈值，默认 `3`，最低 `2`） · `BATON_BUILD_LOCK_WAIT_MS`（`build.lock` 等待 ms，默认 `20000`） · `BATON_LOCK_TIMEOUT_MS`（`acquireLock` 超时 ms，默认 `4000`） · `BATON_NO_UPDATE_CHECK`（`1` 禁用后台更新检测） · `BATON_UPDATE_API_URL`（自定义更新检测 API） · `BATON_LOG_PASS`（`1` 记录放行日志） · `BATON_HARNESS`（强制适配器上下文） · `BATON_CODEX_MARKETPLACE_SOURCE`（`git`/`local`） · `PLUGIN_DATA`（插件数据目录回退） · `CURSOR_HOME`（自定义 Cursor 目录，同类还有 `CODEX_HOME`/`CLAUDE_HOME`）

</details>

<details>
<summary>2. 常见问题与故障排查 FAQ</summary>

- **如何临时放行主控直接读写？** 在本轮用户消息中加入 `[DIRECT]`，或点击侧边栏「本轮直通 Pro」（大文件切片防洪与 S1 保护依然生效）。
- **如何切换观测模式或临时停用？** 设置 `BATON_MODE=shadow`（仅记录不拦截）或 `BATON_MODE=off`（旁路），或手动编辑 `.state/mode.json`（`{ "mode": "shadow" }` / `"off"`）。
- **如何清理异常中断留下的文件锁？** 在侧边栏点击「清理残留文件锁」，或删除状态目录下的过期 `*.lock` 文件。
- **如何调大并发上限或配额？** 设置 `BATON_MAX_FANOUT=16`（或在面板选 `12`/`16`），单轮可在消息中添加 `[SCALE=XL]` 锁定最大读写批次数。

</details>

<details>
<summary>3. 自动化测试与多平台打包（v1.0.0）</summary>

- **诊断与统计**：`node scripts/doctor.mjs`（**117/117** 项检查全绿） · `node scripts/report.mjs`（近 7 天策略与省流 ROI 报告）。
- **CI 门禁全集**：GitHub Release 工作流运行 **21 条 CI 门禁命令**，覆盖 **22 个脚本**（`doctor.mjs` + 19 个独立 `test-*.mjs` 套件 + `node --test scripts/test-panel-settings.mjs scripts/test-panel-api.mjs`）；另提供可选 Playwright UI 套件 `node --test scripts/test-panel-ui.mjs`。
- **多平台打包命令**：
  ```bash
  node scripts/package.mjs --runtime --platform antigravity --worktree
  node scripts/package.mjs --runtime --platform claude --worktree
  node scripts/package.mjs --runtime --platform codex --worktree
  node scripts/package.mjs --runtime --platform cursor --worktree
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
├── hooks.json & plugin.json        # Antigravity Hook 路由与插件清单 (batonhook v1.0.0)
├── rules/AGENTS.md                 # 常驻架构师与助手规范（根目录镜像 AGENTS.md）
├── runtime-files.json              # 运行时打包白名单
├── sidecars/panel/                 # Antigravity 双语控制与 ROI 侧边栏面板
├── skill-pack/                     # 通用 L0 Agent Skills 包
├── skills/baton/SKILL.md           # 主技能 /baton（镜像 SKILL.md；保留 /flash-dev 别名）
└── scripts/
    ├── env.mjs                     # 品牌常量与 BATON_* > PRO_* > ARGON_* 解析
    ├── lib.mjs                     # 共享工具库、锁、适配器契约、档位与模式解析
    ├── session-start.mjs           # 启动规则注入、状态卡与后台更新检测触发
    ├── pre-invocation.mjs          # 轮次唤醒、漂移告警与 [BUDGET FULL] 预警
    ├── guard-{subagent,read-file,write-file,command}.mjs # 四大核心 PreToolUse 守门
    ├── post-tool-use.mjs           # 路由自愈、build.lock 释放与 exitOk 追踪
    ├── check-update-worker.mjs & update.mjs # 后台更新检测与免 Git 原地升级
    ├── install.mjs & package.mjs   # 多平台部署与运行包构建
    ├── doctor.mjs & report.mjs     # 117 项全量自检与省流遥测
    ├── codex-*.mjs & cursor-hook.mjs # Codex / Cursor 适配桥接入口
    └── test-*.mjs                  # 离线回归与并发压测套件
```

</details>

---

## 已知局限与开源协议

- **动态 Shell 与不透明脚本（S5）**：常见 Shell 读写（`cat`/`head`/`tail`/`sed`/`awk`/`Get-Content`/`>`/`>>`/`sed -i`/`tee` 等）已纳入配额与互斥管控；动态求值脚本（`node -e`、`python -c`、变量拼接目标路径）超出词法分析范围。
- **Codex 与 Claude Code 边界**：Codex Hosted tools 与已批准交互 Shell 的后续输入可能不受原生 Hook 覆盖；Claude Code 已完成离线 L2 验证，真实账号会话验证需显式运行 `scripts/test-claude-live.mjs --run`。
- **开源协议**：本项目基于 [MIT 许可证](LICENSE) 发布。
