import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";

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

function applyAt(cwd, base, patch) {
  const args = ["-c", "core.autocrlf=false", "-c", "core.eol=lf", "apply", "--whitespace=warn"];
  assertCleanAt(cwd, base);
  git(cwd, [...args, "--check", "-"], patch);
  assertCleanAt(cwd, base);
  git(cwd, [...args, "-"], patch);
}

export async function rehearsePatch({ target, rehearsal, base, patchFile }) {
  const destination = await checkoutRoot(target);
  const scratch = await checkoutRoot(rehearsal);
  if (destination === scratch) throw new Error("rehearsal must be a separate checkout");
  const patch = await readFile(patchFile);
  assertCleanAt(destination, base);
  applyAt(scratch, base, patch);
  return { target: destination, base, sha256: sha256(patch) };
}

export async function applyVerifiedPatch({ patchFile, receipt }) {
  const target = await checkoutRoot(receipt.target);
  if (target !== receipt.target) throw new Error("target checkout moved; rehearse and test again");
  const patch = await readFile(patchFile);
  if (sha256(patch) !== receipt.sha256) throw new Error("patch changed; rehearse and test the exact new patch");
  applyAt(target, receipt.base, patch);
}
