import { describe, expect, it, vi } from "vitest";
import { registerServiceWorker } from "../src/service-worker-registration.js";

describe("registering the service worker", () => {
  it("registers the worker next to the page in the production build", async () => {
    const register = vi.fn(async () => undefined);
    expect(await registerServiceWorker({ production: true, claude: undefined, serviceWorker: { register } })).toBe(true);
    expect(register).toHaveBeenCalledWith("./service-worker.js");
  });

  it("does not register in the development server", async () => {
    const register = vi.fn(async () => undefined);
    expect(await registerServiceWorker({ production: false, claude: undefined, serviceWorker: { register } })).toBe(false);
    expect(register).not.toHaveBeenCalled();
  });

  it("does not register inside the claude.ai artifact", async () => {
    const register = vi.fn(async () => undefined);
    expect(await registerServiceWorker({ production: true, claude: {}, serviceWorker: { register } })).toBe(false);
    expect(register).not.toHaveBeenCalled();
  });

  it("hands the registration to the app so that it can watch for a new version", async () => {
    const registration = { scope: "x" };
    const onRegistered = vi.fn();
    await registerServiceWorker({ production: true, claude: undefined, serviceWorker: { register: async () => registration }, onRegistered });
    expect(onRegistered).toHaveBeenCalledWith(registration);
  });

  it("does nothing where the browser has no service workers, and survives a failed registration", async () => {
    expect(await registerServiceWorker({ production: true, claude: undefined, serviceWorker: undefined })).toBe(false);
    const register = vi.fn(async () => {
      throw new Error("refused");
    });
    expect(await registerServiceWorker({ production: true, claude: undefined, serviceWorker: { register } })).toBe(false);
  });
});
