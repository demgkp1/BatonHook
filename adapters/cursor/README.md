# BatonHook Cursor Adapter (L1)

**BatonHook v1.0.1** on Cursor — capability level **L1 (hybrid)**, graded by
the probe in [`docs/cursor-capabilities.md`](../../docs/cursor-capabilities.md).
Read that document before trusting any claim in this README.

## What is hard-guarded (hooks intercept)

| Guard | Cursor event | Core script |
| :--- | :--- | :--- |
| Shell command gate | `beforeShellExecution` | `scripts/guard-command.mjs` |
| Tool-call deny (write quota, dispatch discipline) | `preToolUse` | `scripts/guard-write-file.mjs`, `scripts/guard-subagent.mjs` |
| Subagent fan-out cap | `subagentStart` | `scripts/guard-subagent.mjs` |
| Oversized / multi-file read deny | `beforeReadFile` | `scripts/guard-read-file.mjs` |
| Turn bookkeeping + tier resolution | `beforeSubmitPrompt` | `scripts/pre-invocation.mjs` |
| Session card injection | `sessionStart` | `scripts/cursor-hook.mjs` |

All events route through the single native entry `scripts/cursor-hook.mjs`,
which translates canonical guard decisions into Cursor's response schemas.

## What is rules-only (no runtime interception — do not oversell)

- The `[BATON-CONTRACT]` / `[PRO-CONTRACT]` dispatch contract: `subagentStart`
  cannot rewrite a task, so the contract is pre-baked into `rules/batonhook.mdc`
  and the subagent definitions under `agents/`.
- Same-batch file mutex between subagents: hook payloads carry no subagent
  identity for tool calls, so file partitioning is the main agent's job,
  enforced by the rules text only.
- Worker model choice: subagent models come from the `model` field of
  `.cursor/agents/*.md`; hooks cannot rewrite them.
- Audit sampling: `afterFileEdit` only records observed edits as audit
  leads; the slice-read audit flow itself is discipline, not interception.

## Install & Upgrade Migration

From the Cursor release archive (`batonhook-cursor-v1.0.1.zip`) or a repository
checkout:

```sh
node adapters/cursor/install.mjs            # user-level install
node adapters/cursor/install.mjs --dry-run  # preview install & legacy migration
node adapters/cursor/install.mjs --uninstall
```

From a repository checkout, `node scripts/install.mjs --platform cursor`
also delegates to this installer.

This installs the runtime into `~/.cursor/batonhook`, merges quoted hook
commands (`node "<plugin_dir>/scripts/cursor-hook.mjs"`) into
`~/.cursor/hooks.json` (preserving foreign hooks and aborting without
overwriting if an existing `hooks.json` contains invalid JSON), and copies
`rules/batonhook.mdc` + subagent definitions into `~/.cursor/rules/` and
`~/.cursor/agents/`.

When upgrading from legacy `pro-flash-orchestrator`, the installer performs an
idempotent, `--dry-run`-capable migration and cleanup:
- Strips legacy `pro-flash-orchestrator/scripts/cursor-hook.mjs` entries from
  `~/.cursor/hooks.json` so old and new hooks never double-fire.
- Removes `~/.cursor/rules/pro-flash-orchestrator.mdc`.
- Copies missing files from `~/.cursor/plugin-data/pro-flash-orchestrator/` into
  `~/.cursor/plugin-data/batonhook/`.
- Safely removes `~/.cursor/pro-flash-orchestrator/` after verifying it is not a
  symlink, has no `.git`, and has `plugin.json` `name === "pro-flash-orchestrator"`.

`--uninstall` strips only BatonHook (and legacy) entries from
`~/.cursor/hooks.json` (if it exists), deletes `~/.cursor/rules/batonhook.mdc`
and the installed agent files, and removes `~/.cursor/batonhook`. State lives
in `~/.cursor/plugin-data/batonhook` (override with `BATON_STATE_DIR`,
compatible `PRO_STATE_DIR`, or `CURSOR_HOME`).

## Doctor & report

```sh
node adapters/cursor/doctor.mjs   # installation self-check (JSON)
node adapters/cursor/report.mjs   # decision / tier statistics
```
