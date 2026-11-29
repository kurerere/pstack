# pstack in OMP

Read this mapping once per OMP session, from `poteto-mode` or the standalone skill rule. Use it in place of Cursor tool, model, and delegation instructions. Keep each pstack skill's phases, briefs, and verification. Run each phase after the work it depends on. The mapping does not change the user's scope or authorize a commit, PR, merge, deploy, or other external action.

## Delegation

OMP's `task` tool is native and runs workers in the background by default, so delegation needs no adapter script. It does need the two pstack agent types, because the bundled agents break the inheritance rule: `scout` and `sonic` pin the `smol` role, `reviewer` pins `slow`, and the bundled `task` agent auto-classifies its thinking per prompt instead of holding the session's level. The pstack types carry no `model` field, so OMP always resolves them to the parent session's active model, and they pin `thinkingLevel: high`, the level the user's rules prefer when a level must be specified.

### Agent types

- **`poteto-agent`** — full tools, for write work. Maps every `subagent_type: "poteto-agent"`, `generalPurpose`, and `readonly: false` spawn, including Comment Sicko (whose brief is the verbatim `no-comments/references/comment-sicko.md` prompt plus the scope).
- **`poteto-scout`** — read-only tools, for exploration, review panels, and evidence gathering. Maps every `readonly: true` spawn.

Both install once from the copies beside this file:

```bash
cp omp-poteto-agent.md ~/.omp/agent/agents/poteto-agent.md    # user-level, every project
cp omp-poteto-scout.md ~/.omp/agent/agents/poteto-scout.md
# or into .omp/agents/ in one project, under the same target names
```

Never add a `model` field when editing them: a frontmatter model wins over the parent-session fallback and inheritance is lost. `/setup-pstack` in OMP performs this install, so a user who ran it is covered.

Once per session, before the first delegation, check the types are installed (read the user or project agents directory, or rely on the spawn error). If they are missing, offer once to write the two files, then do the work in the parent until they exist. A `task` call that fails preflight with `Unknown agent "poteto-agent"` means the same thing. This applies even when a playbook marks delegation mandatory; state the limitation once.

### Spawning

Use the batch shape: one call with shared `context` and one `tasks[]` item per worker. Fan-out means every worker in a single batch, not one call per worker.

- `context` — the shared background: the goal, the constraints, the contract every slice shares. Its first line is `Read <path>/worker.md before anything else.` with `<path>` the absolute path of the installed `poteto-mode` skill folder. For a flat single-spawn call, that line opens the `task` text instead.
- Per item: `agent` (`poteto-agent` or `poteto-scout`), `task` (the full standalone brief, exactly as the playbook writes it), and `solutionSpace` (one honest sentence on how open the work is).
- A `poteto-agent` brief that plays the poteto-agent role also carries the absolute path of `poteto-mode/SKILL.md` to read in full, as the skill's Subagents section requires.
- OMP workers never receive `AGENTS.md` (they do receive `RULES.md` and the session's skills, so `read skill://<name>` works inside them). Everything a worker must follow goes in the brief; never assume project or user instructions reached it.
- Workers run in the background and results deliver themselves. Use `wait` only when you cannot proceed without a result. Read `agent://<id>` for a worker's full output and `history://<id>` for its transcript.
- `write agent://<id>` continues or revives a worker. Use it only in the strict cases poteto-mode's Subagents section names; every other follow-up is a fresh spawn with the original brief plus the prior report.
- Nested delegation is out of scope: pstack workers in OMP do not spawn their own subagents, and briefs say so when a worker might be tempted.

### Verification

OMP reports the effective route of every spawn in the task call's `details` (the `progress` snapshot while running, each `results` entry when settled): `resolvedModelIdentity`, `resolvedThinkingLevel`, and `modelRole` when a role was involved. Check each worker once it settles:

- `resolvedModelIdentity` must be your own exact `provider/model-id` selector — the one your session runs on, which OMP states in your context. A worker on any other model was misrouted (a `task.agentModelOverrides` entry, a `before_subagent_spawn` hook, or an edited agent file): discard its output, do its slice in the parent, and say so once.
- No `modelRole` may appear in the receipt; one means a role mapping, not the parent session, chose the model. Same handling.
- `resolvedThinkingLevel` reads `high`, or the model's highest supported level when it caps below `high`.

A worker whose receipt you cannot verify counts as unverified: discard its output and redo the slice in the parent, as with a mismatch. Do not re-verify what already passed.

### Isolation and checkout sharing

Cursor's `environment` and `cloud_base_branch` have no OMP meaning; drop them. Workers share the parent's checkout by default, so keep each writer's outputs file-disjoint or give it its own writable artifact, exactly as the playbook requires. When a worker needs a separate checkout:

- `isolated: true` on its task item, but only when the operator enabled `task.isolation.enabled` (it defaults off — passing it otherwise fails preflight). Changes apply back to the parent checkout on success; verify them as your own.
- Without isolation, have the worker create a git worktree in its brief and name the base branch or commit there.

### Skill-specific fallbacks

- **Swarm:** with the agent types installed, fan out as written. Without them, keep the slice boundaries and evidence requirements and do each slice in the parent, serially; do not label ordered attempts a race.
- **Arena:** keep three candidate seats; every seat runs the parent model at `high`, so skip the cross-vendor judge in Phase C and report the panel as single-model. Without the agent types, compare the alternatives in the parent against the same rubric, verify the chosen result, and report zero independent seats.
- **Interrogate:** keep three reviewer seats under the same single-model constraint. Without the agent types, do one parent review, rerun findings against the real scope, and say there was no independent panel. Do not apply fixes.

## Tools and paths

| pstack step | OMP mapping |
| --- | --- |
| Run a routed pstack skill | `read skill://<name>` and follow it, or read the installed skill's `SKILL.md` by path. Never send slash commands to yourself. When you tell the user to type one, write `/skill:<name>`. |
| Open or update a todolist | Use `todo`; initialize it with one item per step, then mark items as they complete. A nested skill uses the active list rather than replacing it. |
| `AskQuestion` | Use `ask` in an interactive session. In print mode or a headless fork it is absent, so ask in chat with numbered options or put the open question in the reply. |
| Model settings, `setup-pstack` | Workers inherit the parent session's model structurally and run it at `high`; there is no per-role settings file to write. `/setup-pstack` installs the two agent type files and finishes there. Never write or read a pstack model settings file. |
| `poteto-help` | Show OMP's `/skill:<name>` syntax and refer installation questions to the harness guide at `docs/harness/omp.md`. Do not suggest Cursor Custom Modes or a model settings file. |
| Collect a worker's result | Results auto-deliver as they settle. `wait` blocks for outstanding jobs; `read proc://<id>` inspects without consuming; `agent://<id>` reads full output. |
| `resume` | `write agent://<id>`, only in the strict cases poteto-mode names. Everything else is a fresh spawn with the original brief plus the prior report. |
| `file_attachments` | List the paths in the brief. |
| Transcripts | `~/.omp/agent/sessions/<encoded-cwd>/<timestamp>_<id>.jsonl` (on Windows, `C:\Users\<you>\.omp\agent\sessions\`). `<encoded-cwd>` is `-<relative>` under home, `-tmp-<relative>` under the temp root, `--<encoded-absolute>--` otherwise, with separators turned into `-`; when in doubt, match the bucket by the `cwd` in each file's `session` entry. Read only the active workspace's sessions. |
| `control-ui`, `control-cli`, `deslop` | Drive the real surface with OMP's own means: the browser and PTY-backed `bash` in `eval` for UIs and CLIs. Without `deslop`, reread the diff before commit and cut AI slop yourself. |
| Wait for an external event | Poll with a timed `bash` loop or the `wait` tool for jobs. Cursor `/loop` and Automations do not exist here. |

Cursor cloud agents and Automations are not provided by this mapping. Skip steps that specifically need them (including a Bugbot setup or trigger); existing GitHub checks and review threads can still be inspected. Full unattended playbooks are not validated by this mapping.
