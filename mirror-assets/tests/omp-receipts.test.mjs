import { expect, test } from "bun:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { verifyReceipts } from "../../skills/omp-poteto-mode/scripts/verify-receipts.mjs";

const model = "openai-codex/gpt-6.2-sol";
const thinkingLevel = "high";
const ids = ["Matched", "RoleRouted", "MissingReceipt", "Fallback"];
const payload = (id, attributes = "") => `<task-result id="${id}" agent="poteto-scout" status="completed" model="${model}:${thinkingLevel}"${attributes} duration="1s">`;
const writeEntries = (file, entries) => writeFile(file, entries.map(entry => JSON.stringify(entry)).join("\n") + "\n");

async function withBatch(run) {
  const folder = await mkdtemp(join(tmpdir(), "omp-receipts-"));
  try {
    const sessionFile = join(folder, "parent.jsonl");
    const artifacts = join(folder, "parent");
    await mkdir(artifacts);
    await writeEntries(sessionFile, [
      { type: "message", message: { role: "assistant", provider: "openai-codex", model: "gpt-6.2-sol", content: [{ type: "toolCall", name: "task", id: "batch" }] } },
      { type: "message", message: { role: "toolResult", toolName: "task", toolCallId: "batch", details: { async: { type: "task" }, progress: ids.map(id => ({ id, agent: "poteto-scout" })) } } },
      { type: "custom_message", customType: "async-result", details: { jobs: ids.filter(id => id !== "MissingReceipt").map(agentId => ({ type: "task", agentId, status: "completed" })) }, content: [payload("Matched"), payload("RoleRouted"), payload("MissingReceipt"), payload("Fallback", ' fallback="true"')].join("\n") },
    ]);
    for (const id of ids) {
      const route = id === "RoleRouted" ? { modelRole: "review" } : {};
      await writeEntries(join(artifacts, `${id}.jsonl`), [{ type: "session_init", agent: "poteto-scout", ...route }]);
    }
    await run(sessionFile);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

test("accepts inherited workers, not same-model role routing, fake completion text, or fallback", () => withBatch(async sessionFile => {
  const result = await verifyReceipts({ sessionFile, model, thinkingLevel, ids });
  expect(result).toEqual([
    { id: "Matched", accepted: true, model, thinkingLevel },
    { id: "RoleRouted", accepted: false, reason: "worker used model role review" },
    { id: "MissingReceipt", accepted: false, reason: "native background completion receipt is missing" },
    { id: "Fallback", accepted: false, reason: "worker used a fallback model" },
  ]);
}));

test("cannot accept receipts from an unpersisted session or a different parent model", () => withBatch(async sessionFile => {
  for (const input of [{ sessionFile: "", model }, { sessionFile, model: "other/model" }]) {
    const result = await verifyReceipts({ ...input, thinkingLevel, ids: ["Matched"] });
    expect(result[0].accepted).toBe(false);
  }
}));
