import type { KeyOutcome } from "@job-radar/core";
import type { CapabilityReasons, enSetup } from "./en-setup.js";
import { formatsFor } from "./formats.js";

const formats = formatsFor("de");

/** German texts of the setup assistant and the settings; the type makes the type checker report every missing text. */
export const deSetup: typeof enSetup = {
  settingsOpen: "Einstellungen",
  assistant: {
    title: "Einrichtung",
    badge: "Einmalige Einrichtung",
    intro:
      "Wähle, woher die Stellen kommen, und trage die API-Schlüssel ein, die manche Quellen brauchen. Schlüssel bleiben in diesem Browser: Sie werden nie exportiert, zwischengespeichert oder an etwas anderes als ihre Quelle gesendet.",
    moveHint: "Um deine Einstellungen auf ein anderes Gerät mitzunehmen, exportiere sie unter Einstellungen und importiere die Datei dort. Die Datei enthält Seitenlimits und Höchstalter; API-Schlüssel werden nie exportiert, trage sie auf dem anderen Gerät neu ein.",
    sourcesTitle: "Quellen",
    sourcesHint: "Offizielle Quellen sind an. Inoffizielle sind aus, weil sie eine Schnittstelle nutzen, die sich ändern oder wegfallen kann.",
    unofficial: "inoffiziell",
    notInBrowser: "Braucht die Desktop-App: Browser können diese Quelle nicht abfragen.",
    chooseOne: "Wähle mindestens eine Quelle.",
    next: "Weiter",
    cancel: "Einrichtung überspringen",
    keyOptional: "optional",
    howToGet: "So bekommst du ihn",
    alreadySet: "Ein Schlüssel ist gespeichert. Lass das Feld leer, um ihn zu behalten.",
    test: "Testen und speichern",
    skip: "Überspringen",
    skipKeep: "Gespeicherten Schlüssel behalten",
    testing: "Der Schlüssel wird getestet …",
    testFailed: (message: string) => `Der Test ist fehlgeschlagen: ${message}`,
    testFailedUnknown: "Die Testanfrage konnte nicht gesendet werden.",
    retry: "Noch einmal versuchen",
    keepAnyway: "Trotzdem speichern",
    companiesTitle: "Deine Firmen",
    companiesHint: "Optional: Importiere eine Firmenliste im Format der companies.json der CLI. Deine Liste bleibt in diesem Browser.",
    companiesImport: "Liste importieren",
    companiesSkip: "Überspringen",
    companiesFailed: (message: string) => `Die Datei konnte nicht importiert werden: ${message}`,
    summaryTitle: "Zusammenfassung",
    sourcesLine: (labels: readonly string[]) => `Quellen: ${labels.length > 0 ? labels.join(", ") : "keine"}`,
    keyResult: (outcome: KeyOutcome) => {
      const { label, result, tested } = outcome;
      if (result === "kept") return `${label}: übersprungen, der gespeicherte Schlüssel bleibt`;
      if (result === "skipped") return `${label}: übersprungen`;
      if (tested === "works") return `${label}: gespeichert, die Testanfrage hat funktioniert`;
      if (tested === "failed") return `${label}: gespeichert, durch einen Test nicht bestätigt`;
      return `${label}: gespeichert, konnte hier nicht getestet werden`;
    },
    companiesResult: (imported: { added: number; skipped: number } | undefined) =>
      imported
        ? `Firmen: ${formats.number(imported.added)} hinzugefügt, ${formats.number(imported.skipped)} schon auf der Liste.`
        : "Firmen: keine Liste importiert.",
    notSaved: (message: string) => `Deine Auswahl konnte nicht gespeichert werden: ${message}`,
    done: "Fertig",
  },
  settings: {
    title: "Einstellungen",
    sources: "Quellen",
    freshness: "Aktualitätsfenster (Stunden)",
    maxAge: "Höchstalter (Tage)",
    maxPages: "Seitenlimit",
    defaultValue: (value: number) => `Standard ${formats.number(value)}`,
    outOfRange: (name: string, min: number, max: number | undefined) =>
      `${name} muss eine ganze Zahl ${max === undefined ? `von mindestens ${formats.number(min)}` : `von ${formats.number(min)} bis ${formats.number(max)}`} sein.`,
    keys: "API-Schlüssel",
    keysHint: "Schlüssel bleiben in diesem Browser. Sie sind nie Teil eines Exports oder des Zwischenspeichers.",
    keyDesktopOnly: "Nur in der Desktop-App oder CLI",
    keyInput: (label: string, source: string) => `${label} (${source})`,
    keySave: "Schlüssel speichern",
    keyRemove: "Schlüssel entfernen",
    noKeys: "Keine Quelle braucht einen Schlüssel.",
    reopenSetup: "Einrichtung erneut starten",
    files: "Einstellungsdatei",
    filesHint: "Die Datei folgt der presets.json der CLI: Seitenlimits und Höchstalter je Quelle. Sie enthält nie API-Schlüssel.",
    export: "Einstellungen exportieren",
    import: "Einstellungen importieren",
    imported: (sources: number, ignored: readonly string[]) =>
      `Einstellungen von ${formats.counted(sources, { one: "Quelle", other: "Quellen" })} importiert.${ignored.length > 0 ? ` Ignoriert, die Web-App hat dafür kein Gegenstück: ${ignored.join(", ")}.` : ""}`,
    importFailed: (message: string) => `Die Datei konnte nicht importiert werden: ${message}`,
    fileUnreadable: "Die Datei konnte nicht gelesen werden.",
    notSaved: (message: string) => `Deine Einstellungen konnten nicht gespeichert werden: ${message}`,
    keysNotSaved: (message: string) => `Deine Schlüssel konnten nicht gespeichert werden und gehen beim Neuladen der Seite verloren: ${message}`,
    close: "Einstellungen schließen",
    language: "Sprache",
    languageAuto: "Wie der Browser",
  },
  /** Der Einstellungsdialog: seine Bereiche und die Zeilen darin. */
  dialog: {
    searchLabel: "Einstellungen durchsuchen",
    searchPlaceholder: "Einstellungen durchsuchen",
    sectionsLabel: "Bereiche der Einstellungen",
    noMatch: "Keine Einstellung passt.",
    sections: { appearance: "Darstellung", sources: "Quellen", keys: "API-Schlüssel", ai: "KI-Anbieter", companies: "Firmen", data: "Daten & Einrichtung" },
    keywords: {
      appearance: "farbe farbschema design thema hell dunkel papier system sprache",
      sources: "jobbörsen jobseiten stellenbörsen schalter an aus aktualität neu laden höchstalter seitenlimit",
      keys: "schlüssel token passwort zugangsdaten",
      ai: "ki anbieter anthropic claude gemini google schlüssel api modell sprachmodell fähigkeiten strukturierte ausgabe pdf embeddings websuche risiko merken",
      companies: "firma firmen unternehmen liste suchen hinzufügen entfernen import export",
      data: "daten einrichtung assistent einstellungen datei export import",
    },
    ai: {
      intro: "KI-Anbieter übernehmen die Arbeit, die ein Sprachmodell braucht. Du bezahlst deinen Anbieter direkt; job-radar hat keinen Server und sieht nichts.",
      providers: { anthropic: "Anthropic", gemini: "Gemini" },
      keyLabel: (provider: string) => `${provider}-API-Schlüssel`,
      keyHint: "Der Schlüssel bleibt für diesen Besuch im Speicher. Ein Neuladen vergisst ihn, es sei denn, du entscheidest dich, ihn zu merken.",
      keyStates: { saved: "Schlüssel aktiv", missing: "kein Schlüssel" },
      save: "Schlüssel verwenden",
      remove: "Schlüssel entfernen",
      test: "Schlüssel testen",
      testing: "Schlüssel wird getestet ...",
      testHint: "Sendet eine Anfrage mit wenigen Tokens an den Anbieter.",
      noTest: "Der Schlüssel kann hier nicht getestet werden.",
      testWorking: "Der Schlüssel funktioniert.",
      testFailed: {
        rejected: "Der Anbieter hat den Schlüssel nicht akzeptiert, oder das Konto hat kein Guthaben.",
        "rate-limited": "Das Limit des Anbieters ist erreicht. Versuche es später noch einmal.",
        network: "Der Anbieter war nicht erreichbar. Prüfe deine Verbindung.",
        other: "Der Test ist fehlgeschlagen.",
      },
      noKeyToTest: "Gib zuerst einen Schlüssel ein.",
      remember: "Schlüssel in diesem Browser merken",
      rememberHint: "Standardmäßig aus. Wenn an, liegt der Schlüssel im Klartext im lokalen Speicher dieses Browsers, bis du das abschaltest oder den Schlüssel entfernst.",
      where: "Wo bekomme ich ihn?",
      whereFor: (provider: string) => `Wo bekomme ich ihn?: ${provider}`,
      riskTitle: "Ein Schlüssel im Browser birgt ein Risiko",
      riskNotice:
        "Jedes Skript, das auf dieser Seite läuft, und jeder, der dieses Browserprofil benutzt, kann einen hier gespeicherten Schlüssel lesen. job-radar exportiert ihn nie, legt ihn nie im Zwischenspeicher ab und schreibt ihn nie in eine Meldung, kann ihn aber nicht vor dem Browser selbst schützen.",
      dedicatedKey: (provider: string) =>
        `Nimm einen eigenen ${provider}-Schlüssel mit Ausgabenlimit, zum Beispiel aus einem Workspace mit Limit, damit ein abgeflossener Schlüssel wenig kostet. Verwende keinen Schlüssel, den du anderswo nutzt.`,
      capabilitiesTitle: "Was der Anbieter kann",
      capabilityNames: { structuredOutput: "Strukturierte Ausgabe", pdfInput: "PDF-Eingabe", embeddings: "Embeddings", webSearch: "Websuche" },
      capabilityAvailable: "verfügbar",
      capabilityUnavailable: "nicht verfügbar",
      reasons: {
        anthropic: { embeddings: "Anthropic bietet keine Embeddings. Das Matching nutzt stattdessen ein Modell, das in deinem Browser läuft." },
        gemini: {},
      } as CapabilityReasons,
      noReason: "Der Anbieter bietet es nicht an.",
    },
    colorScheme: "Farbschema",
    colorSchemeHint: "Hell, dunkel, ein warmer Papier-Look oder wie dein System.",
    colorSchemes: { light: "Hell", dark: "Dunkel", paper: "Papier", system: "System" },
    languageHint: "Die Sprache der App.",
    boardsTitle: "Firmen-Jobbörsen",
    boardsHint: "Sie fragen die Jobbörsen der Firmen auf deiner Liste ab.",
    sitesTitle: "Jobseiten",
    sitesHint: "Sie durchsuchen ganze Märkte, nicht nur deine Firmen.",
    badgeDesktopOnly: "nur Desktop",
    badgeKeyNeeded: "Schlüssel nötig",
    limits: (limits: { reloadHours: number; maxAgeDays: number | undefined; maxPages: number | undefined }) =>
      [
        `lädt nach ${formats.number(limits.reloadHours)} Std. neu`,
        limits.maxAgeDays === undefined ? undefined : `max. ${formats.counted(limits.maxAgeDays, { one: "Tag", other: "Tage" })}`,
        limits.maxPages === undefined ? undefined : formats.counted(limits.maxPages, { one: "Seite", other: "Seiten" }),
      ]
        .filter((part) => part !== undefined)
        .join(" · "),
    adjust: "Anpassen",
    adjustSource: (source: string) => `Anpassen: ${source}`,
    keyStates: { saved: "gespeichert", required: "erforderlich", optional: "optional" },
    keyWhere: "Wo bekomme ich ihn?",
    keyWhereFor: (label: string, source: string) => `Wo bekomme ich ihn?: ${label} (${source})`,
    settingsFileTitle: "Einstellungsdatei",
    setupTitle: "Einrichtungsassistent",
    setupHint: "Quellen und Schlüssel noch einmal Schritt für Schritt wählen. Das schließt die Einstellungen.",
  },
};
