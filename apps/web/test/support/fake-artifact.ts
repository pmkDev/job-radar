import type {
  ArtifactCapabilities,
  ArtifactDb,
  ArtifactDesktop,
  ClaudeRuntime,
  DbCollectionReference,
  DbDocumentSnapshot,
  DbQuery,
  DesktopPermissionState,
} from "../../src/artifact-api.js";

const SEGMENT = /^[A-Za-z0-9_\-.~:@+]{1,200}$/;

/** Splits a path the way the store does and throws a `TypeError` for one that breaks its grammar or parity. */
function segmentsOf(path: string, parity: "document" | "collection"): string[] {
  const segments = path.split("/");
  for (const segment of segments) {
    if (!SEGMENT.test(segment) || segment === "." || segment === "..") throw new TypeError(`invalid path segment ${JSON.stringify(segment)} in ${path}`);
  }
  if ((segments.length % 2 === 0) !== (parity === "document")) throw new TypeError(`${path} is no ${parity} path (${segments.length} segments)`);
  return segments;
}

interface Filter {
  field: string;
  op: string;
  value: unknown;
}

/**
 * The artifact's `db` in memory: documents by path. `fail` makes every call reject with that code, as the store does
 * when it is unavailable. Supports the queries the app uses: `>` filters, one `orderBy` and `limit`.
 */
export function fakeDb(): ArtifactDb & { documents: Map<string, Record<string, unknown>>; writes: number; fail: string | undefined } {
  const db = {
    documents: new Map<string, Record<string, unknown>>(),
    writes: 0,
    fail: undefined as string | undefined,
    collection(path: string): DbCollectionReference {
      segmentsOf(path, "collection");
      return collectionRef(path);
    },
  };
  const check = async () => {
    if (db.fail !== undefined) throw { code: db.fail, message: `fake store: ${db.fail}` };
  };
  const snapshot = (path: string): DbDocumentSnapshot => {
    const body = db.documents.get(path);
    return { id: path.split("/").at(-1) ?? "", exists: body !== undefined, data: () => (body === undefined ? undefined : structuredClone(body)) };
  };
  const query = (path: string, filters: Filter[], order?: string, max?: number): DbQuery => ({
    where: (field, op, value) => query(path, [...filters, { field, op, value }], order, max),
    orderBy: (field) => query(path, filters, field, max),
    limit: (n) => {
      if (!Number.isInteger(n) || n < 1 || n > 1000) throw new TypeError(`limit ${n} is out of range`);
      return query(path, filters, order, n);
    },
    get: async () => {
      await check();
      let docs = [...db.documents.keys()]
        .filter((key) => key.startsWith(`${path}/`) && !key.slice(path.length + 1).includes("/"))
        .map(snapshot)
        .filter((doc) =>
          filters.every(({ field, op, value }) => {
            const actual = doc.data()?.[field];
            if (op !== ">") throw new Error(`fake db does not support ${op}`);
            return typeof actual === "string" && typeof value === "string" && actual > value;
          }),
        );
      const key = (doc: DbDocumentSnapshot) => String(order === undefined ? doc.id : doc.data()?.[order]);
      docs = docs.sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
      return { docs: max === undefined ? docs : docs.slice(0, max) };
    },
  });
  const collectionRef = (path: string): DbCollectionReference => ({
    ...query(path, []),
    path,
    doc(id: string) {
      const documentPath = `${path}/${id}`;
      segmentsOf(documentPath, "document");
      return {
        id,
        path: documentPath,
        async set(data) {
          await check();
          db.writes++;
          db.documents.set(documentPath, structuredClone(data));
        },
        async delete() {
          await check();
          db.writes++;
          db.documents.delete(documentPath);
        },
      };
    },
  });
  return db;
}

/** The desktop capability as an installed app has it, with the given `full-access` state and child processes. */
export function fakeInstalledDesktop(
  childProcess: NonNullable<ArtifactDesktop["childProcess"]>,
  access: DesktopPermissionState,
  onRequest: () => DesktopPermissionState = () => access,
): ArtifactDesktop & { requested: number } {
  const desktop = {
    requested: 0,
    childProcess,
    permissions: {
      state: async () => access,
      request: async () => {
        desktop.requested++;
        access = onRequest();
        return { "full-access": access };
      },
    },
  };
  return desktop;
}

/** `window.claude` with the given capabilities; a capability left out resolves `null`, as one this view cannot run. */
export function fakeClaude(capabilities: Partial<ArtifactCapabilities>): ClaudeRuntime {
  return {
    use: async <K extends keyof ArtifactCapabilities>(name: K) => (capabilities[name] ?? null) as ArtifactCapabilities[K] | null,
  };
}

/** The `user` capability for a viewer with the given id (null: the artifact does not declare `user`). */
export function fakeUser(id: string | null): ArtifactCapabilities["user"] {
  return { id: async () => id };
}
