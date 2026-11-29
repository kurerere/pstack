import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyVerifiedPatch, rehearsePatch } from "../../skills/poteto-mode/references/omp/integration.mjs";

const addition = value => [
  "diff --git a/candidate.txt b/candidate.txt",
  "new file mode 100644",
  "--- /dev/null",
  "+++ b/candidate.txt",
  "@@ -0,0 +1 @@",
  `+${value}`,
  "",
].join("\n");

function git(cwd, args, input) {
  return execFileSync("git", args, { cwd, input, encoding: "utf8" }).trim();
}

async function withRehearsal(run) {
  const root = await mkdtemp(join(tmpdir(), "omp-integration-"));
  try {
    const target = join(root, "target");
    const rehearsal = join(root, "rehearsal");
    const patchFile = join(root, "candidate.patch");
    await mkdir(target);
    git(target, ["init", "--quiet"]);
    git(target, ["config", "core.autocrlf", "true"]);
    const tree = git(target, ["mktree"], "");
    const commit = (...args) => git(target, ["-c", "user.name=Pstack Test", "-c", "user.email=pstack@example.invalid", "-c", "commit.gpgSign=false", "commit-tree", tree, ...args]);
    const base = commit("-m", "Base");
    git(target, ["update-ref", "HEAD", base]);
    git(target, ["worktree", "add", "--quiet", "--detach", rehearsal, base]);
    await writeFile(patchFile, addition("reviewed"));
    const receipt = await rehearsePatch({ target, rehearsal, base, patchFile });
    expect(await readFile(join(rehearsal, "candidate.txt"), "utf8")).toBe("reviewed\n");
    await expect(readFile(join(target, "candidate.txt"))).rejects.toMatchObject({ code: "ENOENT" });
    await run({ target, patchFile, receipt, advance: () => git(target, ["update-ref", "HEAD", commit("-p", base, "-m", "Target moved")]) });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test("integrates the exact rehearsed patch without staging it", () => withRehearsal(async ({ target, patchFile, receipt }) => {
  await applyVerifiedPatch({ patchFile, receipt });
  expect(await readFile(join(target, "candidate.txt"), "utf8")).toBe("reviewed\n");
  expect(git(target, ["status", "--porcelain"])).toBe("?? candidate.txt");
}));

test("refuses an otherwise applicable patch after HEAD advances", () => withRehearsal(async ({ target, patchFile, receipt, advance }) => {
  advance();
  git(target, ["apply", "--check", patchFile]);
  await expect(applyVerifiedPatch({ patchFile, receipt })).rejects.toThrow("baseline changed");
  await expect(readFile(join(target, "candidate.txt"))).rejects.toMatchObject({ code: "ENOENT" });
}));

test("refuses a different patch even when HEAD has not changed", () => withRehearsal(async ({ target, patchFile, receipt }) => {
  await writeFile(patchFile, addition("not reviewed"));
  git(target, ["apply", "--check", patchFile]);
  await expect(applyVerifiedPatch({ patchFile, receipt })).rejects.toThrow("patch changed");
  await expect(readFile(join(target, "candidate.txt"))).rejects.toMatchObject({ code: "ENOENT" });
}));

test("refuses a dirty target without changing the operator's files", () => withRehearsal(async ({ target, patchFile, receipt }) => {
  const local = join(target, "local.txt");
  await writeFile(local, "operator change\n");
  await expect(applyVerifiedPatch({ patchFile, receipt })).rejects.toThrow("checkout has staged, unstaged, or untracked changes");
  expect(await readFile(local, "utf8")).toBe("operator change\n");
  await expect(readFile(join(target, "candidate.txt"))).rejects.toMatchObject({ code: "ENOENT" });
}));
