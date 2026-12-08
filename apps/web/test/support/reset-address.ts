import { afterEach } from "vitest";

// The open posting lives in the address, which a test's page keeps for the next test of the file: every test starts on the list.
afterEach(() => {
  if (typeof window !== "undefined") window.history.replaceState(null, "", "/");
});
