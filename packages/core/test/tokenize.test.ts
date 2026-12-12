import { describe, expect, it } from "vitest";
import { tokenize, tokenizeQuery } from "@job-radar/core";

describe("tokenize: German", () => {
  it("folds umlauts and case so spellings compare equal", () => {
    expect(tokenize("Zürich Straße Größe", "de")).toEqual(tokenize("zurich strasse grosse", "de"));
  });

  it("leaves compounds as they are", () => {
    expect(tokenize("Datenbankadministrator Plattformbetrieb", "de")).toEqual(["datenbankadministrator", "plattformbetrieb"]);
  });

  it("reduces gendered forms to the same token", () => {
    const forms = ["Entwickler*in", "Entwickler:in", "Entwickler_in", "Entwickler/in", "Entwickler/-in", "EntwicklerIn", "Entwickler"];
    for (const form of forms) expect(tokenize(form, "de"), form).toEqual(["entwickl"]);
    for (const form of ["Entwickler*innen", "Entwickler:innen", "EntwicklerInnen", "Entwickler/innen"]) expect(tokenize(form, "de"), form).toEqual(["entwickl"]);
  });

  it("does not mistake the name LinkedIn for a gendered form", () => {
    expect(tokenize("LinkedIn", "de")).toEqual(["linkedin"]);
  });

  it("drops the gender markers of a title", () => {
    expect(tokenize("Backend Entwickler (m/w/d)", "de")).toEqual(tokenize("Backend Entwickler", "de"));
    expect(tokenize("Backend Entwickler (w/m/x)", "de")).toEqual(tokenize("Backend Entwickler", "de"));
    expect(tokenize("Backend Entwickler m/w/d", "de")).toEqual(tokenize("Backend Entwickler", "de"));
  });

  it("drops German stop words and strips light inflection", () => {
    expect(tokenize("Wir suchen eine Person für die Plattformen und den Betrieb", "de")).toEqual(["such", "person", "plattform", "betrieb"]);
  });

  it("keeps a short word whole", () => {
    expect(tokenize("Team Java Rust", "de")).toEqual(["team", "java", "rust"]);
  });
});

describe("tokenize: English", () => {
  it("drops stop words and folds case", () => {
    expect(tokenize("You will build the Platform for our Team", "en")).toEqual(["build", "platform", "team"]);
  });

  it("stems plurals and -ing so engineer, engineers and engineering meet", () => {
    expect(tokenize("engineer engineers engineering", "en")).toEqual(["engineer", "engineer", "engineer"]);
    expect(tokenize("pipelines libraries running", "en")).toEqual(["pipeline", "library", "run"]);
  });

  it("leaves words that end in s without being a plural", () => {
    expect(tokenize("class analysis status", "en")).toEqual(["class", "analysis", "status"]);
  });

  it("does not make different words one: managed stays managed", () => {
    expect(tokenize("managed manage", "en")).toEqual(["managed", "manage"]);
  });

  it("keeps c++ and c#, and drops other single characters", () => {
    expect(tokenize("C++ and C# or C, a x", "en")).toEqual(["c++", "c#"]);
  });

  it("splits Node.js into its parts, the same way on both sides", () => {
    expect(tokenize("Node.js", "en")).toEqual(["node", "js"]);
  });
});

describe("tokenize: language of the text", () => {
  const german =
    "Wir suchen eine Person für unser Team, die mit uns die Plattformen weiterentwickelt. Du bist verantwortlich für den Betrieb der Dienste und arbeitest eng mit dem Produktteam zusammen.";
  const english =
    "We are looking for a person to join our team and build the platforms with us. You will be responsible for the operation of the services and work closely with the product team.";

  it("stems a German text as German and an English text as English", () => {
    expect(tokenize(german)).toContain("plattform");
    expect(tokenize(english)).toContain("platform");
    // "services" is cut by the English plural rule; the German rule would give "servic".
    expect(tokenize(english)).toContain("service");
  });

  it("treats a short text it cannot place as English", () => {
    expect(tokenize("engineers")).toEqual(["engineer"]);
  });
});

describe("tokenizeQuery", () => {
  it("gives an English and a German stem, so that a query word meets a document in either language", () => {
    // The English rule cuts the plural "s", the German text leaves "kubernetes" whole apart from its "es".
    expect(tokenizeQuery("Kubernetes")).toEqual(["kubernete", "kubernet"]);
    expect(tokenize("Kubernetes", "de")).toEqual(["kubernet"]);
    expect(tokenize("Kubernetes", "en")).toEqual(["kubernete"]);
  });

  it("gives one token where both stems agree, keeps repeats and drops stop words of both languages", () => {
    expect(tokenizeQuery("Python Python für the Team")).toEqual(["python", "python", "team"]);
  });

  it("reduces gendered forms like the documents do", () => {
    expect(tokenizeQuery("Entwickler*in (m/w/d)")).toEqual(tokenizeQuery("Entwickler"));
  });
});
