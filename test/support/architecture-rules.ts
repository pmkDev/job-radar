import { existsSync, readdirSync, readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { join, posix } from "node:path";

/**
 * Architecture rules of CODING_STANDARDS.md that a test can check by reading import specifiers:
 * rule 3 (plugins are independent), rule 12 (plugins are pure), rule 13 (the core stays free of
 * Node-only imports) and rule 14 (apps use public exports only). A rule is checked against the
 * repository layout: workspaces are listed in the root package.json, plugins are the folders
 * directly under `packages/sources/src`.
 */

export interface Violation {
  /** Repository-relative path with forward slashes. */
  file: string;
  rule: 3 | 12 | 13 | 14;
  message: string;
}

const RULE_NAMES = {
  3: "plugins are independent",
  12: "plugins are pure and do no I/O",
  13: "the core stays free of Node-only imports",
  14: "apps use public exports only",
} as const;

export function formatViolations(violations: Violation[]): string[] {
  return violations.map(({ file, rule, message }) => `${file}: rule ${rule} (${RULE_NAMES[rule]}): ${message}`);
}

interface Workspace {
  /** Folder relative to the repository root, e.g. `packages/core`. */
  folder: string;
  name: string;
  /** Public specifiers, e.g. `@job-radar/core` and `@job-radar/core/node`; may contain `*`. */
  publicSpecifiers: string[];
}

interface SourceFile {
  /** Repository-relative path with forward slashes. */
  path: string;
  text: string;
}

function readJson(path: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>)
    : {};
}

/** Root `workspaces` entries: literal folders or `folder/*` globs, as npm accepts them. */
function workspaceFolders(root: string): string[] {
  const listed = readJson(join(root, "package.json"))["workspaces"];
  const entries = Array.isArray(listed) ? listed.filter((entry): entry is string => typeof entry === "string") : [];
  return entries.flatMap((entry) => {
    if (!entry.endsWith("/*")) return [entry];
    const parent = entry.slice(0, -2);
    const absolute = join(root, parent);
    if (!existsSync(absolute)) return [];
    return readdirSync(absolute, { withFileTypes: true })
      .filter((child) => child.isDirectory() && child.name !== "node_modules")
      .map((child) => posix.join(parent, child.name));
  });
}

/**
 * The specifiers a package makes public: its name for the main entry and `name/subpath` for every
 * subpath in `exports`, with `*` standing for any text. A string `exports` and conditions at the top
 * level (no key starts with ".") both describe the main entry only.
 */
function publicSpecifiersOf(name: string, exports: unknown): string[] {
  if (typeof exports !== "object" || exports === null) return [name];
  const keys = Object.keys(exports);
  if (!keys.some((key) => key.startsWith("."))) return [name];
  return keys.filter((key) => key.startsWith(".")).map((key) => (key === "." ? name : `${name}${key.slice(1)}`));
}

function isPublicSpecifier(workspace: Workspace, specifier: string): boolean {
  return workspace.publicSpecifiers.some((published) => {
    if (!published.includes("*")) return published === specifier;
    const escaped = published.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"));
    return new RegExp(`^${escaped.join(".*")}$`).test(specifier);
  });
}

/** The package names of the workspaces the rules find, so that a test can see they find them at all. */
export function workspaceNames(root: string): string[] {
  return loadWorkspaces(root).map((workspace) => workspace.name);
}

function loadWorkspaces(root: string): Workspace[] {
  return workspaceFolders(root).flatMap((folder) => {
    const manifestPath = join(root, folder, "package.json");
    if (!existsSync(manifestPath)) return [];
    const manifest = readJson(manifestPath);
    const name = manifest["name"];
    if (typeof name !== "string") return [];
    return [{ folder, name, publicSpecifiers: publicSpecifiersOf(name, manifest["exports"]) }];
  });
}

const IGNORED_FOLDERS = new Set(["node_modules", "dist", "coverage"]);

/** Every TypeScript file below `folder` (relative to the root), without build output. */
function sourceFiles(root: string, folder: string): SourceFile[] {
  const absolute = join(root, folder);
  if (!existsSync(absolute)) return [];
  const files: SourceFile[] = [];
  for (const entry of readdirSync(absolute, { withFileTypes: true })) {
    const path = posix.join(folder, entry.name);
    if (entry.isDirectory()) {
      if (!IGNORED_FOLDERS.has(entry.name)) files.push(...sourceFiles(root, path));
    } else if (/\.(?:ts|mts|cts|tsx)$/.test(entry.name)) {
      files.push({ path, text: readFileSync(join(root, path), "utf8") });
    }
  }
  return files;
}

interface Token {
  kind: "word" | "string" | "punct";
  text: string;
}

/**
 * A small lexer for TypeScript source: it skips comments and the text of template strings, keeps
 * string literals as one token and splits the rest into words and single punctuation marks. Regular
 * expression literals are not recognized; a quote inside one can confuse it.
 */
function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  const resumeTemplateAt: number[] = [];
  let depth = 0;
  let i = 0;

  /** Skips template text up to the closing backtick, or up to a `${` whose code is lexed next. */
  const skipTemplateText = () => {
    while (i < text.length) {
      const c = text[i];
      if (c === "\\") i += 2;
      else if (c === "`") return void i++;
      else if (c === "$" && text[i + 1] === "{") {
        resumeTemplateAt.push(depth++);
        i += 2;
        return;
      } else i++;
    }
  };

  while (i < text.length) {
    const c = text[i]!;
    if (c === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
    } else if (c === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end < 0 ? text.length : end + 2;
    } else if (c === '"' || c === "'") {
      let value = "";
      for (i++; i < text.length && text[i] !== c && text[i] !== "\n"; i++) {
        if (text[i] === "\\") i++;
        value += text[i] ?? "";
      }
      i++;
      tokens.push({ kind: "string", text: value });
    } else if (c === "`") {
      i++;
      skipTemplateText();
    } else if (/[\w$]/.test(c)) {
      const begin = i;
      while (i < text.length && /[\w$]/.test(text[i]!)) i++;
      tokens.push({ kind: "word", text: text.slice(begin, i) });
    } else if (/\s/.test(c)) {
      i++;
    } else {
      i++;
      if (c === "{") depth++;
      if (c === "}") {
        depth--;
        if (resumeTemplateAt[resumeTemplateAt.length - 1] === depth) {
          resumeTemplateAt.pop();
          skipTemplateText();
          continue;
        }
      }
      tokens.push({ kind: "punct", text: c });
    }
  }
  return tokens;
}

/** Every module specifier a file imports, re-exports, requires or imports dynamically. */
function importsOf(file: SourceFile): string[] {
  const tokens = tokenize(file.text);
  const specifiers: string[] = [];
  tokens.forEach((token, index) => {
    if (token.kind !== "word" || tokens[index - 1]?.text === ".") return;
    const next = tokens[index + 1];
    const afterParenthesis = next?.text === "(" ? tokens[index + 2] : undefined;
    if (token.text === "from" || token.text === "import") {
      if (next?.kind === "string") specifiers.push(next.text);
    }
    if ((token.text === "import" || token.text === "require") && afterParenthesis?.kind === "string") {
      specifiers.push(afterParenthesis.text);
    }
  });
  return specifiers;
}

/** Whether the code (not a comment or a string) of a file contains the identifier. */
function usesIdentifier(file: SourceFile, identifier: string): boolean {
  return tokenize(file.text).some((token) => token.kind === "word" && token.text === identifier);
}

function isRelative(specifier: string): boolean {
  return specifier.startsWith("./") || specifier.startsWith("../") || specifier === "." || specifier === "..";
}

/** The repository-relative path a relative specifier points at, as written (extension not resolved). */
function resolveRelative(fromFile: string, specifier: string): string {
  return posix.normalize(posix.join(posix.dirname(fromFile), specifier));
}

function isInside(path: string, folder: string): boolean {
  return path === folder || path.startsWith(`${folder}/`);
}

/** The one package a plugin may import besides its own files; it is pure apart from `fetchTransport`. */
const PLUGIN_PACKAGE = "@job-radar/core";
const FETCH_TRANSPORT = "fetchTransport";

const GLOBAL_OBJECTS = new Set(["globalThis", "window", "self", "global"]);

/**
 * The ways a file reaches the network without an import: a call of the global `fetch`, a reference
 * to `fetch` on a global object, and `XMLHttpRequest`. Methods and properties named `fetch` are fine.
 */
function directRequestsIn(file: SourceFile): string[] {
  const tokens = tokenize(file.text);
  const found = new Set<string>();
  tokens.forEach((token, index) => {
    if (token.kind !== "word") return;
    if (token.text === "XMLHttpRequest") found.add(token.text);
    if (token.text !== "fetch") return;
    const before = tokens[index - 1];
    if (before?.text === ".") {
      const owner = tokens[index - 2];
      if (owner?.kind === "word" && GLOBAL_OBJECTS.has(owner.text)) found.add(`${owner.text}.fetch`);
    } else if (tokens[index + 1]?.text === "(" && !["function", "get", "set", "async"].includes(before?.text ?? "")) {
      // A bare call; a declaration or a method signature such as `fetch(): number` has `:` or `{` after the parenthesis.
      const close = tokens.findIndex((t, i) => i > index + 1 && t.text === ")");
      const after = tokens[close + 1]?.text;
      if (after !== ":" && after !== "{") found.add("fetch");
    }
  });
  return [...found];
}

function checkPlugins(root: string): Violation[] {
  const sourcesFolder = "packages/sources/src";
  const absolute = join(root, sourcesFolder);
  if (!existsSync(absolute)) return [];
  const plugins = readdirSync(absolute, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
  const sourcesName = loadWorkspaces(root).find((workspace) => workspace.folder === "packages/sources")?.name;

  const violations: Violation[] = [];
  for (const plugin of plugins) {
    const pluginFolder = `${sourcesFolder}/${plugin}`;
    for (const file of sourceFiles(root, pluginFolder)) {
      for (const specifier of importsOf(file)) {
        if (isRelative(specifier)) {
          const target = resolveRelative(file.path, specifier);
          if (isInside(target, pluginFolder)) continue;
          const other = plugins.find((candidate) => isInside(target, `${sourcesFolder}/${candidate}`));
          if (other) {
            violations.push({ file: file.path, rule: 3, message: `imports plugin "${other}" through "${specifier}"` });
          } else if (isInside(target, sourcesFolder)) {
            violations.push({
              file: file.path,
              rule: 3,
              message: `imports "${specifier}", which knows every plugin; a plugin imports only its own files and the core`,
            });
          } else {
            violations.push({
              file: file.path,
              rule: 12,
              message: `imports "${specifier}" from outside its own folder; a plugin imports only its own files and "${PLUGIN_PACKAGE}"`,
            });
          }
        } else if (sourcesName && (specifier === sourcesName || specifier.startsWith(`${sourcesName}/`))) {
          const other = plugins.find((candidate) => specifier === `${sourcesName}/${candidate}`);
          violations.push({
            file: file.path,
            rule: 3,
            message: other
              ? `imports plugin "${other}" through "${specifier}"`
              : `imports "${specifier}", which knows every plugin; a plugin imports only its own files and the core`,
          });
        } else if (specifier !== PLUGIN_PACKAGE) {
          violations.push({
            file: file.path,
            rule: 12,
            message: `imports "${specifier}"; a plugin imports only its own files and "${PLUGIN_PACKAGE}"`,
          });
        }
      }
      for (const name of directRequestsIn(file)) {
        violations.push({
          file: file.path,
          rule: 12,
          message: `uses "${name}", which performs requests; requests go through the runner`,
        });
      }
      if (importsOf(file).includes(PLUGIN_PACKAGE) && usesIdentifier(file, FETCH_TRANSPORT)) {
        violations.push({
          file: file.path,
          rule: 12,
          message: `uses "${FETCH_TRANSPORT}" from "${PLUGIN_PACKAGE}", which performs requests; requests go through the runner`,
        });
      }
    }
  }
  return violations;
}

function isNodeOnly(specifier: string): boolean {
  return specifier.startsWith("node:") || builtinModules.includes(specifier);
}

const CORE_SOURCE = "packages/core/src";
const CORE_MAIN_ENTRY = `${CORE_SOURCE}/index.ts`;
const CORE_NODE_ENTRY = `${CORE_SOURCE}/node.ts`;

/** The core file a relative specifier points at (`./a.js` is `a.ts`), if the core has one. */
function coreTarget(files: Map<string, SourceFile>, fromFile: string, specifier: string): string | undefined {
  const base = resolveRelative(fromFile, specifier).replace(/\.[cm]?js$/, "");
  return [`${base}.ts`, `${base}/index.ts`].find((candidate) => files.has(candidate));
}

/** Every core file reachable from `entry` through relative imports, the entry included. */
function reachableFrom(files: Map<string, SourceFile>, entry: string): Set<string> {
  const reached = new Set<string>();
  const pending = files.has(entry) ? [entry] : [];
  for (let path = pending.pop(); path !== undefined; path = pending.pop()) {
    if (reached.has(path)) continue;
    reached.add(path);
    for (const specifier of importsOf(files.get(path)!)) {
      const target = isRelative(specifier) ? coreTarget(files, path, specifier) : undefined;
      if (target) pending.push(target);
    }
  }
  return reached;
}

function checkCoreHasNoNodeImports(root: string): Violation[] {
  const files = new Map(sourceFiles(root, CORE_SOURCE).map((file) => [file.path, file]));
  const reachedFromMain = reachableFrom(files, CORE_MAIN_ENTRY);
  const nodeOnly = new Set([...reachableFrom(files, CORE_NODE_ENTRY)].filter((path) => !reachedFromMain.has(path)));

  const violations: Violation[] = [];
  for (const file of files.values()) {
    for (const specifier of importsOf(file)) {
      if (isRelative(specifier) && coreTarget(files, file.path, specifier) === CORE_NODE_ENTRY && reachedFromMain.has(file.path)) {
        violations.push({
          file: file.path,
          rule: 13,
          message: `imports the Node entry "${specifier}"; the main entry must not reach it`,
        });
      } else if (isNodeOnly(specifier) && !nodeOnly.has(file.path)) {
        violations.push({
          file: file.path,
          rule: 13,
          message: `imports Node-only module "${specifier}"; only the Node entry (src/node.ts) may`,
        });
      }
    }
  }
  return violations;
}

function checkAppsUsePublicExports(root: string): Violation[] {
  const workspaces = loadWorkspaces(root);
  const apps = workspaces.filter((workspace) => workspace.folder.startsWith("apps/"));
  const packages = workspaces.filter((workspace) => !workspace.folder.startsWith("apps/"));

  const violations: Violation[] = [];
  for (const app of apps) {
    for (const file of sourceFiles(root, app.folder)) {
      for (const specifier of importsOf(file)) {
        if (isRelative(specifier)) {
          if (isInside(resolveRelative(file.path, specifier), app.folder)) continue;
          violations.push({
            file: file.path,
            rule: 14,
            message: `imports "${specifier}" by a relative path out of the app; import packages through their public exports`,
          });
          continue;
        }
        const owner = workspaces.find(({ name }) => specifier === name || specifier.startsWith(`${name}/`));
        if (!owner) continue;
        if (apps.includes(owner)) {
          violations.push({
            file: file.path,
            rule: 14,
            message: `imports "${specifier}", an app; apps are not libraries and export nothing`,
          });
        } else if (packages.includes(owner) && !isPublicSpecifier(owner, specifier)) {
          violations.push({
            file: file.path,
            rule: 14,
            message: `imports "${specifier}", which "${owner.name}" does not export; import packages through their public exports`,
          });
        }
      }
    }
  }
  return violations;
}

/** Violations of the rules above, ordered by file. An empty list means the repository conforms. */
export function checkArchitecture(root: string): Violation[] {
  return [...checkPlugins(root), ...checkCoreHasNoNodeImports(root), ...checkAppsUsePublicExports(root)].sort((a, b) => a.file.localeCompare(b.file));
}
