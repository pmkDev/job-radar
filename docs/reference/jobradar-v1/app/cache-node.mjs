// Dateicache für Node (snapshot.mjs): ein JSON pro Schlüssel unter app/.cache/ (gitignored).
// Gleiche Schnittstelle wie idbStore/memoryStore in core.js: {get, put, clear}.
import { mkdir, readFile, writeFile, rm, rename } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

export function fileStore(dir) {
  const file = k => join(dir, createHash('sha1').update(k).digest('hex') + '.json');
  return {
    async get(k) {
      try { return JSON.parse(await readFile(file(k), 'utf8')); } catch (e) { if (e.code === 'ENOENT') return undefined; throw e; }
    },
    async put(k, v) {
      await mkdir(dir, { recursive: true });
      const f = file(k), tmp = `${f}.${process.pid}.tmp`;
      await writeFile(tmp, JSON.stringify(v));
      await rename(tmp, f);
    },
    async clear() { await rm(dir, { recursive: true, force: true }); },
  };
}
