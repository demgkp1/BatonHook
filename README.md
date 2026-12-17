<div align="center">

<img src="assets/logo.svg" alt="BatonHook Logo" width="96" />

# BatonHook

*Formerly `pro-flash-orchestrator`*

Physical Hook-enforced **Flagship Architect + Lightweight Worker** orchestration engine for **Antigravity** (primary `L2`), with multi-platform adapters for **Claude Code**, **Codex**, **Cursor**, and generic agents.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Version: v1.0.0](https://img.shields.io/badge/Version-v1.0.0-blue.svg)](https://github.com/demgkp1/BatonHook/releases/tag/v1.0.0)
[![Platform: Antigravity | Claude Code | Codex | Cursor](https://img.shields.io/badge/Platform-Antigravity%20%7C%20Claude%20Code%20%7C%20Codex%20%7C%20Cursor-lightgrey.svg)](#multi-platform-support)
[![Doctor v1.0.0: 117/117 Passed](https://img.shields.io/badge/Doctor%20v1.0.0-117%2F117%20Passed-green.svg)](#diagnostics--developer-guide)

English | [简体中文](README.zh-CN.md)

[Quick Start](#quick-start) · [How It Works](#how-it-works) · [Sidebar Panel](#sidebar-control-panel) · [Multi-Platform](#multi-platform-support) · [Guardrails](#guardrails--policies) · [Release Notes](docs/releases/)

</div>

---

## Why BatonHook?

Prompt-only rules drift as sessions grow. BatonHook enforces deterministic boundaries in lifecycle hooks so flagship models stay on architecture while lightweight workers handle scouting, parallel expansion, and local checks.

| Failure Mode | Prompt-Only Soft Rules | BatonHook Physical Hooks |
| :--- | :--- | :--- |
| **Token Burn / Blind Multi-File Reads** | Flagship dumps 300–800+ line files directly into context. | Clamps unsliced reads to `[1, 150]`, blocks minified/oversized dumps, and forces `research` scouting for `>=3` files. |
| **Parallel Edit Collisions & Full-Build Stampedes** | Subagents overwrite shared files or trigger concurrent full builds. | Atomic `batchFileClaims` mutex rejects cross-worker conflicts; `guard-command` blocks full builds in `>1` batches and serializes scoped builds with `build.lock` (`20s`). |
| **Model Thrashing & Routing Drift** | Workers loop on failing commands or break when a routed tier is unavailable. | `BATON_THRASH_LIMIT=3` breaker halts repeated commands; `PostToolUse` tracks `exitOk`, suggests `[ESCALATE]`, and auto-heals routing errors via `routeFallback`. |
| **Friction on Trivial Edits** | Strict quotas block tiny 1–2 file fixes or urgent direct overrides. | Glue diffs (`<=15` lines, `<=2` non-high-risk files) are exempt; `[DIRECT]` unlocks a single-turn escape hatch while keeping flood & S1 protections. |

---

## How It Works

```mermaid
flowchart LR
  A["1. research (Worker) scouts files & line ranges"] --> B["2. Lead writes benchmark (<=2 files) + fans out parallel self workers (cap <=10)"]
  B --> C["Physical Hooks: Exclusive Locks + Build Lock + Auto-Heal"]
  C --> D["3. Lead runs Audit sliced spot-checks (<=80 lines) & final verification"]
```

**Example (`/baton`):** Invoke `/baton Refactor auth middleware and add unit tests across 5 modules` *(legacy `/flash-dev` alias remains supported)*. The lead model first dispatches `research` to map target files and line ranges, writes 1–2 benchmark files itself, fans out disjoint `self` workers in the same turn under `batchFileClaims` mutex, and verifies the 4-column completion tables via `<=80`-line Audit slices and one final test command.

### Inline Escape & Control Commands

| Marker (User Prompt) | Scope | Effect |
| :--- | :--- | :--- |
| `[DIRECT]` | Current turn only | Bypasses main-agent read/write count quotas; oversized flood clamps and S1 state-file protections remain active. |
| `[SCALE=S\|M\|L\|XL]` | Current turn only | Highest-priority override pinning task tier quotas (`S`, `M`, `L`, or `XL`) above `BATON_TASK_TIER`, panel settings, and `auto`. |
| `[FORCE-BATON]` / `[FORCE-PRO]` | Current turn only | Authorizes `Model="pro"` subagent dispatch when present in the user's own message (legacy `[FORCE-ARGON]` accepted; ignored in prompts, env, or panel). |

---

## Quick Start

### Antigravity (`L2`, Primary) — 60-Second Setup

**Option 1 — Release ZIP (First-Time Install, No Git Needed)**
1. Download [`batonhook-antigravity-v1.0.0.zip`](https://github.com/demgkp1/BatonHook/releases/download/v1.0.0/batonhook-antigravity-v1.0.0.zip) (or browse [GitHub Releases](https://github.com/demgkp1/BatonHook/releases)).
2. Extract so `plugin.json` lands at `~/.gemini/config/plugins/batonhook/plugin.json` (Windows: `%USERPROFILE%\.gemini\config\plugins\batonhook\plugin.json`).
3. Restart or reload Antigravity plugins—the SessionStart card and sidebar panel activate automatically.

**Option 2 — Install from Source**
```bash
git clone https://github.com/demgkp1/BatonHook.git
cd BatonHook
node scripts/install.mjs   # supports --target <dir> and --dry-run
```

> **Migrating from `v0.9.x` (`pro-flash-orchestrator`)?** Because `v1.0.0` renames the repository, plugin slug, and Release ZIPs, legacy `update.mjs` cannot self-upgrade across the rename. Run `node scripts/install.mjs` (or extract the new ZIP and delete the old `~/.gemini/config/plugins/pro-flash-orchestrator` directory). The installer automatically migrates missing `.state/` files and `plugin_data/pro-flash-orchestrator/*.json` into `batonhook` and removes the legacy plugin folder to prevent duplicate hooks. All `PRO_*` / `ARGON_*` env vars and `/flash-dev` / `[PRO-CONTRACT]` / `[FLASH-WORKER]` markers stay backward-compatible.

- **Upgrade (Git-Free, `v1.0.0+`):** Click **Check for updates** in the sidebar panel, or run `node ~/.gemini/config/plugins/batonhook/scripts/update.mjs` (supports `--zip <file>` offline and `--dry-run`, preserving `.state/`).
- **Uninstall:** Disable the plugin in Antigravity Plugin Manager and delete `~/.gemini/config/plugins/batonhook` (`scripts/install.mjs` does not provide an Antigravity `--uninstall` flag).

> Using Claude Code, OpenAI Codex CLI, Cursor, or another agent? See [Multi-Platform Support](#multi-platform-support).

---

## Sidebar Control Panel

<div align="center">
  <img src="assets/panel-preview-en.png" alt="BatonHook Sidebar Control Panel" width="400" />
</div>

- **Live Effective Status & Segmented Controls:** Real-time **Effective** bar with segmented controls for Worker Model, Task Scale (`S`/`M`/`L`/`XL`/`auto`), Max Fanout (`auto (<=10)` / `5` / `8` / `10` / `12` / `16`), and Native Orchestrator mode (`coexist` / `lite-full`).
- **7-Day & Session ROI Ledger:** Tracks tokens saved, offloaded dispatches, blocked dumps, and friction rate across the active session and rolling 7-day window.
- **Emergency Controls:** One-click **Bypass 1 Turn (Pro)** (`bypass-turn.json`) and **Clean Stale Locks** recovery buttons.
- **Git-Free Updates & Bilingual UI:** Built-in **Check for updates** trigger plus instant `中 / EN` language switching (key `baton.panel.lang`, reading legacy `pfo.panel.lang` as fallback). Preview locally via `node sidecars/panel/main.mjs --preview 4173`.

---

## What's New in v1.0.0

- **Brand Upgrade to BatonHook & 1.96 KB Pure-Vector Logo:** Dropped the model-specific name and replaced the legacy 118 KB embedded-PNG SVG with a crisp hand-crafted geometric `B` vector mark (`assets/logo.svg`), mirrored inline inside the sidebar panel.
- **Unified `BATON_*` Env Prefix (`scripts/env.mjs`):** Resolves `BATON_* > PRO_* > ARGON_*` (empty values fall through to the next set key), keeping all existing `PRO_*` / `ARGON_*` configs working seamlessly.
- **Canonical `/baton` Skill & Markers:** Promoted `/baton` (`skills/baton/SKILL.md`) with `/flash-dev` preserved as a compatibility alias. Default injected markers are `[BATON-WORKER]`, `[BATON-CONTRACT]`, `[BATON-PARENT:<id>]`, and `[FORCE-BATON]` while honoring legacy `[FLASH-WORKER]` / `[PRO-CONTRACT]` / `[ARGON-CONTRACT]` / `[PRO-PARENT:<id>]` / `[FORCE-PRO]` / `[FORCE-ARGON]`.
- **Automatic Legacy Migration Across All 4 Platforms:** Installers for Antigravity, Claude Code, Codex, and Cursor copy-if-missing legacy state/configs and strip old hooks/rule blocks so duplicate hooks never fire.
- **Model-Driven Concurrency & Hardening (from `v0.9.2`):** Default safety fan-out cap `<=10` (configurable up to `16`), `auto` tier batch auto-escalation, dynamic `auditCap = max(base, fanoutCap * 2)`, `20000ms` `build.lock`, and S1 write protection on `fanout-settings.json`.

Full changelog across all versions: [docs/releases/](docs/releases/) ([v1.0.0](docs/releases/v1.0.0.md) · [v0.9.2](docs/releases/v0.9.2.md) · [v0.9.1](docs/releases/v0.9.1.md)).

---

## Multi-Platform Support

| Platform | Tier | Enforcement Boundary | Quick Install / Guide |
| :--- | :--- | :--- | :--- |
| **Antigravity** | `L2` | Full 4-stage lifecycle hooks, AGY tier routing, Audit slice budget & sidebar panel | [Quick Start](#quick-start) |
| **Claude Code** | `L2` | Full hooks via `settings.json` + `CLAUDE.md`, `PostToolUse` self-healing & 6/6 offline `doctor.mjs` | [adapters/claude/README.md](adapters/claude/README.md) |
| **OpenAI Codex CLI** | `L2` | 6 native hooks, `codex-marketplace` & local installer (`batonhook@batonhook-local`); staged native acceptance | [adapters/codex/README.md](adapters/codex/README.md) |
| **Cursor** | `L1` | Hard-guards shell, deny, fan-out & oversized reads; contract, file mutex & model choice are rules-only | [adapters/cursor/README.md](adapters/cursor/README.md) |
| **Generic Skill Pack** | `L0` | Soft workflow, tier quotas & dual-track contracts via `SKILL.md` (Windsurf, Cline, Roo Code, Gemini CLI, Aider, Copilot) | [skill-pack/README.md](skill-pack/README.md) |

<details>
<summary>Platform Install, Verify & Uninstall Commands (Claude Code / Codex / Cursor / L0 Skill Pack)</summary>

**Claude Code (`L2`)** — [batonhook-claude-v1.0.0.zip](https://github.com/demgkp1/BatonHook/releases/download/v1.0.0/batonhook-claude-v1.0.0.zip)
```bash
node adapters/claude/install.mjs            # merges hooks & migrates legacy pro-flash-orchestrator blocks
node adapters/claude/doctor.mjs             # offline 6-check L2 verification
node adapters/claude/report.mjs             # decision / ROI telemetry
node adapters/claude/install.mjs --uninstall
```

**OpenAI Codex CLI (`L2`, Staged Acceptance)** — [batonhook-codex-v1.0.0.zip](https://github.com/demgkp1/BatonHook/releases/download/v1.0.0/batonhook-codex-v1.0.0.zip) · [Evidence](docs/codex-acceptance-v0.5.2.md)
```bash
node scripts/install.mjs --platform codex --git     # or --local for local checkout
node doctor.mjs --verify-worker && node doctor.mjs  # run from extracted codex marketplace root
node install.mjs --uninstall                        # preserves CODEX_HOME/plugin-data/batonhook
```

**Cursor (`L1`)** — [batonhook-cursor-v1.0.0.zip](https://github.com/demgkp1/BatonHook/releases/download/v1.0.0/batonhook-cursor-v1.0.0.zip) · [Capabilities](docs/cursor-capabilities.md)
```bash
node scripts/install.mjs --platform cursor            # installs into ~/.cursor (or $CURSOR_HOME) & cleans legacy .mdc
node adapters/cursor/doctor.mjs && node adapters/cursor/report.mjs
node scripts/install.mjs --platform cursor --uninstall
```

**Generic Skill Pack (`L0`)** — [batonhook-skill-pack-v1.0.0.zip](https://github.com/demgkp1/BatonHook/releases/download/v1.0.0/batonhook-skill-pack-v1.0.0.zip) · Copy `skill-pack/` into your agent's `SKILL.md` directory (soft constraints only).

</details>

---

## Guardrails & Policies

### Main Session & Native Orchestrator Coexistence

- **Standard Main (`Neon`, `Argon`, `Carbon`):** Enforces tier read/write quotas and routes workers to `flash` by default.
- **Hydrogen Main (`Hydrogen`):** Routes workers to `inherit` to stay on Gemini 4 Hydrogen.
- **Flash Main Relaxed (`Flash` / `3.8 Flash`):** Multiplies direct read and write quotas by `2×` (`6` reads / `4` writes at `M`) while keeping slice, flood, and contract guards.
- **Native Orchestrator (`Orchestrator (Neon)` / `Orchestrator (Argon)` or `BATON_NATIVE_ORCHESTRATOR=1`):** Sticky session policy switchable via panel or `BATON_ORCHESTRATOR_MODE`:
  - `coexist` (default): Allows main-agent writes, native routing, and multi-batch dispatches while keeping `research` read offload, large-file slicing, file mutex, thrashing breakers, and concurrent build locks.
  - `lite-full`: Also exempts main-agent read quotas and count-drift nudges.
- **Routing Safety:** Automatic routing only selects `flash` or `inherit`; `flash_lite` is strictly opt-in via explicit configuration.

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
| **PreInvocation** | `pre-invocation.mjs` | Resolves task tier, injects long-session wakeups, emits `[BUDGET FULL]` alerts before hard caps, consumes `[DIRECT]` / `bypass-turn.json`, and checks context/escalation nudges. |
| **PreToolUse** | `guard-subagent`, `guard-read-file`, `guard-write-file`, `guard-command` | Enforces anti-recursion, anti-polling, model routing, dual-track contracts, `[1, 150]` slicing, `<=80`-line Audit credits, glue-diff exemptions (`<=15` lines, `<=2` files), `batchFileClaims` mutex, S1 protection (`mode.json`, `bypass-turn.json`, `fanout-settings.json`), `analyzeShellIntent`, `20000ms` `build.lock`, and `BATON_THRASH_LIMIT=3`. |
| **PostToolUse** | `post-tool-use.mjs` | Writes `routeFallback` (`inherit`) on worker model-routing failures, releases matching `build.lock` entries, logs real `exitOk`, and triggers `[ESCALATE]` guidance after `>=2` consecutive failures. |

---

## Diagnostics & Developer Guide

<details>
<summary>Environment Variables Reference (BATON_* primary; PRO_* / ARGON_* backward-compatible)</summary>

**Common (10):** `BATON_MODE` (`enforce` | `shadow` | `off`), `BATON_TASK_TIER` (`S` | `M` | `L` | `XL`), `BATON_TIER_AUTO` (`0` pins heuristic to `M`), `BATON_MAX_FANOUT` (`auto` or `1`–`16`), `BATON_ORCHESTRATOR_MODE` (`coexist` | `lite-full`), `BATON_NATIVE_ORCHESTRATOR` (`1` forces native coexistence), `BATON_WORKER_MODEL` (shared worker tier/model), `BATON_RESEARCH_MODEL` (override for `research`), `BATON_SELF_MODEL` (override for `self`), `BATON_NO_UPDATE_CHECK` (`1` disables background GitHub release checks).

**Advanced (14):** `BATON_HYDROGEN_ID` (explicit Hydrogen tier), `BATON_THRASH_LIMIT` (default `3`, min `2`), `BATON_GLUE_MAX_LINES` (default `15`), `BATON_GLUE_MAX_FILES` (default `2`), `BATON_GLUE_ALLOWLIST` (extra glue-safe paths), `BATON_BUILD_LOCK_WAIT_MS` (default `20000`), `BATON_LOCK_TIMEOUT_MS` (default `4000`), `BATON_STATE_DIR` (override `.state/` directory), `BATON_LOG_PASS` (`1` logs passing decisions), `BATON_HARNESS` (force adapter harness), `BATON_UPDATE_API_URL` (custom release metadata URL), `BATON_CODEX_MARKETPLACE_SOURCE` (`git` | `local`), `CURSOR_HOME` (Cursor adapter base dir), `CODEX_HOME` (Codex adapter base dir; `PLUGIN_DATA` and `CLAUDE_HOME` also override plugin/host dirs).

</details>

<details>
<summary>Troubleshooting & FAQ</summary>

- **Need a one-turn quota bypass?** Include `[DIRECT]` in your prompt or click **Bypass 1 Turn (Pro)** in the sidebar panel (`bypass-turn.json`).
- **Want to pause or observe hooks without blocking?** Set `BATON_MODE=shadow` (log-only) or `BATON_MODE=off` (bypass), or manually edit `.state/mode.json` (`{ "mode": "shadow" }` or `"off"`).
- **Stale file or build locks after a crash?** Click **Clean Stale Locks** in the sidebar panel or delete stale lock files in `.state/`.
- **Hitting batch/read ceilings on huge tasks?** Prefix your message with `[SCALE=XL]` or raise Max Fanout / `BATON_MAX_FANOUT` (up to `16`).

</details>

<details>
<summary>Automated Tests & Packaging (v1.0.0)</summary>

Run `node scripts/doctor.mjs` (**117/117** checks passed) and `node scripts/report.mjs [--days 7]` for live diagnostics and ROI telemetry. GitHub Actions (`.github/workflows/release.yml`) runs **21 public test gates** covering **22 scripts** (`doctor.mjs`, 19 standalone `test-*.mjs` suites, plus `node --test scripts/test-panel-settings.mjs scripts/test-panel-api.mjs`), alongside optional Playwright UI verification (`node --test scripts/test-panel-ui.mjs`).

```bash
node scripts/package.mjs --runtime --platform antigravity --worktree
node scripts/package.mjs --runtime --platform claude --worktree
node scripts/package.mjs --runtime --platform codex --worktree
node scripts/package.mjs --runtime --platform cursor --worktree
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
├── plugin.json                # Antigravity plugin manifest (batonhook v1.0.0)
├── rules/AGENTS.md            # Canonical architect & worker rules (mirrored at root AGENTS.md)
├── runtime-files.json         # Runtime distribution allowlist
├── sidecars/panel/            # Antigravity bilingual settings, ROI ledger & update side panel
├── skill-pack/                # Platform-neutral L0 Agent Skills package
├── skills/baton/SKILL.md      # Canonical /baton skill (mirrored at SKILL.md; /flash-dev alias kept)
└── scripts/
    ├── env.mjs                # Brand constants & BATON_* > PRO_* > ARGON_* env helper
    ├── lib.mjs                # Shared utilities, locks, adapters, tiers & mode resolution
    ├── session-start.mjs      # Startup capability probe, rule injection & update check
    ├── pre-invocation.mjs     # Turn wakeup, drift detector & [BUDGET FULL] alerts
    ├── guard-{subagent,read-file,write-file,command}.mjs
    ├── post-tool-use.mjs      # routeFallback self-healing, build.lock release & exitOk tracking
    ├── update.mjs / install.mjs / package.mjs / doctor.mjs / report.mjs
    ├── codex-*.mjs / cursor-hook.mjs / check-update-worker.mjs
    └── test-*.mjs             # 20+ offline verification & regression suites
```

</details>

---

## Known Limitations & License

- **Dynamic Shell & Opaque Scripts (`S5`):** Lexical intent analysis (`analyzeShellIntent`) covers standard shell reads/writes (`cat`, `head`, `tail`, `sed`, `awk`, `nl`, `bat`, `Get-Content`, `>`, `>>`, `sed -i`, `perl -i`, `tee`, `Set-Content`, `Out-File`), whereas opaque dynamic scripts (`node -e`, `python -c`, `$VAR` targets) fall outside static shell parsing.
- **Codex & Claude Code Boundaries:** Codex hosted tools, hook timeouts, and pre-approved interactive shells may bypass native hooks; Claude Code `L2` is verified offline via `adapters/claude/doctor.mjs`, while live account testing is opt-in (`scripts/test-claude-live.mjs --run`).

Released under the [MIT License](LICENSE).
