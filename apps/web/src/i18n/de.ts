import type { KnownCompensation, OpenPositionTrend, RegionDefinition, RolePreset } from "@job-radar/core";
import { deSetup } from "./de-setup.js";
import type { Messages } from "./en.js";
import { formatsFor } from "./formats.js";

const formats = formatsFor("de");
const { counted } = formats;

const jobs = (count: number) => counted(count, { one: "Job", other: "Jobs" });

const markActions = {
  interesting: "Als interessant markieren",
  applied: "Als beworben markieren",
  hidden: "Ausblenden",
};

/** The generic regions by id; a user's own region keeps its label. */
const REGION_LABELS: Readonly<Record<string, string>> = {
  dach: "DACH (Deutschland, Österreich, Schweiz)",
  "dach-or-remote": "DACH oder remote (Europa oder weltweit)",
  europe: "Europa",
  germany: "Deutschland",
  us: "USA",
  "remote-worldwide": "Remote weltweit",
};

/** The role presets by id; a user's own keep their label. */
const ROLE_LABELS: Readonly<Record<string, string>> = {
  backend: "Backend",
  frontend: "Frontend",
  fullstack: "Full-Stack und allgemeine Softwareentwicklung",
  data: "Daten",
  "ml-ai": "Machine Learning und KI",
  "platform-devops": "Plattform und DevOps",
  "engineering-management": "Engineering Management",
  product: "Produkt",
  design: "Design",
};

/** The German UI texts. Its type is `Messages`, so a text missing here fails the type check. */
export const de: Messages = {
  locale: "de",
  appTitle: "job-radar",
  refresh: "Aktualisieren",
  loading: "Jobs werden geladen …",
  loadFailed: (message: string) => `Die Jobs konnten nicht geladen werden: ${message}`,
  jobCount: jobs,
  jobCountOf: (shown: number, total: number) => `${formats.number(shown)} von ${jobs(total)}`,
  noJobs: "Noch keine Jobs.",
  noJobsMatch: "Kein Job passt zu diesen Filtern.",
  regionLabel: (region: RegionDefinition) => REGION_LABELS[region.id] ?? region.label,
  roleLabel: (preset: RolePreset) => ROLE_LABELS[preset.id] ?? preset.label,
  filters: {
    label: "Filter",
    region: "Region",
    anyRegion: "Überall",
    roles: "Rolle",
    text: "Titel oder Team enthält",
    workModel: "Arbeitsmodell",
    anyWorkModel: "Beliebig",
    department: "Abteilung",
    anyDepartment: "Alle Abteilungen",
    employmentType: "Beschäftigungsart",
    anyEmploymentType: "Alle Arten",
    age: "Veröffentlicht",
    anyAge: "Beliebig",
    ageHint: "Jobs ohne Veröffentlichungsdatum bleiben bei jeder Einstellung in der Liste.",
    lastDays: (days: number) => `Letzte ${formats.number(days)} Tage`,
    salaryGiven: "Nur mit Gehaltsangabe",
    source: "Quelle",
    anySource: "Alle Quellen",
    severalSources: (count: number) => `${formats.number(count)} Quellen gewählt`,
    company: "Firma",
    companyPlaceholder: "Firmen suchen",
    /** The accessible name of the list of companies the loaded jobs offer while the user types. */
    companySuggestions: "Firmen",
    /** The accessible name of one suggestion: the company and how many loaded jobs it has. */
    companySuggestion: (name: string, jobCount: string) => `${name}, ${jobCount}`,
    /** Said when no loaded job has a company that matches what was typed. */
    noCompany: (query: string) => `Keine geladenen Jobs von „${query}“.`,
    searchBoards: "Jobboards durchsuchen",
    searchingBoards: (query: string) => `Keine geladenen Jobs von „${query}“. Die Jobboards werden durchsucht …`,
    boardsNone: (query: string) => `Kein Jobboard hat offene Stellen für „${query}“. Probiere den Namen aus der Karriere-URL der Firma.`,
    boardsFailed: (message: string) => `Die Suche in den Jobboards ist fehlgeschlagen: ${message}`,
    boardFound: (name: string, system: string, openJobs: string) => `${name} bei ${system} hat ${openJobs}.`,
    boardAdded: "Zu deiner Firmenliste hinzugefügt.",
    boardListed: "Schon auf deiner Firmenliste.",
    boardLoading: "Die Jobs werden geladen …",
    boardJobsInList: (count: number) => `In der Liste: ${jobs(count)}.`,
    boardOutsideRegion: "Alle ihre Jobs liegen außerhalb der gewählten Region.",
    boardNoneInList: "Keiner ihrer Jobs steht in der Liste.",
    boardUndo: "Rückgängig",
    alsoFound: "Auch gefunden:",
    reset: "Filter zurücksetzen",
    active: "Aktive Filter",
    /** The accessible name of the button that removes one active filter; `label` is the chip's text. */
    clear: (label: string) => `Filter entfernen: ${label}`,
  },
  marks: {
    views: "Stellen",
    viewNames: {
      open: "Offen",
      interesting: "Interessant",
      applied: "Beworben",
      hidden: "Ausgeblendet",
      all: "Alle",
    },
    actions: markActions,
    actionOn: (kind: "interesting" | "applied" | "hidden", posting: { title: string; company: string }) =>
      `${markActions[kind]}: ${posting.title} bei ${posting.company}`,
    appliedOn: "Beworben am",
    gone: "Nicht mehr ausgeschrieben",
    emptyList: "In dieser Liste ist noch nichts.",
    loadFailed: (message: string) => `Deine Markierungen konnten nicht gelesen werden und bleiben unverändert: ${message}`,
    saveFailed: (message: string) => `Deine Markierungen konnten nicht gespeichert werden: ${message}`,
  },
  ratings: {
    group: (variant: string, posting: { title: string; company: string }) => `Bewertung für ${variant}: ${posting.title} bei ${posting.company}`,
    rate: (rating: number, variant: string, posting: { title: string; company: string }) => `${rating} vergeben für ${variant}: ${posting.title} bei ${posting.company}`,
    remove: (variant: string, posting: { title: string; company: string }) => `Bewertung für ${variant} entfernen: ${posting.title} bei ${posting.company}`,
    removeTitle: "Bewertung entfernen",
    scale: { 0: "Passt nicht", 1: "Passt etwas", 2: "Passt gut", 3: "Passt sehr gut" },
    heading: "Bewertung je Rolle",
    noVariants: "Lege in den Einstellungen eine Rollenvariante an, um Stellen zu bewerten.",
    /** The tooltip of the rating buttons where a first rating cannot be saved. */
    noTextTitle: "Hier nicht möglich: Eine Bewertung hält den vollen Text fest, den diese Ansicht nicht laden kann",
    noText: "Die Bewertung wurde nicht gespeichert: Der volle Text dieser Stelle lässt sich in dieser Ansicht nicht laden, und eine Bewertung hält ihn fest.",
    textFailed: (message: string) => `Die Bewertung wurde nicht gespeichert: Der volle Text konnte nicht geladen werden: ${message}`,
    saveFailed: (message: string) => `Die Bewertung konnte nicht gespeichert werden: ${message}`,
    loadFailed: (message: string) => `Deine Bewertungen konnten nicht gelesen werden und bleiben unverändert: ${message}`,
    /** Said when some stored labels cannot be read; the readable ones still work. */
    someUnreadable: (count: number, message: string) => `Einige deiner Bewertungen konnten nicht gelesen werden und bleiben unverändert (${count}): ${message}`,
  },
  explanation: {
    heading: "Erklärung der Passung",
    button: "Passung erklären",
    buttonFor: (variant: string) => `Passung erklären: ${variant}`,
    running: "Wird erklärt …",
    needsText: "Der Volltext der Stelle muss zuerst geladen sein.",
    noText: "Diese Ansicht hat keinen Volltext der Stelle, daher kann sie hier nicht erklärt werden.",
    noVariants: "Lege in den Einstellungen eine Rollenvariante an, um zu erklären, wie eine Stelle dazu passt.",
    noProfile: "Speichere zuerst ein Profil in den Einstellungen: Die Erklärung stützt sich auf seine Fakten.",
    off: 'Die Aufgabe „Erklärung“ ist ausgeschaltet. Schalte sie unter „KI-Aufgaben“ in den Einstellungen ein.',
    notSetUp: (provider: string) => `${provider} ist nicht eingerichtet. Trage den Schlüssel unter „KI-Anbieter“ in den Einstellungen ein.`,
    noKey: (provider: string) => `${provider} hat in diesem Besuch keinen Schlüssel. Trage ihn unter „KI-Anbieter“ in den Einstellungen erneut ein.`,
    missingCapability: (provider: string) => `${provider} kann keine strukturierte Ausgabe, die die Erklärung braucht. Wähle unter „KI-Aufgaben“ einen anderen Anbieter.`,
    sends: (provider: string, model: string) => `Der Knopf sendet den Text dieser Stelle und die Fakten der Rollenvariante an ${provider} (${model}).`,
    failed: (message: string) => `Die Erklärung ist fehlgeschlagen: ${message}`,
    result: (variant: string) => `Passung für ${variant}`,
    score: (score: number) => `Wert ${score} von 100`,
    mustHavesMet: "Muss-Kriterien, die passen",
    mustHavesMissing: "Muss-Kriterien, die fehlen",
    niceToHavesMet: "Kann-Kriterien, die passen",
    niceToHavesMissing: "Kann-Kriterien, die fehlen",
    none: "Keine",
    impression: "Eindruck",
    quote: "Stelle",
    fact: "Profil",
    factUnknown: "Nicht in deinem Profil",
    unsupported: "Nicht belegt",
    unsupportedReasons: {
      "quote-not-in-posting": "Das Zitat steht nicht in der Stelle.",
      "fact-not-in-profile": "Der Fakt steht nicht in deinem Profil.",
    },
    unchecked: "Aussagen ohne Markierung wurden nicht als falsch erkannt, sind aber nicht bestätigt: Eine Prüfung der Belege ist noch nicht gebaut.",
  },
  companies: {
    open: "Firmen",
    title: "Deine Firmen",
    count: (count: number) => counted(count, { one: "Firma", other: "Firmen" }),
    empty: "Noch keine Firmen auf deiner Liste.",
    remove: (name: string) => `${name} entfernen`,
    find: "Firma suchen",
    findHint: "Ein Name, ein Slug oder die Adresse eines Jobboards",
    findButton: "Suchen",
    searching: "Suche läuft …",
    noBoards: (query: string) => `Für „${query}“ wurde kein Board mit offenen Stellen gefunden.`,
    openJobs: (count: number) => counted(count, { one: "offene Stelle", other: "offene Stellen" }),
    add: (name: string) => `${name} hinzufügen`,
    added: "Auf deiner Liste",
    someFailed: (count: number) => `${counted(count, { one: "Board", other: "Boards" })} konnten nicht geprüft werden, daher fehlt hier eventuell ein Board.`,
    findFailed: (message: string) => `Die Suche ist fehlgeschlagen: ${message}`,
    notSaved: (message: string) => `Die Firmenliste konnte nicht gespeichert werden: ${message}`,
    unreadable: (message: string) => `Deine Firmenliste konnte nicht gelesen werden und bleibt unverändert; die Starterliste wird angezeigt: ${message}`,
    export: "Exportieren",
    import: "Importieren",
    importHint: "Fügt die Firmen einer Datei im Format der companies.json der CLI hinzu; Exporte enthalten nie API-Schlüssel.",
    imported: (added: number, skipped: number) =>
      `${counted(added, { one: "Firma", other: "Firmen" })} hinzugefügt, ${formats.number(skipped)} schon auf der Liste.`,
    importNotSaved: (added: number) =>
      `${counted(added, { one: "Firma", other: "Firmen" })} nur für diesen Besuch hinzugefügt: Deine gespeicherte Firmenliste konnte nicht gelesen werden und bleibt unverändert.`,
    fileUnreadable: "Die Datei konnte nicht gelesen werden.",
    importFailed: (message: string) => `Die Datei konnte nicht importiert werden: ${message}`,
  },
  setup: deSetup,
  applications: {
    textMissing: (title: string) => `Als beworben markiert. Der Text von "${title}" konnte nicht geladen werden, die Bewerbung enthält die Stelle daher ohne Text.`,
    saveFailed: (message: string) => `Deine Bewerbung konnte nicht gespeichert werden: ${message}`,
    discardTitle: "Bewerbung verwerfen?",
    discardBody: (posting: { title: string; company: string }) =>
      `Die Bewerbung auf ${posting.title} bei ${posting.company} enthält mehr als das Datum: Ereignisse nach "beworben" oder Notizen. Beim Entfernen der Markierung kann sie samt Inhalt verworfen werden.`,
    discard: "Bewerbung verwerfen",
    keep: "Bewerbung behalten",
    cancel: "Abbrechen",
  },
  rerankConfirmation: {
    title: "Mit dem KI-Modell neu bewerten?",
    reasons: {
      "above-limit": "Die geschätzten Kosten liegen über dem Limit dieser Aufgabe.",
      "price-unknown": "Der Preis dieses Modells ist nicht bekannt, die Kosten lassen sich nicht schätzen.",
    },
    estimate: (cost: string) => `Geschätzte Kosten: bis zu ${cost}`,
    estimateUnknown: "Geschätzte Kosten: unbekannt",
    limit: (limit: string) => `Limit dieser Aufgabe: ${limit}`,
    scope: (postings: number, calls: number) => `${counted(postings, { one: "Anzeige", other: "Anzeigen" })} neu zu bewerten in ${counted(calls, { one: "Anfrage", other: "Anfragen" })}`,
    cached: (count: number) => `${counted(count, { one: "Anzeige zählt", other: "Anzeigen zählen" })} nicht zur Schätzung: ihre Ergebnisse aus früheren Läufen werden wiederverwendet.`,
    confirm: "Trotzdem bewerten",
    decline: "Fusionierte Rangfolge nutzen",
    declineHint: "Ohne Neubewertung folgen die Werte dem Platz jeder Anzeige in der fusionierten Rangfolge, nicht ihrer Passung.",
  },
  runtime: {
    starting: "Wird gestartet …",
    snapshotTitle: "Momentaufnahme",
    snapshotHint: "Live-Abfragen brauchen dieses Artefakt als App in der Claude-Desktop-App. Hier kannst du eine Momentaufnahme öffnen, die `job-radar snapshot` geschrieben hat (.job-radar/snapshot.json); sie bleibt in diesem Browser-Tab.",
    snapshotOpen: "Momentaufnahme öffnen",
    snapshotTaken: (ms: number) => `Momentaufnahme erstellt: ${formats.ago(ms)}.`,
    snapshotUnreadable: (message: string) => `Die Datei kann nicht angezeigt werden: ${message}`,
    allowLive: "Live-Abfragen erlauben",
    allowLiveHint: "Die Desktop-App fragt einmal nach vollem Zugriff, damit diese App curl für die Live-Abfragen ausführen kann.",
    liveDenied: "Live-Abfragen bleiben aus: Voller Zugriff wurde nicht erlaubt. Du kannst ihn in den Berechtigungen der App erlauben.",
  },
  sourcesLabel: "Quellen",
  layout: {
    /** The accessible name of the button in the top bar that opens the sidebar as a drawer on narrow screens. */
    menu: "Menü",
    sidebar: "Hauptnavigation",
    variants: "Rollenvarianten",
    lists: "Listen",
    searchLabel: "Jobs durchsuchen",
    searchPlaceholder: "Titel, Abteilung oder Team suchen",
    filtersButton: (active: number) => (active === 0 ? "Filter" : `Filter, ${formats.number(active)} aktiv`),
    updated: (ms: number) => (ms < 60_000 ? "gerade aktualisiert" : `aktualisiert ${formats.ago(ms)}`),
    close: "Schließen",
  },
  sourceNotices: {
    recruitee: "Funktioniert ab dem 10.02.2027 nicht mehr: Recruitee verlangt dann ein Token des Arbeitgebers, das job-radar nicht beschaffen kann. Standardmäßig aus.",
    adzuna: "Braucht deinen eigenen kostenlosen Schlüssel von developer.adzuna.com, der in diesem Browser bleibt. Das kostenlose Kontingent ist für Tests gedacht. Nur Deutschland.",
  },
  unauthorized: (label: string) => `${label} hat die Anfrage abgelehnt (HTTP 401): Die Quelle verlangt ein Token oder einen Schlüssel, der fehlt oder nicht akzeptiert wird.`,
  footer: {
    title: "Quellen und Nutzungsbedingungen",
    note: "Jobs verlinken unverändert auf die ursprüngliche Stellenanzeige. Es gelten die Nutzungsbedingungen der jeweiligen Quelle; du bist selbst dafür verantwortlich, sie einzuhalten.",
    terms: "Nutzungsbedingungen",
    termsCheck: {
      "not-checked": "Nutzungsbedingungen noch nicht geprüft",
      "not-in-detail": "Nutzungsbedingungen nicht im Detail geprüft",
    },
  },
  detail: {
    back: "Zurück",
    page: (title: string, company: string) => `Stelle: ${title} bei ${company}`,
    text: "Volltext",
    loading: "Der Volltext wird geladen …",
    failed: (message: string) => `Der Volltext konnte nicht geladen werden: ${message}`,
    unavailable: "In dieser Ansicht gibt es keinen Volltext. Öffne die Stelle, um sie auf der Seite der Quelle zu lesen.",
    gone: "Diese Stelle wird von ihrer Quelle nicht mehr ausgeschrieben.",
    card: "Eckdaten der Stelle",
    facts: "Eckdaten",
    breadcrumb: "Brotkrumen",
    jobs: "Jobs",
    /** The tooltip of the company in the breadcrumb, which filters the list to it. */
    companyJobs: (company: string) => `Alle Stellen von ${company} zeigen`,
    stepper: "Durch die Liste blättern",
    previous: "Vorherige Stelle",
    next: "Nächste Stelle",
    /** The place of the open posting in the list, "3 / 38". */
    position: (place: number, total: number) => `${place} / ${total}`,
    notStated: "Nicht angegeben",
    unknown: "Unbekannt",
    openPositions: {
      heading: "Offene Stellen",
      loading: "Der Verlauf wird gelesen …",
      notEnough: "Noch zu wenig Daten: Das Radar hat die offenen Stellen dieser Firma noch nicht oft genug oder nicht lange genug erfasst.",
      failed: (message: string) => `Der Verlauf der offenen Stellen konnte nicht gelesen werden: ${message}`,
      trend: ({ kind, open, earlier, daysEarlier }: Exclude<OpenPositionTrend, { kind: "not-enough-data" }>) => {
        const weeks = Math.max(1, Math.round(daysEarlier / 7));
        const positions = counted(open, { one: "offene Stelle", other: "offene Stellen" });
        const direction = { growing: "Die Zahl wächst.", stable: "Die Zahl ist stabil.", shrinking: "Die Zahl sinkt." }[kind];
        return `${positions}, vor ${counted(weeks, { one: "Woche", other: "Wochen" })} ${formats.number(earlier)}. ${direction}`;
      },
    },
    derived: {
      language: "Sprache",
      seniority: "Karrierestufe",
      hours: "Arbeitszeit",
      compensation: "Gehaltsspanne",
      compensationText: ({ min, max, currency, period }: KnownCompensation) => {
        const amount = min === undefined ? `bis zu ${formats.number(max ?? 0)}` : max === undefined ? `ab ${formats.number(min)}` : min === max ? formats.number(min) : `${formats.number(min)}–${formats.number(max)}`;
        return [amount, currency, period && { year: "pro Jahr", month: "pro Monat", hour: "pro Stunde" }[period]].filter(Boolean).join(" ");
      },
      languages: { de: "Deutsch", en: "Englisch" },
      seniorities: { intern: "Praktikum oder Studium", junior: "Junior", mid: "Mittlere Stufe", senior: "Senior", lead: "Leitung" },
      hourKinds: { "full-time": "Vollzeit", "part-time": "Teilzeit", flexible: "Vollzeit oder Teilzeit" },
      percent: (min: number, max: number) => (min === max ? `${min} %` : `${min}-${max} %`),
      weeklyHours: (min: number, max: number) => (min === max ? `${min} Std. pro Woche` : `${min}-${max} Std. pro Woche`),
    },
  },
  columns: {
    company: "Firma",
    title: "Titel",
    locations: "Orte",
    workModel: "Arbeitsmodell",
    compensation: "Gehalt",
    posted: "Veröffentlicht",
    source: "Quelle",
    link: "Link",
    mark: "Markierung",
  },
  sort: {
    label: "Sortieren nach",
    ascending: "Aufsteigend, auf absteigend umschalten",
    descending: "Absteigend, auf aufsteigend umschalten",
  },
  openPosting: "Stelle öffnen",
  tableLabel: "Stellentabelle (auf schmalen Bildschirmen seitlich scrollbar)",
  openSource: (label: string) => `${label} besuchen`,
  via: "über",
  noDate: "kein Datum",
  day: formats.day,
  /** An amount of US dollars, for cost estimates and limits. */
  usd: formats.usd,
  workModels: {
    remote: "Remote",
    hybrid: "Hybrid",
    "on-site": "Vor Ort",
    unknown: "Nicht angegeben",
  },
  sourceStates: {
    ok: "ok",
    partial: "teilweise fehlgeschlagen",
    error: "fehlgeschlagen",
    skipped: "übersprungen",
    off: "aus",
    unavailable: "im Browser nicht verfügbar",
  },
  pageOrigins: {
    loaded: (count: number) => `${formats.number(count)} geladen`,
    unchanged: (count: number) => `${formats.number(count)} unverändert`,
    cache: (count: number) => `${formats.number(count)} aus dem Zwischenspeicher`,
    old: (count: number) => `${formats.number(count)} alter Stand`,
  },
  /** The data quality of a source: the share of its jobs that lack a fact. A share under one percent but above zero shows as "<1". */
  dataQuality: {
    percent: (share: number) => {
      const n = share > 0 && share < 0.005 ? "<1" : formats.number(Math.round(share * 100));
      return `${n} %`;
    },
    location: (share: string) => `${share} ohne Ort`,
    date: (share: string) => `${share} ohne Datum`,
    text: (share: string) => `${share} ohne Text`,
    textNotMeasured: "Text: nicht gemessen",
  },
  cacheAge: (ms: number) => `älteste zwischengespeicherte Daten: ${formats.ago(ms)}`,
};
