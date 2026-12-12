import { describe, expect, it, vi } from "vitest";
import { requestPersistentStorage } from "../src/persistent-storage.js";

describe("requestPersistentStorage", () => {
  it("asks the browser to keep the data and reports a grant", async () => {
    const persist = vi.fn(async () => true);

    await expect(requestPersistentStorage({ persist, persisted: async () => false })).resolves.toBe("granted");
    expect(persist).toHaveBeenCalledOnce();
  });

  it("does not ask again for data that is already persistent", async () => {
    const persist = vi.fn(async () => true);

    await expect(requestPersistentStorage({ persist, persisted: async () => true })).resolves.toBe("granted");
    expect(persist).not.toHaveBeenCalled();
  });

  it("reports a denial", async () => {
    await expect(requestPersistentStorage({ persist: async () => false, persisted: async () => false })).resolves.toBe("denied");
  });

  it("reports a browser that cannot be asked, or that fails, without throwing", async () => {
    await expect(requestPersistentStorage({})).resolves.toBe("unsupported");
    await expect(requestPersistentStorage({ persist: () => Promise.reject(new Error("blocked")) })).resolves.toBe("unsupported");
  });
});
