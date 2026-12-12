// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/components/App.js";
import { de } from "../src/i18n/de.js";
import { en } from "../src/i18n/en.js";
import type { Marks } from "../src/marks.js";
import type { JobRow, RadarView } from "../src/radar.js";
import { VIEW_STORAGE_KEY } from "../src/view-settings.js";
import { jobRow } from "./support/job-rows.js";
import { memoryMarkStore } from "./support/memory-mark-store.js";
import { memoryStorage } from "./support/memory-storage.js";
import { sourceLine } from "./support/radar-view.js";

/** Invented postings. */
const backend = jobRow({
  id: "fakeboard:b1",
  title: "Backend Engineer",
  department: "Platform",
  employmentType: "Full-time",
  locations: ["Berlin", "Hamburg"],
  workModel: "hybrid",
  postedOn: "2026-11-30",
  compensation: "EUR 70,000 - 90,000",
  url: "https://fakeboard.invalid/acme/b1",
});
const analyst = jobRow({ id: "fakeboard:a1", company: "Globex", title: "Data Analyst", workModel: "remote", remote: true, url: "https://fakeboard.invalid/globex/a1" });
const view: RadarView = { rows: [backend, analyst], sources: [{ ...sourceLine("fakeboard", "ok"), jobs: 2 }] };

let container: HTMLElement | undefined;
const marks = (...entries: Marks["marks"]): Marks => ({ version: 1, marks: entries });

interface Options {
  loadText?: ((id: string) => Promise<string>) | undefined;
  markStore?: ReturnType<typeof memoryMarkStore>;
  radar?: RadarView;
  messages?: typeof en;
  filters?: object;
  /** The list the app shows; "open" by default, which leaves out applied and hidden postings. */
  markView?: string;
}

async function mount({ loadText, markStore = memoryMarkStore(), radar = view, messages = en, filters = {}, markView = "open" }: Options = {}): Promise<HTMLElement> {
  container = document.createElement("div");
  document.body.append(container);
  const storage = memoryStorage({ [VIEW_STORAGE_KEY]: JSON.stringify({ markView, filters: { region: "", ...filters } }) });
  render(<App load={async () => radar} loadText={loadText} messages={messages} storage={storage} markStore={markStore} now={() => Date.UTC(2026, 11, 6, 12)} />, container);
  await vi.waitFor(() => expect(container?.querySelectorAll("tbody tr").length).toBeGreaterThan(0));
  return container;
}

afterEach(() => {
  if (container) render(null, container);
  container?.remove();
  container = undefined;
  vi.restoreAllMocks();
});

function rowOf(root: HTMLElement, title: string): HTMLElement {
  const found = [...root.querySelectorAll<HTMLElement>("tbody tr")].find((row) => row.querySelector(".name")?.textContent === title);
  if (!found) throw new Error(`No row for ${title}`);
  return found;
}

function titles(root: HTMLElement): string[] {
  return [...root.querySelectorAll("tbody tr")].map((row) => row.querySelector(".title .name")?.textContent ?? "");
}

/** Clicks a link without letting the (fake) browser follow it; the click still bubbles. */
function clickLink(link: Element): void {
  link.addEventListener("click", (event) => event.preventDefault());
  act(() => {
    (link as HTMLElement).click();
  });
}

function open(root: HTMLElement, title: string): void {
  act(() => rowOf(root, title).click());
}

const detail = (root: HTMLElement) => root.querySelector<HTMLElement>(".detail");

function back(root: HTMLElement): void {
  const button = [...root.querySelectorAll("button")].find((item) => item.textContent?.includes("Back") || item.textContent?.includes("Zurück"));
  if (!button) throw new Error("No back button");
  act(() => button.click());
}

const text = (root: HTMLElement) => root.querySelector(".posting-text");

describe("opening a posting", () => {
  it("opens from a click on the row, in place of the table, and keeps the sidebar", async () => {
    const root = await mount();

    open(root, "Backend Engineer");

    expect(root.querySelector("table")).toBeNull();
    expect(root.querySelector(".sidebar")).not.toBeNull();
    expect(detail(root)?.querySelector("h2")?.textContent).toBe("Backend Engineer");
    expect(detail(root)?.textContent).toContain("Acme Widgets");
  });

  it("opens from Enter on a focused row", async () => {
    const root = await mount();

    act(() => {
      rowOf(root, "Data Analyst").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });

    expect(detail(root)?.querySelector("h2")?.textContent).toBe("Data Analyst");
  });

  it("does not open from the links, the mark buttons or the date field in a row", async () => {
    const markStore = memoryMarkStore(marks({ id: backend.id, kind: "applied", appliedOn: "2026-12-01", posting: backend }));
    const root = await mount({ markStore, markView: "all" });
    const row = rowOf(root, "Backend Engineer");

    for (const link of row.querySelectorAll("a")) clickLink(link);
    act(() => row.querySelector<HTMLButtonElement>("button.mark")?.click());
    act(() => row.querySelector<HTMLInputElement>("input[type=date]")?.click());
    act(() => row.querySelector<HTMLElement>("label.applied-on")?.click());

    expect(detail(root)).toBeNull();
    expect(root.querySelector("table")).not.toBeNull();
  });

  it("shows the facts, 'Open posting' as an external link and says what the source left out", async () => {
    const root = await mount();

    open(root, "Backend Engineer");

    const facts = Object.fromEntries([...root.querySelectorAll(".facts > div")].map((fact) => [fact.querySelector("dt")?.textContent, fact.querySelector("dd")?.textContent]));
    expect(facts).toEqual({
      Locations: "Berlin, Hamburg",
      "Work model": "Hybrid",
      Salary: "EUR 70,000 - 90,000",
      "Salary range": "EUR 70,000–90,000",
      Posted: en.day("2026-11-30"),
      Department: "Platform",
      "Employment type": "Full-time",
      Source: "Fake Board",
      Language: "Unknown",
      Seniority: "Unknown",
      Hours: "Full-time",
    });
    const link = root.querySelector<HTMLAnchorElement>(".detail-card a.open-posting");
    expect(link?.textContent).toBe("Open posting");
    expect(link?.getAttribute("href")).toBe("https://fakeboard.invalid/acme/b1");
    expect(link?.getAttribute("target")).toBe("_blank");
    expect(link?.getAttribute("rel")).toBe("noopener noreferrer");

    back(root);
    open(root, "Data Analyst");
    const analystFacts = Object.fromEntries([...root.querySelectorAll(".facts > div")].map((fact) => [fact.querySelector("dt")?.textContent, fact.querySelector("dd")?.textContent]));
    expect(analystFacts).toMatchObject({ Salary: "Not stated", "Salary range": "Not stated", Posted: "Not stated", Department: "Not stated", "Work model": "Remote" });
  });
});

describe("the derived facts", () => {
  const german = "Wir suchen eine Person für unser Team, die mit uns die Plattform weiterentwickelt. Du bist verantwortlich für den Betrieb der Dienste und arbeitest eng mit dem Produktteam zusammen. Das Pensum beträgt 60-80%.";
  const derivedView: RadarView = { rows: [jobRow({ id: "fakeboard:s1", title: "Senior Backend Engineer (m/w/d)", url: "https://fakeboard.invalid/acme/s1" })], sources: [{ ...sourceLine("fakeboard", "ok"), jobs: 1 }] };

  function derived(root: HTMLElement): Record<string, string | null | undefined> {
    return Object.fromEntries([...root.querySelectorAll(".facts > div")].map((fact) => [fact.querySelector("dt")?.textContent, fact.querySelector("dd")?.textContent]));
  }

  it("shows language, seniority and hours of a loaded text, next to the other facts", async () => {
    const root = await mount({ radar: derivedView, loadText: async () => german });

    open(root, "Senior Backend Engineer (m/w/d)");

    await vi.waitFor(() => expect(derived(root)).toMatchObject({ Language: "German", Seniority: "Senior", Hours: "Part-time, 60-80%" }));
    expect(derived(root)).toHaveProperty("Source", "Fake Board");
  });

  it("words what it cannot derive as unknown, and shows a placeholder while the text loads", async () => {
    let finish: (text: string) => void = () => undefined;
    const root = await mount({ radar: derivedView, loadText: () => new Promise<string>((resolve) => (finish = resolve)) });

    open(root, "Senior Backend Engineer (m/w/d)");
    expect(derived(root)).toMatchObject({ Language: "…", Seniority: "Senior", Hours: "…" });

    await act(async () => finish("Short text."));
    await vi.waitFor(() => expect(derived(root)).toMatchObject({ Language: "Unknown", Hours: "Unknown" }));
  });

  it("is worded in German with the German messages", async () => {
    const root = await mount({ radar: derivedView, messages: de, loadText: async () => german });

    open(root, "Senior Backend Engineer (m/w/d)");

    await vi.waitFor(() => expect(derived(root)).toMatchObject({ Sprache: "Deutsch", Karrierestufe: "Senior", Arbeitszeit: "Teilzeit, 60-80 %" }));
  });
});

describe("the salary range", () => {
  const pay = (compensation: string) => ({ rows: [jobRow({ id: "fakeboard:p1", title: "Support Engineer", compensation, url: "https://fakeboard.invalid/acme/p1" })], sources: [{ ...sourceLine("fakeboard", "ok"), jobs: 1 }] }) satisfies RadarView;
  const facts = (root: HTMLElement) => Object.fromEntries([...root.querySelectorAll(".facts > div")].map((fact) => [fact.querySelector("dt")?.textContent, fact.querySelector("dd")?.textContent]));

  it("shows the range read from the text beside the unchanged text", async () => {
    const root = await mount({ radar: pay("EUR 60000–73000 per year") });

    open(root, "Support Engineer");

    expect(facts(root)).toMatchObject({ Salary: "EUR 60000–73000 per year", "Salary range": "EUR 60,000–73,000 per year" });
  });

  it("says Unknown when the text states no range, and keeps the text", async () => {
    const root = await mount({ radar: pay("Competitive") });

    open(root, "Support Engineer");

    expect(facts(root)).toMatchObject({ Salary: "Competitive", "Salary range": "Unknown" });
  });

  it("is worded in German with German number formats", async () => {
    const root = await mount({ radar: pay("ab 55.000 € im Jahr"), messages: de });

    open(root, "Support Engineer");

    expect(facts(root)).toMatchObject({ Gehalt: "ab 55.000 € im Jahr", Gehaltsspanne: "ab 55.000 EUR pro Jahr" });
  });
});

describe("the full text", () => {
  const posting = [
    "About the team",
    "We build the billing platform for small shops. Visit https://example.invalid/team, or read https://example.invalid/blog/billing.",
    "What you will do",
    "• Design services (see https://example.invalid/docs)",
    "• Review code",
    "- Run on-call every sixth week",
    "– Mentor two juniors",
    "You bring a lot of curiosity and several years of backend experience in production systems.",
  ].join("\n");

  it("loads the text of the opened posting by its job id and formats headings, lists and links", async () => {
    const loadText = vi.fn(async () => posting);
    const root = await mount({ loadText });

    open(root, "Backend Engineer");

    await vi.waitFor(() => expect(text(root)).not.toBeNull());
    expect(loadText).toHaveBeenCalledWith("fakeboard:b1");
    expect([...(text(root)?.querySelectorAll("h3") ?? [])].map((heading) => heading.textContent)).toEqual(["About the team", "What you will do"]);
    expect([...(text(root)?.querySelectorAll("ul li") ?? [])].map((item) => item.textContent)).toEqual([
      "Design services (see https://example.invalid/docs)",
      "Review code",
      "Run on-call every sixth week",
      "Mentor two juniors",
    ]);
    // The four list lines form one list; the closing parenthesis and the full stop are not part of an address.
    expect(text(root)?.querySelectorAll("ul")).toHaveLength(1);
    expect([...(text(root)?.querySelectorAll("p") ?? [])].map((paragraph) => paragraph.textContent)).toEqual([
      "We build the billing platform for small shops. Visit https://example.invalid/team, or read https://example.invalid/blog/billing.",
      "You bring a lot of curiosity and several years of backend experience in production systems.",
    ]);
    const links = [...(text(root)?.querySelectorAll("a") ?? [])];
    expect(links.map((link) => link.getAttribute("href"))).toEqual(["https://example.invalid/team", "https://example.invalid/blog/billing", "https://example.invalid/docs"]);
    for (const link of links) {
      expect(link.getAttribute("target")).toBe("_blank");
      expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    }
  });

  it("shows text as text: markup stays visible as typed and only http(s) addresses become links", async () => {
    const hostile = ["<img src=x onerror=alert(1)>", "<b>Bold</b> and javascript:alert(1) and [click](javascript:alert(2)) and data:text/html,hi", "See https://example.invalid/ok now"].join("\n");
    const root = await mount({ loadText: async () => hostile });

    open(root, "Backend Engineer");

    await vi.waitFor(() => expect(text(root)).not.toBeNull());
    expect(text(root)?.querySelector("img, b")).toBeNull();
    expect(text(root)?.textContent).toContain("<img src=x onerror=alert(1)>");
    expect(text(root)?.textContent).toContain("<b>Bold</b>");
    expect([...(text(root)?.querySelectorAll("a") ?? [])].map((link) => link.getAttribute("href"))).toEqual(["https://example.invalid/ok"]);
  });

  it("shows a placeholder while the text loads", async () => {
    let finish: (value: string) => void = () => {};
    const root = await mount({ loadText: () => new Promise<string>((resolve) => (finish = resolve)) });

    open(root, "Backend Engineer");

    expect(detail(root)?.textContent).toContain("Loading the full text …");
    expect(text(root)).toBeNull();
    await act(async () => finish("Some text"));
    await vi.waitFor(() => expect(text(root)?.textContent).toBe("Some text"));
    expect(detail(root)?.textContent).not.toContain("Loading the full text");
  });

  it("says that the text could not be loaded and keeps 'Open posting'", async () => {
    const root = await mount({ loadText: async () => Promise.reject(new Error("HTTP 503")) });

    open(root, "Backend Engineer");

    await vi.waitFor(() => expect(detail(root)?.querySelector("[role=alert]")?.textContent).toBe("The full text could not be loaded: HTTP 503"));
    expect(root.querySelector(".detail-card a.open-posting")).not.toBeNull();
    expect(text(root)).toBeNull();
  });

  it("without a loader shows the facts and 'Open posting' with a note", async () => {
    const root = await mount({ loadText: undefined });

    open(root, "Backend Engineer");

    expect(detail(root)?.textContent).toContain("The full text is not available in this view.");
    expect(root.querySelector(".detail-card a.open-posting")).not.toBeNull();
    expect(root.querySelectorAll(".facts > div")).toHaveLength(11);
  });

  it("does not load a text twice in a visit, but tries a failed one again", async () => {
    const loadText = vi.fn<(id: string) => Promise<string>>().mockRejectedValueOnce(new Error("offline")).mockImplementation(async (id) => `Text of ${id}`);
    const root = await mount({ loadText });

    open(root, "Backend Engineer");
    await vi.waitFor(() => expect(detail(root)?.querySelector("[role=alert]")).not.toBeNull());
    back(root);
    open(root, "Backend Engineer");
    await vi.waitFor(() => expect(text(root)?.textContent).toBe("Text of fakeboard:b1"));
    back(root);
    open(root, "Data Analyst");
    await vi.waitFor(() => expect(text(root)?.textContent).toBe("Text of fakeboard:a1"));
    back(root);
    open(root, "Backend Engineer");
    await vi.waitFor(() => expect(text(root)?.textContent).toBe("Text of fakeboard:b1"));

    expect(loadText.mock.calls.map(([id]) => id)).toEqual(["fakeboard:b1", "fakeboard:b1", "fakeboard:a1"]);
  });

  it("never shows the text of the posting opened before while the next one loads", async () => {
    const pending = new Map<string, (text: string) => void>();
    const loadText = (id: string) => new Promise<string>((resolve) => pending.set(id, resolve));
    const root = await mount({ loadText });
    open(root, "Backend Engineer");
    await act(async () => pending.get("fakeboard:b1")?.("Text of the backend job"));
    await vi.waitFor(() => expect(text(root)?.textContent).toBe("Text of the backend job"));

    back(root);
    open(root, "Data Analyst");

    expect(text(root)).toBeNull();
    expect(detail(root)?.textContent).toContain("Loading the full text …");
  });
});

describe("the card", () => {
  it("marks a posting that is no longer advertised", async () => {
    const gone = jobRow({ id: "fakeboard:old", title: "Retired Role", url: "https://fakeboard.invalid/acme/old" });
    const markStore = memoryMarkStore(marks({ id: gone.id, kind: "interesting", posting: gone }));
    const root = await mount({ markStore, markView: "all", radar: { rows: [backend], sources: [sourceLine("fakeboard", "ok")] }, loadText: async () => "x" });
    expect(titles(root)).toContain("Retired Role");

    open(root, "Retired Role");

    expect(detail(root)?.textContent).toContain("This posting is no longer advertised by its source.");
  });

  it("marks the posting, sets the application date and keeps the page open when a mark takes the posting out of the list", async () => {
    const markStore = memoryMarkStore();
    const root = await mount({ markStore });
    open(root, "Backend Engineer");
    const mark = (kind: string) => root.querySelector<HTMLButtonElement>(`.detail-card button.mark[data-kind=${kind}]`) as HTMLButtonElement;

    act(() => mark("applied").click());

    await vi.waitFor(() => expect(markStore.saved.marks.map(({ id, kind }) => [id, kind])).toEqual([[backend.id, "applied"]]));
    expect(mark("applied").getAttribute("aria-pressed")).toBe("true");
    const date = root.querySelector<HTMLInputElement>(".detail-card input[type=date]");
    expect(date?.value).toBe("2026-12-06");
    act(() => {
      if (date) date.value = "2026-12-01";
      date?.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await vi.waitFor(() => expect(markStore.saved.marks[0]?.appliedOn).toBe("2026-12-01"));

    // An applied posting leaves the Open list; the page stays.
    expect(detail(root)?.querySelector("h2")?.textContent).toBe("Backend Engineer");
    act(() => mark("hidden").click());
    await vi.waitFor(() => expect(markStore.saved.marks[0]?.kind).toBe("hidden"));
    expect(detail(root)?.querySelector("h2")?.textContent).toBe("Backend Engineer");
    back(root);
    expect(titles(root)).toEqual(["Data Analyst"]);
  });
});

describe("going back", () => {
  it("returns to the list with the filters and the scroll position kept, and focuses the row", async () => {
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    Object.defineProperty(window, "scrollY", { value: 420, configurable: true });
    const root = await mount({ filters: { text: "engineer" } });
    expect(titles(root)).toEqual(["Backend Engineer"]);

    open(root, "Backend Engineer");
    expect(scrollTo).toHaveBeenLastCalledWith(0, 0);
    back(root);

    expect(titles(root)).toEqual(["Backend Engineer"]);
    expect(root.querySelector<HTMLInputElement>("input[type=search]")?.value).toBe("engineer");
    expect(scrollTo).toHaveBeenLastCalledWith(0, 420);
    expect(document.activeElement).toBe(rowOf(root, "Backend Engineer"));
    Reflect.deleteProperty(window, "scrollY");
  });

  it("is also what a click on a list or a source in the sidebar does", async () => {
    const root = await mount();
    open(root, "Backend Engineer");

    act(() => root.querySelector<HTMLButtonElement>(".sidebar [data-source=fakeboard] button")?.click());

    expect(detail(root)).toBeNull();
    expect(titles(root)).toEqual(["Backend Engineer", "Data Analyst"]);
  });
});

describe("in German", () => {
  it("words the page in German", async () => {
    const root = await mount({ messages: de, loadText: async () => Promise.reject(new Error("offline")) });

    open(root, "Backend Engineer");

    expect(detail(root)?.textContent).toContain("Zurück");
    await vi.waitFor(() => expect(detail(root)?.textContent).toContain("Der Volltext konnte nicht geladen werden: offline"));
    expect(detail(root)?.textContent).toContain("Eckdaten");
    expect(detail(root)?.textContent).toContain("Stelle öffnen");
  });
});
