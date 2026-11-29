import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";

const verifiedReceipts = new WeakSet();

function git(cwd, args, input) {
  const result = spawnSync("git", args, { cwd, input, encoding: "utf8" });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`git ${args[0]} failed: ${result.stderr.trim() || result.signal || result.status}`);
  }
  return result.stdout.trim();
}

async function checkoutRoot(path) {
  const cwd = await realpath(path);
  const root = await realpath(git(cwd, ["rev-parse", "--show-toplevel"]));
  if (cwd !== root) throw new Error("use the checkout root, not a subdirectory");
  return root;
}

function assertCleanAt(cwd, base) {
  const head = git(cwd, ["rev-parse", "HEAD"]);
  if (head !== base) throw new Error(`baseline changed: expected ${base}, found ${head}; rehearse and test on the new baseline`);
  if (git(cwd, ["status", "--porcelain=v1", "--untracked-files=all"])) {
    throw new Error("checkout has staged, unstaged, or untracked changes; use a clean checkout");
  }
}

function sha256(patch) {
  return createHash("sha256").update(patch).digest("hex");
}

function applyAt(cwd, base, patch, stage = false) {
  const args = ["-c", "core.autocrlf=false", "-c", "core.eol=lf", "apply", "--whitespace=warn"];
  if (stage) args.push("--index");
  assertCleanAt(cwd, base);
  git(cwd, [...args, "--check", "-"], patch);
  assertCleanAt(cwd, base);
  git(cwd, [...args, "-"], patch);
}

function runChecks(cwd, base, checks) {
  const testedTree = git(cwd, ["write-tree"]);
  for (const [command, ...args] of checks) {
    const result = spawnSync(command, args, { cwd, encoding: "utf8", shell: false });
    if (result.error || result.status !== 0) {
      const output = `${result.stdout ?? ""}\n${result.stderr ?? ""}`.trim().slice(-2000);
      const failure = result.error?.message ?? result.signal ?? `exit ${result.status}`;
      throw new Error(`acceptance check failed (${[command, ...args].join(" ")}): ${failure}${output ? `\n${output}` : ""}`);
    }
    if (git(cwd, ["rev-parse", "HEAD"]) !== base ||
        git(cwd, ["write-tree"]) !== testedTree ||
        git(cwd, ["diff", "--no-ext-diff", "--name-only", "--ignore-submodules=none"]) ||
        git(cwd, ["ls-files", "--others", "--exclude-standard"])) {
      throw new Error("acceptance check changed the rehearsal checkout; test without changing the candidate");
    }
  }
}

export async function verifyPatch({ target, rehearsal, base, patchFile, checks }) {
  if (!Array.isArray(checks) || !checks.length ||
      !checks.every(argv => Array.isArray(argv) && argv.length && typeof argv[0] === "string" &&
        argv[0].trim() && argv.every(arg => typeof arg === "string"))) {
    throw new Error("provide at least one acceptance command as an argument array");
  }
  const destination = await checkoutRoot(target);
  const scratch = await checkoutRoot(rehearsal);
  if (destination === scratch) throw new Error("rehearsal must be a separate checkout");
  const patch = await readFile(patchFile);
  assertCleanAt(destination, base);
  applyAt(scratch, base, patch, true);
  runChecks(scratch, base, checks);
  const receipt = Object.freeze({ target: destination, base, sha256: sha256(patch) });
  verifiedReceipts.add(receipt);
  return receipt;
}

export async function applyVerifiedPatch({ patchFile, receipt }) {
  if (!verifiedReceipts.has(receipt)) throw new Error("a receipt from successful acceptance checks in this runtime is required");
  const target = await checkoutRoot(receipt.target);
  if (target !== receipt.target) throw new Error("target checkout moved; rehearse and test again");
  const patch = await readFile(patchFile);
  if (sha256(patch) !== receipt.sha256) throw new Error("patch changed; rehearse and test the exact new patch");
  applyAt(target, receipt.base, patch);
}
