import { createReadStream } from "node:fs";
import { realpath } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import { createInterface } from "node:readline";

const agentTypes = new Set(["poteto-agent", "poteto-scout"]);
const levels = new Set(["minimal", "low", "medium", "high"]);
const agentId = /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/;
const taskResult = /^<task-result id="([^"]+)" agent="([^"]+)" status="([^"]+)"(?: model="([^"]+)")?( fallback="true")? duration="[^"]+">$/gm;

async function* entries(file) {
  const lines = createInterface({ input: createReadStream(file), crlfDelay: Infinity });
  for await (const line of lines) {
    if (line.trim()) yield JSON.parse(line);
  }
}

function* textParts(content) {
  if (typeof content === "string") yield content;
  else if (Array.isArray(content)) {
    for (const part of content) if (part.type === "text") yield part.text;
  }
}

async function readBatch(sessionFile, ids) {
  const requests = new Map();
  const dispatches = new Map();
  const receipts = new Map();
  for await (const entry of entries(sessionFile)) {
    const message = entry.type === "message" ? entry.message : entry;
    if (message.role === "assistant") {
      for (const part of message.content) {
        if (part.type === "toolCall" && part.name === "task") {
          requests.set(part.id, `${message.provider}/${message.model}`);
        }
      }
    } else if (message.role === "toolResult" && message.toolName === "task" && !message.isError && message.details?.async?.type === "task") {
      const parentModel = requests.get(message.toolCallId);
      if (!parentModel) continue;
      for (const row of message.details.progress ?? []) {
        if (!ids.has(row.id) || !agentTypes.has(row.agent)) continue;
        dispatches.set(row.id, { agent: row.agent, parentModel, call: message.toolCallId });
        receipts.delete(row.id);
      }
    } else if (message.customType === "async-result") {
      const completed = new Set((message.details?.jobs ?? [])
        .filter(job => job.type === "task" && job.status === "completed" && dispatches.has(job.agentId))
        .map(job => job.agentId));
      if (completed.size === 0) continue;
      for (const text of textParts(message.content)) {
        for (const [, id, agent, status, selector, fallback] of text.matchAll(taskResult)) {
          if (completed.has(id) && status === "completed" && agent === dispatches.get(id).agent) {
            receipts.set(id, { selector, fallback: Boolean(fallback) });
          }
        }
      }
    }
  }
  return { dispatches, receipts };
}

async function checkChild(directory, id, agent) {
  const file = await realpath(join(directory, `${id}.jsonl`));
  if (dirname(file) !== directory) return "worker transcript is outside the active session";
  let initialized = false;
  for await (const entry of entries(file)) {
    if (entry.type === "session_init" && entry.agent === agent) {
      initialized = true;
      if (Object.hasOwn(entry, "modelRole")) return `worker used model role ${entry.modelRole}`;
      if (entry.perCallModel === true) return "worker used an explicit per-call model";
    }
    if (entry.type === "model_change" && entry.resolvedModelIsFallback === true) return "worker used a fallback model";
  }
  return initialized ? undefined : "worker initialization record is missing";
}

export async function verifyReceipts({ sessionFile, model, thinkingLevel, ids }) {
  if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length || !ids.every(id => typeof id === "string" && agentId.test(id))) {
    throw new Error("Supply unique OMP worker IDs from one task batch.");
  }
  if (typeof model !== "string" || !/^[^/\s]+\/[^\s]+$/.test(model) || !levels.has(thinkingLevel)) {
    throw new Error("Supply the parent's model selector and the expected worker thinking level.");
  }
  const rejected = reason => ids.map(id => ({ id, accepted: false, reason }));
  if (typeof sessionFile !== "string" || !isAbsolute(sessionFile) || !sessionFile.endsWith(".jsonl")) {
    return rejected("a persisted OMP parent session is required");
  }

  let batch;
  let directory;
  try {
    const parent = await realpath(sessionFile);
    batch = await readBatch(parent, new Set(ids));
    directory = await realpath(parent.slice(0, -".jsonl".length));
  } catch {
    return rejected("active session transcript or worker records are missing or unreadable");
  }
  const { dispatches, receipts } = batch;
  if (new Set(dispatches.values().map(dispatch => dispatch.call)).size > 1) return rejected("workers are not from one task batch");
  const expected = `${model}:${thinkingLevel}`;
  return Promise.all(ids.map(async id => {
    const reject = reason => ({ id, accepted: false, reason });
    const dispatch = dispatches.get(id);
    if (!dispatch) return reject("native task dispatch is missing");
    if (model !== dispatch.parentModel && !model.startsWith(`${dispatch.parentModel}@`)) return reject("expected model differs from the parent at dispatch");
    const receipt = receipts.get(id);
    if (!receipt) return reject("native background completion receipt is missing");
    if (receipt.fallback) return reject("worker used a fallback model");
    if (receipt.selector !== expected) return reject(`worker route was ${receipt.selector ?? "not recorded"}; expected ${expected}`);
    try {
      const reason = await checkChild(directory, id, dispatch.agent);
      if (reason) return reject(reason);
    } catch {
      return reject("worker transcript is missing or unreadable");
    }
    return { id, accepted: true, model, thinkingLevel };
  }));
}
