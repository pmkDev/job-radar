import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { defaultCacheDirectory } from "@job-radar/core/node";

describe("default cache directory", () => {
  it("is job-radar in XDG_CACHE_HOME on Linux, and in ~/.cache without it", () => {
    expect(defaultCacheDirectory({ platform: "linux", home: "/home/ada", env: { XDG_CACHE_HOME: "/var/cache-ada" } })).toBe(
      "/var/cache-ada/job-radar",
    );
    expect(defaultCacheDirectory({ platform: "linux", home: "/home/ada", env: {} })).toBe("/home/ada/.cache/job-radar");
  });

  it("ignores an XDG_CACHE_HOME that is not an absolute path, as the XDG specification says", () => {
    expect(defaultCacheDirectory({ platform: "linux", home: "/home/ada", env: { XDG_CACHE_HOME: "cache" } })).toBe(
      "/home/ada/.cache/job-radar",
    );
  });

  it("uses ~/Library/Caches on macOS", () => {
    expect(defaultCacheDirectory({ platform: "darwin", home: "/Users/ada", env: {} })).toBe("/Users/ada/Library/Caches/job-radar");
  });

  it("uses LOCALAPPDATA on Windows", () => {
    expect(defaultCacheDirectory({ platform: "win32", home: "C:\\Users\\ada", env: { LOCALAPPDATA: "C:\\Users\\ada\\AppData\\Local" } })).toMatch(
      /job-radar[\\/]cache$/,
    );
  });

  it("takes JOB_RADAR_CACHE_DIR over everything else, as an absolute path", () => {
    expect(
      defaultCacheDirectory({ platform: "linux", home: "/home/ada", env: { JOB_RADAR_CACHE_DIR: "/srv/radar", XDG_CACHE_HOME: "/var/x" } }),
    ).toBe("/srv/radar");
    expect(defaultCacheDirectory({ platform: "linux", home: "/home/ada", env: { JOB_RADAR_CACHE_DIR: "local-cache" } })).toBe(
      join(process.cwd(), "local-cache"),
    );
  });

  it("does not depend on the working directory", () => {
    const first = defaultCacheDirectory({ platform: "linux", home: "/home/ada", env: {} });
    expect(first.startsWith("/home/ada/")).toBe(true);
  });
});
