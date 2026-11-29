import { createReadStream } from "node:fs";
import { realpath } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import { createInterface } from "node:readline";

const agentTypes = new Set(["poteto-agent", "poteto-scout"]);
const levels = new Set(["minimal", "low", "medium", "high"]);
const agentId = /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/;

async function* entries(file) {
  const stream = createReadStream(file);
  const lines = createInterface({ input: stream, crlfDelay: Infinity });
  try {
    for await (const line of lines) if (line.trim()) yield JSON.parse(line);
  } finally {
    stream.destroy();
  }
}

function message(entry) {
  return entry.type === "message" ? entry.message : undefined;
}

function calls(entry) {
  const msg = message(entry);
  return msg?.role === "assistant" ? msg.content.filter(part => part.type === "toolCall") : [];
}

async function branchAt(file, anchor) {
  const byId = new Map();
  let leaf;
  for await (const entry of entries(file)) {
    if (entry.id === undefined) continue;
    byId.set(entry.id, entry);
    const msg = message(entry);
    if (msg?.role === "toolResult" && msg.toolName === "bash" && msg.toolCallId === anchor && !msg.isError) {
      leaf = entry;
      break;
    }
  }
  if (!leaf) throw new Error("active branch anchor is missing");
  const path = [];
  while (leaf) {
    path.push(leaf);
    byId.delete(leaf.id);
    if (leaf.parentId == null) break;
    leaf = byId.get(leaf.parentId);
    if (!leaf) throw new Error("active branch ancestry is incomplete");
  }
  return path.reverse();
}

function readBatch(branch, key) {
  const launches = branch.flatMap(entry => calls(entry)
    .filter(call => call.name === "task" && call.arguments?.context?.split(/\r?\n/).includes(key))
    .map(call => ({ call, parent: message(entry), entry })));
  if (launches.length !== 1) throw new Error("expected one matching task dispatch on the active branch");
  const { call, parent, entry } = launches[0];
  const launchIndex = branch.indexOf(entry);
  const parentRoute = branch.slice(0, launchIndex).findLast(record =>
    record.type === "model_change" && (record.role == null || record.role === "default" || record.role === "fallback"))?.model;
  const tasks = call.arguments.tasks;
  if (!Array.isArray(tasks) || tasks.some(item => !agentTypes.has(item.agent) || item.model != null || item.effort != null || item.isolated)) {
    throw new Error("batch requests an explicit route or native auto-apply-capable isolation");
  }
  const progress = new Map();
  const jobs = new Map();
  let acknowledged = false;
  for (const record of branch.slice(launchIndex + 1)) {
    const msg = message(record);
    if (msg?.role === "toolResult" && msg.toolName === "task" && !msg.isError && msg.details?.async?.type === "task") {
      if (msg.toolCallId !== call.id) {
        if ((msg.details.progress ?? []).some(row => progress.has(row.id))) {
          throw new Error("worker ID was reused by a later task dispatch");
        }
        continue;
      }
      if (acknowledged) throw new Error("task dispatch has multiple acknowledgments");
      acknowledged = true;
      for (const row of msg.details.progress ?? []) {
        if (agentTypes.has(row.agent) && tasks[row.index]?.agent === row.agent) progress.set(row.id, row);
      }
    } else if (acknowledged && ((record.type === "custom_message" && record.customType === "async-result") || (msg?.role === "custom" && msg.customType === "async-result"))) {
      for (const job of (msg ?? record).details?.jobs ?? []) {
        if (job.type === "task" && progress.has(job.agentId)) {
          if (jobs.has(job.agentId)) throw new Error("worker has multiple completion notices");
          jobs.set(job.agentId, job.status);
        }
      }
    }
  }
  if (!acknowledged) throw new Error("native background task acknowledgment is missing or unsupported");
  return { toolCallId: call.id, parentModel: `${parent.provider}/${parent.model}`, parentRoute, progress, jobs };
}

async function checkChild(directory, row, model, thinkingLevel) {
  const path = join(directory, `${row.id}.jsonl`);
  const file = await realpath(path);
  if (file !== path) return "worker transcript does not match its session artifact";
  let initialized = false;
  let observedModel;
  let observedEffort;
  let responses = 0;
  const baseModel = model.split("@", 1)[0];
  for await (const entry of entries(file)) {
    if (entry.type === "session_init") {
      if (entry.agent !== row.agent) return "worker initialization does not match the dispatched agent";
      initialized = true;
      if (Object.hasOwn(entry, "modelRole")) return `worker used model role ${entry.modelRole}`;
      if (entry.perCallModel === true) return "worker used an explicit per-call model";
    } else if (entry.type === "model_change") {
      if (entry.resolvedModelIsFallback === true) return "worker used a fallback model";
      if (entry.model !== model) return "worker model changed or did not match the parent at dispatch";
      if (entry.role == null || entry.role === "default") observedModel = entry.model;
    } else if (entry.type === "thinking_level_change") {
      if (entry.thinkingLevel !== thinkingLevel) return "worker thinking level changed or did not match the expected level";
      observedEffort = entry.thinkingLevel;
    } else {
      const msg = message(entry);
      if (msg?.role === "assistant") {
        if (`${msg.provider}/${msg.model}` !== baseModel) return "worker used a different model in an assistant request";
        responses++;
      }
    }
  }
  if (!initialized || !observedModel || !observedEffort || !responses) return "worker route records are missing or unsupported";
}

export async function verifyReceipts({ prepared, current, anchor, model, thinkingLevel, ids }) {
  if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length || !ids.every(id => typeof id === "string" && agentId.test(id))) {
    throw new Error("Supply unique OMP worker IDs from one task batch.");
  }
  if (typeof model !== "string" || !/^[^/\s]+\/[^\s]+$/.test(model) || !levels.has(thinkingLevel)) {
    throw new Error("Supply the parent's model selector and the expected worker thinking level.");
  }
  const rejected = reason => ids.map(id => ({ id, accepted: false, reason }));
  if (!prepared?.sessionFile || !isAbsolute(prepared.sessionFile) || !prepared.sessionFile.endsWith(".jsonl") ||
      prepared.sessionFile !== current?.sessionFile || typeof prepared.key !== "string" || !anchor) {
    return rejected("the active persisted OMP session and verification anchor are required");
  }

  let batch;
  let directory;
  try {
    const parent = await realpath(prepared.sessionFile);
    batch = readBatch(await branchAt(parent, anchor), prepared.key);
    directory = await realpath(parent.slice(0, -".jsonl".length));
  } catch (error) {
    return rejected(`cannot read batch receipt: ${error.message}`);
  }
  if (model.split("@", 1)[0] !== batch.parentModel || (model.includes("@") && model !== batch.parentRoute)) {
    return rejected("expected model differs from the parent at dispatch");
  }
  return Promise.all(ids.map(async id => {
    const { toolCallId } = batch;
    const reject = reason => ({ id, toolCallId, accepted: false, reason });
    const row = batch.progress.get(id);
    if (!row) return reject("worker does not belong to this task call");
    if (row.modelRole != null) return reject(`worker used model role ${row.modelRole}`);
    const status = batch.jobs.get(id);
    if (status !== "completed") return reject(status ? `worker finished with status ${status}` : "native background completion receipt is missing");
    if (row.agentSource !== prepared.sources[row.agent] || row.agentSource !== current.sources[row.agent]) {
      return reject("the dispatched agent definition could not be verified");
    }
    try {
      const reason = await checkChild(directory, row, model, thinkingLevel);
      if (reason) return reject(reason);
    } catch {
      return reject("worker transcript is missing or unreadable");
    }
    return { id, toolCallId, accepted: true, model, thinkingLevel };
  }));
}
