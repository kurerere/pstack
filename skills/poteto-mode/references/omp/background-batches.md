# OMP background batches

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

`prepareScriptPath` is `omp/prepare-batch.mjs` relative to the installed `poteto-mode/references` directory. The script installs only missing agent definitions and checks the effective OMP settings, including session overrides. If it fails, explain the reason and work in the parent. Never rewrite existing agent definitions, change OMP settings, or install a plugin.

## Dispatch and verify

1. Capture the exact active `provider/model-id[@upstream]` and expected worker thinking level (`high`, or the confirmed lower supported ceiling). Use one native `task` call for the batch, with the returned `pstackPrepared.key` on its own line in `context` immediately after the `worker.md` instruction. Give each worker a unique name and keep the IDs returned by OMP. Omit `model`, `effort`, and `isolated`.
2. For Git changes, record the target checkout's full `git rev-parse HEAD` before dispatch. Give each writer a separate Git worktree at that SHA. For non-Git outputs, use a writable artifact directory outside the parent checkout. Workers must not merge, cherry-pick, or apply into the parent checkout. Continue only independent work while workers run; otherwise yield. Do not poll or call `wait` for this batch.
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

`checkerPath` is `omp/verify-receipts.mjs` relative to the same directory. Pass the expected model and level captured at dispatch and the actual IDs from that batch. The checker resolves the exact `toolCallId` on the anchored branch and uses OMP's structured job and child-session records, not the displayed completion text. Only accept `accepted: true`; redo rejected slices in the parent. A same-model override made by an external spawn hook without a recorded role is not distinguishable in OMP's persisted records; use this workflow only with trusted runtime hooks. Do not call a single-model panel cross-vendor.

## Integrate Git changes

Use only candidates whose worker receipts passed. Collect the exact changes to integrate, including new files, into one Git patch outside the target and rehearsal checkouts. Inspect the patch; do not regenerate it from the workers after verification. Create a clean, detached rehearsal worktree at the recorded base. The target must also be clean; never stash or discard the operator's changes to pass this gate.

In OMP's JS `eval`, set `integrationScriptPath` to the installed `poteto-mode/references/omp/integration.mjs`. Pass absolute paths for the target checkout root, rehearsal checkout root and patch file. Set `checks` to one or more actual acceptance commands as argument arrays, chosen by the parent (for example `[[ "bun", "test", "tests/affected.test.ts" ]]`). Commands run in the rehearsal worktree without an implicit shell. They must not change tracked files, the rehearsal index, or add non-ignored files.

```js
const { pathToFileURL } = await import("node:url");
const { verifyPatch, applyVerifiedPatch } = await import(pathToFileURL(integrationScriptPath).href);
globalThis.pstackIntegration = await verifyPatch({ target, rehearsal, base, patchFile, checks });
print(pstackIntegration);
```

The script stages the patch only in the disposable rehearsal worktree and issues a receipt only if all checks exit successfully and leave the candidate unchanged. If a check fails, fix the candidate or the check, then start again in a clean rehearsal. Apply in a separate call using the receipt object and the same imported function in the same JS `eval` runtime; copying the printed JSON does not carry the approval.

```js
await applyVerifiedPatch({ patchFile, receipt: pstackIntegration });
```

This checks the target's `HEAD`, cleanliness and exact patch SHA-256 before writing. Do not bypass it with raw `git apply` or `cherry-pick`. If HEAD or the patch changed, rebuild the candidate on the current base and rerun rehearsal and acceptance; do not refresh the receipt alone. Verify the integrated behavior in the target afterward. Git commands outside this procedure should not write to the target during integration.
