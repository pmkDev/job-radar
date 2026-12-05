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
  /** Public subpaths, e.g. `@job-radar/core/node`; the package name itself is the main entry. */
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

function loadWorkspaces(root: string): Workspace[] {
  const listed = readJson(join(root, "package.json"))["workspaces"];
  const folders = Array.isArray(listed) ? listed.filter((entry): entry is string => typeof entry === "string") : [];
  return folders.flatMap((folder) => {
    const manifestPath = join(root, folder, "package.json");
    if (!existsSync(manifestPath)) return [];
    const manifest = readJson(manifestPath);
    const name = manifest["name"];
    if (typeof name !== "string") return [];
    const exports = manifest["exports"];
    const subpaths = typeof exports === "object" && exports !== null ? Object.keys(exports) : [];
    const publicSpecifiers = subpaths.map((subpath) => (subpath === "." ? name : `${name}${subpath.slice(1)}`));
    return [{ folder, name, publicSpecifiers }];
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

/** Block and line comments can mention imports; strings such as "a/*" or "https://" must survive. */
function withoutComments(text: string): string {
  return text.replace(/(^|\s)\/\*[\s\S]*?\*\//g, "$1").replace(/(^|\s)\/\/.*$/gm, "$1");
}

const STATIC_IMPORT = /(?:^|[^\w$.])(?:import|export)\s+(?:type\s+)?(?:[^'"`;]*?\s+from\s+)?["']([^"'\n]+)["']/g;
const DYNAMIC_IMPORT = /(?:^|[^\w$.])(?:import\s*\(|require\s*\()\s*["']([^"'\n]+)["']/g;

/** Every module specifier a file imports, re-exports, requires or imports dynamically. */
function importsOf(file: SourceFile): string[] {
  const text = withoutComments(file.text);
  return [...text.matchAll(STATIC_IMPORT), ...text.matchAll(DYNAMIC_IMPORT)].map((match) => match[1] ?? "");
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
const FETCH_TRANSPORT = /\bfetchTransport\b/;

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
          violations.push({
            file: file.path,
            rule: 3,
            message: other
              ? `imports plugin "${other}" through "${specifier}"`
              : `imports "${specifier}" outside its own folder; a plugin imports only its own files and the core`,
          });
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
      if (importsOf(file).includes(PLUGIN_PACKAGE) && FETCH_TRANSPORT.test(withoutComments(file.text))) {
        violations.push({
          file: file.path,
          rule: 12,
          message: `uses "fetchTransport" from "${PLUGIN_PACKAGE}", which performs requests; requests go through the runner`,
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
        } else if (packages.includes(owner) && !owner.publicSpecifiers.includes(specifier)) {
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
