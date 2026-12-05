import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { checkArchitecture, formatViolations, workspaceNames } from "./support/architecture-rules.js";

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));

const temporaryRoots: string[] = [];

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** Writes a small monorepo into a temporary folder: the broken (or clean) examples are never committed. */
function monorepo(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "job-radar-architecture-"));
  temporaryRoots.push(root);
  const layout: Record<string, string> = {
    "package.json": JSON.stringify({ workspaces: ["packages/core", "packages/sources", "apps/cli", "apps/web"] }),
    "packages/core/package.json": JSON.stringify({
      name: "@job-radar/core",
      exports: { ".": "./src/index.ts", "./node": "./src/node.ts" },
    }),
    "packages/core/src/index.ts": 'export const core = 1;\n',
    "packages/core/src/node.ts": "export {};\n",
    "packages/sources/package.json": JSON.stringify({
      name: "@job-radar/sources",
      exports: { ".": "./src/index.ts", "./alpha": "./src/alpha/index.ts", "./beta": "./src/beta/index.ts" },
    }),
    "packages/sources/src/index.ts": 'export * from "./alpha/index.js";\nexport * from "./beta/index.js";\n',
    "packages/sources/src/alpha/index.ts": 'import { core } from "@job-radar/core";\nexport const alpha = core;\n',
    "packages/sources/src/beta/index.ts": 'import { core } from "@job-radar/core";\nexport const beta = core;\n',
    "apps/cli/package.json": JSON.stringify({ name: "@job-radar/cli" }),
    "apps/cli/src/cli.ts": 'import { alpha } from "@job-radar/sources/alpha";\nexport const cli = alpha;\n',
    ...files,
  };
  for (const [path, content] of Object.entries(layout)) {
    mkdirSync(join(root, dirname(path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

function violationsIn(files: Record<string, string>): string[] {
  return formatViolations(checkArchitecture(monorepo(files)));
}

describe("architecture: the layout used by the examples is clean", () => {
  it("has no violations", () => {
    expect(violationsIn({})).toEqual([]);
  });
});

describe("architecture rule 3: plugins are independent", () => {
  it("flags a plugin that imports another plugin by relative path", () => {
    expect(
      violationsIn({ "packages/sources/src/alpha/index.ts": 'import { beta } from "../beta/index.js";\nexport const alpha = beta;\n' }),
    ).toEqual([
      'packages/sources/src/alpha/index.ts: rule 3 (plugins are independent): imports plugin "beta" through "../beta/index.js"',
    ]);
  });

  it("flags a plugin that imports another plugin through the package's public export", () => {
    expect(
      violationsIn({ "packages/sources/src/alpha/index.ts": 'import { beta } from "@job-radar/sources/beta";\nexport const alpha = beta;\n' }),
    ).toEqual([
      'packages/sources/src/alpha/index.ts: rule 3 (plugins are independent): imports plugin "beta" through "@job-radar/sources/beta"',
    ]);
  });

  it("flags a plugin that imports the registry, which knows every plugin", () => {
    expect(
      violationsIn({ "packages/sources/src/alpha/parse.ts": 'export { defaultPlugins } from "../index.js";\n' }),
    ).toEqual([
      'packages/sources/src/alpha/parse.ts: rule 3 (plugins are independent): imports "../index.js", which knows every plugin; a plugin imports only its own files and the core',
    ]);
  });

  it("allows a plugin to import its own files and the core", () => {
    expect(
      violationsIn({
        "packages/sources/src/alpha/index.ts": 'import { core } from "@job-radar/core";\nimport { part } from "./part.js";\nexport const alpha = core + part;\n',
        "packages/sources/src/alpha/part.ts": "export const part = 1;\n",
      }),
    ).toEqual([]);
  });
});

describe("architecture rule 12: plugins are pure and do no I/O", () => {
  const alpha = "packages/sources/src/alpha/index.ts";

  it.each([
    ["a node: module", 'import { readFileSync } from "node:fs";\n', "node:fs"],
    ["a Node built-in without prefix", 'import { readFile } from "fs/promises";\n', "fs/promises"],
    ["the core's Node entry", 'import {} from "@job-radar/core/node";\n', "@job-radar/core/node"],
    ["a dynamic import of a Node module", 'const fs = await import("node:fs");\n', "node:fs"],
    ["a re-export from a Node module", 'export { request } from "node:https";\n', "node:https"],
    ["a package the rule does not know", 'import axios from "axios";\n', "axios"],
  ])("flags a plugin that imports %s", (_label, line, specifier) => {
    expect(violationsIn({ [alpha]: `${line}export const alpha = 1;\n` })).toEqual([
      `${alpha}: rule 12 (plugins are pure and do no I/O): imports "${specifier}"; a plugin imports only its own files and "@job-radar/core"`,
    ]);
  });

  it("flags a plugin that takes the fetch transport from the core, in a named or a namespace import", () => {
    const message = `${alpha}: rule 12 (plugins are pure and do no I/O): uses "fetchTransport" from "@job-radar/core", which performs requests; requests go through the runner`;
    expect(violationsIn({ [alpha]: 'import { fetchTransport } from "@job-radar/core";\nexport const alpha = fetchTransport;\n' })).toEqual([message]);
    expect(violationsIn({ [alpha]: 'import * as core from "@job-radar/core";\nexport const alpha = core.fetchTransport;\n' })).toEqual([message]);
  });

  it.each([
    ["a call of the global fetch", 'export const load = () => fetch("https://example.com");\n', "fetch"],
    ["globalThis.fetch", 'export const load = () => globalThis.fetch("https://example.com");\n', "globalThis.fetch"],
    ["window.fetch", 'export const load = () => window.fetch("https://example.com");\n', "window.fetch"],
    ["globalThis.fetch passed on", "export const load = globalThis.fetch;\n", "globalThis.fetch"],
    ["a call of fetch in a conditional", "export const load = (u: string) => (u ? fetch(u) : null);\n", "fetch"],
    ["fetch passed on or destructured", "export const { fetch: load } = globalThis;\nexport const other = fetch;\n", "fetch"],
    ["XMLHttpRequest", "export const load = () => new XMLHttpRequest();\n", "XMLHttpRequest"],
  ])("flags a plugin that uses %s directly", (_label, line, name) => {
    expect(violationsIn({ [alpha]: line })).toEqual([
      `${alpha}: rule 12 (plugins are pure and do no I/O): uses "${name}", which performs requests; requests go through the runner`,
    ]);
  });

  it("does not flag a method, a property or a word in a comment or string that is called fetch", () => {
    expect(
      violationsIn({
        [alpha]: [
          "// fetch(url) is done by the runner",
          'export const a = "fetch(url)";',
          "export const b = { fetch: 1 };",
          "export const c = (x: { fetch: () => number }) => x.fetch();",
          "",
        ].join("\n"),
      }),
    ).toEqual([]);
  });

  it("flags a plugin that imports a file outside its package as an I/O risk, not as plugin coupling", () => {
    expect(violationsIn({ [alpha]: 'import { support } from "../../test/support/helpers.js";\nexport const alpha = support;\n' })).toEqual([
      `${alpha}: rule 12 (plugins are pure and do no I/O): imports "../../test/support/helpers.js" from outside its own folder; a plugin imports only its own files and "@job-radar/core"`,
    ]);
  });

  it("finds a Node import after a string that contains two slashes, and in template code", () => {
    const message = `${alpha}: rule 12 (plugins are pure and do no I/O): imports "node:fs"; a plugin imports only its own files and "@job-radar/core"`;
    expect(violationsIn({ [alpha]: 'const url = "https://example.com/a // b"; const fs = await import("node:fs");\n' })).toEqual([message]);
    expect(violationsIn({ [alpha]: 'export const text = `a ${await import("node:fs")} b`;\n' })).toEqual([message]);
  });

  it("does not take prose in strings, templates or comments for imports", () => {
    expect(
      violationsIn({
        [alpha]: [
          'export const a = "cannot import \'legacy-format\'";',
          "export const b = `do not import \"node:fs\" or write from \"x\"`;",
          'foo(); // import "node:fs"',
          '/* export { x } from "node:fs" */',
          'export const c = 1; // see /* below',
          'export const d = 2;',
          '',
        ].join("\n"),
      }),
    ).toEqual([]);
  });

  it("ignores imports that only appear in comments", () => {
    expect(
      violationsIn({ [alpha]: '// import { readFileSync } from "node:fs";\n/** import "node:fs" */\nexport const alpha = 1;\n' }),
    ).toEqual([]);
  });

  it("does not flag the word fetchTransport in a message", () => {
    expect(
      violationsIn({ [alpha]: 'import { core } from "@job-radar/core";\nexport const alpha = core + "do not use fetchTransport here";\n' }),
    ).toEqual([]);
  });

  it("leaves the registry and other files outside plugin folders alone", () => {
    expect(violationsIn({ "packages/sources/src/index.ts": 'import { fetchTransport } from "@job-radar/core";\nexport const fetching = fetchTransport;\n' })).toEqual([]);
  });
});

describe("architecture rule 13: the core stays free of Node-only imports", () => {
  const index = 'export * from "./clock.js";\n';
  const rule = "rule 13 (the core stays free of Node-only imports)";

  it.each([
    ["a node: module", 'import { readFileSync } from "node:fs";\nexport const clock = readFileSync;\n', "node:fs"],
    ["a Node built-in without prefix", 'import { cwd } from "process";\nexport const clock = cwd;\n', "process"],
    ["a dynamic import of a Node module", 'export const clock = import("node:os");\n', "node:os"],
  ])("flags a core file reached from the main entry that imports %s", (_label, content, specifier) => {
    expect(violationsIn({ "packages/core/src/index.ts": index, "packages/core/src/clock.ts": content })).toEqual([
      `packages/core/src/clock.ts: ${rule}: imports Node-only module "${specifier}"; only the Node entry (src/node.ts) may`,
    ]);
  });

  it("flags a core file that no entry reaches, too", () => {
    expect(violationsIn({ "packages/core/src/stray.ts": 'import "node:fs";\n' })).toEqual([
      `packages/core/src/stray.ts: ${rule}: imports Node-only module "node:fs"; only the Node entry (src/node.ts) may`,
    ]);
  });

  it("flags a main entry that reaches the Node entry", () => {
    expect(violationsIn({ "packages/core/src/index.ts": 'export * from "./node.js";\n' })).toEqual([
      `packages/core/src/index.ts: ${rule}: imports the Node entry "./node.js"; the main entry must not reach it`,
    ]);
  });

  it("allows the Node entry and the files only it reaches to import Node modules", () => {
    expect(
      violationsIn({
        "packages/core/src/node.ts": 'import { readFileSync } from "node:fs";\nimport { read } from "./read-file.js";\nexport { readFileSync, read };\n',
        "packages/core/src/read-file.ts": 'import { readFile } from "node:fs/promises";\nexport const read = readFile;\n',
      }),
    ).toEqual([]);
  });

  it("flags a file of the Node entry that the main entry reaches as well", () => {
    expect(
      violationsIn({
        "packages/core/src/index.ts": 'export * from "./shared.js";\n',
        "packages/core/src/node.ts": 'export * from "./shared.js";\n',
        "packages/core/src/shared.ts": 'import { readFileSync } from "node:fs";\nexport const shared = readFileSync;\n',
      }),
    ).toEqual([
      `packages/core/src/shared.ts: ${rule}: imports Node-only module "node:fs"; only the Node entry (src/node.ts) may`,
    ]);
  });

  it("leaves the core's own tests alone, which run in Node", () => {
    expect(violationsIn({ "packages/core/test/fixtures.test.ts": 'import { readFileSync } from "node:fs";\nexport const read = readFileSync;\n' })).toEqual([]);
  });
});

describe("architecture rule 14: apps use public exports only", () => {
  const rule = "rule 14 (apps use public exports only)";
  const cli = "apps/cli/src/cli.ts";

  it("allows public exports of a package, its main entry and its own files", () => {
    expect(
      violationsIn({
        [cli]: 'import { core } from "@job-radar/core";\nimport "@job-radar/core/node";\nimport { alpha } from "@job-radar/sources/alpha";\nimport { own } from "./own.js";\nexport const cli = [core, alpha, own];\n',
        "apps/cli/src/own.ts": "export const own = 1;\n",
        "apps/cli/test/cli.test.ts": 'import { cli } from "../src/cli.js";\nimport { core } from "@job-radar/core";\nexport const both = [cli, core];\n',
      }),
    ).toEqual([]);
  });

  it("flags a relative path into another workspace, in sources, tests and scripts alike", () => {
    const line = 'import { support } from "../../../packages/sources/test/support/ashby.js";\nexport const used = support;\n';
    const message = (file: string) =>
      `${file}: ${rule}: imports "../../../packages/sources/test/support/ashby.js" by a relative path out of the app; import packages through their public exports`;
    expect(
      violationsIn({
        "apps/cli/test/cli.test.ts": line,
        "apps/cli/scripts/smoke.ts": line,
        [cli]: line,
      }),
    ).toEqual([message("apps/cli/scripts/smoke.ts"), message("apps/cli/src/cli.ts"), message("apps/cli/test/cli.test.ts")]);
  });

  it.each([
    ["a source file of a package", "@job-radar/core/src/index.js", "@job-radar/core"],
    ["a build output of a package", "@job-radar/sources/dist/ashby/index.js", "@job-radar/sources"],
    ["a subpath the package does not export", "@job-radar/sources/gamma", "@job-radar/sources"],
  ])("flags a deep import of %s", (_label, specifier, packageName) => {
    expect(violationsIn({ [cli]: `import "${specifier}";\n` })).toEqual([
      `${cli}: ${rule}: imports "${specifier}", which "${packageName}" does not export; import packages through their public exports`,
    ]);
  });

  it("flags an import of another app", () => {
    expect(
      violationsIn({
        "apps/web/package.json": JSON.stringify({ name: "@job-radar/web" }),
        [cli]: 'import "@job-radar/web";\n',
      }),
    ).toEqual([
      `${cli}: ${rule}: imports "@job-radar/web", an app; apps are not libraries and export nothing`,
    ]);
  });
});

describe("architecture: workspaces and exports as npm accepts them", () => {
  it("reads workspace globs such as packages/* and apps/*", () => {
    const root = monorepo({
      "package.json": JSON.stringify({ workspaces: ["packages/*", "apps/*"] }),
      "apps/cli/src/cli.ts": 'import "@job-radar/core/src/index.js";\n',
    });
    expect(formatViolations(checkArchitecture(root))).toEqual([
      'apps/cli/src/cli.ts: rule 14 (apps use public exports only): imports "@job-radar/core/src/index.js", which "@job-radar/core" does not export; import packages through their public exports',
    ]);
  });

  it("takes a string exports as the main entry", () => {
    const files = { "packages/core/package.json": JSON.stringify({ name: "@job-radar/core", exports: "./src/index.ts" }) };
    expect(violationsIn({ ...files, "apps/cli/src/cli.ts": 'import "@job-radar/core";\n' })).toEqual([]);
    expect(violationsIn({ ...files, "apps/cli/src/cli.ts": 'import "@job-radar/core/node";\n' })).toHaveLength(1);
  });

  it("takes conditions at the top level of exports as the main entry", () => {
    const files = { "packages/core/package.json": JSON.stringify({ name: "@job-radar/core", exports: { import: "./a.js", default: "./b.js" } }) };
    expect(violationsIn({ ...files, "apps/cli/src/cli.ts": 'import "@job-radar/core";\n' })).toEqual([]);
  });

  it("matches subpath patterns with a wildcard", () => {
    const files = { "packages/core/package.json": JSON.stringify({ name: "@job-radar/core", exports: { ".": "./a.js", "./features/*": "./f/*.js" } }) };
    expect(violationsIn({ ...files, "apps/cli/src/cli.ts": 'import "@job-radar/core/features/one";\n' })).toEqual([]);
    expect(violationsIn({ ...files, "apps/cli/src/cli.ts": 'import "@job-radar/core/internal/one";\n' })).toHaveLength(1);
  });
});

describe("architecture rules on the repository", () => {
  it("are all met", () => {
    expect(formatViolations(checkArchitecture(repositoryRoot))).toEqual([]);
  });

  it("check the layout the rules are written for, so that they cannot pass by finding nothing", () => {
    for (const folder of ["packages/core/src", "packages/sources/src/ashby", "apps/cli/test", "apps/mcp/test"]) {
      expect(existsSync(join(repositoryRoot, folder)), folder).toBe(true);
    }
    expect(workspaceNames(repositoryRoot)).toEqual(
      expect.arrayContaining(["@job-radar/core", "@job-radar/sources", "@job-radar/cli", "@job-radar/mcp"]),
    );
  });
});
