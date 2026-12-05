---
tags: [job-radar, readme, architektur]
created: 2026-12-05
---
# Jobradar (Mehrquellen)

Stellensuche über Firmen-Boards und Aggregatoren mit Fokus auf DACH und Full Remote. Läuft als claude.ai-Artifact (privat), lokal über einen HTTP-Server und als Node-Skript für den Snapshot. Kontext: 2026-11-28-job-radar, Quellen-Prüfung: quellen.

## Dateien

| Datei | Zweck | Gehört ins Artifact |
|---|---|---|
| `index.html` | UI: Filter, Tabelle, Markierungen, Firmenlisten, „Firma finden“, Einstellungen | ja |
| `core.js` | Job-Format, Regionen und Rollen, Dedupe, XML, Transport, Runner, Firmensuche | ja |
| `sources/*.js` | ein Adapter pro Quelle, `sources/index.js` ist die Registry | ja |
| `companies.json` | Firmen mit `system`/`slug`/`verified` (Default-Listen) | ja |
| `jobs.json` | Snapshot, von `snapshot.mjs` erzeugt, **nicht committet** | ja |
| `snapshot.mjs` | Node ≥ 22, nutzt dieselben Adapter, schreibt `jobs.json` | nein |
| `cache-node.mjs` | Dateicache für `snapshot.mjs` (`app/.cache/`, gitignored) | nein |
| `test/`, `package.json` | `node --test` mit anonymisierten Fixtures | nein |

## Betrieb

- **Lokal:** `python3 -m http.server 8000` in `app/`, dann `http://localhost:8000/`. ES-Module laufen nicht über `file://`. „Aktualisieren“ fragt die CORS-offenen Quellen per `fetch` ab. Bundesagentur und Himalayas haben kein CORS und scheitern dort mit Status. Ihre Stellen aus dem Snapshot bleiben erhalten.
- **Artifact (claude.ai):** Die CSP blockiert fremde Hosts. Die Seite zeigt `jobs.json`. In der Desktop-App fragt „Aktualisieren“ über `claude.use('desktop')` und `curl` ab (Methode, Header, Body, alle Quellen). Markierungen liegen in der Artifact-DB (Collection `marks`).
- **Snapshot:** `node snapshot.mjs` schreibt `jobs.json` und eine Tabelle mit Status und Cache-Herkunft je Quelle. Umgebungsvariablen: `BA_API_KEY` (ohne Key wird die BA übersprungen), `HIMALAYAS_API_KEY` oder `HIMALAYAS=1`, `SOURCES=ashby,greenhouse`, `ARBEITNOW_PAGES`, `OUT`, Cache: `FORCE=1`, `CLEAR_CACHE=1`, `CACHE=0`, `TTL_<ID>`. Hinter `HTTPS_PROXY` startet sich das Skript mit `NODE_USE_ENV_PROXY=1` neu.
- **Tests:** `node --test` in `app/`.

Keys (BA, Himalayas) liegen nur im `localStorage` des Browsers bzw. in Umgebungsvariablen, nie im Code oder Repo. Den öffentlichen BA-Wert dokumentiert [bundesAPI/jobsuche-api](https://github.com/bundesAPI/jobsuche-api).

## Architektur

```
index.html ──► core.runAll(SOURCES, settings, transport) ──► {sources: {id: status}, jobs}
snapshot.mjs ─┘          │
                         ├─ je Adapter: requests(config) → getData(transport, req) → parse(raw, ctx) → keep() → Rollenfilter (nur Aggregatoren)
                         └─ dedupe(jobs): quellenübergreifend, Boards vor Aggregatoren
                         └─ loadPage: Cache (TTL, ETag/Last-Modified, 304) vor dem Transport
transport: fetchTransport (Browser lokal, Node) | curlTransport (Desktop-App) — beide: req → {status, text, headers, bytes}
```

### Job-Format

Kompakt wie in v1, plus Quelle und ID: `c` Firma, `t` Titel, `d` Bereich, `tm` Team, `e` Anstellung, `l` Orte (Array), `w` Remote/Hybrid/OnSite/leer, `r` remote (bool), `p` Datum `YYYY-MM-DD`, `u` Link zur Originalstelle (unverändert), `m` Gehaltstext, `s` Quelle, `id`, bei Boards `b` (Slug/Host für `fetchDescription`), falls vorhanden `v` (Änderungsstempel für den Description-Cache).

- **IDs:** Ashby behält das Altformat (letztes URL-Segment), damit gespeicherte Markierungen gültig bleiben. Alle anderen: `"<s>:<native id>"`, ohne `/` (DB-Dokument-ID).
- **Dedupe:** Schlüssel Firma + Titel + erster Ort, normalisiert (Rechtsform, Gender-Zusätze wie `(m/w/d)`, Umlaute, München/Munich). Nur zwischen Quellen. Innerhalb einer Quelle bleiben gleichnamige Stellen erhalten. Boards haben Vorrang vor Aggregatoren. Sonderfall: Eine Remote-Stelle eines Aggregators gilt bei gleicher Firma und gleichem Titel als Dublette einer Board-Stelle, weil Aggregatoren Regionen statt Städte nennen (EMEA, Anywhere).
- **Regionen:** `REGIONS` in `core.js`, DACH inklusive deutscher Bundesländer, größerer Städte und der Länderschreibweisen der Aggregatoren (Deutschland, Österreich, Schweiz). Neu: „DACH oder remote (EU/weltweit)“ als Default.
- **Rollen:** `ROLES` in `core.js`. Aggregatoren werden darauf gefiltert (abschaltbar). BA und Himalayas suchen mit `SEARCH_TERMS`.

### Adapter-Schnittstelle

```js
{
  id, label, kind: 'board' | 'aggregator', site, format: 'json' | 'xml' | 'text',
  requests(config) → [{url, method?, headers?, body?, fallbacks?, label?, ctx?}],
  parse(raw, ctx) → Job[],                  // rein, ohne I/O, mit Fixtures getestet
  next?(raw, req, page) → req | null,        // Paginierung
  keep?(job, config) → bool,                 // Regionsfilter
  skip?(config) → '' | 'Grund',              // z. B. fehlender Key
  fetchDescription?(job, transport, config) → Promise<string>,  // Volltext, im UI noch ungenutzt
  fulltext: 'Doku, wo der Volltext liegt',
  // nur Boards:
  fromUrl?(text) → {slug, host?}, probe?(company) → req, count?(raw) → n, defaults?, caseInsensitive, slugHelp
}
```

`config` kommt aus `configFor(adapter, settings)`: `companies` (Boards), `terms`, `key`, `pages`, `roleFilter` sowie adapter-spezifische Optionen (`settings.options[id]`, z. B. `countries` für SmartRecruiters, `geos` für Jobicy, `days`/`pages` für die BA).

### Quellen

| Quelle | Art | Abfrage | Remote | Volltext (für Profil-Matching) |
|---|---|---|---|---|
| Ashby | Board | `posting-api/job-board/{slug}?includeCompensation=true` | `workplaceType`, `isRemote` | in der Liste (`descriptionPlain`) |
| Greenhouse | Board | `boards/{slug}/jobs?pay_transparency=true`, **ohne** `content=true` | Metadaten „Location Type“, sonst Heuristik (remote, home based, anywhere) | Detail `/jobs/{id}` → `content` |
| Lever | Board | US, bei 404 EU (`fallbacks`) | `workplaceType` | in der Liste, Einzelstelle `/{slug}/{id}` |
| Workable | Board | Widget `accounts/{slug}` (inoffiziell) | `telecommuting` | Detail `v2/accounts/{slug}/jobs/{shortcode}` (ungetestet) |
| SmartRecruiters | Board | `companies/{Id}/postings`, ID case-sensitive, Länder `de,at,ch`, 100 je Seite | `location.remote`/`hybrid` | Detail `/postings/{id}` → `jobAd.sections` |
| Personio | Board | `{slug}.jobs.personio.de/xml` (Fallback `.com`), XML: Browser `DOMParser`, Node Mini-Parser | Heuristik | in der Liste (`jobDescriptions`) |
| Recruitee | Board | `{slug}.recruitee.com/api/offers/` | `remote`/`hybrid`/`on_site` | in der Liste (`description`, `requirements`) |
| Arbeitnow | Aggregator | neueste 10 Seiten (`search`/`remote` werden ignoriert), Filter DACH oder remote | `remote`, „Homeoffice“ im Ort | in der Liste, kein Detail-Endpunkt |
| Bundesagentur | Aggregator | `pc/v6/jobs?was=…&angebotsart=1&veroeffentlichtseit=30&size=100`, `X-API-Key` | `homeofficemoeglich` → `Hybrid` (nicht Remote) | Detail `pc/v4/jobdetails/{base64(refnr)}` |
| Jobicy | Aggregator | `geo` = germany, austria, switzerland, europe, anywhere | alles remote | in der Liste (`jobDescription`) |
| Himalayas | Aggregator, **aus** | Suche je Begriff, `country=Germany`, optional Bearer-Key | alles remote | in der Liste (`description`) |

Attribution: Die Spalte „Quelle“ verlinkt Aggregatoren auf ihre Seite, die Fußzeile nennt alle Quellen. Der Stellenlink (`u`) bleibt unverändert, bei Himalayas ist das `applicationLink`.

## Cache

Schicht in `core.js` (`loadPage`, `runSource`), unabhängig von der Quelle. Messwerte je Quelle: quellen#10. Caching und Kompression.

- **Schlüssel:** Methode, URL, Body und `ctx` des Requests (ctx beeinflusst das Parse-Ergebnis, z. B. den Firmennamen). Header, also auch API-Keys, gehören nicht zum Schlüssel und werden nicht gespeichert.
- **Eintrag:** `{fetchedAt, etag, lastModified, url, jobs, next, bytes}`. `jobs` ist das normalisierte Ergebnis (`Job[]` nach `parse`, vor Regions- und Rollenfilter), `next` der Folge-Request der Paginierung ohne Header. Die Rohantwort wird nicht gespeichert.
- **Speicher:** Browser IndexedDB (`idbStore`, Datenbank `jobradar-cache`), Node Dateien unter `app/.cache/` (`cache-node.mjs`, gitignored), Tests `memoryStore`. `safeStore` fängt jeden Speicherfehler ab und lädt dann ohne Cache weiter.
- **Ablauf (`mode`):**
  - `stale` („Aktualisieren“, Default): Ist der Eintrag jünger als die TTL der Quelle, gibt es keinen Request. Sonst folgt ein Conditional Request mit `If-None-Match`/`If-Modified-Since` (plus `Cache-Control: max-age=0`). Bei 304 wird der Eintrag weiterverwendet und `fetchedAt` erneuert. Bei 200 wird neu geparst und gespeichert. Ohne Validatoren wird normal geladen.
  - `force` („Alles neu laden“): TTL ignorieren, aber revalidieren.
  - `cached`: nur Cache, kein Netz.
  - Scheitert ein Request und es gibt einen alten Eintrag, wird dieser genutzt. Der Status wird dann `teilweise` mit Hinweis „alter Stand“.
- **TTL:** Default 6 h für Boards und 2 h für Aggregatoren, je Quelle einstellbar (UI: „Quellen und Einstellungen“, Node: `TTL_<ID>=Stunden`).
- **Transport:** `curlTransport` fragt komprimiert an (`--compressed`) und liest Header (`-D -`), Status und übertragene Bytes. `fetchTransport` sendet in Node Conditional Requests selbst. Im Browser nutzt er `cache: 'no-cache'`, weil eigene `If-*`-Header CORS-Preflights auslösen würden.
- **UI:** Je Quelle zeigt die Status-Zeile Herkunft („aus Cache“, „304 unverändert“, „neu geladen“, „alter Stand“), das Alter des ältesten Cache-Eintrags und die übertragene Datenmenge, sofern bekannt. Buttons: „Aktualisieren“, „Alles neu laden“, „Cache leeren“. Option „beim Öffnen prüfen“ revalidiert beim Start nur veraltete Einträge. Der letzte Live-Stand liegt ebenfalls in IndexedDB (`meta:lastLive`).
- **Node:** `node snapshot.mjs` nutzt den Dateicache. `FORCE=1` revalidiert alles, `CLEAR_CACHE=1` leert vorher, `CACHE=0` schaltet ab.
- **Description-Cache** (Vorbereitung für das Matching, noch nicht in der UI): `getDescription(job, adapter, transport, config, cache)` speichert den Volltext unter `desc:<id>` mit langer TTL (30 Tage). Ändert sich der Änderungsstempel `v` der Stelle, wird neu geladen. `v` liefern Greenhouse (`updated_at`), Recruitee (`updated_at`), die BA (`aenderungsdatum`) und Himalayas (`pubDate`). Ohne `v` gilt nur die TTL.

## Übernahme ins Repo `pmkDev/job-radar`

- Ein Adapter wird ein `SourcePlugin`. `parse` ist schon rein und typisierbar, `Job` wird zu `JobPosting` (lange Feldnamen, `x`/Volltext optional über `fetchDescription`).
- `core.getData` und die Transporte gehen in den HTTP-Helfer des Repos (Timeout 15 s, Größenlimit 10 MB). Achtung: Arbeitnow-Seiten haben ca. 2,5 MB, n8n bei Ashby ca. 2 MB.
- Fixtures aus `test/fixtures/` lassen sich übernehmen. Sie sind anonymisiert und niedrig-entropisch (gitleaks).
- Offen für das Repo: Profil-Matching mit Volltext (eigene Spec), Lever-EU-Board als Test, Workable-Detail-Call testen, Personio-Boards auf `*.app.personio.com`.
