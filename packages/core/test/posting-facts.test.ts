import { describe, expect, it } from "vitest";
import { postingHours, postingLanguage, postingSeniority } from "../src/index.js";

/** Invented texts. */
const GERMAN =
  "Wir suchen eine Person für unser Team, die mit uns die Plattform weiterentwickelt. Du bist verantwortlich für den Betrieb der Dienste und arbeitest eng mit dem Produktteam zusammen. Wir bieten dir ein offenes Umfeld und viel Raum für eigene Ideen.";
const ENGLISH =
  "We are looking for a person to join our team and build the platform with us. You will be responsible for the operation of the services and work closely with the product team. We offer an open environment and a lot of room for your own ideas.";

describe("postingLanguage", () => {
  it("names German and English texts", () => {
    expect(postingLanguage(GERMAN)).toBe("de");
    expect(postingLanguage(ENGLISH)).toBe("en");
  });

  it("does not depend on accents or case", () => {
    expect(postingLanguage(GERMAN.toUpperCase())).toBe("de");
  });

  it("is unknown for very short texts", () => {
    expect(postingLanguage("")).toBe("unknown");
    expect(postingLanguage("Wir suchen dich für unser Team")).toBe("unknown");
    expect(postingLanguage("We are hiring and you will join our team")).toBe("unknown");
  });

  it("is unknown for mixed-language texts", () => {
    expect(postingLanguage(`${GERMAN} ${ENGLISH}`)).toBe("unknown");
  });

  it("is unknown for a text in another language", () => {
    expect(postingLanguage("Nous recherchons une personne pour rejoindre notre équipe et développer la plateforme avec nous, dans un environnement ouvert et agréable à vivre au quotidien.")).toBe("unknown");
  });

  it("still names the language of a text with a few words of the other", () => {
    expect(postingLanguage(`${GERMAN} Du arbeitest als Senior Software Engineer im Team.`)).toBe("de");
  });
});

describe("postingSeniority", () => {
  it.each([
    ["Senior Backend Engineer", "senior"],
    ["Sr. Data Analyst", "senior"],
    ["Junior Softwareentwickler:in (m/w/d)", "junior"],
    ["Jr Frontend Developer", "junior"],
    ["Entry-Level Support Engineer", "junior"],
    ["Mid-Level Product Designer", "mid"],
    ["Praktikant*in Marketing", "intern"],
    ["Werkstudent:in Data", "junior"],
    ["Trainee Software Engineering", "junior"],
    ["Software Engineering Internship", "intern"],
    ["Pflichtpraktikum Vertrieb", "intern"],
    ["Teamleiter/in Vertrieb (m/w/d)", "lead"],
    ["Leiterin Entwicklung", "lead"],
    ["Projektleitung Hochbau", "lead"],
    ["Engineering Lead", "lead"],
    ["Head of Platform", "lead"],
    ["Principal Engineer", "lead"],
    ["Senior Team Lead Backend", "lead"],
    ["Senior Entwickler (m/w/divers)", "senior"],
    ["Marketing Intern (m/w/d)", "intern"],
    ["Junior Sachbearbeiter (intern)", "junior"],
  ])("reads %j as %s", (title, expected) => {
    expect(postingSeniority(title)).toBe(expected);
  });

  it.each([
    "Software Engineer",
    "Softwareentwickler:in (m/w/d)",
    "Lead Generation Specialist",
    "Leiterplattenentwickler",
    "Internal Tools Engineer",
    "Seniorenbetreuer",
    "Fachkraft Stromleitung (m/w/d)",
    "Halbleiter Prozessingenieur",
    "Mid-Market Account Executive",
    "Junior bis Senior Entwickler",
    "Junior Team Lead",
  ])("leaves %j unknown", (title) => {
    expect(postingSeniority(title)).toBe("unknown");
  });

  it("does not read a bare German 'intern' (internal) as the intern level", () => {
    expect(postingSeniority("Sachbearbeiter (intern)")).toBe("unknown");
    expect(postingSeniority("Kundenberater intern/extern")).toBe("unknown");
    expect(postingSeniority("Vertriebsmitarbeiter [intern]")).toBe("unknown");
    expect(postingSeniority("Data Analyst (Intern)")).toBe("intern");
  });
});

describe("postingHours", () => {
  it.each([
    ["Full-time position in Berlin.", { kind: "full-time" }],
    ["Vollzeit (m/w/d)", { kind: "full-time" }],
    ["This is a part-time role.", { kind: "part-time" }],
    ["Teilzeit möglich", { kind: "part-time" }],
    ["Vollzeit oder Teilzeit", { kind: "flexible" }],
  ])("reads %j", (text, expected) => {
    expect(postingHours(text)).toEqual(expected);
  });

  it.each([
    ["Pensum: 60-80%", { kind: "part-time", percent: { min: 60, max: 80 } }],
    ["Teilzeit (80 %)", { kind: "part-time", percent: { min: 80, max: 80 } }],
    ["Arbeitszeit 80 bis 100 Prozent", { kind: "flexible", percent: { min: 80, max: 100 } }],
    ["Pensum 100%", { kind: "full-time", percent: { min: 100, max: 100 } }],
    ["Workload: 50% to 60%", { kind: "part-time", percent: { min: 50, max: 60 } }],
  ])("reads the percentage of %j", (text, expected) => {
    expect(postingHours(text)).toEqual(expected);
  });

  it("reads hours per week", () => {
    expect(postingHours("20-30 hours per week")).toEqual({ kind: "unknown", weeklyHours: { min: 20, max: 30 } });
    expect(postingHours("Teilzeit, 20 Std./Woche")).toEqual({ kind: "part-time", weeklyHours: { min: 20, max: 20 } });
    expect(postingHours("Vollzeit, 40-Stunden-Woche")).toEqual({ kind: "full-time", weeklyHours: { min: 40, max: 40 } });
    expect(postingHours("37,5 h/week")).toEqual({ kind: "unknown", weeklyHours: { min: 37.5, max: 37.5 } });
  });

  it("lets a percentage decide over the words", () => {
    expect(postingHours("Vollzeit oder Teilzeit, Pensum 60-80%").kind).toBe("part-time");
  });

  it("does not take other percentages or hours for the working time", () => {
    expect(postingHours("Vollzeit, 20% Reisetätigkeit").kind).toBe("full-time");
    expect(postingHours("Vollzeit oder Teilzeit, 100% remote").kind).toBe("flexible");
    expect(postingHours("Teilzeit möglich, 60% Homeoffice").kind).toBe("part-time");
    expect(postingHours("Equal employment opportunity employer; we are 100% committed")).toEqual({ kind: "unknown" });
  });

  it("does not take a percentage after a working-time word for the workload when another word follows", () => {
    expect(postingHours("Vollzeit 25% Rabatt auf Produkte").percent).toBeUndefined();
    expect(postingHours("Teilzeit 30% Weiterbildungsbudget")).toEqual({ kind: "part-time" });
    expect(postingHours("Teilzeit 60% (m/w/d)")).toEqual({ kind: "part-time", percent: { min: 60, max: 60 } });
    expect(postingHours("Anstellung: Teilzeit 80%")).toEqual({ kind: "part-time", percent: { min: 80, max: 80 } });
  });

  it("does not take hours per week of a perk for the working time", () => {
    expect(postingHours("10 hours per week of learning time")).toEqual({ kind: "unknown" });
    expect(postingHours("Up to 8 hours per week learning time")).toEqual({ kind: "unknown" });
    expect(postingHours("Wir bieten eine 40-Stunden-Woche mit flexiblen Zeiten").weeklyHours).toEqual({ min: 40, max: 40 });
    expect(postingHours("Teilzeit 80% möglich")).toEqual({ kind: "part-time", percent: { min: 80, max: 80 } });
    expect(postingHours("Vollzeit. 6 Stunden pro Woche für Weiterbildung").weeklyHours).toBeUndefined();
  });

  it("reads the first hours per week in range", () => {
    expect(postingHours("Mentoring: 2 hours per week. Teilzeit 20 Std./Woche").weeklyHours).toEqual({ min: 20, max: 20 });
  });

  it("reads the enum spellings of a source", () => {
    expect(postingHours("FULL_TIME").kind).toBe("full-time");
    expect(postingHours("PART_TIME").kind).toBe("part-time");
  });

  it.each([
    "",
    "We grew revenue by 40% last year and offer 30 days of holiday.",
    "Reisebereitschaft: ca. 20%",
    "Wir arbeiten flexibel.",
    "Up to 200 hours of training per year",
  ])("is unknown for %j", (text) => {
    expect(postingHours(text)).toEqual({ kind: "unknown" });
  });
});
