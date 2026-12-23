<div align="center">

<img src="assets/logo.svg" alt="BatonHook Logo" width="96" />

# BatonHook

*Formerly `pro-flash-orchestrator`*

Physical Hook-enforced **Flagship Architect + Lightweight Worker** orchestration engine for **Antigravity** (primary `L2`), with multi-platform adapters for **Claude Code**, **Codex**, **Cursor**, and generic agents.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Version: v1.1.0](https://img.shields.io/badge/Version-v1.1.0-blue.svg)](https://github.com/demgkp1/BatonHook/releases/tag/v1.1.0)
[![Platform: Antigravity | Claude Code | Codex | Cursor](https://img.shields.io/badge/Platform-Antigravity%20%7C%20Claude%20Code%20%7C%20Codex%20%7C%20Cursor-lightgrey.svg)](#multi-platform-support)
[![Doctor v1.1.0: 117/117 Passed](https://img.shields.io/badge/Doctor%20v1.1.0-117%2F117%20Passed-green.svg)](#diagnostics--developer-guide)

English | [简体中文](README.zh-CN.md)

[Quick Start](#quick-start) · [What's New in v1.1.0](#whats-new-in-v110) · [How It Works](#how-it-works) · [Sidebar Panel](#sidebar-control-panel) · [Multi-Platform](#multi-platform-support) · [Guardrails](#guardrails--policies) · [Release Notes](docs/releases/)

</div>

---

## Why BatonHook?

Prompt-only rules drift as sessions grow. BatonHook enforces deterministic lifecycle hooks so flagship architects stay focused on design and verification while lightweight workers handle scouting, parallel expansion, and local checks.

| Pain Point | Prompt-Only Soft Rules | BatonHook Physical Hooks |
| :--- | :--- | :--- |
| **Token Burn / Blind Multi-File Reads** | Flagship dumps 300–800+ line files straight into context. | Clamps unsliced reads to `[1, 150]`, blocks minified/oversized dumps, and forces `research` scouting for `>=3` files. |
| **Parallel Overwrites & Build Stampedes** | Concurrent workers clobber shared files or launch competing full builds. | Atomic `batchFileClaims` mutex rejects conflicting writes; `guard-command` blocks full builds in `>1` batches and serializes scoped builds via `20s` `build.lock`. |
| **Thrashing Loops & Routing Drift** | Workers repeat failing commands endlessly or crash when a tier/slug fails. | `BATON_THRASH_LIMIT=3` halts repeated commands; `PostToolUse` tracks `exitOk`, triggers `[ESCALATE]`, and heals routing via two-level fallback. |
| **High Friction on Tiny Edits** | Rigid caps block 1–2 file glue fixes or urgent direct overrides. | Non-high-risk glue diffs (`<=15` lines, `<=2` files) are exempt; `[DIRECT]` unlocks a single-turn quota bypass while preserving flood and S1 guards. |

---

## How It Works

```mermaid
flowchart LR
  A["1. research (Worker) scouts files & line ranges"] --> B["2. Lead writes benchmark (<=2 files) + fans out parallel self workers (cap <=10)"]
  B --> C["Physical Hooks: Exclusive Mutex + Build Lock + Two-Level Auto-Heal"]
  C --> D["3. Lead runs Audit spot-checks (<=80 lines) & final verification"]
```

**`/baton` in Action:** Run `/baton Refactor auth middleware and add unit tests across 5 modules` *(legacy `/flash-dev` alias remains supported)*. The flagship lead dispatches `research` to map files and line ranges, authors 1–2 benchmark files directly, fans out disjoint `self` workers in the same turn under `batchFileClaims`, and verifies the 4-column completion tables via `<=80`-line Audit slices plus one final test command.

Since `v1.1.0`, dispatches can alternatively be routed to a local external Agent CLI (`claude` / `codebuddy`) through the sidebar toggle and the controlled `scripts/external-agent.mjs` wrapper—without restarting the session.

### Inline Turn Commands

| Marker (User Prompt) | Scope | Effect |
| :--- | :--- | :--- |
| `[DIRECT]` | Current turn only | Bypasses main-agent read/write count quotas; oversized flood clamps and S1 state-file protections stay active. |
| `[SCALE=S\|M\|L\|XL]` | Current turn only | Highest-priority override pinning task tier quotas (`S`, `M`, `L`, or `XL`) above `BATON_TASK_TIER`, panel settings, and `auto`. |
| `[FORCE-BATON]` / `[FORCE-PRO]` | Current turn only | Authorizes `Model="pro"` subagent dispatch when present in the user's own prompt (legacy `[FORCE-ARGON]` accepted; ignored in subagent prompts, env, or panel). |
| `[NATIVE-SUBAGENT]` | Current turn only | Temporarily falls back to the host's native `invoke_subagent` when external Agent CLI redirection is enabled (must appear in the user's own prompt). |

---

## Quick Start

### Antigravity (`L2`, Primary)

**Option 1 — Release ZIP (Git-Free, Recommended)**
1. Download [`batonhook-antigravity-v1.1.0.zip`](https://github.com/demgkp1/BatonHook/releases/download/v1.1.0/batonhook-antigravity-v1.1.0.zip) (or browse [GitHub Releases](https://github.com/demgkp1/BatonHook/releases)).
2. Extract so `plugin.json` lands at `~/.gemini/config/plugins/batonhook/plugin.json` (Windows: `%USERPROFILE%\.gemini\config\plugins\batonhook\plugin.json`).
3. Reload Antigravity plugins—the SessionStart card and sidebar panel activate automatically.

**Option 2 — Install from Source**
```bash
git clone https://github.com/demgkp1/BatonHook.git && cd BatonHook
node scripts/install.mjs   # supports --target <dir> and --dry-run
```

> **Migrating from `v0.9.x` (`pro-flash-orchestrator`)?** Because `v1.0.0+` renamed the plugin slug, run `node scripts/install.mjs` (or extract the `v1.1.0` ZIP and remove `~/.gemini/config/plugins/pro-flash-orchestrator`) to auto-migrate missing `.state/` and `plugin_data/pro-flash-orchestrator/*.json` files without duplicate hooks; `PRO_*` / `ARGON_*` env vars and `/flash-dev` / `[PRO-CONTRACT]` / `[FLASH-WORKER]` markers stay compatible ([migration details](docs/releases/v1.0.0.md)).

- **Upgrade (Git-Free):** Click **Check for updates** in the sidebar panel, or run `node ~/.gemini/config/plugins/batonhook/scripts/update.mjs` (supports `--zip <file>` offline and `--dry-run`, preserving `.state/`).
- **Uninstall:** Disable the plugin in Antigravity Plugin Manager and remove `~/.gemini/config/plugins/batonhook`.

> Using Claude Code, OpenAI Codex CLI, Cursor, or another agent? See [Multi-Platform Support](#multi-platform-support).

---

## What's New in v1.1.0

- **External Agent CLI Switch (Claude Code / CodeBuddy):** A new **External Agent** section in the sidebar panel switches dispatch from host-native subagents to a local non-interactive CLI. Choose **Claude Code** or **CodeBuddy**, with live detection of installation status and `--version` (cached 5 min in `.state/external-agents-cache.json`) plus one-click **Re-check**. The panel only adjusts dispatch policy—it never invokes external CLIs itself.
- **Dispatch Scope & Optional Model Overrides:** `scope` supports `all` (offload both roles), `self` (engineering implementation only), and `research` (read-only scouting only). Optional per-CLI model IDs (`claudeModel` / `codebuddyModel`, `/^[a-z0-9][a-z0-9._-]{0,63}$/i`) can be left blank for CLI defaults; `--model <id>` also supports one-off dynamic overrides through the wrapper.
- **Role-Based Safe Permission Defaults + Explicit Bypass:** `research` defaults to read-only `plan` (`--permission-mode plan`), `self` defaults to `acceptEdits`. A separate **Allow auto-bypass** (`allowBypass`) switch opts into `bypassPermissions` (`--dangerously-skip-permissions` for Claude, `-y` for CodeBuddy). When `allowBypass` is explicitly checked with **CodeBuddy**, `research` uses headless-compatible `-y` with a prepended hard read-only constraint in the prompt to prevent silent tool blocking.
- **Controlled Wrapper `scripts/external-agent.mjs`:** Zero third-party dependencies, allowlisted CLI names and static flags only, prompt delivered via **stdin** (no shell-escaping / command-injection surface), `--model <id>` for per-dispatch override, timeout / max-turns / output truncation, telemetry via `external_agent_run`, and **stderr passthrough** so failures such as CodeBuddy `401` that exit with code `0` are never swallowed.
- **In-Session Hot Switching & Physical Redirection:** `PreInvocation` compares the external-agent config signature each new user turn and injects an immediate switch notice (no restart needed). When enabled and the CLI is available, `guard-subagent.mjs` **physically denies native `invoke_subagent`** and returns the exact wrapper command for the role; users can include `[NATIVE-SUBAGENT]` in their prompt for a one-turn native fallback, or disable the toggle at any time. Uncovered roles or unavailable CLIs fall back to native dispatch.
- **8-File S1 Physical Protection:** `isProtectedStateFile()` and `PROTECTED_STATE_RE` extend the S1 lock list to 8 files by adding `external-agent.json` alongside `mode.json`, `bypass-turn.json`, `fanout-settings.json`, `task-tier.json`, `orchestrator-mode.json`, `worker-settings.json`, and `subagent-routing.json`.
- **v1.0.1 Core Highlights Retained:** Gemini Helium recognition (including `xhigh`) and `1.0x` baseline pricing; `subagent-routing.json` dual-role routing with experimental exact IDs; safe two-level `PostToolUse` self-healing; dynamic `S`/`M`/`L`/`XL` task tiers; native Orchestrator `coexist` / `lite-full` modes.
- **Release Notes:** [docs/releases/](docs/releases/) ([v1.0.1](docs/releases/v1.0.1.md) · [v1.0.0](docs/releases/v1.0.0.md) · [v0.9.2](docs/releases/v0.9.2.md)) and [v1.1.0 on GitHub Releases](https://github.com/demgkp1/BatonHook/releases/tag/v1.1.0).

---

## Sidebar Control Panel

<div align="center">
  <img src="assets/panel-preview-en.png" alt="BatonHook Sidebar Control Panel" width="400" />
</div>

- **External Agent CLI (New in v1.1.0):** On/Off switch plus **Target CLI** selector (**Claude Code** / **CodeBuddy**). Each CLI shows a live availability pill (`Installed · <version>` / `Not detected` / `Checking`) with one-click **Re-check** (`probeExternalAgents`, 5-minute cache). Choose **Scope** (`All` / `Impl Only` / `Research Only`), optionally tick **Allow auto-bypass (`-y / --dangerously-skip-permissions`)**, and set optional **Claude model** / **CodeBuddy model** overrides (blank = CLI default). The status bar summarizes the effective `External <cli> · <scope>` policy.
- **Dual-Role Selectors & Experimental Exact IDs:** Independent `research` and `worker` model dropdowns (`subagent-routing.json`), a collapsible experimental exact model ID section (presets: `gemini-helium-high`, `gemini-helium-medium`, `gemini-4-hydrogen-high`), plus live **Effective** status and **Level 1 / Level 2** self-healing fallback banners.
- **Task Scale, Fanout & Orchestrator Controls:** Segmented toggles for Task Scale (`S`/`M`/`L`/`XL`/`auto`), Max Fanout (`auto (<=10)` / `5` / `8` / `10` / `12` / `16`), and Native Orchestrator mode (`coexist` / `lite-full`).
- **7-Day ROI Ledger & Emergency Controls:** Tracks tokens saved, offloaded dispatches, blocked dumps, and friction rate (`report.mjs` prices `gemini-helium*` and `gemini-4-hydrogen*` at `1.0x`), alongside one-click **Bypass 1 Turn (Pro)** (`bypass-turn.json`) and **Clean Stale Locks**.
- **Git-Free Updates & `中 / EN` Toggle:** Built-in **Check for updates** action and instant `中 / EN` switching (`baton.panel.lang`, falling back to `pfo.panel.lang`). Preview locally with `node sidecars/panel/main.mjs --preview 4173`.

---

## Multi-Platform Support

| Platform | Tier | Enforcement Boundary | Guide |
| :--- | :--- | :--- | :--- |
| **Antigravity** | `L2` | Full 4-stage lifecycle hooks, per-role AGY routing, External Agent CLI redirection, Audit slice budget & sidebar panel | [Quick Start](#quick-start) |
| **Claude Code** | `L2` | Full hooks via `settings.json` + `CLAUDE.md`, `PostToolUse` self-healing & 6/6 offline `doctor.mjs` | [adapters/claude/README.md](adapters/claude/README.md) |
| **OpenAI Codex CLI** | `L2` | 6 native hooks, `codex-marketplace` & local installer (`batonhook@batonhook-local`); staged acceptance | [adapters/codex/README.md](adapters/codex/README.md) |
| **Cursor** | `L1` | Hard-guards shell, deny, fan-out & oversized reads; contract, file mutex & model choice are rules-only | [adapters/cursor/README.md](adapters/cursor/README.md) |
| **Generic Skill Pack** | `L0` | Soft workflow, tier quotas & dual-track contracts via `SKILL.md` (Windsurf, Cline, Roo Code, Gemini CLI, Aider, Copilot) | [skill-pack/README.md](skill-pack/README.md) |

<details>
<summary>Platform Install, Verify & Uninstall Commands (Claude Code / Codex / Cursor / L0 Skill Pack)</summary>

**Claude Code (`L2`)** — [`batonhook-claude-v1.1.0.zip`](https://github.com/demgkp1/BatonHook/releases/download/v1.1.0/batonhook-claude-v1.1.0.zip)
```bash
node adapters/claude/install.mjs            # merges hooks & migrates legacy pro-flash-orchestrator blocks
node adapters/claude/doctor.mjs             # offline 6-check L2 verification
node adapters/claude/report.mjs             # decision / ROI telemetry
node adapters/claude/install.mjs --uninstall
```

**OpenAI Codex CLI (`L2`, Staged Acceptance)** — [`batonhook-codex-v1.1.0.zip`](https://github.com/demgkp1/BatonHook/releases/download/v1.1.0/batonhook-codex-v1.1.0.zip) · [Evidence](docs/codex-acceptance-v0.5.2.md)
```bash
node scripts/install.mjs --platform codex --git     # or --local for local checkout
node doctor.mjs --verify-worker && node doctor.mjs  # run from extracted codex marketplace root
node install.mjs --uninstall                        # preserves CODEX_HOME/plugin-data/batonhook
```

**Cursor (`L1`)** — [`batonhook-cursor-v1.1.0.zip`](https://github.com/demgkp1/BatonHook/releases/download/v1.1.0/batonhook-cursor-v1.1.0.zip) · [Capabilities](docs/cursor-capabilities.md)
```bash
node scripts/install.mjs --platform cursor            # installs into ~/.cursor (or $CURSOR_HOME) & cleans legacy .mdc
node adapters/cursor/doctor.mjs && node adapters/cursor/report.mjs
node scripts/install.mjs --platform cursor --uninstall
```

**Generic Skill Pack (`L0`)** — [`batonhook-skill-pack-v1.1.0.zip`](https://github.com/demgkp1/BatonHook/releases/download/v1.1.0/batonhook-skill-pack-v1.1.0.zip) · Copy `skill-pack/` into your agent's `SKILL.md` directory (soft constraints only).

</details>

---

## Guardrails & Policies

### Main Session & Native Orchestrator Routing Matrix

| Main Session Model | Policy | Quota / Behavior | Default Worker Route |
| :--- | :--- | :--- | :--- |
| **`Neon` / `Argon` / `Carbon`** | Standard flagship | Enforces tier direct read/write caps (`3` reads / `2` writes at `M`) | `flash` |
| **`Hydrogen`** | `hydrogen-main` | Standard tier caps; keeps subagents on Gemini 4 Hydrogen | `inherit` |
| **`Flash` / `Gemini Helium`** | `flash-main-relaxed` | Covers `Flash`, `Gemini 3.8 Flash`, and all `Gemini Helium` tiers (including `xhigh`); multiplies direct read/write quotas by `2×` (`6` reads / `4` writes at `M`) | `flash` (or `inherit` on Hydrogen) |
| **`Orchestrator (Neon/Argon)`** | `coexist` *(default, sticky)* | Allows main-agent writes, native routing & multi-batch dispatches while keeping `research` offload, slicing, mutex, thrash breaker & `build.lock` | Native Orchestrator |
| **`Orchestrator (Neon/Argon)`** | `lite-full` *(sticky)* | Also exempts main-agent read quotas and count-drift nudges | Native Orchestrator |

> **Gemini Helium Executor Tip:** To write code directly with **Gemini Helium** today, set **Executor** to **Gemini Helium** in AGY `Orchestrator Settings` under `coexist` mode—keeping exploration offload, file mutex, thrashing breaker, and ROI telemetry active.

**Per-Role Routing Precedence:**
`BATON_RESEARCH_MODEL` / `BATON_SELF_MODEL` > `BATON_WORKER_MODEL` > `subagent-routing.json` (`{ researchModel, workerModel }`) > legacy `worker-settings.json` (read-only) > `BATON_HYDROGEN_ID` > auto routing *(all `BATON_*` vars remain `PRO_*` compatible)*.

### External Agent Dispatch & Permission Matrix (`v1.1.0`)

| Role | CLI | `allowBypass = false` (default) | `allowBypass = true` |
| :--- | :--- | :--- | :--- |
| `research` | Claude Code | `--permission-mode plan` (read-only) | `--permission-mode plan` (unchanged; read-only always preserved) |
| `research` | CodeBuddy | `--permission-mode plan` (read-only) | `--permission-mode bypassPermissions -y` + prepended hard read-only prompt constraint (headless tool-call compatibility) |
| `self` | Claude Code | `--permission-mode acceptEdits` | `--permission-mode bypassPermissions --dangerously-skip-permissions` |
| `self` | CodeBuddy | `--permission-mode acceptEdits` | `--permission-mode bypassPermissions -y` |

> Scope `all` covers both roles, `self` covers implementation only, and `research` covers read-only scouting only. `guard-subagent.mjs` denies native `invoke_subagent` for in-scope roles when the selected CLI is detected; add `[NATIVE-SUBAGENT]` to the user prompt for a one-turn native fallback, or turn **External Agent** off for a permanent hot switch back. All env overrides (`BATON_EXTERNAL_*`) take precedence over `external-agent.json`.

### Dynamic Task Tiers (`S` / `M` / `L` / `XL`)

| Tier | Direct Read | Direct Write | Benchmark | Concurrent Fan-out | Batches / Turn | Audit Cap (`max(base, fanout*2)`) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **S** | `2` (`4` relaxed) | `1` (`2` relaxed) | `1` | `<=10` (`1`–`16`) | `1` | `6` base (`20` default) |
| **M** | `3` (`6` relaxed) | `2` (`4` relaxed) | `2` | `<=10` (`1`–`16`) | `1` | `10` base (`20` default) |
| **L** | `5` (`10` relaxed) | `3` (`6` relaxed) | `2` | `<=10` (`1`–`16`) | `2` | `14` base (`20` default) |
| **XL** | `8` (`16` relaxed) | `4` (`8` relaxed) | `2` | `<=10` (`1`–`16`) | `3` | `20` base (`20` default) |

> Precedence: `[SCALE=X]` > `BATON_TASK_TIER` > panel setting > heuristic `auto` (steps up once per turn when hitting read/write/batch caps).

### 4-Stage Physical Hook Lifecycle

| Stage | Script(s) | Core Responsibility |
| :--- | :--- | :--- |
| **SessionStart** | `session-start.mjs` | Injects standing rules, renders the zero-token status card, probes `agy models` into `capabilities.json` (12h PPID / 1h cross-terminal), and triggers async GitHub release checks. |
| **PreInvocation** | `pre-invocation.mjs` | Resolves task tier, injects long-session wakeups, emits `[BUDGET FULL]` alerts before hard caps, consumes `[DIRECT]` / `bypass-turn.json`, detects external-agent config changes for in-session hot switching, and checks context/escalation nudges. |
| **PreToolUse** | `guard-subagent`, `guard-read-file`, `guard-write-file`, `guard-command` | Enforces anti-recursion, anti-polling, per-role routing, dual-track contracts, `[1, 150]` slicing, `<=80`-line Audit credits, glue-diff exemptions (`<=15` lines, `<=2` files), `batchFileClaims` mutex, **physical redirect from native `invoke_subagent` to `scripts/external-agent.mjs` when External Agent is enabled** (`[NATIVE-SUBAGENT]` escape hatch), 8-file S1 protection (`isProtectedStateFile()` / `PROTECTED_STATE_RE`: `mode.json`, `bypass-turn.json`, `fanout-settings.json`, `task-tier.json`, `orchestrator-mode.json`, `worker-settings.json`, `subagent-routing.json`, `external-agent.json`), `analyzeShellIntent`, `20000ms` `build.lock`, and `BATON_THRASH_LIMIT=3`. |
| **PostToolUse** | `post-tool-use.mjs` | Executes two-level self-healing (Level 1 per-role `flash_lite`/`flash` on rejected custom slugs; Level 2 `routeFallback` `inherit` only on standard/non-AGY routing errors excluding 429/quota/cancel/aborted), releases matching `build.lock` entries, logs real `exitOk`, and triggers `[ESCALATE]` after `>=2` consecutive failures. |

---

## Diagnostics & Developer Guide

<details>
<summary>Environment Variables Reference (BATON_* primary; PRO_* / ARGON_* backward-compatible)</summary>

**Common (14):** `BATON_MODE` (`enforce` | `shadow` | `off`), `BATON_TASK_TIER` (`S` | `M` | `L` | `XL`), `BATON_TIER_AUTO` (`0` pins heuristic to `M`), `BATON_MAX_FANOUT` (`auto` or `1`–`16`), `BATON_ORCHESTRATOR_MODE` (`coexist` | `lite-full`), `BATON_NATIVE_ORCHESTRATOR` (`1` forces native coexistence), `BATON_WORKER_MODEL` (shared worker tier/model), `BATON_RESEARCH_MODEL` (override for `research`), `BATON_SELF_MODEL` (override for `self`), `BATON_NO_UPDATE_CHECK` (`1` disables background GitHub release checks), `BATON_EXTERNAL_AGENT` (`1` | `0` toggles external Agent CLI), `BATON_EXTERNAL_CLI` (`claude` | `codebuddy`), `BATON_EXTERNAL_SCOPE` (`all` | `self` | `research`), `BATON_EXTERNAL_ALLOW_BYPASS` (`1` | `0` opts into `bypassPermissions`).

**Advanced (14):** `BATON_HYDROGEN_ID` (explicit Hydrogen tier), `BATON_THRASH_LIMIT` (default `3`, min `2`), `BATON_GLUE_MAX_LINES` (default `15`), `BATON_GLUE_MAX_FILES` (default `2`), `BATON_GLUE_ALLOWLIST` (extra glue-safe paths), `BATON_BUILD_LOCK_WAIT_MS` (default `20000`), `BATON_LOCK_TIMEOUT_MS` (default `4000`), `BATON_STATE_DIR` (override `.state/` directory), `BATON_LOG_PASS` (`1` logs passing decisions), `BATON_HARNESS` (force adapter harness), `BATON_UPDATE_API_URL` (custom release metadata URL), `BATON_CODEX_MARKETPLACE_SOURCE` (`git` | `local`), `CURSOR_HOME` (Cursor adapter base dir), `CODEX_HOME` (Codex adapter base dir; `PLUGIN_DATA` and `CLAUDE_HOME` also override plugin/host dirs).

</details>

<details>
<summary>Troubleshooting & FAQ</summary>

- **Need a one-turn quota bypass?** Include `[DIRECT]` in your prompt or click **Bypass 1 Turn (Pro)** in the sidebar panel (`bypass-turn.json`).
- **Want to pause or observe hooks without blocking?** Set `BATON_MODE=shadow` (log-only) or `BATON_MODE=off` (bypass), or manually edit `.state/mode.json` (`{ "mode": "shadow" }` or `"off"`).
- **Stale file or build locks after a crash?** Click **Clean Stale Locks** in the sidebar panel or delete stale lock files in `.state/`.
- **Hitting batch/read ceilings on huge tasks?** Prefix your message with `[SCALE=XL]` or raise Max Fanout / `BATON_MAX_FANOUT` (up to `16`).
- **External CLI shows "Not detected"?** Ensure `claude` or `codebuddy` is on `PATH`, then click **Re-check** in the sidebar. While unavailable, dispatch automatically falls back to native `invoke_subagent`.
- **External CLI exits 0 with empty output or a hidden `401`?** `scripts/external-agent.mjs` passes stderr through on failure or empty stdout; check the CLI's auth/login status. CodeBuddy `research` with `allowBypass` enabled uses `-y` plus a hard read-only prompt constraint for headless tool-call compatibility.
- **Need native `invoke_subagent` back for one turn?** Put `[NATIVE-SUBAGENT]` in your prompt, or switch **External Agent** off in the panel.

</details>

<details>
<summary>Automated Tests & Packaging (v1.1.0)</summary>

Run `node scripts/doctor.mjs` (**117/117** checks passed), `node --test scripts/test-external-agent.mjs` (external-agent config, env priority, arg builder, permission defaults & 8-file S1 protection), and `node scripts/report.mjs [--days 7]` for live diagnostics and ROI telemetry. GitHub Actions (`.github/workflows/release.yml`) runs **22 public test gates** covering **23 scripts** (`doctor.mjs`, 20 standalone `test-*.mjs` suites including `test-helium-routing.mjs`, plus `node --test scripts/test-panel-settings.mjs scripts/test-panel-api.mjs`), alongside optional Playwright UI verification (`node --test scripts/test-panel-ui.mjs`).

```bash
node scripts/package.mjs --runtime --platform antigravity --worktree
node scripts/package.mjs --runtime --platform claude --worktree
node scripts/package.mjs --runtime --platform codex --worktree
node scripts/package.mjs --runtime --platform cursor --worktree
node scripts/package.mjs --runtime --platform skill-pack --worktree
```

</details>

<details>
<summary>Project Directory Structure</summary>

```text
BatonHook/
├── adapters/                  # claude (L2), codex (L2), cursor (L1) installers, doctors & reports
├── assets/                    # pure-vector logo.svg (1.96 KB) and sidebar panel previews
├── docs/                      # release notes (docs/releases/), design specs & acceptance evidence
├── hooks/                     # Claude Code, Codex CLI & Cursor hook configurations
├── hooks.json                 # Antigravity 4-stage lifecycle hook routing
├── plugin.json                # Antigravity plugin manifest (batonhook v1.1.0)
├── rules/AGENTS.md            # Canonical architect & worker rules (mirrored at root AGENTS.md)
├── runtime-files.json         # Runtime distribution allowlist
├── sidecars/panel/            # Antigravity bilingual settings (subagent-routing.json, external-agent.json), ROI ledger & update panel
├── skill-pack/                # Platform-neutral L0 Agent Skills package
├── skills/baton/SKILL.md      # Canonical /baton skill (mirrored at SKILL.md; /flash-dev alias kept)
└── scripts/
    ├── env.mjs                # Brand constants & BATON_* > PRO_* > ARGON_* env helper
    ├── lib.mjs                # Shared utilities, locks, Helium detection, per-role routing, external-agent config/probe & 8-file S1 guards
    ├── session-start.mjs      # Startup capability probe, rule injection & update check
    ├── pre-invocation.mjs     # Turn wakeup, drift detector, [BUDGET FULL] & external-agent hot-switch alerts
    ├── guard-{subagent,read-file,write-file,command}.mjs
    ├── external-agent.mjs     # Controlled stdin-piped wrapper for claude / codebuddy with stderr passthrough
    ├── post-tool-use.mjs      # Two-level routeFallback self-healing, build.lock release & exitOk tracking
    ├── update.mjs / install.mjs / package.mjs / doctor.mjs / report.mjs
    ├── codex-*.mjs / cursor-hook.mjs / check-update-worker.mjs
    ├── test-helium-routing.mjs # Helium recognition/pricing, per-role routing, 2-level healing & 8-file S1 suite
    ├── test-external-agent.mjs # External CLI config, env priority, arg builder & S1 protection suite
    └── test-*.mjs             # 22 CI test gates covering 23 scripts
```

</details>

---

## Known Limitations & License

- **Dynamic Shell & Opaque Scripts (`S5`):** Lexical intent analysis (`analyzeShellIntent`) covers standard shell reads/writes (`cat`, `head`, `tail`, `sed`, `awk`, `nl`, `bat`, `Get-Content`, `>`, `>>`, `sed -i`, `perl -i`, `tee`, `Set-Content`, `Out-File`), whereas opaque dynamic scripts (`node -e`, `python -c`, `$VAR` targets) fall outside static shell parsing.
- **External Agent CLI:** Requires `claude` or `codebuddy` installed on `PATH`; permission modes rely on each CLI's headless implementation, so `scripts/external-agent.mjs` passes stderr through on failure or empty stdout to surface authentication/permission errors (e.g. CodeBuddy `401` with exit code `0`). Use `[NATIVE-SUBAGENT]` or the sidebar toggle to revert to host-native dispatch at any time.
- **Codex & Claude Code Boundaries:** Codex hosted tools, hook timeouts, and pre-approved interactive shells may bypass native hooks; Claude Code `L2` is verified offline via `adapters/claude/doctor.mjs`, while live account testing is opt-in (`scripts/test-claude-live.mjs --run`).

Released under the [MIT License](LICENSE).
