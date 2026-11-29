import { expect, test } from "bun:test";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { prepareBatch } from "../../skills/poteto-mode/references/omp/prepare-batch.mjs";
import { verifyReceipts } from "../../skills/poteto-mode/references/omp/verify-receipts.mjs";

const model = "openai-codex/gpt-6.2-sol";
const thinkingLevel = "high";
const worker = "poteto-scout";
const templateDir = fileURLToPath(new URL("../../skills/poteto-mode/references/", import.meta.url));
const ids = ["Inherited", "RoleRouted", "Failed", "Fallback", "Missing"];
const writeEntries = (file, entries) => writeFile(file, entries.map(entry => JSON.stringify(entry)).join("\n") + "\n");
const record = (id, parentId, fields) => ({ id, parentId, ...fields });
const message = (id, parentId, fields) => record(id, parentId, { type: "message", message: fields });
const assistant = content => ({ role: "assistant", provider: "openai-codex", model: "gpt-6.2-sol", content });

async function temporary(run) {
  const folder = await mkdtemp(join(tmpdir(), "omp-receipts-"));
  try {
    await run(folder);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

async function withBatch(run, isolated = false) {
  await temporary(async folder => {
    const sessionFile = join(folder, "parent.jsonl");
    const artifacts = join(folder, "parent");
    await mkdir(artifacts);
    await writeEntries(sessionFile, [
      message("launch", null, assistant([{ type: "toolCall", name: "task", id: "call-batch", arguments: { context: "brief\nvalid-key", tasks: ids.map(name => ({ name, agent: worker, isolated })) } }])),
      message("ack", "launch", { role: "toolResult", toolName: "task", toolCallId: "call-batch", details: { async: { type: "task" }, progress: ids.map((id, index) => ({ id, index, agent: worker, agentSource: "user" })) } }),
      record("delivered", "ack", { type: "custom_message", customType: "async-result", details: { jobs: ids.slice(0, -1).map(agentId => ({ type: "task", agentId, status: agentId === "Failed" ? "failed" : "completed" })) }, content: "All display formatting changed." }),
      message("here", "delivered", { role: "toolResult", toolName: "bash", toolCallId: "anchor-here" }),
      message("elsewhere", null, { role: "toolResult", toolName: "bash", toolCallId: "anchor-elsewhere" }),
    ]);
    for (const id of ids) {
      await writeEntries(join(artifacts, `${id}.jsonl`), [
        { type: "model_change", model, ...(id === "Fallback" ? { resolvedModelIsFallback: true } : {}) },
        { type: "thinking_level_change", thinkingLevel },
        { type: "session_init", agent: worker, ...(id === "RoleRouted" ? { modelRole: "review" } : {}) },
        { type: "message", message: assistant([{ type: "text", text: "report" }]) },
      ]);
    }
    const current = { sessionFile, sources: { [worker]: "user" } };
    await run({ model, thinkingLevel, prepared: { ...current, key: "valid-key" }, current, ids, anchor: "anchor-here" });
  });
}

test("uses structured job status and recorded route, not completion prose", () => withBatch(async options => {
  const result = await verifyReceipts(options);
  expect(result.map(({ id, accepted, reason, toolCallId }) => [id, accepted, reason, toolCallId])).toEqual([
    ["Inherited", true, undefined, "call-batch"],
    ["RoleRouted", false, "worker used model role review", "call-batch"],
    ["Failed", false, "worker finished with status failed", "call-batch"],
    ["Fallback", false, "worker used a fallback model", "call-batch"],
    ["Missing", false, "native background completion receipt is missing", "call-batch"],
  ]);
}));

test("does not borrow results from another branch or batch", () => withBatch(async options => {
  for (const patch of [{ anchor: "anchor-elsewhere" }, { prepared: { ...options.prepared, key: "different-key" } }]) {
    const result = await verifyReceipts({ ...options, ...patch, ids: ["Inherited"] });
    expect(result[0].reason).toContain("matching task dispatch on the active branch");
  }
}));

test("rejects native isolation that may apply writes before verification", () => withBatch(async options => {
  const result = await verifyReceipts({ ...options, ids: ["Inherited"] });
  expect(result[0].reason).toContain("auto-apply-capable isolation");
}, true));

const defaults = { "async/enabled": true, "task/batch": true, "task/steps": false, "task/agentModelOverrides": {} };
const readSettings = values => async path => {
  const key = path.slice("cfg://".length);
  return { text: `${key.replaceAll("/", ".")}: ${JSON.stringify(values[key])}\nsource: session` };
};

test("bootstraps only missing agent definitions and rejects a fixed model or conflicting definition", () => temporary(async cwd => {
  const agentDir = join(cwd, "profile");
  const options = { cwd, agentDir, sessionFile: join(cwd, "session.jsonl"), templateDir, readConfig: readSettings(defaults) };
  const first = await prepareBatch(options);
  expect(first.installed).toEqual(["poteto-agent", "poteto-scout"]);
  expect((await prepareBatch(options)).installed).toEqual([]);
  const definition = join(agentDir, "agents", `${worker}.md`);
  const original = await readFile(definition, "utf8");
  await expect(prepareBatch({ ...options, readConfig: readSettings({ ...defaults, "task/agentModelOverrides": { [worker]: model } }) })).rejects.toThrow("explicit task.agentModelOverrides entry");
  const altered = original.replace("thinkingLevel: high", `thinkingLevel: high\nmodel: ${model}`);
  const project = join(cwd, ".omp", "agents", "different-filename.md");
  await mkdir(dirname(project), { recursive: true });
  await writeFile(project, altered);
  await expect(prepareBatch(options)).rejects.toThrow("conflicting or modified pstack agent definition");
  expect(await readFile(project, "utf8")).toBe(altered);
  expect(await readFile(definition, "utf8")).toBe(original);
  await copyFile(definition, project);
  expect((await prepareBatch(options)).sources[worker]).toBe("project");
}));
