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
    sections: { appearance: "Darstellung", sources: "Quellen", keys: "API-Schlüssel", ai: "KI-Anbieter", aiTasks: "KI-Aufgaben", companies: "Firmen", data: "Daten & Einrichtung" },
    keywords: {
      appearance: "farbe farbschema design thema hell dunkel papier system sprache",
      sources: "jobbörsen jobseiten stellenbörsen schalter an aus aktualität neu laden höchstalter seitenlimit",
      keys: "schlüssel token passwort zugangsdaten",
      ai: "ki anbieter anthropic claude gemini google openai ollama gpt lokal endpunkt origin schlüssel api modell sprachmodell fähigkeiten strukturierte ausgabe pdf embeddings websuche risiko merken",
      aiTasks: "ki aufgaben aufgabe ein aus anbieter modell kostenlimit kosten budget judge richter erklärung reranking recherche embeddings extraktion klassifizierung familie verzerrung fest",
      companies: "firma firmen unternehmen liste suchen hinzufügen entfernen import export",
      data: "daten einrichtung assistent einstellungen datei export import",
    },
    ai: {
      intro: "KI-Anbieter übernehmen die Arbeit, die ein Sprachmodell braucht. Du bezahlst deinen Anbieter direkt; job-radar hat keinen Server und sieht nichts.",
      providers: { anthropic: "Anthropic", gemini: "Gemini", openai: "OpenAI", ollama: "Ollama" },
      keyLabel: (provider: string) => `${provider}-API-Schlüssel`,
      keyHint: "Der Schlüssel bleibt für diesen Besuch im Speicher. Ein Neuladen vergisst ihn, es sei denn, du entscheidest dich, ihn zu merken.",
      keyStates: { saved: "Schlüssel aktiv", missing: "kein Schlüssel", optional: "kein Schlüssel (optional)" },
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
        "ollama-unreachable":
          "Ollama war nicht erreichbar, oder es hat diese Seite nicht zugelassen. Prüfe, ob Ollama läuft, ob der Origin dieser Seite erlaubt ist (siehe die Einrichtungshilfe unten) und Ollama danach neu gestartet wurde, und ob du den Zugriff auf das lokale Netzwerk erlaubt hast, als der Browser gefragt hat.",
        other: "Der Test ist fehlgeschlagen.",
      },
      noKeyToTest: "Gib zuerst einen Schlüssel ein.",
      ollamaKey: "Ollama selbst braucht keinen Schlüssel, und ein lokales Ollama ist von außerhalb deines Rechners nicht erreichbar. Gib nur dann einen Schlüssel ein, wenn ein Proxy davor einen verlangt; er wird dann wie jeder andere Schlüssel behandelt.",
      endpoint: {
        title: "Endpunkt",
        label: (provider: string) => `${provider}-Endpunkt`,
        hint: (standard: string) => `Die Adresse, an die die Anfragen gehen. Standard: ${standard}`,
        use: "Endpunkt verwenden",
        useStandard: "Standard-Endpunkt verwenden",
        inUse: (endpoint: string) => `In Benutzung: ${endpoint}`,
        saved: "Der Endpunkt ist gespeichert.",
        localHint: "In der lokalen Web-App kannst du einen anderen OpenAI-kompatiblen Endpunkt verwenden, zum Beispiel einen Server auf diesem Rechner oder in deinem Netzwerk. Dein Schlüssel wird an diesen Endpunkt gesendet, nimm also nur eine Adresse, der du vertraust. Nimm https://, außer er läuft auf diesem Rechner.",
        hostedNotice:
          "Auf der veröffentlichten Seite ist der Endpunkt festgelegt. Ihre Sicherheitsrichtlinie erlaubt der Seite nur die Verbindung zu den festen Anbietern und zu localhost:11434 (Ollama), und eine Richtlinie, die beim Bauen der Seite feststeht, kann keine später gewählte Adresse zulassen. Ein frei gewählter Endpunkt funktioniert nur in der lokalen Web-App.",
        problems: {
          empty: "Gib eine Adresse ein.",
          "not-a-url": "Das ist keine gültige Adresse. Beispiel: http://localhost:11434",
          scheme: "Die Adresse muss mit http:// oder https:// beginnen.",
          insecure: "Ein Endpunkt, der nicht auf diesem Rechner liegt, muss https:// verwenden, damit Schlüssel und Prompts nicht unverschlüsselt gesendet werden.",
          credentials: "Lass Benutzername und Passwort aus der Adresse weg. Nutze stattdessen das Schlüsselfeld.",
          query: "Lass Query und Fragment aus der Adresse weg.",
          "not-fixed": "Auf der veröffentlichten Seite funktioniert nur der Standard-Endpunkt. Ein anderer Endpunkt funktioniert nur in der lokalen Web-App.",
        },
      },
      ollama: {
        title: "Ollama von dieser Seite aus nutzen",
        intro: "Ollama läuft auf deinem eigenen Rechner. Diese Seite kann es erreichen, sobald Ollama den Origin der Seite zulässt und dein Browser der Seite den Zugriff auf dein lokales Netzwerk erlaubt.",
        originSetting: (origin: string) =>
          `Erlaube den Origin ${origin} in Ollamas Einstellung OLLAMA_ORIGINS und starte Ollama vollständig neu. In der lokalen Web-App erlaubst du stattdessen deren eigene Adresse, zum Beispiel http://localhost:5173. Ohne das antwortet Ollama mit 403, was der Browser als fehlgeschlagene Verbindung (CORS-Fehler) anzeigt.`,
        systems: {
          macos: { name: "macOS", note: "Führe das im Terminal aus, beende Ollama dann über die Menüleiste und starte es neu." },
          linux: { name: "Linux (systemd)", note: "Führe das in einem Terminal aus; der Dienst startet mit der neuen Einstellung neu." },
          windows: {
            name: "Windows",
            note: "Führe das in einem Terminal aus. setx wirkt nur auf danach gestartete Programme, also beende den laufenden Ollama-Prozess (den auf Port 11434, zum Beispiel im Task-Manager); die Tray-App startet ihn neu.",
          },
        },
        permission: "Chrome und Firefox fragen einmal nach der Erlaubnis, auf Geräte in deinem lokalen Netzwerk zuzugreifen, wenn diese Seite Ollama zum ersten Mal aufruft. Erlaube es. Hast du abgelehnt, erlaube es in den Website-Einstellungen dieser Seite.",
        safari: "Safari wird für Ollama nicht unterstützt.",
        model: (model: string) => `Das Modell muss auf deinem Rechner installiert sein: ollama pull ${model}`,
      },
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
        openai: {
          pdfInput: "job-radar sendet nur Text an einen OpenAI-kompatiblen Endpunkt. Füge den Lebenslauf als Text ein.",
          webSearch: "Die API, die OpenAI und Ollama teilen, hat keine Websuche. Die Arbeitgeber-Recherche braucht Anthropic oder Gemini.",
        },
        ollama: {
          pdfInput: "job-radar sendet nur Text an einen OpenAI-kompatiblen Endpunkt. Füge den Lebenslauf als Text ein.",
          webSearch: "Ollama hat keine Websuche. Die Recherche bleibt aus, wenn Ollama der einzige Anbieter ist.",
        },
      } as CapabilityReasons,
      noReason: "Der Anbieter bietet es nicht an.",
    },
    aiTasks: {
      intro: "Jede Aufgabe, die ein KI-Modell nutzt, mit Anbieter, Modell und dem, was ein Vorgang kosten darf. Änderungen bleiben in diesem Browser.",
      tasks: {
        "cv-extraction": "Lebenslauf auslesen",
        embedding: "Embeddings",
        reranking: "Neu sortieren",
        explanation: "Erklärung",
        judge: "Prüfer (Judge)",
        research: "Arbeitgeber-Recherche",
        "mail-classification": "Mails einordnen",
        "cv-generation": "Lebenslauf erstellen",
      },
      providers: { anthropic: "Anthropic", gemini: "Gemini", ollama: "Ollama", browser: "In diesem Browser" },
      on: "An",
      off: "Aus",
      switchLabel: (task: string) => `${task}: an`,
      providerLabel: (task: string) => `${task}: Anbieter`,
      modelLabel: (task: string) => `${task}: Modell`,
      limitLabel: (task: string) => `${task}: Kostenlimit (USD)`,
      limitHint: "Die geschätzten Kosten eines Vorgangs, ab denen job-radar vorher nachfragt. Mit 0 fragt es immer nach.",
      modelHint: "Eine feste Modellversion, nie ein wandernder Name wie latest.",
      notSetUp: (provider: string) => `${provider} ist nicht eingerichtet. Trage den Schlüssel unter „KI-Anbieter“ ein.`,
      notSetUpOllama: "Ollama ist nicht eingerichtet. Trage unter „KI-Anbieter“ einen Schlüssel ein, wähle einen Endpunkt oder starte den Schlüsseltest.",
      lacks: (provider: string, capability: string) => `${provider} unterstützt „${capability}“ nicht, was diese Aufgabe braucht`,
      unavailable: (provider: string, reason: string) => `${provider} (nicht verfügbar: ${reason})`,
      currentProblem: (reason: string) => `Diese Aufgabe kann so nicht laufen: ${reason}`,
      invalidLimit: "Das Kostenlimit muss eine Zahl ab 0 sein.",
      invalidModel: { empty: "Gib eine Modell-ID ein.", latest: "Nimm eine feste Modellversion, nicht „latest“.", tag: "Ein Ollama-Modell braucht ein Tag, zum Beispiel qwen3:14b." },
      familyWarning: (judge: string, explanation: string, family: string) =>
        `Der Prüfer (${judge}) und die Erklärung (${explanation}) nutzen dieselbe Modellfamilie (${family}). Der Prüfer kann Antworten seiner eigenen Familie bevorzugen; nimm einen Prüfer aus einer anderen.`,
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
