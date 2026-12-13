import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
const created: string[] = [];
const IDENTITY = ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false"];

/** Environment without the developer's git configuration or any repository variables of a running hook. */
function isolatedEnv(): NodeJS.ProcessEnv {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
  return { ...env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
}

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
  git(dir, "add", "package.json");
  return dir;
}

function git(cwd: string, ...args: string[]): void {
  execFileSync("git", [...IDENTITY, ...args], { cwd, stdio: "ignore", env: isolatedEnv() });
}

function commit(cwd: string): { status: number | null; stderr: string } {
  writeFileSync(join(cwd, "note.txt"), String(Math.random()));
  git(cwd, "add", "note.txt");
  const result = spawnSync("git", [...IDENTITY, "commit", "-q", "-m", "x"], { cwd, encoding: "utf8", env: isolatedEnv() });
  return { status: result.status, stderr: result.stderr };
}

/** A scratch clone whose `privacy:check` fails when `secret.txt` in the exported tree contains the word "leak". */
function contentCheckRepo(): string {
  const dir = scratchRepo(0);
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ private: true, scripts: { "privacy:check": `node -e "process.exit(require('fs').readFileSync('secret.txt','utf8').includes('leak') ? 1 : 0)"` } }),
  );
  writeFileSync(join(dir, "secret.txt"), "clean\n");
  git(dir, "add", "package.json", "secret.txt");
  git(dir, "commit", "-q", "-m", "base");
  installScript(dir);
  return dir;
}

function installScript(cwd: string, ...args: string[]) {
  return spawnSync("sh", ["scripts/hooks/install.sh", ...args], { cwd, encoding: "utf8", env: isolatedEnv() });
}

afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("optional pre-commit hook", () => {
  it("changes nothing for a clone that did not install it", () => {
    const dir = scratchRepo(1);
    expect(existsSync(join(dir, ".git/hooks/pre-commit"))).toBe(false);
    expect(commit(dir).status).toBe(0);
  });

  it("blocks a commit when the privacy guard reports a finding", () => {
    const dir = scratchRepo(1);
    expect(installScript(dir).status).toBe(0);
    const result = commit(dir);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("the privacy guard found");
  });

  it("lets a commit through when the privacy guard passes", () => {
    const dir = scratchRepo(0);
    installScript(dir);
    expect(commit(dir).status).toBe(0);
  });

  it("blocks a finding that exists only in the staged version", () => {
    const dir = contentCheckRepo();
    writeFileSync(join(dir, "secret.txt"), "leak\n");
    git(dir, "add", "secret.txt");
    writeFileSync(join(dir, "secret.txt"), "clean\n");
    expect(commit(dir).status).not.toBe(0);
  });

  it("ignores a finding that exists only in an unstaged edit", () => {
    const dir = contentCheckRepo();
    writeFileSync(join(dir, "secret.txt"), "leak\n");
    expect(commit(dir).status).toBe(0);
  });

  it("is removed again by the remove option", () => {
    const dir = scratchRepo(1);
    installScript(dir);
    expect(installScript(dir, "--remove").status).toBe(0);
    expect(existsSync(join(dir, ".git/hooks/pre-commit"))).toBe(false);
    expect(commit(dir).status).toBe(0);
  });

  it("lets commits through on a checkout that does not have the hook script", () => {
    const dir = scratchRepo(1);
    installScript(dir);
    rmSync(join(dir, "scripts/hooks/pre-commit"));
    expect(commit(dir).status).toBe(0);
  });

  it("refuses to install into a shared hooks directory", () => {
    const dir = scratchRepo(0);
    git(dir, "config", "core.hooksPath", join(dir, "shared-hooks"));
    expect(installScript(dir).status).not.toBe(0);
    expect(existsSync(join(dir, "shared-hooks"))).toBe(false);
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
