import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_MAX_TEXT_LOADS,
  HARD_CONDITIONS,
  JobRadarError,
  parseLabelDatasetText,
  parseProfileText,
  RANK_STAGES,
  rankJobs,
  type HardCondition,
  type ProfileVariant,
  type RankableJob,
  type RankResult,
} from "@job-radar/core";

/** Invented texts and postings only; the dataset is the invented golden dataset. */
const folder = new URL("./fixtures/golden-dataset/", import.meta.url);
const read = (name: string): string => readFileSync(new URL(name, folder), "utf8");

const dataset = parseLabelDatasetText(read("labels.json"));
const profile = parseProfileText(read("profile.json"));
const manifest = JSON.parse(read("manifest.json")) as { variants: Record<string, { clearPositives: string[] }> };

const goldenJobs: RankableJob[] = [...new Map(dataset.labels.map((label) => [label.snapshot.id, label.snapshot])).values()].map(
  ({ text, sourceId, url, ...rest }) => ({ ...rest, source: sourceId, url: url ?? "", descriptionText: text }),
);

const ENGLISH =
  "We are looking for a person to join our team and build the platform with us. You will be responsible for the operation of the services and work closely with the product team. We offer an open environment and a lot of room for your own ideas.";
const GERMAN =
  "Wir suchen eine Person für unser Team, die mit uns die Plattform weiterentwickelt. Du bist verantwortlich für den Betrieb der Dienste und arbeitest eng mit dem Produktteam zusammen. Wir bieten dir ein offenes Umfeld und viel Raum für eigene Ideen.";

/** A job that satisfies every condition below and states every value; tests change one field at a time. */
const BASE_JOB: RankableJob = {
  id: "fakeboard:t001",
  source: "fakeboard",
  company: "Quillfeather Example GmbH",
  title: "Senior Backend Engineer",
  employmentType: "Full-time",
  locations: ["Berlin"],
  workModel: "hybrid",
  remote: false,
  url: "https://fakeboard.invalid/t001",
  compensation: "EUR 90,000 - 110,000 per year",
  descriptionText: `${ENGLISH} This is a full-time position with 40 hours per week.`,
};

const BASE_VARIANT: ProfileVariant = {
  id: "test-variant",
  label: "Test",
  targetRole: "Senior Backend Engineer",
  rolePresets: [],
  skillWeights: [],
  conditions: {},
  factIds: [],
};

const variantWith = (conditions: ProfileVariant["conditions"], seniority?: ProfileVariant["seniority"]): ProfileVariant => ({
  ...BASE_VARIANT,
  conditions,
  ...(seniority && { seniority }),
});

const job = (changes: Partial<RankableJob>, drop: readonly (keyof RankableJob)[] = []): RankableJob => {
  const copy: Record<string, unknown> = { ...BASE_JOB, ...changes };
  for (const key of drop) delete copy[key];
  return copy as unknown as RankableJob;
};

/** What the hard filters do with one job: `dropped:<condition>`, or `kept` with its unknown conditions. */
async function outcomeOf(subject: RankableJob, variant: ProfileVariant): Promise<string> {
  const result = await rankJobs([subject], variant);
  const dropped = result.stages[0]?.dropped[0];
  if (dropped !== undefined) return `dropped:${dropped.condition}`;
  const kept = result.jobs[0];
  return kept === undefined ? "lost" : kept.unknownConditions.length === 0 ? "kept" : `kept, unknown:${kept.unknownConditions.join(",")}`;
}

const idsOf = (result: RankResult): string[] => result.jobs.map((ranked) => ranked.job.id);
const short = (id: string): string => id.replace("fakeboard:g", "");

/** The dataset's expected outcome per variant, written out so that a change of the filters shows in review. */
const EXPECTED: Record<string, { dropped: Record<string, HardCondition>; unknown: Partial<Record<HardCondition, string>> }> = {
  "backend-platform": {
    dropped: {"103": "region", "106": "region", "107": "region", "108": "region", "109": "region", "110": "region", "111": "region", "113": "region", "114": "region", "014": "region", "018": "region", "021": "work-model", "022": "minimum-salary", "023": "work-model", "024": "employment-type", "025": "minimum-salary", "026": "region", "028": "minimum-salary", "029": "minimum-salary", "030": "seniority", "031": "seniority", "032": "minimum-salary", "034": "work-model", "035": "work-model", "038": "region", "039": "work-model", "044": "employment-type", "047": "region", "049": "region", "050": "minimum-salary", "052": "minimum-salary", "053": "region", "055": "work-model", "057": "region", "058": "employment-type", "059": "region", "060": "minimum-salary", "061": "work-model", "062": "minimum-salary", "063": "employment-type", "064": "work-model", "066": "region", "068": "minimum-salary", "069": "seniority", "070": "work-model", "071": "region", "073": "region", "074": "region", "075": "work-model", "076": "minimum-salary", "077": "work-model", "078": "work-model", "080": "minimum-salary", "081": "region", "082": "work-model", "083": "minimum-salary", "084": "employment-type", "086": "region", "087": "region", "088": "work-model", "095": "region", "097": "region"},
    unknown: {
      "employment-type": "003 005 006 011 015 017 019 020 027 033 036 037 041 043 045 051 056 065 067 072 079 085 089 090 091 092 093 096 098 099 100 101 102 104 105",
      "minimum-salary": "005 020 079 089 090 091 092 093 094 096 098 099 100 101 102 104 105",
      "seniority": "011 012 017 042 045 065 079 085 089 090 091 092 093 094 096 098 099 101",
      "work-model": "089 094 096 102",
      "language-of-work": "089 090 091 092 096 099 100 102",
      "region": "096",
    },
  },
  "data-platform": {
    dropped: {"102": "seniority", "103": "region", "104": "region", "108": "region", "109": "region", "111": "seniority", "005": "seniority", "008": "seniority", "020": "region", "021": "work-model", "023": "work-model", "024": "hours", "026": "work-model", "029": "minimum-salary", "030": "seniority", "031": "hours", "032": "minimum-salary", "033": "seniority", "034": "work-model", "035": "work-model", "038": "region", "039": "work-model", "055": "work-model", "059": "work-model", "060": "minimum-salary", "061": "work-model", "062": "minimum-salary", "063": "hours", "064": "work-model", "066": "work-model", "068": "minimum-salary", "069": "seniority", "070": "work-model", "071": "seniority", "074": "region", "075": "work-model", "076": "minimum-salary", "077": "work-model", "078": "work-model", "080": "minimum-salary", "081": "work-model", "082": "work-model", "083": "minimum-salary", "084": "hours", "086": "region", "087": "minimum-salary", "088": "work-model"},
    unknown: {
      "hours": "001 002 003 006 007 009 010 011 012 013 014 015 016 017 018 019 022 025 027 028 036 037 040 041 042 043 044 045 046 047 049 050 051 052 053 054 056 057 058 065 067 072 073 079 085 089 090 091 092 093 094 095 096 097 098 099 100 101 105 106 107 110 113 114",
      "employment-type": "003 006 011 014 015 017 018 019 027 028 036 037 041 043 045 047 049 050 051 052 056 057 065 067 072 073 079 085 089 090 091 092 093 095 096 097 098 099 100 101 105 106 107 110 113",
      "seniority": "011 012 017 042 045 047 050 053 057 058 065 079 085 089 090 091 092 093 094 095 096 097 098 099 101",
      "minimum-salary": "018 053 057 079 089 090 091 092 093 094 095 096 097 098 099 100 101 105 106 107 110",
      "work-model": "089 094 096",
      "language-of-work": "089 090 091 092 096 099 100",
      "region": "096 100",
    },
  },
};

const goldenResults = new Map(
  await Promise.all(profile.variants.map(async (variant) => [variant.id, await rankJobs(goldenJobs, variant, { stages: { "hard-filters": true } })] as const)),
);

describe("rankJobs with only the hard filters, on the golden dataset", () => {
  for (const variant of profile.variants) {
    describe(variant.id, () => {
      const result = goldenResults.get(variant.id) as RankResult;
      const expected = EXPECTED[variant.id];

      it("drops exactly the expected postings and names the condition that removed each", async () => {
        const dropped = Object.fromEntries((result.stages[0]?.dropped ?? []).map((entry) => [short(entry.job.id), entry.condition]));
        expect(dropped).toEqual(expected?.dropped);
      });

      it("keeps every other posting in its original order and flags the expected unknowns", async () => {
        const droppedIds = new Set((result.stages[0]?.dropped ?? []).map((entry) => entry.job.id));
        expect(idsOf(result)).toEqual(goldenJobs.map((entry) => entry.id).filter((id) => !droppedIds.has(id)));
        const unknown: Partial<Record<HardCondition, string[]>> = {};
        for (const ranked of result.jobs) {
          for (const condition of ranked.unknownConditions) (unknown[condition] ??= []).push(short(ranked.job.id));
        }
        expect(Object.fromEntries(Object.entries(unknown).map(([condition, ids]) => [condition, [...ids].sort().join(" ")]))).toEqual(
          Object.fromEntries(Object.entries(expected?.unknown ?? {}).map(([condition, ids]) => [condition, ids.split(" ").sort().join(" ")])),
        );
      });

      it("keeps every clear positive of the manifest", async () => {
        const kept = new Set(idsOf(result));
        for (const id of manifest.variants[variant.id]?.clearPositives ?? []) expect(kept.has(id), id).toBe(true);
      });

      it("reports what the stage did", async () => {
        expect(result.variantId).toBe(variant.id);
        expect(result.stages).toHaveLength(RANK_STAGES.length);
        expect(result.stages[0]).toMatchObject({
          stage: "hard-filters",
          ran: true,
          received: goldenJobs.length,
          kept: result.jobs.length,
        });
        expect(result.jobs.length + (result.stages[0]?.dropped.length ?? 0)).toBe(goldenJobs.length);
      });
    });
  }
});

describe("rankJobs stage options", () => {
  const variant = profile.variants[0] as ProfileVariant;

  it("runs the hard filters by default", async () => {
    expect((await rankJobs(goldenJobs, variant)).stages[0]?.ran).toBe(true);
  });

  it("passes every job on unchanged when the stage is switched off, and says so", async () => {
    const result = await rankJobs(goldenJobs, variant, { stages: { "hard-filters": false } });
    expect(idsOf(result)).toEqual(goldenJobs.map((entry) => entry.id));
    expect(result.jobs.every((ranked) => ranked.unknownConditions.length === 0)).toBe(true);
    expect(result.stages[0]).toEqual({ stage: "hard-filters", ran: false, received: goldenJobs.length, kept: goldenJobs.length, dropped: [], textMissing: [], textLoaded: 0 });
  });

  it("returns an empty result for no jobs", async () => {
    const result = await rankJobs([], variant);
    expect(result.jobs).toEqual([]);
    expect(result.stages[0]).toMatchObject({ received: 0, kept: 0, dropped: [] });
  });

  it("applies nothing for a variant without conditions", async () => {
    const result = await rankJobs(goldenJobs, variantWith({}));
    expect(idsOf(result)).toEqual(goldenJobs.map((entry) => entry.id));
    expect(result.jobs.every((ranked) => ranked.unknownConditions.length === 0)).toBe(true);
  });

  it("does not change its input", async () => {
    const before = JSON.stringify(goldenJobs);
    await rankJobs(goldenJobs, variant);
    expect(JSON.stringify(goldenJobs)).toBe(before);
  });

  it("reads the regions of a variant from the given definitions", async () => {
    const regions = [{ id: "my-area", label: "My area", places: ["berlin"] }];
    const inArea = variantWith({ regions: ["my-area"] });
    expect((await rankJobs([job({})], inArea, { regions })).jobs).toHaveLength(1);
    expect((await rankJobs([job({ locations: ["Hamburg"] })], inArea, { regions })).jobs).toHaveLength(0);
  });

  it("refuses a region id that no definition has", async () => {
    await expect(rankJobs([job({})], variantWith({ regions: ["nowhere"] }))).rejects.toThrow(JobRadarError);
    await expect(rankJobs([job({})], variantWith({ regions: ["nowhere"] }))).rejects.toThrow(/nowhere/);
  });

  it("does not look at the regions of a variant while the hard filters are off", async () => {
    const result = await rankJobs([job({})], variantWith({ regions: ["nowhere"] }), { stages: { "hard-filters": false } });
    expect(result.jobs).toHaveLength(1);
  });

  it("names every hard condition in its results", async () => {
    expect([...HARD_CONDITIONS].sort()).toEqual(
      ["employment-type", "hours", "language-of-work", "minimum-salary", "region", "seniority", "work-model"].sort(),
    );
  });
});

describe("hard conditions", () => {
  it("keeps a job that satisfies every condition without flags", async () => {
    const everything = variantWith(
      {
        regions: ["dach"],
        workModels: ["hybrid"],
        minimumSalary: { amount: 80000, currency: "EUR", period: "year" },
        hours: { partTime: false, hoursPerWeek: 40 },
        employmentTypes: ["full-time"],
        languagesOfWork: ["en"],
      },
      ["senior"],
    );
    expect(await outcomeOf(job({}), everything)).toBe("kept");
  });

  describe("region", () => {
    const dach = variantWith({ regions: ["dach"] });

    it("drops a job whose locations are outside the region and keeps one inside", async () => {
      expect(await outcomeOf(job({ locations: ["Madrid"] }), dach)).toBe("dropped:region");
      expect(await outcomeOf(job({ locations: ["Zurich"] }), dach)).toBe("kept");
    });

    it("keeps a job in any of several regions", async () => {
      expect(await outcomeOf(job({ locations: ["Madrid"] }), variantWith({ regions: ["dach", "europe"] }))).toBe("kept");
    });

    it("keeps a job with no location and marks it unknown", async () => {
      expect(await outcomeOf(job({ locations: [] }), dach)).toBe("kept, unknown:region");
    });

    it("marks a remote job without a place unknown when the region does not admit it, and keeps it when it does", async () => {
      const remote = job({ locations: ["Remote"], remote: true, workModel: "remote" });
      expect(await outcomeOf(remote, dach)).toBe("kept, unknown:region");
      expect(await outcomeOf(remote, variantWith({ regions: ["dach-or-remote"] }))).toBe("kept");
    });
  });

  describe("work model", () => {
    const remoteOnly = variantWith({ workModels: ["remote"] });

    it("drops a job with another work model", async () => {
      expect(await outcomeOf(job({ workModel: "on-site" }), remoteOnly)).toBe("dropped:work-model");
    });

    it("keeps a job with a wished work model", async () => {
      expect(await outcomeOf(job({ workModel: "remote", remote: true }), variantWith({ workModels: ["remote", "hybrid"] }))).toBe("kept");
    });

    it("keeps a job with an unknown work model and marks it unknown", async () => {
      expect(await outcomeOf(job({ workModel: "unknown" }), remoteOnly)).toBe("kept, unknown:work-model");
    });
  });

  describe("minimum salary", () => {
    const floor = variantWith({ minimumSalary: { amount: 80000, currency: "EUR", period: "year" } });

    it("drops a job whose range tops out below the floor", async () => {
      expect(await outcomeOf(job({ compensation: "EUR 60,000 - 72,000 per year" }), floor)).toBe("dropped:minimum-salary");
      expect(await outcomeOf(job({ compensation: "up to 70.000 € pro Jahr" }), floor)).toBe("dropped:minimum-salary");
    });

    it("keeps a job whose range reaches the floor", async () => {
      expect(await outcomeOf(job({ compensation: "EUR 70,000 - 90,000 per year" }), floor)).toBe("kept");
      expect(await outcomeOf(job({ compensation: "from 85.000 € pro Jahr" }), floor)).toBe("kept");
    });

    it("keeps a job with an open lower bound below the floor, as unknown", async () => {
      expect(await outcomeOf(job({ compensation: "from 60,000 EUR per year" }), floor)).toBe("kept, unknown:minimum-salary");
    });

    it("keeps a job without a salary text and marks it unknown", async () => {
      expect(await outcomeOf(job({}, ["compensation"]), floor)).toBe("kept, unknown:minimum-salary");
    });

    it("keeps a job whose salary text cannot be read and marks it unknown", async () => {
      expect(await outcomeOf(job({ compensation: "competitive" }), floor)).toBe("kept, unknown:minimum-salary");
    });

    it("does not compare another currency, even when the number is smaller", async () => {
      expect(await outcomeOf(job({ compensation: "USD 50,000 - 60,000 per year" }), floor)).toBe("kept, unknown:minimum-salary");
      expect(await outcomeOf(job({ compensation: "CHF 50,000 - 60,000 per year" }), floor)).toBe("kept, unknown:minimum-salary");
    });

    it("does not compare another period, even when the number is smaller", async () => {
      expect(await outcomeOf(job({ compensation: "EUR 5,000 - 6,000 per month" }), floor)).toBe("kept, unknown:minimum-salary");
      expect(await outcomeOf(job({ compensation: "EUR 40 per hour" }), floor)).toBe("kept, unknown:minimum-salary");
    });

    it("does not compare an amount that names no currency or no period", async () => {
      expect(await outcomeOf(job({ compensation: "60k" }), floor)).toBe("kept, unknown:minimum-salary");
      expect(await outcomeOf(job({ compensation: "EUR 60,000" }), floor)).toBe("kept, unknown:minimum-salary");
    });

    it("compares monthly floors with monthly amounts only", async () => {
      const monthly = variantWith({ minimumSalary: { amount: 5000, currency: "EUR", period: "month" } });
      expect(await outcomeOf(job({ compensation: "EUR 3,000 - 4,000 per month" }), monthly)).toBe("dropped:minimum-salary");
      expect(await outcomeOf(job({ compensation: "EUR 40,000 per year" }), monthly)).toBe("kept, unknown:minimum-salary");
    });
  });

  describe("hours", () => {
    const fullTime = variantWith({ hours: { partTime: false } });
    const thirtyTwo = variantWith({ hours: { partTime: true, hoursPerWeek: 32 } });

    it("applies no condition for a wish that only welcomes part-time", async () => {
      expect(await outcomeOf(job({ descriptionText: "Teilzeit." }), variantWith({ hours: { partTime: true } }))).toBe("kept");
    });

    it("drops a part-time job when only full-time is wished", async () => {
      expect(await outcomeOf(job({ employmentType: "Part-time", descriptionText: `${ENGLISH} Part-time, 20 hours per week.` }), fullTime)).toBe("dropped:hours");
    });

    it("keeps a full-time or a flexible job when only full-time is wished", async () => {
      expect(await outcomeOf(job({}), fullTime)).toBe("kept");
      expect(await outcomeOf(job({ employmentType: "Full-time or part-time" }), fullTime)).toBe("kept");
    });

    it("keeps a job with no readable working time and marks the hours unknown", async () => {
      expect(await outcomeOf(job({ descriptionText: ENGLISH }, ["employmentType"]), fullTime)).toBe("kept, unknown:hours");
      expect(await outcomeOf(job({}, ["descriptionText", "employmentType"]), fullTime)).toBe("kept, unknown:hours");
    });

    it("drops a job that offers fewer weekly hours than wished", async () => {
      expect(await outcomeOf(job({ employmentType: "Part-time", descriptionText: `${ENGLISH} Part-time, 20 hours per week.` }), thirtyTwo)).toBe("dropped:hours");
    });

    it("keeps a job that offers the wished hours or more", async () => {
      expect(await outcomeOf(job({ descriptionText: `${ENGLISH} Part-time with 20 to 32 hours per week.` }), thirtyTwo)).toBe("kept");
      expect(await outcomeOf(job({}), thirtyTwo)).toBe("kept");
    });

    it("does not drop a job that offers full-time as well, whatever part-time hours it names", async () => {
      expect(await outcomeOf(job({ descriptionText: `${GERMAN} Vollzeit oder Teilzeit mit 30 Stunden pro Woche.` }, ["employmentType"]), thirtyTwo)).toBe("kept, unknown:hours");
    });

    it("keeps a full-time job whose hours are near the wished full-time hours", async () => {
      const forty = variantWith({ hours: { partTime: false, hoursPerWeek: 40 } });
      expect(await outcomeOf(job({ descriptionText: `${ENGLISH} Full-time, 38 hours per week.` }), forty)).toBe("kept");
      expect(await outcomeOf(job({ employmentType: "Part-time", descriptionText: `${ENGLISH} Part-time, 30 hours per week.` }), forty)).toBe("dropped:hours");
    });

    it("keeps a job that states no weekly hours and marks the hours unknown", async () => {
      expect(await outcomeOf(job({ descriptionText: `${ENGLISH} Full-time.` }), thirtyTwo)).toBe("kept, unknown:hours");
    });
  });

  describe("language of work", () => {
    const german = variantWith({ languagesOfWork: ["de"] });

    it("drops a job whose text is in another language and keeps one in a wished language", async () => {
      expect(await outcomeOf(job({ descriptionText: ENGLISH }), german)).toBe("dropped:language-of-work");
      expect(await outcomeOf(job({ descriptionText: GERMAN }), german)).toBe("kept");
      expect(await outcomeOf(job({ descriptionText: ENGLISH }), variantWith({ languagesOfWork: ["en", "de"] }))).toBe("kept");
    });

    it("cannot judge a wish for languages the detection does not know", async () => {
      expect(await outcomeOf(job({ descriptionText: ENGLISH }), variantWith({ languagesOfWork: ["fr"] }))).toBe("kept, unknown:language-of-work");
      expect(await outcomeOf(job({ descriptionText: GERMAN }), variantWith({ languagesOfWork: ["fr", "en"] }))).toBe("dropped:language-of-work");
    });

    it("keeps a job without a full text and marks the language unknown", async () => {
      expect(await outcomeOf(job({}, ["descriptionText"]), german)).toBe("kept, unknown:language-of-work");
    });

    it("keeps a job whose text is too short or mixed to name a language, as unknown", async () => {
      expect(await outcomeOf(job({ descriptionText: "Backend engineer wanted." }), german)).toBe("kept, unknown:language-of-work");
      expect(await outcomeOf(job({ descriptionText: `${ENGLISH} ${GERMAN}` }), german)).toBe("kept, unknown:language-of-work");
    });

    it("does not read the language from the title, the company or the source", async () => {
      const titled = job({ title: "Leiter Entwicklung, Teilzeit", company: "Beispiel GmbH", locations: ["Wien"] }, ["descriptionText"]);
      expect(await outcomeOf(titled, variantWith({ languagesOfWork: ["en"] }))).toBe("kept, unknown:language-of-work");
    });

    it("judges the job again once its full text is there", async () => {
      const listing = job({}, ["descriptionText"]);
      expect(await outcomeOf(listing, german)).toBe("kept, unknown:language-of-work");
      expect(await outcomeOf({ ...listing, descriptionText: ENGLISH }, german)).toBe("dropped:language-of-work");
    });
  });

  describe("seniority", () => {
    const senior = variantWith({}, ["senior", "lead"]);

    it("drops a job whose title names another level", async () => {
      expect(await outcomeOf(job({ title: "Junior Backend Engineer" }), senior)).toBe("dropped:seniority");
      expect(await outcomeOf(job({ title: "Backend Engineer Intern" }), senior)).toBe("dropped:seniority");
      expect(await outcomeOf(job({ title: "Mid-level Backend Engineer" }), senior)).toBe("dropped:seniority");
    });

    it("keeps trainee and working-student titles when a junior level is wished", async () => {
      const junior = variantWith({}, ["junior"]);
      expect(await outcomeOf(job({ title: "Trainee Backend Engineering" }), junior)).toBe("kept");
      expect(await outcomeOf(job({ title: "Werkstudent:in Backend" }), junior)).toBe("kept");
      expect(await outcomeOf(job({ title: "Backend Engineer Intern" }), junior)).toBe("dropped:seniority");
    });

    it("keeps a job whose title names a wished level", async () => {
      expect(await outcomeOf(job({ title: "Senior Backend Engineer" }), senior)).toBe("kept");
      expect(await outcomeOf(job({ title: "Teamleiter Entwicklung" }), senior)).toBe("kept");
    });

    it("counts a lead title as a principal wish", async () => {
      expect(await outcomeOf(job({ title: "Principal Engineer" }), variantWith({}, ["principal"]))).toBe("kept");
    });

    it("keeps a job whose title names no level and marks it unknown", async () => {
      expect(await outcomeOf(job({ title: "Backend Engineer" }), senior)).toBe("kept, unknown:seniority");
    });

    it("applies no seniority condition for a variant without a seniority wish", async () => {
      const noWish = variantWith({});
      expect(await outcomeOf(job({ title: "Junior Backend Engineer" }), noWish)).toBe("kept");
      expect(await outcomeOf(job({ title: "Backend Engineer" }), noWish)).toBe("kept");
      expect(await outcomeOf(job({ title: "Backend Engineer Intern" }), noWish)).toBe("kept");
    });
  });

  describe("employment type", () => {
    const fullTime = variantWith({ employmentTypes: ["full-time"] });

    it("drops a job with another employment type", async () => {
      expect(await outcomeOf(job({ employmentType: "Contract" }), fullTime)).toBe("dropped:employment-type");
      expect(await outcomeOf(job({ employmentType: "Praktikum" }), fullTime)).toBe("dropped:employment-type");
    });

    it("keeps a job with a wished employment type", async () => {
      expect(await outcomeOf(job({ employmentType: "Vollzeit" }), fullTime)).toBe("kept");
      expect(await outcomeOf(job({ employmentType: "Contract" }), variantWith({ employmentTypes: ["contract", "freelance"] }))).toBe("kept");
    });

    it("reads the working time of the text when the source states no employment type", async () => {
      expect(await outcomeOf(job({ descriptionText: `${ENGLISH} Part-time.` }, ["employmentType"]), fullTime)).toBe("dropped:employment-type");
      expect(await outcomeOf(job({ descriptionText: `${ENGLISH} Full-time.` }, ["employmentType"]), fullTime)).toBe("kept");
    });

    it("does not read the length of a permanent or fixed-term employment as a contract job", async () => {
      expect(await outcomeOf(job({ employmentType: "Permanent contract" }, ["descriptionText"]), fullTime)).toBe("kept, unknown:employment-type");
      expect(await outcomeOf(job({ employmentType: "Unbefristeter Vertrag, Vollzeit" }), fullTime)).toBe("kept");
      expect(await outcomeOf(job({ employmentType: "Fixed-term contract" }), fullTime)).toBe("dropped:employment-type");
    });

    it("keeps a job that states no employment type and marks it unknown", async () => {
      expect(await outcomeOf(job({ descriptionText: ENGLISH }, ["employmentType"]), fullTime)).toBe("kept, unknown:employment-type");
      expect(await outcomeOf(job({ employmentType: "Permanent" }, ["descriptionText"]), fullTime)).toBe("kept, unknown:employment-type");
    });
  });

  it("reports the first failed condition of a job that fails several", async () => {
    const strict = variantWith({ regions: ["dach"], workModels: ["remote"], minimumSalary: { amount: 200000, currency: "EUR", period: "year" } });
    expect(await outcomeOf(job({ locations: ["Madrid"] }), strict)).toBe("dropped:region");
    expect(await outcomeOf(job({}), strict)).toBe("dropped:work-model");
  });

  it("never drops a job for a condition it cannot judge, even when every value is missing", async () => {
    const everything = variantWith(
      {
        regions: ["dach"],
        workModels: ["remote"],
        minimumSalary: { amount: 80000, currency: "EUR", period: "year" },
        hours: { partTime: false, hoursPerWeek: 40 },
        employmentTypes: ["full-time"],
        languagesOfWork: ["en"],
      },
      ["senior"],
    );
    const bare = job({ title: "Engineer", locations: [], workModel: "unknown" }, ["compensation", "employmentType", "descriptionText"]);
    expect(await outcomeOf(bare, everything)).toBe(`kept, unknown:${HARD_CONDITIONS.join(",")}`);
  });
});

describe("rankJobs full-text stage", () => {
  const german = variantWith({ languagesOfWork: ["de"] });
  /** A posting as a listing holds it: without a full text, unless `changes` gives one. */
  const listed = (id: string, changes: Partial<RankableJob> = {}, drop: readonly (keyof RankableJob)[] = []): RankableJob =>
    job({ id: `fakeboard:${id}`, ...changes }, [...(changes.descriptionText === undefined ? (["descriptionText"] as const) : []), ...drop]);

  /** A loader that records what it was asked for and answers from `texts`; an id without a text fails. */
  function fakeLoader(texts: Record<string, string>): { load: (subject: RankableJob) => Promise<string>; asked: string[] } {
    const asked: string[] = [];
    const load = async (subject: RankableJob): Promise<string> => {
      asked.push(subject.id);
      const text = texts[subject.id];
      if (text === undefined) throw new JobRadarError("NETWORK", `No text for ${subject.id}`);
      return text;
    };
    return { load, asked };
  }

  it("asks only for postings that survived the first pass and have no text", async () => {
    const jobs = [
      listed("a"),
      listed("b", { workModel: "on-site" }),
      listed("c", { descriptionText: ENGLISH }),
      listed("d"),
    ];
    const loader = fakeLoader({ "fakeboard:a": ENGLISH, "fakeboard:d": ENGLISH });
    const result = await rankJobs(jobs, variantWith({ workModels: ["remote", "hybrid"] }), { fullText: { load: loader.load } });
    expect(loader.asked).toEqual(["fakeboard:a", "fakeboard:d"]);
    expect(result.jobs.map((ranked) => ranked.job.id)).toEqual(["fakeboard:a", "fakeboard:c", "fakeboard:d"]);
    expect(result.jobs[0]?.job.descriptionText).toBe(ENGLISH);
    expect(result.stages[1]).toMatchObject({ stage: "full-text", ran: true, received: 3, kept: 3, textLoaded: 2, textMissing: [] });
  });

  it("never asks for more than the maximum, and keeps and flags the postings beyond it", async () => {
    const jobs = [listed("a"), listed("b"), listed("c"), listed("d")];
    const loader = fakeLoader({ "fakeboard:a": ENGLISH, "fakeboard:b": ENGLISH, "fakeboard:c": ENGLISH, "fakeboard:d": ENGLISH });
    const result = await rankJobs(jobs, variantWith({}), { fullText: { load: loader.load, maxLoads: 2 } });
    expect(loader.asked).toEqual(["fakeboard:a", "fakeboard:b"]);
    expect(result.jobs.map((ranked) => [ranked.job.id, ranked.textMissing])).toEqual([
      ["fakeboard:a", undefined],
      ["fakeboard:b", undefined],
      ["fakeboard:c", "over-limit"],
      ["fakeboard:d", "over-limit"],
    ]);
    expect(result.jobs[2]?.job.descriptionText).toBeUndefined();
    expect(result.stages[1]?.textMissing.map(({ job: missing, reason }) => [missing.id, reason])).toEqual([
      ["fakeboard:c", "over-limit"],
      ["fakeboard:d", "over-limit"],
    ]);
  });

  it("counts only postings that need a request against the maximum", async () => {
    const jobs = [listed("a", { descriptionText: ENGLISH }), listed("b", { descriptionText: ENGLISH }), listed("c")];
    const loader = fakeLoader({ "fakeboard:c": ENGLISH });
    const result = await rankJobs(jobs, variantWith({}), { fullText: { load: loader.load, maxLoads: 1 } });
    expect(loader.asked).toEqual(["fakeboard:c"]);
    expect(result.stages[1]?.textMissing).toEqual([]);
  });

  it("loads 50 texts by default and none for a maximum of 0", async () => {
    const jobs = Array.from({ length: 53 }, (_, index) => listed(`n${String(index).padStart(2, "0")}`));
    const everything = Object.fromEntries(jobs.map((entry) => [entry.id, ENGLISH]));
    const byDefault = fakeLoader(everything);
    const result = await rankJobs(jobs, variantWith({}), { fullText: { load: byDefault.load } });
    expect(DEFAULT_MAX_TEXT_LOADS).toBe(50);
    expect(byDefault.asked).toHaveLength(50);
    expect(result.stages[1]?.textMissing).toHaveLength(3);
    const none = fakeLoader(everything);
    const skipped = await rankJobs(jobs, variantWith({}), { fullText: { load: none.load, maxLoads: 0 } });
    expect(none.asked).toEqual([]);
    expect(skipped.jobs.every((ranked) => ranked.textMissing === "over-limit")).toBe(true);
  });

  it("refuses a maximum that is not a whole number of 0 or more, even when the stage is off", async () => {
    const loader = fakeLoader({});
    await expect(rankJobs([], variantWith({}), { fullText: { load: loader.load, maxLoads: -1 }, stages: { "full-text": false } })).rejects.toThrow(JobRadarError);
    for (const maxLoads of [-1, 1.5, Number.NaN]) {
      await expect(rankJobs([listed("a")], variantWith({}), { fullText: { load: loader.load, maxLoads } })).rejects.toThrow(JobRadarError);
    }
  });

  it("flags a posting whose loader throws before returning a promise", async () => {
    const result = await rankJobs([listed("a")], variantWith({}), {
      fullText: {
        load: () => {
          throw new JobRadarError("NETWORK", "no url");
        },
      },
    });
    expect(result.jobs[0]?.textMissing).toBe("load-failed");
  });

  it("drops a posting whose loaded text now clearly violates a condition", async () => {
    const jobs = [listed("a"), listed("b")];
    expect(await outcomeOf(jobs[0] as RankableJob, german)).toBe("kept, unknown:language-of-work");
    const loader = fakeLoader({ "fakeboard:a": ENGLISH, "fakeboard:b": GERMAN });
    const result = await rankJobs(jobs, german, { fullText: { load: loader.load } });
    expect(result.jobs.map((ranked) => ranked.job.id)).toEqual(["fakeboard:b"]);
    expect(result.stages[1]?.dropped.map((entry) => [entry.job.id, entry.condition])).toEqual([["fakeboard:a", "language-of-work"]]);
    expect(result.stages[1]).toMatchObject({ received: 2, kept: 1 });
  });

  it("derives the language from the loaded text only and judges the unknowns again", async () => {
    const result = await rankJobs([listed("a", { title: "Ein Deutscher Titel für die Plattform" })], german, {
      fullText: { load: fakeLoader({ "fakeboard:a": GERMAN }).load },
    });
    expect(result.jobs[0]?.unknownConditions).not.toContain("language-of-work");
    expect(result.jobs[0]?.textMissing).toBeUndefined();
  });

  it("derives the hours from the loaded text", async () => {
    const fullTime = variantWith({ hours: { partTime: false } });
    const result = await rankJobs([listed("a", {}, ["employmentType"]), listed("b", {}, ["employmentType"])], fullTime, {
      fullText: { load: fakeLoader({ "fakeboard:a": `${ENGLISH} This is a part-time position.`, "fakeboard:b": `${ENGLISH} This is a full-time position.` }).load },
    });
    expect(result.stages[1]?.dropped.map((entry) => [entry.job.id, entry.condition])).toEqual([["fakeboard:a", "hours"]]);
    expect(result.jobs.map((ranked) => [ranked.job.id, ranked.unknownConditions])).toEqual([["fakeboard:b", []]]);
  });

  it("keeps and flags a posting whose text fails to load, and does not fail the run", async () => {
    const jobs = [listed("a"), listed("b"), listed("c")];
    const loader = fakeLoader({ "fakeboard:b": GERMAN, "fakeboard:c": "   " });
    const result = await rankJobs(jobs, german, { fullText: { load: loader.load } });
    expect(result.jobs.map((ranked) => [ranked.job.id, ranked.textMissing, ranked.unknownConditions])).toEqual([
      ["fakeboard:a", "load-failed", ["language-of-work"]],
      ["fakeboard:b", undefined, []],
      ["fakeboard:c", "load-failed", ["language-of-work"]],
    ]);
    expect(result.stages[1]).toMatchObject({ textLoaded: 1 });
    expect(result.stages[1]?.textMissing.map(({ reason }) => reason)).toEqual(["load-failed", "load-failed"]);
  });

  it("loads a few texts at the same time and keeps the order whatever finishes first", async () => {
    const ids = ["a", "b", "c", "d", "e", "f", "g", "h"];
    let running = 0;
    let peak = 0;
    const load = async (subject: RankableJob): Promise<string> => {
      running += 1;
      peak = Math.max(peak, running);
      // The earlier the posting, the later it finishes.
      await new Promise((resolve) => setTimeout(resolve, 40 - ids.indexOf(subject.id.slice("fakeboard:".length)) * 4));
      running -= 1;
      return `${ENGLISH} Posting ${subject.id}.`;
    };
    const result = await rankJobs(ids.map((id) => listed(id)), variantWith({}), { fullText: { load } });
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(4);
    expect(result.jobs.map((ranked) => ranked.job.id)).toEqual(ids.map((id) => `fakeboard:${id}`));
    expect(result.jobs.every((ranked) => ranked.job.descriptionText?.endsWith(`${ranked.job.id}.`))).toBe(true);
    expect(result.stages[1]).toMatchObject({ textLoaded: 8 });
  });

  it("treats a posting that a newer radar load replaced as a skipped load, not an error", async () => {
    const load = async (subject: RankableJob): Promise<string> => {
      if (subject.id === "fakeboard:b") throw new JobRadarError("POSTING_NOT_FOUND", "replaced");
      return ENGLISH;
    };
    const result = await rankJobs([listed("a"), listed("b"), listed("c")], variantWith({}), { fullText: { load } });
    expect(result.jobs.map((ranked) => [ranked.job.id, ranked.textMissing])).toEqual([
      ["fakeboard:a", undefined],
      ["fakeboard:b", "replaced"],
      ["fakeboard:c", undefined],
    ]);
    expect(result.stages[1]).toMatchObject({ textLoaded: 2, textMissing: [{ reason: "replaced" }] });
  });

  it("derives salary and seniority from the loaded text when the listing gave none", async () => {
    const withSalary = variantWith({ minimumSalary: { amount: 80000, currency: "EUR", period: "year" } });
    const jobs = [
      listed("a", {}, ["compensation"]),
      listed("b", {}, ["compensation"]),
      listed("c", { compensation: "EUR 90,000 per year" }),
    ];
    const load = fakeLoader({
      "fakeboard:a": `${ENGLISH} Salary: EUR 50,000 - 60,000 per year.`,
      "fakeboard:b": `${ENGLISH} Salary: EUR 90,000 - 100,000 per year.`,
      "fakeboard:c": `${ENGLISH} Salary: EUR 10,000 per year.`,
    }).load;
    const salary = await rankJobs(jobs, withSalary, { fullText: { load } });
    expect(salary.stages[1]?.dropped.map((entry) => [entry.job.id, entry.condition])).toEqual([["fakeboard:a", "minimum-salary"]]);
    expect(salary.jobs.map((ranked) => [ranked.job.id, ranked.unknownConditions])).toEqual([
      ["fakeboard:b", []],
      ["fakeboard:c", []],
    ]);

    const senior = variantWith({}, ["senior"]);
    const titled = [listed("d", { title: "Software Engineer" }), listed("e", { title: "Software Engineer" })];
    const levels = fakeLoader({ "fakeboard:d": `Junior Software Engineer\n${ENGLISH}`, "fakeboard:e": `Software Engineer\nSenior Software Engineer wanted. ${ENGLISH}` });
    const seniority = await rankJobs(titled, senior, { fullText: { load: levels.load } });
    expect(seniority.stages[1]?.dropped.map((entry) => [entry.job.id, entry.condition])).toEqual([["fakeboard:d", "seniority"]]);
    expect(seniority.jobs.map((ranked) => [ranked.job.id, ranked.unknownConditions])).toEqual([["fakeboard:e", ["seniority"]]]);
  });

  it("does not run without a loader or when switched off", async () => {
    const jobs = [listed("a")];
    const loader = fakeLoader({ "fakeboard:a": ENGLISH });
    const noLoader = await rankJobs(jobs, german);
    expect(noLoader.stages[1]).toMatchObject({ stage: "full-text", ran: false, received: 1, kept: 1, textMissing: [], textLoaded: 0 });
    const off = await rankJobs(jobs, german, { fullText: { load: loader.load }, stages: { "full-text": false } });
    expect(off.stages[1]?.ran).toBe(false);
    expect(loader.asked).toEqual([]);
  });

  it("loads texts but does not judge them while the hard filters are off", async () => {
    const loader = fakeLoader({ "fakeboard:a": ENGLISH });
    const result = await rankJobs([listed("a")], german, { fullText: { load: loader.load }, stages: { "hard-filters": false } });
    expect(result.jobs.map((ranked) => ranked.job.descriptionText)).toEqual([ENGLISH]);
    expect(result.stages[1]).toMatchObject({ ran: true, dropped: [], textLoaded: 1 });
  });

  it("does not change its input", async () => {
    const jobs = [listed("a")];
    const before = JSON.stringify(jobs);
    await rankJobs(jobs, german, { fullText: { load: fakeLoader({ "fakeboard:a": ENGLISH }).load } });
    expect(JSON.stringify(jobs)).toBe(before);
  });
});
