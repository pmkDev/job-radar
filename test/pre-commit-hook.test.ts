import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
const created: string[] = [];

/** A scratch clone with the hook scripts and a stand-in `privacy:check` script that exits with `checkExit`. */
function scratchRepo(checkExit: number): string {
  const dir = mkdtempSync(join(tmpdir(), "hook-test-"));
  created.push(dir);
  cpSync(join(root, "scripts/hooks"), join(dir, "scripts/hooks"), { recursive: true });
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ private: true, scripts: { "privacy:check": `node -e "console.log('guard finding'); process.exit(${checkExit})"` } }),
  );
  git(dir, "init", "-q");
  return dir;
}

function git(cwd: string, ...args: string[]): void {
  execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd, stdio: "ignore" });
}

function commit(cwd: string): number | null {
  writeFileSync(join(cwd, "note.txt"), String(Math.random()));
  git(cwd, "add", "note.txt");
  return spawnSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "commit", "-q", "-m", "x"], { cwd }).status;
}

function installScript(cwd: string, ...args: string[]) {
  return spawnSync("sh", ["scripts/hooks/install.sh", ...args], { cwd, encoding: "utf8" });
}

afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("optional pre-commit hook", () => {
  it("changes nothing for a clone that did not install it", () => {
    const dir = scratchRepo(1);
    expect(existsSync(join(dir, ".git/hooks/pre-commit"))).toBe(false);
    expect(commit(dir)).toBe(0);
  });

  it("blocks a commit when the privacy guard reports a finding", () => {
    const dir = scratchRepo(1);
    expect(installScript(dir).status).toBe(0);
    expect(commit(dir)).not.toBe(0);
  });

  it("lets a commit through when the privacy guard passes", () => {
    const dir = scratchRepo(0);
    installScript(dir);
    expect(commit(dir)).toBe(0);
  });

  it("is removed again by the remove option", () => {
    const dir = scratchRepo(1);
    installScript(dir);
    expect(installScript(dir, "--remove").status).toBe(0);
    expect(existsSync(join(dir, ".git/hooks/pre-commit"))).toBe(false);
    expect(commit(dir)).toBe(0);
  });

  it("never overwrites or removes a hook it did not install", () => {
    const dir = scratchRepo(0);
    mkdirSync(join(dir, ".git/hooks"), { recursive: true });
    const own = join(dir, ".git/hooks/pre-commit");
    writeFileSync(own, "#!/bin/sh\necho mine\n");
    expect(installScript(dir).status).not.toBe(0);
    expect(installScript(dir, "--remove").status).not.toBe(0);
    expect(readFileSync(own, "utf8")).toBe("#!/bin/sh\necho mine\n");
  });
});
