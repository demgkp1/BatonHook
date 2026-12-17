# BatonHook — Generic Skill Pack (L0)

A platform-neutral [Agent Skills](https://agentskills.io) package of the
BatonHook workflow (formerly `pro-flash-orchestrator`) for hosts that have **no native hook
runtime** — GitHub Copilot and other agents that are
not covered by a dedicated adapter.

**Capability level: L0 (rules mode).** Everything in the pack is a soft
constraint executed by model discipline. There is no runtime interception:
do not describe installs of this pack as "guarded" or "enforced".
Platforms with real interception are Antigravity / Codex / Claude Code
(L2) and Cursor (L1) — see the repository README's capability table.

## Install

Copy the `batonhook` skill folder (this directory's
`SKILL.md`) into your host's skills location, for example:

| Host | Location |
| :--- | :--- |
| Cursor | `<project>/.cursor/skills/batonhook/SKILL.md` or `~/.cursor/skills/...` |
| Claude Code | `<project>/.claude/skills/batonhook/SKILL.md` |
| Codex | `<project>/.codex/skills/batonhook/SKILL.md` |
| Generic Agent Skills hosts | `<project>/.agents/skills/batonhook/SKILL.md` |
| GitHub Copilot | Copy `SKILL.md`'s body into `.github/copilot-instructions.md` or an instructions file your Copilot setup loads (Copilot consumes it as standing instructions; the tier quotas remain soft constraints). |

*(Upgrading from `v0.9.x`? Simply replace the old `pro-flash-orchestrator` folder with `batonhook`.)*

## Copilot note (design §4.4)

Copilot was probed with the same questions as Cursor: its extension
surface is instructions / custom-instructions injection only — no
lifecycle hooks that could intercept tool calls. It therefore gets **no
dedicated adapter** (a fake L0 adapter would pretend to guard); it is
covered by this pack like every other L0 host.

## Consistency

`scripts/test-skill-pack.mjs` verifies that the dispatch templates in
`SKILL.md` are byte-identical to the canonical templates in the
repository's root `SKILL.md`, and that the tier table matches the core
`TIER_TABLE`, so the pack cannot silently drift from the guarded
platforms' instructions.
