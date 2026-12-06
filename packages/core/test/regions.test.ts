import { describe, expect, it } from "vitest";
import { findRegion, genericRegionId, inRegion, jobSummary, parseRegionDefinitions, REGIONS, type JobFields, type RegionDefinition } from "@job-radar/core";

function job(fields: Partial<JobFields> = {}) {
  return jobSummary({ source: "example", nativeId: "1", company: "Acme Robotics", title: "Engineer", url: "https://example.test/1", ...fields });
}

function region(id: string): RegionDefinition {
  const found = findRegion(id);
  if (!found) throw new Error(`no region ${id}`);
  return found;
}

describe("generic regions", () => {
  it("lists the generic regions with ids and labels", () => {
    expect(REGIONS.map(({ id }) => id)).toEqual(["dach", "dach-or-remote", "europe", "germany", "us", "remote-worldwide"]);
    expect(findRegion("nowhere")).toBeUndefined();
  });

  it.each([
    ["Munich, Germany", true],
    ["München", true],
    ["Muenchen", true],
    ["Köln", true],
    ["Frankfurt am Main", true],
    ["Wien, Österreich", true],
    ["Zürich", true],
    ["Basel, Switzerland", true],
    ["DACH", true],
    ["Paris, France", false],
    ["Łódź, Poland", false],
    ["London, United Kingdom", false],
    ["Austin, TX", false],
    ["Hannoverian Street, Nowhere", false],
    ["Essenza Plaza", false],
  ])("DACH for the place %s: %s", (place, expected) => {
    expect(inRegion(job({ locations: [place] }), region("dach"))).toBe(expected);
  });

  it("looks at every location of a job", () => {
    expect(inRegion(job({ locations: ["Lisbon", "Hamburg"] }), region("dach"))).toBe(true);
  });

  it("does not look at the title", () => {
    expect(inRegion(job({ title: "Engineer Berlin", locations: ["Paris"] }), region("dach"))).toBe(false);
  });

  it("puts a job without a place outside a place region, remote or not", () => {
    expect(inRegion(job({ locations: [] }), region("dach"))).toBe(false);
    expect(inRegion(job({ locations: [], workModel: "remote" }), region("dach"))).toBe(false);
  });

  it("treats a bare remote marker as no place", () => {
    for (const marker of ["Remote", "Home Office", "Home-Office", "Homeoffice", "Work from home", "Fully remote", "Remote-first", "Remote / Home Office"]) {
      expect(inRegion(job({ locations: [marker], workModel: "remote" }), region("dach-or-remote"))).toBe(true);
      expect(inRegion(job({ locations: [marker], workModel: "remote" }), region("remote-worldwide"))).toBe(true);
      expect(inRegion(job({ locations: [marker], workModel: "remote" }), region("dach"))).toBe(false);
    }
    expect(inRegion(job({ locations: ["Remote", "Hamburg"], workModel: "remote" }), region("dach"))).toBe(true);
  });

  it("does not take a place name for a different place", () => {
    expect(inRegion(job({ locations: ["Sydney, New South Wales"] }), region("europe"))).toBe(false);
    expect(inRegion(job({ locations: ["Washington, DC"] }), region("us"))).toBe(true);
    expect(inRegion(job({ locations: ["Portland, OR"] }), region("us"))).toBe(true);
    expect(inRegion(job({ locations: ["Cardiff, Wales"] }), region("europe"))).toBe(true);
  });

  it("Germany contains German places only", () => {
    expect(inRegion(job({ locations: ["Düsseldorf"] }), region("germany"))).toBe(true);
    expect(inRegion(job({ locations: ["Duesseldorf, Nordrhein-Westfalen"] }), region("germany"))).toBe(true);
    expect(inRegion(job({ locations: ["Vienna"] }), region("germany"))).toBe(false);
  });

  it("Europe contains DACH and the rest of Europe, including area names", () => {
    expect(inRegion(job({ locations: ["Vienna"] }), region("europe"))).toBe(true);
    expect(inRegion(job({ locations: ["Amsterdam, Netherlands"] }), region("europe"))).toBe(true);
    expect(inRegion(job({ locations: ["Remote - EMEA"] }), region("europe"))).toBe(true);
    expect(inRegion(job({ locations: ["Remote, Europe"] }), region("europe"))).toBe(true);
    expect(inRegion(job({ locations: ["New York"] }), region("europe"))).toBe(false);
  });

  it("US contains US places and states", () => {
    expect(inRegion(job({ locations: ["San Francisco, CA"] }), region("us"))).toBe(true);
    expect(inRegion(job({ locations: ["Remote, United States"] }), region("us"))).toBe(true);
    expect(inRegion(job({ locations: ["Remote - USA"] }), region("us"))).toBe(true);
    expect(inRegion(job({ locations: ["Berlin"] }), region("us"))).toBe(false);
    expect(inRegion(job({ locations: ["Remote (US)"] }), region("us"))).toBe(true);
  });

  it("remote worldwide contains jobs that name the whole world", () => {
    expect(inRegion(job({ locations: ["Worldwide"], workModel: "remote" }), region("remote-worldwide"))).toBe(true);
    expect(inRegion(job({ locations: ["Anywhere"], workModel: "remote" }), region("remote-worldwide"))).toBe(true);
    expect(inRegion(job({ locations: ["Weltweit"], workModel: "remote" }), region("remote-worldwide"))).toBe(true);
    expect(inRegion(job({ locations: ["Berlin"], workModel: "remote" }), region("remote-worldwide"))).toBe(false);
  });

  it("remote worldwide takes a remote job without a place but not an on-site one", () => {
    expect(inRegion(job({ locations: [], workModel: "remote" }), region("remote-worldwide"))).toBe(true);
    expect(inRegion(job({ locations: [] }), region("remote-worldwide"))).toBe(false);
  });

  describe("DACH or remote", () => {
    const dachOrRemote = region("dach-or-remote");

    it("takes DACH places", () => {
      expect(inRegion(job({ locations: ["Berlin"] }), dachOrRemote)).toBe(true);
    });

    it("takes remote jobs without a place, in Europe or worldwide", () => {
      expect(inRegion(job({ locations: [], workModel: "remote" }), dachOrRemote)).toBe(true);
      expect(inRegion(job({ locations: ["Remote - Europe"], workModel: "remote" }), dachOrRemote)).toBe(true);
      expect(inRegion(job({ locations: ["Remote - EMEA"], workModel: "remote" }), dachOrRemote)).toBe(true);
      expect(inRegion(job({ locations: ["Anywhere"], workModel: "remote" }), dachOrRemote)).toBe(true);
    });

    it("takes a remote job by its remote flag when the work model is unknown", () => {
      expect(inRegion(job({ locations: ["Worldwide"], remote: true }), dachOrRemote)).toBe(true);
    });

    it("rejects remote jobs tied to another region and on-site jobs elsewhere", () => {
      expect(inRegion(job({ locations: ["Remote - US"], workModel: "remote" }), dachOrRemote)).toBe(false);
      expect(inRegion(job({ locations: ["Paris"] }), dachOrRemote)).toBe(false);
      expect(inRegion(job({ locations: [] }), dachOrRemote)).toBe(false);
      expect(inRegion(job({ locations: ["Worldwide"], workModel: "on-site" }), dachOrRemote)).toBe(false);
    });
  });
});

describe("custom regions", () => {
  const nordics: RegionDefinition = { id: "nordics", label: "Nordics", places: ["Stockholm", "Oslo", "Helsinki", "Copenhagen"] };

  it("applies a definition the user wrote", () => {
    expect(inRegion(job({ locations: ["Oslo, Norway"] }), nordics)).toBe(true);
    expect(inRegion(job({ locations: ["Berlin"] }), nordics)).toBe(false);
  });

  it("parses definitions from untrusted JSON", () => {
    const parsed = parseRegionDefinitions([{ id: "nordics", label: "Nordics", places: ["Oslo"], remoteWithoutPlace: true }]);
    expect(parsed).toEqual([{ id: "nordics", label: "Nordics", places: ["Oslo"], remoteWithoutPlace: true }]);
  });

  it.each([
    ["not a list", { id: "x" }],
    ["an entry that is no object", ["x"]],
    ["a missing id", [{ label: "X", places: ["Oslo"] }]],
    ["an id with spaces", [{ id: "my region", label: "X", places: ["Oslo"] }]],
    ["a missing label", [{ id: "x", places: ["Oslo"] }]],
    ["places that are no list of strings", [{ id: "x", label: "X", places: "Oslo" }]],
    ["an empty place", [{ id: "x", label: "X", places: [""] }]],
    ["remotePlaces that are no list", [{ id: "x", label: "X", places: ["Oslo"], remotePlaces: "Oslo" }]],
    ["a flag that is no boolean", [{ id: "x", label: "X", places: ["Oslo"], remoteWithoutPlace: "yes" }]],
    ["an unknown field", [{ id: "x", label: "X", places: ["Oslo"], extra: 1 }]],
    ["a repeated id", [{ id: "x", label: "X", places: ["Oslo"] }, { id: "x", label: "Y", places: ["Rome"] }]],
  ])("rejects %s", (_label, input) => {
    expect(() => parseRegionDefinitions(input)).toThrowError(expect.objectContaining({ code: "INVALID_CONFIG" }));
  });
});

describe("genericRegionId", () => {
  it("names a generic region and no region of the user's own, also one under a generic id", () => {
    const dach = findRegion("dach");
    expect(genericRegionId(dach)).toBe("dach");
    expect(genericRegionId({ id: "dach", label: "Own", places: ["Gdansk"] })).toBeUndefined();
    expect(genericRegionId(undefined)).toBeUndefined();
  });
});
