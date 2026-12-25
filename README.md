<div align="center">

<img src="assets/logo.svg" alt="BatonHook Logo" width="96" />

# BatonHook

Physical Hook-enforced **Flagship Architect + Lightweight Parallel Workers** orchestration engine for **Antigravity** (`L2`), with built-in **Local LLM Runtime**, **7-Backend External Agent Dispatch**, and adapters for **Claude Code**, **Codex CLI**, **Cursor**, and generic agents.

[![Version: v1.1.1](https://img.shields.io/badge/Version-v1.1.1-375FB1.svg)](https://github.com/demgkp1/BatonHook/releases/tag/v1.1.1)
[![Zero Dependencies: Node.js >= 20](https://img.shields.io/badge/Zero%20Dependencies-Node.js%20%3E%3D%2020-2ea043.svg)](#quick-start)
[![Multi-Platform: AGY · Claude · Codex · Cursor](https://img.shields.io/badge/Multi--Platform-AGY%20%C2%B7%20Claude%20%C2%B7%20Codex%20%C2%B7%20Cursor-555555.svg)](#multi-platform-matrix)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

English | [简体中文](README.zh-CN.md)

[What's New](#whats-new-in-v111) · [How It Works](#how-it-works) · [Quick Start](#quick-start) · [Sidebar Panel](#sidebar-control-panel) · [Guardrails](#core-guardrails--policies) · [Multi-Platform](#multi-platform-matrix) · [Release Notes](docs/releases/v1.1.1.md)

</div>

---

## What's New in v1.1.1

- **Native Antigravity Sidebar Redesign & Live Theme Plugin Sync (`sidecars/panel/*`):** Rebuilt the AGY `aux_pane` sidebar onto a collision-free `--bh-*` token system mapped directly to Antigravity host CSS variables (`--background`, `--card`, `--foreground`, `--primary`, `--font-family`, `--editor-font-family`, etc.). An early `<head>` `/preload.js` `theme-change` `postMessage` bridge paired with `app.js` `MutationObserver` luminance sync keeps Light/Dark modes and third-party Theme Plugins (Catppuccin, Dracula, Everforest, Nord, Tokyo Night, Strong Contrast, custom fonts) in instant sync without reload—within a zero-overflow `320px+` narrow layout and matching cobalt/silver vector emblem (`assets/logo.svg`).
- **Built-In Zero-Dependency Local LLM Runtime (`scripts/local-agent.mjs`):** Run `research` and `self` workers directly against local OpenAI-compatible Chat Completions endpoints (**Ollama**, **LM Studio**, **vLLM**, **llama.cpp**, etc.) with configurable Base URL, API Key, model selector, `localMaxConcurrency` GPU concurrency cap, context budgeting, and `--no-strip-thinking` control.
- **7-Backend External Agent Dispatch & Automatic Offline Fallback (`scripts/external-agent.mjs`, `scripts/guard-subagent.mjs`):** Unified sidebar & CLI dispatch across **7 backends** (`Claude Code`, `CodeBuddy`, `Codex CLI`, `Gemini CLI`, `Qwen Code`, `OpenCode`, and `Local`) with per-role safe permissions, `[NATIVE-SUBAGENT]` single-turn escape hatch, and graceful automatic fallback to native cloud workers (`fallbackNotice` / `external-agent-fallback` telemetry) whenever a CLI is missing or a local endpoint is offline.
- **Full Release Notes:** See [docs/releases/v1.1.1.md](docs/releases/v1.1.1.md) for upgrade details and test-gate additions.

---

## How It Works

Prompt-only rules drift as sessions grow. BatonHook enforces deterministic lifecycle hooks so flagship architects stay focused on design, benchmarks, and verification while lightweight workers handle scouting, parallel expansion, and scoped checks.

```mermaid
flowchart LR
  A["1. research (Worker) scouts files & line ranges"] --> B["2. Lead writes benchmark (<=2 files) + fans out parallel self workers (cap <=10)"]
  B --> C["Physical Hooks: Disjoint Mutex + Build Lock + Two-Level Self-Heal"]
  C --> D["3. Lead runs Audit slices (<=80 lines) & final verification"]
```

**The Sandwich Pattern (`/baton`):** Run `/baton Refactor auth middleware and add unit tests across 5 modules` *(legacy `/flash-dev` alias remains supported)*.
1. **Scout:** A lightweight `research` worker maps target files and exact line ranges—blocking blind flagship multi-file reads (`>=3` files) and unsliced file dumps (`[1, 150]` clamp).
2. **Benchmark + Fan-out:** The architect writes 1–2 benchmark files directly, then fans out parallel `self` workers in the same turn with `[SHARED-BRIEF]` contracts under atomic `batchFileClaims` file mutexes and a `20s` `build.lock` for scoped builds. Workers can run natively on AGY (`Hydrogen` / `Gemini Helium` / `Flash`), on any of 6 external Agent CLIs, or on your local LLM runtime.
3. **Spot-Check Audit:** The architect reviews each worker's 4-column completion table using `<=80`-line Audit slices and runs one unified final verification.

| Pain Point | Soft Prompt Rules | BatonHook Physical Hooks |
| :--- | :--- | :--- |
| **Token Burn & Blind Reads** | Flagship dumps 300–800+ line files directly into context. | Clamps unsliced reads to `[1, 150]`, blocks oversized/minified dumps, and enforces `research` scouting at `>=3` files. |
| **Parallel Overwrites & Build Stampedes** | Concurrent workers clobber shared files or launch competing full builds. | Atomic `batchFileClaims` mutex blocks overlapping writes; `guard-command` blocks full builds in `>1` batches and serializes scoped builds via `build.lock`. |
| **Thrashing Loops & Routing Drift** | Workers repeat failing commands or break on rejected model slugs. | `BATON_THRASH_LIMIT=3` breaks loops; `PostToolUse` logs real `exitOk`, triggers `[ESCALATE]`, and heals routing via two-level fallback. |
| **Friction on Tiny Edits** | Rigid quotas block trivial glue edits or urgent direct overrides. | Non-high-risk glue diffs (`<=15` lines, `<=2` files) are exempt; `[DIRECT]` unlocks a single-turn quota bypass while keeping flood and S1 guards active. |

---

## Quick Start

### Antigravity (`L2`, Primary)

**Option 1 — Release ZIP (Git-Free, Recommended)**
1. Download [`batonhook-antigravity-v1.1.1.zip`](https://github.com/demgkp1/BatonHook/releases/download/v1.1.1/batonhook-antigravity-v1.1.1.zip) (or browse [GitHub Releases](https://github.com/demgkp1/BatonHook/releases)).
2. Extract so `plugin.json` lands at `~/.gemini/config/plugins/batonhook/plugin.json` (Windows: `%USERPROFILE%\.gemini\config\plugins\batonhook\plugin.json`).
3. Reload Antigravity plugins—the SessionStart status card and native sidebar panel activate automatically.

**Option 2 — Install from Source (Requires Node.js `>= 20`)**
```bash
git clone https://github.com/demgkp1/BatonHook.git && cd BatonHook
node scripts/install.mjs   # supports --target <dir> and --dry-run
```

- **Upgrade (Git-Free):** Click **Check for updates** in the sidebar panel, or run:
  ```bash
  node ~/.gemini/config/plugins/batonhook/scripts/update.mjs   # supports --zip <file> and --dry-run
  ```
  All 8 protected state files in `.state/` are preserved automatically. Restart or toggle the plugin once after upgrading to `v1.1.1` so the `<head>` theme bridge activates.
- **Uninstall:** Disable BatonHook in Antigravity Plugin Manager and remove `~/.gemini/config/plugins/batonhook`.

<details>
<summary>Migrating from v0.9.x (<code>pro-flash-orchestrator</code>) or v1.0.x</summary>

- **From `v0.9.x` (`pro-flash-orchestrator`):** `v1.0.0+` renamed the plugin slug to `batonhook`. Run `node scripts/install.mjs` (or extract the `v1.1.1` ZIP and delete `~/.gemini/config/plugins/pro-flash-orchestrator`) to auto-migrate missing `.state/` and `plugin_data/pro-flash-orchestrator/*.json` files without duplicate hooks. Legacy `PRO_*` / `ARGON_*` env vars and `/flash-dev`, `[PRO-CONTRACT]`, `[FLASH-WORKER]` markers remain backward-compatible ([v1.0.0 migration details](docs/releases/v1.0.0.md)).
- **From `v1.0.x` / `v1.1.0`:** Run the Git-free updater or extract the `v1.1.1` ZIP over the existing plugin directory; `subagent-routing.json`, `external-agent.json`, and all other `.state/` settings stay intact.

</details>

> Using Claude Code, OpenAI Codex CLI, Cursor, or another agent? Jump to the [Multi-Platform Matrix](#multi-platform-matrix).

---

## Sidebar Control Panel

The Antigravity `aux_pane` sidecar (`sidecars/panel/`) renders as a native Antigravity panel—no third-party UI dependencies, zero horizontal overflow down to `320px`, and instant bilingual `中 / EN` switching (`baton.panel.lang`).

- **Live Host Theme & Plugin Sync:** Listens to Antigravity `theme-change` `postMessage` events from `<head>` `/preload.js` plus `MutationObserver` background luminance detection (`html[data-theme="dark"|"light"]`), automatically matching built-in Light/Dark themes and third-party Theme Plugins (Catppuccin, Dracula, Everforest, Nord, Tokyo Night, Strong Contrast, custom Appearance fonts) without reloading.
- **7-Backend External Agent & Local LLM Configuration:** Toggle external dispatch (`external-agent.json`), choose among **Claude Code**, **CodeBuddy**, **Codex CLI**, **Gemini CLI**, **Qwen Code**, **OpenCode**, or **Local**, inspect live installation/endpoint pills with one-click **Re-check** (5-minute cache), pick dispatch **Scope** (`All` / `Impl Only` / `Research Only`), optionally enable **Allow auto-bypass**, set per-CLI model overrides, or configure Local LLM **Base URL**, **API Key**, **Model**, and **`localMaxConcurrency`** (GPU concurrency cap).
- **Per-Role AGY Routing & Experimental Exact Slugs:** Independent `research` and `worker` selectors (`subagent-routing.json`), collapsible experimental exact model IDs (e.g., `gemini-helium-high`, `gemini-helium-medium`, `gemini-4-hydrogen-high`), live **Effective** routing badge, and **Level 1 / Level 2** self-healing banners.
- **Task Scale, Fan-out & Orchestrator Controls:** Segmented toggles for Task Scale (`S` / `M` / `L` / `XL` / `auto`), Max Fan-out (`auto (<=10)` / `5` / `8` / `10` / `12` / `16`), and Native Orchestrator mode (`coexist` / `lite-full`).
- **7-Day ROI Ledger & Emergency Controls:** Tracks tokens saved, offloaded dispatches, blocked dumps, and friction rate (`report.mjs` prices `gemini-helium*` and `gemini-4-hydrogen*` at `1.0x`), plus one-click **Bypass 1 Turn (Pro)** (`bypass-turn.json`), **Clean Stale Locks**, and **Check for updates**.
- **Local Preview:** Run `node sidecars/panel/main.mjs --preview 4173` to inspect the panel in a browser.

---

## Core Guardrails & Policies

### Main Session & Native Orchestrator Routing

| Main Session Model | Policy | Quota / Behavior | Default Worker Route |
| :--- | :--- | :--- | :--- |
| **`Neon` / `Argon` / `Carbon`** | Flagship standard | Enforces tier direct read/write caps (`3` reads / `2` writes at `M`) | `flash` |
| **`Hydrogen`** | `hydrogen-main` | Standard tier caps; keeps subagents on Gemini 4 Hydrogen | `inherit` |
| **`Flash` / `Gemini Helium`** | `flash-main-relaxed` | Covers `Flash`, `Gemini 3.8 Flash`, and all `Gemini Helium` tiers (including `xhigh`); multiplies direct read/write quotas by `2×` (`6` reads / `4` writes at `M`) | `flash` (or `inherit` on Hydrogen) |
| **`Orchestrator (Neon/Argon)`** | `coexist` *(default, sticky)* | Allows main-agent writes, native routing & multi-batch dispatches while keeping `research` offload, flood slicing, file mutex, thrash breaker & `build.lock` | Native Orchestrator |
| **`Orchestrator (Neon/Argon)`** | `lite-full` *(sticky)* | Also exempts main-agent read quotas and count-drift nudges | Native Orchestrator |

> **Gemini Helium Executor Tip:** Set **Executor** to **Gemini Helium** in AGY `Orchestrator Settings` under `coexist` mode to write code directly with Gemini Helium while keeping exploration offload, file mutex, thrash protection, and ROI tracking active.

**Per-Role Routing Precedence:**
`BATON_RESEARCH_MODEL` / `BATON_SELF_MODEL` > `BATON_WORKER_MODEL` > `subagent-routing.json` (`{ researchModel, workerModel }`) > legacy `worker-settings.json` (read-only) > `BATON_HYDROGEN_ID` > auto routing *(all `BATON_*` vars stay `PRO_*` compatible)*.

### 7-Backend External Agent & Local LLM Matrix

| Backend | `research` Default | `self` Default | `allowBypass = true` (`self` / notes) |
| :--- | :--- | :--- | :--- |
| **`claude`** (Claude Code) | `plan` (read-only) | `acceptEdits` | `bypass` (`--dangerously-skip-permissions`; `research` stays `plan`) |
| **`codebuddy`** (CodeBuddy) | `plan` (read-only) | `acceptEdits` | `bypass` (`-y`; `research` uses `-y` + hard read-only prompt constraint) |
| **`codex`** (Codex CLI) | `read-only` | `workspace-write` | `danger-full-access` |
| **`gemini`** (Gemini CLI) | `plan` | `auto_edit` | `yolo` |
| **`qwen`** (Qwen Code) | `plan` | `auto-edit` | `yolo` |
| **`opencode`** (OpenCode) | `plan` | `build` | `build(auto)` |
| **`local`** (Local LLM Runtime) | `read-only` | `workspace-write` | `bypass` (OpenAI-compatible `scripts/local-agent.mjs` with `localMaxConcurrency` & `--no-strip-thinking`) |

> **Automatic Offline Fallback:** When External Agent is enabled and the selected backend is installed/reachable, `guard-subagent.mjs` physically redirects in-scope `invoke_subagent` calls to `scripts/external-agent.mjs` (prompt piped over `stdin`, zero shell-escaping injection surface, stderr passthrough). If the CLI is absent or the local endpoint is offline, BatonHook automatically falls back to native cloud workers with a `fallbackNotice` (`external-agent-fallback`) instead of halting the turn. Include `[NATIVE-SUBAGENT]` in your prompt for a one-turn native override.

### Dynamic Task Scale Tiers (`S` / `M` / `L` / `XL`)

| Tier | Direct Read | Direct Write | Benchmark | Concurrent Fan-out | Batches / Turn | Audit Cap (`max(base, fanout*2)`) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **S** | `2` (`4` relaxed) | `1` (`2` relaxed) | `1` | `<=10` (`1`–`16`) | `1` | `6` base (`20` default) |
| **M** | `3` (`6` relaxed) | `2` (`4` relaxed) | `2` | `<=10` (`1`–`16`) | `1` | `10` base (`20` default) |
| **L** | `5` (`10` relaxed) | `3` (`6` relaxed) | `2` | `<=10` (`1`–`16`) | `2` | `14` base (`20` default) |
| **XL** | `8` (`16` relaxed) | `4` (`8` relaxed) | `2` | `<=10` (`1`–`16`) | `3` | `20` base (`20` default) |

> Precedence: `[SCALE=X]` > `BATON_TASK_TIER` > panel setting > heuristic `auto` (auto-upgrades at most one tier per turn upon hitting read/write/batch limits).

### 4-Stage Physical Hook Lifecycle

| Stage | Script(s) | Core Enforcement |
| :--- | :--- | :--- |
| **SessionStart** | `session-start.mjs` | Injects standing rules, renders the zero-token status card, probes `agy models` into `capabilities.json` (12h PPID / 1h cross-terminal), and triggers non-blocking GitHub release checks. |
| **PreInvocation** | `pre-invocation.mjs` | Resolves task tier, emits `[BUDGET FULL]` warnings before hard caps, consumes `[DIRECT]` / `bypass-turn.json`, announces in-session external-agent hot switches, and checks context/escalation nudges. |
| **PreToolUse** | `guard-subagent`, `guard-read-file`, `guard-write-file`, `guard-command` | Enforces anti-recursion, anti-polling, per-role routing, dual-track contracts, `[1, 150]` read slicing, `<=80`-line Audit credits, glue-diff exemptions (`<=15` lines, `<=2` files), atomic `batchFileClaims` mutex, external/local redirect with automatic offline fallback, **8-file S1 physical state protection** (`mode.json`, `bypass-turn.json`, `fanout-settings.json`, `task-tier.json`, `orchestrator-mode.json`, `worker-settings.json`, `subagent-routing.json`, `external-agent.json`), `analyzeShellIntent`, `20s` `build.lock`, and `BATON_THRASH_LIMIT=3`. |
| **PostToolUse** | `post-tool-use.mjs` | Runs two-level routing self-healing (Level 1: per-role `flash_lite`/`flash` when experimental slugs are rejected; Level 2: `routeFallback` to `inherit` only on standard routing errors excluding 429/quota/cancel), releases `build.lock`, records real `exitOk`, and triggers `[ESCALATE]` after `>=2` consecutive failures. |

---

## Multi-Platform Matrix

| Platform | Tier | Enforcement Boundary | Guide |
| :--- | :--- | :--- | :--- |
| **Antigravity** | `L2` | Full 4-stage lifecycle hooks, per-role AGY routing, 7-backend external/local dispatch, Audit budget & native sidebar panel | [Quick Start](#quick-start) |
| **Claude Code** | `L2` | Full hooks via `settings.json` + `CLAUDE.md`, `PostToolUse` self-healing & offline `doctor.mjs` | [adapters/claude/README.md](adapters/claude/README.md) |
| **OpenAI Codex CLI** | `L2` | 6 native hooks, `codex-marketplace` & local installer (`batonhook@batonhook-local`); staged acceptance | [adapters/codex/README.md](adapters/codex/README.md) |
| **Cursor** | `L1` | Hard-guards shell, deny, fan-out & oversized reads; contract, file mutex & model selection via rules | [adapters/cursor/README.md](adapters/cursor/README.md) |
| **Generic Skill Pack** | `L0` | Soft workflow, tier quotas & dual-track contracts via `SKILL.md` (Windsurf, Cline, Roo Code, Gemini CLI, Aider, Copilot) | [skill-pack/README.md](skill-pack/README.md) |

<details>
<summary>Install, Verify & Uninstall Commands (Claude Code / Codex CLI / Cursor / L0 Skill Pack)</summary>

**Claude Code (`L2`)** — [`batonhook-claude-v1.1.1.zip`](https://github.com/demgkp1/BatonHook/releases/download/v1.1.1/batonhook-claude-v1.1.1.zip)
```bash
node adapters/claude/install.mjs            # merges hooks & migrates legacy pro-flash-orchestrator blocks
node adapters/claude/doctor.mjs             # offline L2 verification
node adapters/claude/report.mjs             # decision / ROI telemetry
node adapters/claude/install.mjs --uninstall
```

**OpenAI Codex CLI (`L2`, Staged Acceptance)** — [`batonhook-codex-v1.1.1.zip`](https://github.com/demgkp1/BatonHook/releases/download/v1.1.1/batonhook-codex-v1.1.1.zip) · [Evidence](docs/codex-acceptance-v0.5.2.md)
```bash
node scripts/install.mjs --platform codex --git     # or --local for local checkout
node doctor.mjs --verify-worker && node doctor.mjs  # run from extracted codex marketplace root
node install.mjs --uninstall                        # preserves CODEX_HOME/plugin-data/batonhook
```

**Cursor (`L1`)** — [`batonhook-cursor-v1.1.1.zip`](https://github.com/demgkp1/BatonHook/releases/download/v1.1.1/batonhook-cursor-v1.1.1.zip) · [Capabilities](docs/cursor-capabilities.md)
```bash
node scripts/install.mjs --platform cursor          # installs into ~/.cursor (or $CURSOR_HOME)
node adapters/cursor/doctor.mjs && node adapters/cursor/report.mjs
node scripts/install.mjs --platform cursor --uninstall
```

**Generic Skill Pack (`L0`)** — [`batonhook-skill-pack-v1.1.1.zip`](https://github.com/demgkp1/BatonHook/releases/download/v1.1.1/batonhook-skill-pack-v1.1.1.zip) · Copy `skill-pack/` into your agent's `SKILL.md` directory.

</details>

---

## Environment Variables & Escape Hatches

### Inline Turn Escape Hatches (User Prompt Only)

| Marker | Scope | Effect |
| :--- | :--- | :--- |
| `[DIRECT]` | Current turn | Bypasses main-agent read/write count quotas; flood clamps and 8-file S1 protections remain active. |
| `[SCALE=S\|M\|L\|XL]` | Current turn | Highest-priority override pinning task tier quotas above `BATON_TASK_TIER`, panel settings, and `auto`. |
| `[FORCE-BATON]` / `[FORCE-PRO]` | Current turn | Authorizes `Model="pro"` subagent dispatch (legacy `[FORCE-ARGON]` accepted; ignored in subagent prompts/env/panel). |
| `[NATIVE-SUBAGENT]` | Current turn | Temporarily falls back to native `invoke_subagent` when External Agent / Local LLM redirection is active. |

### Environment Variables (`BATON_*` Primary; `PRO_*` / `ARGON_*` Backward-Compatible)

| Group | Variables |
| :--- | :--- |
| **Core Policy** | `BATON_MODE` (`enforce` \| `shadow` \| `off`), `BATON_TASK_TIER` (`S`\|`M`\|`L`\|`XL`), `BATON_TIER_AUTO` (`0` pins `M`), `BATON_MAX_FANOUT` (`auto` or `1`–`16`), `BATON_ORCHESTRATOR_MODE` (`coexist` \| `lite-full`), `BATON_NATIVE_ORCHESTRATOR` (`1`), `BATON_NO_UPDATE_CHECK` (`1`) |
| **AGY Subagent Routing** | `BATON_RESEARCH_MODEL`, `BATON_SELF_MODEL`, `BATON_WORKER_MODEL`, `BATON_HYDROGEN_ID` |
| **External Agent & Local LLM** | `BATON_EXTERNAL_AGENT` (`1` \| `0`), `BATON_EXTERNAL_CLI` (`claude`\|`codebuddy`\|`codex`\|`gemini`\|`qwen`\|`opencode`\|`local`), `BATON_EXTERNAL_SCOPE` (`all`\|`self`\|`research`), `BATON_EXTERNAL_ALLOW_BYPASS` (`1`\|`0`), `BATON_LOCAL_BASE_URL`, `BATON_LOCAL_MODEL`, `BATON_LOCAL_MAX_CONCURRENCY`, `BATON_LOCAL_CONTEXT_TOKENS`, `BATON_LOCAL_STRIP_THINKING`, `BATON_CLAUDE_BASE_URL`, `BATON_CODEX_BASE_URL`, `BATON_QWEN_BASE_URL` |
| **Tuning & Paths** | `BATON_THRASH_LIMIT` (`3`), `BATON_GLUE_MAX_LINES` (`15`), `BATON_GLUE_MAX_FILES` (`2`), `BATON_GLUE_ALLOWLIST`, `BATON_BUILD_LOCK_WAIT_MS` (`20000`), `BATON_LOCK_TIMEOUT_MS` (`4000`), `BATON_STATE_DIR`, `BATON_LOG_PASS` (`1`), `BATON_HARNESS`, `BATON_UPDATE_API_URL`, `BATON_CODEX_MARKETPLACE_SOURCE`, `CURSOR_HOME`, `CODEX_HOME`, `CLAUDE_HOME`, `PLUGIN_DATA` |

---

## Diagnostics, ROI & Testing

```bash
# Core diagnostics & 7-day ROI telemetry (Helium & Hydrogen priced at 1.0x baseline)
node scripts/doctor.mjs
node scripts/report.mjs --days 7

# Targeted v1.1.1 test suites (CI runs all gates in .github/workflows/release.yml)
node scripts/test-external-agent.mjs
node scripts/test-local-agent.mjs
node scripts/test-helium-routing.mjs
node --test scripts/test-panel-settings.mjs scripts/test-panel-api.mjs
node --test scripts/test-panel-ui.mjs   # optional Playwright live Light/Dark theme-sync E2E
```

**Building Platform Archives:**
```bash
node scripts/package.mjs --runtime --platform antigravity --worktree
node scripts/package.mjs --runtime --platform claude --worktree
node scripts/package.mjs --runtime --platform codex --worktree
node scripts/package.mjs --runtime --platform cursor --worktree
node scripts/package.mjs --runtime --platform skill-pack --worktree
```

<details>
<summary>Troubleshooting & FAQ</summary>

- **Need a one-turn quota bypass?** Include `[DIRECT]` in your prompt or click **Bypass 1 Turn (Pro)** in the sidebar panel.
- **Observe hooks without blocking?** Set `BATON_MODE=shadow` (log-only) or `BATON_MODE=off`, or edit `.state/mode.json`.
- **Stale file or build locks after a crash?** Click **Clean Stale Locks** in the sidebar panel.
- **External CLI not installed or local LLM offline?** BatonHook automatically falls back to native cloud workers (`fallbackNotice` / `external-agent-fallback`). Verify the CLI is on `PATH` (or that your local OpenAI-compatible server is running) and click **Re-check**.
- **External CLI exits `0` with empty output or hidden `401`?** `scripts/external-agent.mjs` passes stderr through on failure or empty stdout so auth/permission errors remain visible.
- **Need native `invoke_subagent` back for one turn?** Add `[NATIVE-SUBAGENT]` to your prompt, or toggle **External Agent** off in the sidebar.

</details>

---

## Repository Layout

<details>
<summary>View directory structure</summary>

```text
BatonHook/
├── adapters/                  # claude (L2), codex (L2), cursor (L1) installers, doctors & reports
├── assets/logo.svg            # Pure-vector cobalt & silver emblem
├── docs/releases/             # Release notes (v1.1.1.md, v1.1.0.md, v1.0.1.md, v1.0.0.md, ...)
├── hooks/                     # Claude Code, Codex CLI & Cursor hook configs
├── hooks.json                 # Antigravity 4-stage lifecycle hook routing
├── plugin.json                # Antigravity plugin manifest (batonhook v1.1.1)
├── rules/AGENTS.md            # Canonical architect & worker rules (mirrored at AGENTS.md)
├── runtime-files.json         # Runtime distribution allowlist
├── sidecars/panel/            # Native AGY sidebar (host /preload.js theme bridge, --bh-* CSS, app.js, i18n.js)
├── skill-pack/                # Platform-neutral L0 Agent Skills package
├── skills/baton/SKILL.md      # Canonical /baton skill (mirrored at SKILL.md; /flash-dev alias kept)
└── scripts/
    ├── env.mjs / lib.mjs      # Brand constants, locks, Helium routing, 7-backend probe & 8-file S1 guards
    ├── session-start.mjs      # Capability probe, rule injection & async release check
    ├── pre-invocation.mjs     # Tier resolution, [BUDGET FULL], [DIRECT] & hot-switch alerts
    ├── guard-{subagent,read-file,write-file,command}.mjs
    ├── external-agent.mjs     # Controlled stdin-piped wrapper for 7 external/local backends
    ├── local-agent.mjs        # Zero-dependency OpenAI-compatible local LLM runtime
    ├── post-tool-use.mjs      # Two-level self-healing, build.lock release & exitOk tracking
    ├── update.mjs / install.mjs / package.mjs / doctor.mjs / report.mjs
    └── test-*.mjs             # Automated CI test suites & Playwright panel E2E
```

</details>

---

## Release Notes, Known Limitations & License

- **Release Notes:** [v1.1.1](docs/releases/v1.1.1.md) · [v1.1.0](docs/releases/v1.1.0.md) · [v1.0.1](docs/releases/v1.0.1.md) · [v1.0.0](docs/releases/v1.0.0.md) · [All Releases](docs/releases/)
- **Known Limitations:**
  - **Dynamic Shell (`S5`):** Lexical intent parsing (`analyzeShellIntent`) covers standard shell reads/writes (`cat`, `head`, `tail`, `sed`, `awk`, `nl`, `bat`, `Get-Content`, `>`, `>>`, `sed -i`, `perl -i`, `tee`, `Set-Content`, `Out-File`), while opaque inline scripts (`node -e`, `python -c`, `$VAR` paths) fall outside static parsing.
  - **External CLIs & Local Endpoints:** External CLIs must be installed and authenticated on `PATH`, and local endpoints must expose an OpenAI-compatible `/chat/completions` API; when unavailable, BatonHook degrades gracefully to native cloud workers.
  - **Codex & Claude Code Boundaries:** Codex hosted tools, hook timeouts, and pre-approved interactive shells may bypass native hooks; Claude Code `L2` is verified offline via `adapters/claude/doctor.mjs`, while live account tests are opt-in (`scripts/test-claude-live.mjs --run`).

Released under the [MIT License](LICENSE).
