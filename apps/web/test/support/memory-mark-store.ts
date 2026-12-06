import type { MarkStore } from "../../src/marks-store.js";
import { NO_MARKS, type Marks } from "../../src/marks.js";

/** A mark store that keeps its marks in memory; `saved` is what a reload would find. */
export function memoryMarkStore(initial: Marks = NO_MARKS): MarkStore & { saved: Marks } {
  const store = {
    saved: initial,
    async load() {
      return store.saved;
    },
    async save(marks: Marks) {
      store.saved = marks;
    },
  };
  return store;
}
