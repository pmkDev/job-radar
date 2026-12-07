/**
 * The parts of the claude.ai artifact runtime (contract 0.2.x) that the web app uses, typed structurally so that tests
 * can pass fakes. Inside an artifact the page reaches each capability through `window.claude.use(name)`, which resolves
 * the capability's namespace, or `null` where this view cannot run it. Outside an artifact there is no `window.claude`.
 */

/** The capabilities the app asks for, by name. */
export interface ArtifactCapabilities {
  db: ArtifactDb;
  user: ArtifactUser;
  desktop: ArtifactDesktop;
}

/** `window.claude` inside an artifact. */
export interface ClaudeRuntime {
  use<K extends keyof ArtifactCapabilities>(name: K): Promise<ArtifactCapabilities[K] | null>;
}

/** The `user` capability: who is viewing. `id()` is null unless the artifact declares `user`. */
export interface ArtifactUser {
  id(): Promise<string | null>;
}

/** A rejection of the `db` capability. */
export interface DbError {
  code: string;
  message: string;
}

export interface DbDocumentSnapshot {
  id: string;
  exists: boolean;
  data(): Record<string, unknown> | undefined;
}

export interface DbQuerySnapshot {
  docs: DbDocumentSnapshot[];
}

export interface DbQuery {
  where(field: string, op: string, value: unknown): DbQuery;
  orderBy(field: string, dir?: "asc" | "desc"): DbQuery;
  limit(n: number): DbQuery;
  get(): Promise<DbQuerySnapshot>;
}

export interface DbDocumentReference {
  id: string;
  path: string;
  set(data: Record<string, unknown>): Promise<void>;
  delete(): Promise<void>;
}

export interface DbCollectionReference extends DbQuery {
  path: string;
  doc(id: string): DbDocumentReference;
}

/** The `db` capability: the artifact's own document store. A path under `data/users/<viewer id>/` is private to that viewer. */
export interface ArtifactDb {
  collection(path: string): DbCollectionReference;
}

/** A child process of the installed desktop app, shaped like Node's. */
export interface DesktopChildProcess {
  stdout: { on(event: "data", listener: (chunk: string) => void): void };
  stderr: { on(event: "data", listener: (chunk: string) => void): void };
  stdin: { write(data: string): Promise<unknown>; end(): Promise<unknown> };
  on(event: "close", listener: (code: number | null, signal: string | null) => void): void;
  on(event: "error", listener: (error: Error) => void): void;
  kill(signal?: "SIGTERM" | "SIGKILL"): Promise<unknown>;
}

/** Starting programs on the person's computer; needs the `full-access` permission. */
export interface DesktopChildProcesses {
  /** Returns at once; a refusal arrives as the process's `error` event. */
  spawn(command: string, args?: string[]): DesktopChildProcess;
}

export type DesktopPermissionState = "granted" | "prompt" | "denied" | "unavailable";

export interface DesktopPermissions {
  state(name: "full-access"): Promise<DesktopPermissionState>;
  /** Asks the person; call it from a click. */
  request(names: "full-access"[]): Promise<Record<string, DesktopPermissionState>>;
}

/**
 * The `desktop` capability. In the window of the artifact installed as a desktop app it has every module; anywhere
 * else at most `install`, so a page checks for the module it needs (`childProcess`), not for the object.
 */
export interface ArtifactDesktop {
  permissions?: DesktopPermissions;
  childProcess?: DesktopChildProcesses;
}
