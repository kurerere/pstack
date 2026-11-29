---
name: omp-poteto-mode
description: Run pstack in OMP with native background task batches and verified worker routing. Use for /omp-poteto-mode.
disable-model-invocation: true
---

# OMP Poteto mode

Use only in OMP. When invoked, read `skill://poteto-mode` and run its normal workflow and playbooks. Apply its OMP reference. These receipt instructions are also used when that reference loads this skill: in that case continue the current workflow, do not restart it.

## Prepare a batch

Use a **direct** `bash` call immediately before preparation to get all three native paths/IDs:

```bash
printf '%s\n' "$PI_SESSION_FILE" "$PI_TOOL_CALL_ID"
omp config path
```

If the session file is empty or the required tools or scripts are missing, work in the parent. In OMP's JS `eval`, use the absolute paths of the installed skill directories. `templateDir` is the installed `poteto-mode/references` directory; `agentDir` is the directory reported by `omp config path`.

```js
const { pathToFileURL } = await import("node:url");
const { prepareBatch } = await import(pathToFileURL(prepareScriptPath).href);
globalThis.pstackPrepared = await prepareBatch({
  sessionFile, agentDir, cwd: process.cwd(), templateDir,
  readConfig: path => tool.read({ path }),
});
print(pstackPrepared);
```

`prepareScriptPath` is `scripts/prepare-batch.mjs` under this skill. The script installs only missing agent definitions and checks the effective OMP settings, including session overrides. If it fails, explain the reason and work in the parent. Never rewrite existing agent definitions, change OMP settings, or install a plugin.

## Dispatch and verify

1. Capture the exact active `provider/model-id[@upstream]` and expected worker thinking level (`high`, or the confirmed lower supported ceiling). Use one native `task` call for the batch, with the returned `pstackPrepared.key` on its own line in `context` immediately after the `worker.md` instruction. Give each worker a unique name and keep the IDs returned by OMP. Omit `model`, `effort`, and `isolated`.
2. Writers work in separate Git worktrees created from a known base or in a separate writable artifact directory outside the parent checkout. A worker must not merge, cherry-pick, or apply into the parent checkout. Verify the receipt, then inspect and test the candidate before applying it. Continue only independent work while workers run; otherwise yield. Do not poll or call `wait` for this batch.
3. After the required results auto-deliver, repeat the **direct** `bash` call above to capture `sessionFile`, `anchor` (the current `PI_TOOL_CALL_ID`), and `agentDir` again. Verify in JS `eval`, using the same worktree and template directory. If settings or definitions changed, stop and redo affected work in the parent.

```js
const { pathToFileURL } = await import("node:url");
const { prepareBatch } = await import(pathToFileURL(prepareScriptPath).href);
const { verifyReceipts } = await import(pathToFileURL(checkerPath).href);
const current = await prepareBatch({
  sessionFile, agentDir, cwd: process.cwd(), templateDir,
  readConfig: path => tool.read({ path }), install: false,
});
print(await verifyReceipts({
  prepared: pstackPrepared, current, anchor, model, thinkingLevel, ids,
}));
```

`checkerPath` is `scripts/verify-receipts.mjs` under this skill. Pass the expected model and level captured at dispatch and the actual IDs from that batch. The checker resolves the exact `toolCallId` on the anchored branch and uses OMP's structured job and child-session records, not the displayed completion text. Only accept `accepted: true`; redo rejected slices in the parent. A same-model override made by an external spawn hook without a recorded role is not distinguishable in OMP's persisted records; use this workflow only with trusted runtime hooks. Do not call a single-model panel cross-vendor.
