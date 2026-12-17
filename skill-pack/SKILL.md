---
name: batonhook
description: >-
  BatonHook workflow for any Agent Skills host (GitHub Copilot,
  Cursor, Claude Code, Codex and other agents without the native hook
  runtime). Use whenever a task involves reading >=3 files, exploring an
  unfamiliar codebase, multi-file debugging/fixes, code review, refactoring,
  tests, or building a feature/script/UI/backend/algorithm (>50 lines or
  >=2 files): delegate exploration and implementation to lightweight worker
  subagents while the main model keeps decisions and benchmark code.
---

# BatonHook — Generic Skill Pack (L0, rules mode)

> **Capability level L0 — read this first.** This pack is for hosts WITHOUT
> the BatonHook hook runtime. Nothing here can intercept or block a tool
> call: every quota and red line below is a **soft constraint** executed by
> model discipline only. Never describe this mode as "guarding",
> "intercepting" or "enforcing". Platforms with the native runtime
> (Antigravity / Codex / Claude Code at L2, Cursor at L1) live in the main
> repository packages, not in this pack.

## 1. Roles

- **Lead architect (you, the main model)**: architecture, decisions, benchmark code,
  final audit. You do not bulk-read or bulk-write.
- **Lightweight workers (subagents)**: exploration (`research`) and bounded
  implementation (`self`). Workers never dispatch further subagents.

## 2. Sandwich workflow

1. **Probe (`research`)**: unknown territory, >=3 files, long documents
   (>400 lines) or large code (>300 lines) → dispatch a research worker
   first for a structured summary with file:line evidence. Never slice-read
   many files yourself.
2. **Benchmark (lead writes)**: personally write the core interface / data
   structure / algorithm benchmark files (per-tier cap below), then stop
   writing peripheral files yourself.
3. **Fan-out (`self`)**: in ONE turn, dispatch the remaining files to
   workers in parallel by independent module with strictly disjoint file
   sets, avoiding fine-grained micro-splitting for trivial changes (default
   model-driven concurrency with a safety cap of 10; include a
   `[SHARED-BRIEF]` block with locked interface signatures and benchmark
   line numbers so parallel workers stay aligned). Then end your turn and
   wait — never poll worker status.
4. **Audit**: after workers report, run `git status --porcelain`, then
   slice-read the reported line ranges (20–60 lines; high-risk files: ALL
   changed lines) and run one integration verification. Do not re-read
   whole files.

## 3. Task-scale tiers (soft constraints in this pack)

Pick the tier from the task size (or the user's `[SCALE=S|M|L|XL]` marker):

| Tier | Direct reads | Direct writes | Benchmark files | Fan-out | Batches/turn | Audit slices |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| S | 2 | 1 | 1 | <=10 | 1 | 6 |
| M | 3 | 2 | 2 | <=10 | 1 | 10 |
| L | 5 | 3 | 2 | <=10 | 2 | 14 |
| XL | 8 | 4 | 2/batch | <=10 | 3 | 20 |

Single-batch fan-out is model-driven per independent module with a default
safety cap of 10 (avoid micro-splitting trivial edits; full hook runtimes
allow panel overrides via `fanout-settings.json` as `auto(<=10)` or
`5`/`8`/`10`/`12`/`16`, or `BATON_MAX_FANOUT` / `PRO_MAX_FANOUT`, and dynamically scale the
audit slice cap to `max(tier_auditCap, fanout * 2)` while escalating
`auto` tiers once on batch-count limits). Benchmark discipline never widens
with tier; L/XL gain volume through multiple batches, not bigger batches.
High-risk paths (auth, payments, data migration, secrets/credentials,
DB schema) get NO extra write quota, but their audit upgrades to full
changed-line review. Non-high-risk glue edits (<=15 lines across <=2
files) and `[DIRECT]` single-turn user markers keep small tweaks moving
without inflating batch overhead.

## 4. Dispatch templates (canonical — kept in sync with the repo SKILL.md)

When fanning out parallel `self` workers, append a concise `[SHARED-BRIEF]`
section listing locked shared types/exports and benchmark line ranges.

Research dispatch:

```text
[BATON-WORKER] 调研：<路径/目录/代码库/日志>
提取功能清单、关键行号、根因与受影响文件列表，直接在消息中返回，严禁粘贴长源码。
```

Implementation dispatch:

```text
[BATON-WORKER] 严格基于标杆实现（禁止再派单）：
1. 必读标杆：<主控写入的核心文件绝对路径>
2. 专属修改（互斥红线）：<目标文件路径与实现要求>
3. 局部自测：仅运行单模块测试 <npm test path/to/test>，报错自行闭环。
```

## 5. Report contracts

- **Implementation (`self`)**: reply ONLY with a 4-column table
  `| absolute file path | line range | core change | focused test command & result |`.
  Full analysis goes to a file/artifact; never paste >10 lines of code.
  Self-tests must really run and report real results; two consecutive
  failures or a conflict with `[SHARED-BRIEF]` / interface assumptions →
  stop retrying immediately and escalate to the lead using `[ESCALATE]`:
  `blocker | failing command | last 20 lines of error | modified files | suggested adjustment`.
- **Research**: structured deep report — module analysis, file:line
  evidence for every conclusion, core risks/bottlenecks, top
  recommendations. Concurrent multi-research: read-only, high-density
  summary matrix + index only (no file writes), snippets <=10 lines each.

## 6. Red lines

- No worker dispatch with a top-tier/pro model unless the user's own
  message contains `[FORCE-BATON]` / `[FORCE-PRO]`.
- No nested dispatch: workers never spawn workers.
- No polling worker status after dispatch; end the turn and wait.
- No full builds or full regression suites inside workers — focused,
  single-module tests only.
- No unbounded file dumps (`cat` of large files, unbounded `git log`).
