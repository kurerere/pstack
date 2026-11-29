# pstack in OMP

Install the desired pstack skill folders into one of OMP's skill roots — `~/.omp/agent/skills/` for every project or `.omp/skills/` for one — including `poteto-mode`. Magpie, `npx skills add kurerere/pstack`, and copying the folders all work; OMP also reads `.agents/skills/`. The [tool mapping](../../skills/poteto-mode/references/omp.md) ships inside `poteto-mode`, so it is available even when only the skill folders are installed.

Start a task with `/skill:poteto-mode` and a goal. For example:

```text
/skill:poteto-mode Trace how the retry limit is chosen. Cite the code that sets it and the code that uses it. Do not edit anything.
```

## One-time worker setup

Delegation needs two agent type files, installed once at user level:

```bash
cp omp-poteto-agent.md ~/.omp/agent/agents/poteto-agent.md
cp omp-poteto-scout.md ~/.omp/agent/agents/poteto-scout.md
```

Run the copies from the `references/` folder of the installed `poteto-mode` skill. For a single project instead, place them in that project's `.omp/agents/`. `/setup-pstack` in OMP does this for you, so running it once covers every project.

The two types are what make pstack delegation safe in OMP. They carry no `model` field, so every worker resolves to the parent session's active model — switch models mid-session and later spawns follow — and they pin `thinkingLevel: high`. OMP reports each spawn's resolved model and thinking level in the task result details, and pstack verifies every worker against them; a misrouted worker's output is discarded and redone in the main conversation. Never add a `model` field to the files, and do not set a `task.agentModelOverrides` entry for them: both silently replace inheritance with a fixed route.

Without the files, pstack still works in the conversation. Swarm handles its slices serially, Arena compares alternatives without workers, and Interrogate runs one review and reruns findings against the real scope.

## Standalone skill calls

`/skill:poteto-mode` loads the mapping itself. To also call pstack skills directly, such as `/skill:swarm` or `/skill:arena`, add this rule to `~/.omp/agent/RULES.md`. It applies only in OMP:

```markdown
In OMP, before running any pstack skill, including a direct invocation, read
`references/omp.md` relative to the installed `poteto-mode/SKILL.md` once per
session. Apply its tool and model mappings in place of the skill's Cursor
instructions. If the mapping or the poteto-agent types are unavailable, do the
work in the main conversation; do not select another worker model or read or
write pstack model settings.
```

Until that rule is active, start with `/skill:poteto-mode` rather than invoking pstack leaf skills on their own.

## What the mapping covers

Workers run in the background in parallel batches and their results deliver themselves. `write agent://<id>` continues a live worker, though pstack spawns fresh workers for follow-ups. Arena and Interrogate keep their three seats on the one inherited model and skip cross-vendor judging. `setup-pstack` writes no model settings file, because there is nothing per-role to configure.

The mapping does not provide Cursor cloud agents, Automations, or a full unattended PR runner. Editing isolation (`isolated: true` on a spawn) is available only when you enable `task.isolation.enabled` in your own OMP settings; the mapping never changes OMP settings itself.
