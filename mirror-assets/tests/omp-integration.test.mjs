import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyVerifiedPatch, verifyPatch } from "../../skills/poteto-mode/references/omp/integration.mjs";

const addition = value => [
  "diff --git a/candidate.txt b/candidate.txt",
  "new file mode 100644",
  "--- /dev/null",
  "+++ b/candidate.txt",
  "@@ -0,0 +1 @@",
  `+${value}`,
  "",
].join("\n");

const check = code => [process.execPath, "-e", code];
const assertCandidate = check('import assert from "node:assert/strict"; import { readFileSync } from "node:fs"; assert.equal(readFileSync("candidate.txt", "utf8"), "reviewed\\n");');

function git(cwd, args, input) {
  return execFileSync("git", args, { cwd, input, encoding: "utf8" }).trim();
}

async function withCandidate(run) {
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
    await run({ target, rehearsal, base, patchFile, advance: () => git(target, ["update-ref", "HEAD", commit("-p", base, "-m", "Target moved")]) });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

const withVerified = run => withCandidate(async options => {
  const receipt = await verifyPatch({ ...options, checks: [assertCandidate] });
  await expect(readFile(join(options.target, "candidate.txt"))).rejects.toMatchObject({ code: "ENOENT" });
  await run({ ...options, receipt });
});

test("integrates the exact patch after its acceptance check passes, without staging it", () => withVerified(async ({ target, patchFile, receipt }) => {
  await applyVerifiedPatch({ patchFile, receipt });
  expect(await readFile(join(target, "candidate.txt"), "utf8")).toBe("reviewed\n");
  expect(git(target, ["status", "--porcelain"])).toBe("?? candidate.txt");
}));

test("refuses an otherwise applicable patch after HEAD advances", () => withVerified(async ({ target, patchFile, receipt, advance }) => {
  advance();
  git(target, ["apply", "--check", patchFile]);
  await expect(applyVerifiedPatch({ patchFile, receipt })).rejects.toThrow("baseline changed");
  await expect(readFile(join(target, "candidate.txt"))).rejects.toMatchObject({ code: "ENOENT" });
}));

test("refuses a different patch even when HEAD has not changed", () => withVerified(async ({ target, patchFile, receipt }) => {
  await writeFile(patchFile, addition("not reviewed"));
  git(target, ["apply", "--check", patchFile]);
  await expect(applyVerifiedPatch({ patchFile, receipt })).rejects.toThrow("patch changed");
  await expect(readFile(join(target, "candidate.txt"))).rejects.toMatchObject({ code: "ENOENT" });
}));

test("refuses a dirty target without changing the operator's files", () => withVerified(async ({ target, patchFile, receipt }) => {
  const local = join(target, "local.txt");
  await writeFile(local, "operator change\n");
  await expect(applyVerifiedPatch({ patchFile, receipt })).rejects.toThrow("checkout has staged, unstaged, or untracked changes");
  expect(await readFile(local, "utf8")).toBe("operator change\n");
  await expect(readFile(join(target, "candidate.txt"))).rejects.toMatchObject({ code: "ENOENT" });
}));

test("does not issue a receipt without checks or accept a reconstructed receipt", () => withCandidate(async options => {
  await expect(verifyPatch({ ...options, checks: [] })).rejects.toThrow("provide at least one acceptance command");
  await expect(readFile(join(options.rehearsal, "candidate.txt"))).rejects.toMatchObject({ code: "ENOENT" });
  const receipt = await verifyPatch({ ...options, checks: [assertCandidate] });
  await expect(applyVerifiedPatch({ patchFile: options.patchFile, receipt: { ...receipt } })).rejects.toThrow("successful acceptance checks");
  await expect(readFile(join(options.target, "candidate.txt"))).rejects.toMatchObject({ code: "ENOENT" });
}));

test("does not issue a receipt if any acceptance check fails", () => withCandidate(async options => {
  const failure = check('console.error("consumer check failed"); process.exit(7);');
  await expect(verifyPatch({ ...options, checks: [assertCandidate, failure] })).rejects.toThrow("consumer check failed");
  await expect(readFile(join(options.target, "candidate.txt"))).rejects.toMatchObject({ code: "ENOENT" });
}));

test("does not issue a receipt for a check that passes after rewriting the candidate", () => withCandidate(async options => {
  const rewrite = check('import { writeFileSync } from "node:fs"; writeFileSync("candidate.txt", "different\\n");');
  await expect(verifyPatch({ ...options, checks: [assertCandidate, rewrite] })).rejects.toThrow("changed the rehearsal checkout");
  expect(await readFile(join(options.rehearsal, "candidate.txt"), "utf8")).toBe("different\n");
  await expect(readFile(join(options.target, "candidate.txt"))).rejects.toMatchObject({ code: "ENOENT" });
}));
