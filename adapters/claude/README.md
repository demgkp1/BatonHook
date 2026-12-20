# BatonHook v1.0.1 — Claude Code Adapter (L2)

**BatonHook v1.0.1** for **Claude Code** — capability level **L2** (full lifecycle hooks covering `SessionStart`, `UserPromptSubmit`, `PreToolUse`, and `PostToolUse`).

> **Workflow command**: Invoke `/baton` (legacy `/flash-dev` remains compatible).

## Install / Upgrade / Uninstall

From the repository checkout or extracted Claude runtime archive (`batonhook-claude-v1.0.1.zip`):

```sh
# Install (or upgrade from legacy pro-flash-orchestrator) into ~/.claude/settings.json and ~/.claude/CLAUDE.md
node adapters/claude/install.mjs

# Preview changes without writing files
node adapters/claude/install.mjs --dry-run

# Custom paths or skip CLAUDE.md
node adapters/claude/install.mjs --settings-path /path/to/settings.json --no-claude-md

# Uninstall (removes only BatonHook & legacy pro-flash-orchestrator hooks and CLAUDE.md blocks)
node adapters/claude/install.mjs --uninstall
```

- Existing third-party hooks and other keys in `settings.json` are preserved untouched; re-running install is idempotent.
- **Upgrading from `pro-flash-orchestrator`**: Running `node adapters/claude/install.mjs` automatically replaces legacy `pro-flash-orchestrator/scripts/` hooks in `settings.json` and strips the legacy `<!-- pro-flash-orchestrator:start -->` ... `<!-- pro-flash-orchestrator:end -->` block from `CLAUDE.md` before inserting the `<!-- batonhook:start -->` ... `<!-- batonhook:end -->` block, preventing duplicate rules.
- In `CLAUDE.md`, only the bounded block between `<!-- batonhook:start -->` and `<!-- batonhook:end -->` is managed (legacy `pro-flash-orchestrator` blocks are also cleaned up on install/uninstall).

## Self-Check & Telemetry Report

```sh
# Offline end-to-end L2 hook simulation (isolated temporary BATON_STATE_DIR / PRO_STATE_DIR)
node adapters/claude/doctor.mjs

# Usage & decision report (forwards all flags to scripts/report.mjs)
node adapters/claude/report.mjs
```

## Live Acceptance Testing (Opt-in)

```sh
# Checks if `claude` CLI is available; skips cleanly if absent
node scripts/test-claude-live.mjs

# Run minimal live read-only check when `claude` CLI is authenticated
node scripts/test-claude-live.mjs --run
```

## Known Boundaries / 已知边界

- **Pre-approved shell commands / 预授权交互命令**：在未经过 `PreToolUse(Bash)` 拦截的交互会话或宿主机内置非Hook工具中执行的操作不在 Hook 覆盖范围内。
- **State directory / 状态目录**：默认写入 `<plugin_dir>/.state`（可通过 `BATON_STATE_DIR`、`PRO_STATE_DIR` 或 `PLUGIN_DATA` 覆盖）。
- **Model routing self-healing / 模型路由自愈**：若 `Task`/`Agent` 因别名 `haiku` 不可用报错，`PostToolUse` 会自动写入 `routeFallback` 并在后续派单切换为 `inherit`。
