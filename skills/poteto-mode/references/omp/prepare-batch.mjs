import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";

const names = ["poteto-agent", "poteto-scout"];
const normalize = text => text.replace(/\r\n/g, "\n").trimEnd();

async function definitions(dir, templates) {
  let files;
  try {
    files = await readdir(dir);
  } catch (error) {
    if (error.code === "ENOENT") return new Set();
    throw error;
  }
  const found = new Set();
  for (const file of files) {
    if (!file.endsWith(".md")) continue;
    const path = join(dir, file);
    const text = normalize(await readFile(path, "utf8"));
    const frontmatter = /^\uFEFF?---\n([\s\S]*?)\n---(?:\n|$)/.exec(text)?.[1];
    if (!frontmatter) continue;
    let name;
    try {
      name = Bun.YAML.parse(frontmatter)?.name;
    } catch (error) {
      throw new Error(`cannot verify agent definition ${path}: ${error.message}`);
    }
    if (!templates.has(name)) continue;
    if (found.has(name) || templates.get(name) !== text) {
      throw new Error(`conflicting or modified pstack agent definition: ${path}`);
    }
    found.add(name);
  }
  return found;
}

async function nearestProjectDefinitions(cwd, templates) {
  for (let dir = cwd; ; dir = dirname(dir)) {
    const agents = join(dir, ".omp", "agents");
    try {
      await readdir(agents);
      return definitions(agents, templates);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      if (dirname(dir) === dir) return new Set();
    }
  }
}

async function checkSettings(readConfig) {
  for (const [name, expected] of [["async/enabled", true], ["task/batch", true], ["task/steps", false], ["task/agentModelOverrides", null]]) {
    const result = await readConfig(`cfg://${name}`);
    const prefix = `${name.replaceAll("/", ".")}: `;
    const formatted = result.text?.split(/\r?\n/).find(line => line.startsWith(prefix));
    if (result.hasError || !formatted) throw new Error(`cannot verify effective setting ${name}`);
    const value = JSON.parse(formatted.slice(prefix.length));
    if (expected === null) {
      if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`invalid effective setting ${name}`);
      const override = names.find(agent => Object.hasOwn(value, agent));
      if (override) throw new Error(`explicit task.agentModelOverrides entry for ${override}`);
    } else if (value !== expected) {
      throw new Error(`requires ${name.replaceAll("/", ".")}=${expected}`);
    }
  }
}

export async function prepareBatch({ sessionFile, agentDir, cwd, templateDir, readConfig, install = true }) {
  if (![sessionFile, agentDir, cwd, templateDir].every(path => typeof path === "string" && isAbsolute(path)) || !sessionFile.endsWith(".jsonl")) {
    throw new Error("active persisted session and absolute OMP paths are required");
  }
  await checkSettings(readConfig);
  const templates = new Map();
  for (const name of names) templates.set(name, normalize(await readFile(join(templateDir, `omp-${name}.md`), "utf8")));
  const userDir = join(agentDir, "agents");
  const project = await nearestProjectDefinitions(cwd, templates);
  let user = await definitions(userDir, templates);
  const installed = [];
  for (const name of names) {
    if (project.has(name) || user.has(name)) continue;
    if (!install) throw new Error(`pstack agent definition is missing: ${name}`);
    await mkdir(userDir, { recursive: true });
    try {
      await writeFile(join(userDir, `${name}.md`), `${templates.get(name)}\n`, { flag: "wx" });
      installed.push(name);
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
  }
  if (install) user = await definitions(userDir, templates);
  const sources = {};
  for (const name of names) {
    if (project.has(name)) sources[name] = "project";
    else if (user.has(name)) sources[name] = "user";
    else throw new Error(`could not install pstack agent definition: ${name}`);
  }
  return { sessionFile, sources, installed, ...(install ? { key: `pstack-batch:${randomUUID()}` } : {}) };
}
