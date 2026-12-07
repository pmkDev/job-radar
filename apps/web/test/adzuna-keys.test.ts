import { memoryCacheStore, type Transport, type TransportRequest } from "@job-radar/core";
import { defaultPlugins } from "@job-radar/sources";
import { describe, expect, it } from "vitest";
import { loadRadar } from "../src/radar.js";
import { loadKeys, saveKeys } from "../src/key-store.js";
import { exportSettings } from "../src/settings-file.js";
import { DEFAULT_RADAR_SETTINGS, radarOptionsOf, runSettingsOf } from "../src/radar-settings.js";
import { memoryStorage } from "./support/memory-storage.js";

/** Obviously invented values. */
const APP_ID = "invented-app-id-0001";
const APP_KEY = "invented-app-key-0002";

const adzuna = defaultPlugins.find(({ id }) => id === "adzuna");

const page = JSON.stringify({
  count: 1,
  results: [{ id: "1", title: "Backend Engineer", company: { display_name: "Beispiel Werke GmbH" }, redirect_url: "https://www.adzuna.de/land/ad/1?se=invented", location: { display_name: "Berlin" }, created: "2026-12-05T09:00:00Z" }],
});

describe("Adzuna keys in the web app", () => {
  it("is declared with two keys and is off until the user selects it", () => {
    expect(adzuna?.credentials.map(({ envVar }) => envVar)).toEqual(["JOB_RADAR_ADZUNA_APP_ID", "JOB_RADAR_ADZUNA_APP_KEY"]);
    expect(runSettingsOf(defaultPlugins, DEFAULT_RADAR_SETTINGS, {}, []).enabled).not.toContain("adzuna");
  });

  it("sends the keys to Adzuna and keeps them out of the cache, the rows, the status and the settings export", async () => {
    const storage = memoryStorage();
    saveKeys(storage, { JOB_RADAR_ADZUNA_APP_ID: APP_ID, JOB_RADAR_ADZUNA_APP_KEY: APP_KEY });
    const settings = { ...DEFAULT_RADAR_SETTINGS, sources: ["adzuna"] };
    const run = runSettingsOf(defaultPlugins, settings, loadKeys(storage), ["backend"]);
    const sent: TransportRequest[] = [];
    const transport: Transport = async (request) => {
      sent.push(request);
      return { status: 200, text: page, headers: {}, bytes: page.length };
    };
    const store = memoryCacheStore();
    const written: string[] = [];
    const recording = { ...store, set: async (key: string, value: string) => { written.push(key, value); await store.set(key, value); } };

    const view = await loadRadar({ plugins: defaultPlugins, companies: [], transport, cache: { store: recording }, ...radarOptionsOf(defaultPlugins, run) });

    expect(sent.length).toBeGreaterThan(0);
    expect(sent[0]?.url).toContain(`app_id=${APP_ID}`);
    expect(sent[0]?.url).toContain(`app_key=${APP_KEY}`);
    expect(view.rows.length).toBeGreaterThan(0);
    const kept = [...written, JSON.stringify(view), exportSettings(settings), JSON.stringify(settings)];
    for (const text of kept) {
      expect(text).not.toContain(APP_ID);
      expect(text).not.toContain(APP_KEY);
    }
    expect(written.length).toBeGreaterThan(0);
  });

  it("names the source as skipped, not failed, while a key is missing", async () => {
    const settings = { ...DEFAULT_RADAR_SETTINGS, sources: ["adzuna"] };
    const run = runSettingsOf(defaultPlugins, settings, { JOB_RADAR_ADZUNA_APP_ID: APP_ID }, []);
    const sent: TransportRequest[] = [];
    const transport: Transport = async (request) => {
      sent.push(request);
      return { status: 200, text: page, headers: {}, bytes: 0 };
    };
    const view = await loadRadar({ plugins: defaultPlugins, companies: [], transport, ...radarOptionsOf(defaultPlugins, run) });
    expect(sent).toEqual([]);
    expect(view.sources.find(({ source }) => source === "adzuna")).toMatchObject({ state: "skipped" });
  });
});
