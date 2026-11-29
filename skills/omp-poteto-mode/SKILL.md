---
name: omp-poteto-mode
description: Run pstack in OMP with native background task batches and verified worker routing. Use for /omp-poteto-mode.
disable-model-invocation: true
---

# OMP Poteto mode

Use only in OMP. When invoked, read `skill://poteto-mode` and run its normal workflow and playbooks. Apply its OMP reference. These receipt instructions are also used when that reference loads this skill: in that case continue the current workflow, do not restart it.

Before dispatch, confirm `poteto-agent` and `poteto-scout` are available. If missing, follow the OMP branch of `skill://setup-pstack` for the two bundled agent definitions. Do not configure models or install a plugin. Use `bash` with `printf '%s\\n' "$PI_SESSION_FILE"` to get the current parent transcript path. If it is empty, or either native `task`, JS `eval`, or the bundled checker is unavailable, work in the parent and state the limitation before dispatch.

## Background batches

1. Follow the OMP adaptation for worker briefs and checkout separation. Capture the exact active `provider/model-id[@upstream]` at dispatch. Use one native `task` call with shared `context` and one `tasks[]` entry per independent worker. Give each entry a unique name and use the actual assigned agent IDs from OMP's response. Omit `model` and `effort` on each item. Keep workers on `high`, or the highest supported level if confirmed to be lower.
2. Continue only independent work. If nothing else is ready, yield and let OMP wake the turn with the background results. Do not poll or call `wait` for this batch: the checker uses OMP's persisted completion notices. Wait for every required result in the wave before aggregating. Keep writes out of the parent checkout until the corresponding receipt passes; use disjoint output locations or worktrees that do not auto-apply.
3. Once the results arrive, run this in OMP's JS `eval` using the absolute checker path from this skill's installed directory and the parent session path from step 1. No separate Node/Bun install is needed.

```js
const { pathToFileURL } = await import("node:url");
const { verifyReceipts } = await import(pathToFileURL(checkerPath).href);
print(await verifyReceipts({ sessionFile, model, thinkingLevel, ids }));
```

Set `checkerPath` to `scripts/verify-receipts.mjs` under this skill; `model` and `thinkingLevel` are the expected route and effort captured at dispatch, and `ids` is the array of actual IDs for this batch. Only `accepted: true` receipts may be used. A missing, failed, cancelled, fallback, or mismatched receipt is rejected; report the affected worker and redo its slice in the parent. Never use a worker's self-reported route as proof. Do not call a single-model panel cross-vendor.
