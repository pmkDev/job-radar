---
tags: [job-radar, quellen, api, jobsuche]
created: 2026-12-05
---
# Job-Quellen für den Jobradar: Prüfergebnisse

Live geprüft am 2026-12-05 mit `curl` aus der Cloud-Umgebung. Zweck: Grundlage für den Umbau von `jobradar.html` (seit 2026-12-05 index.html) auf mehrere Quellen. Kontext: 2026-11-28-job-radar. Firmenliste mit Slugs: companies.json.

Zielformat pro Stelle (aus `compact()`): `c` Firma, `t` Titel, `d` Bereich, `tm` Team, `e` Anstellungsart, `l` Orte (Array), `w` Arbeitsmodell (Remote/Hybrid/OnSite), `r` remote (bool), `p` Datum YYYY-MM-DD, `u` URL, `m` Gehaltstext. Neu: `s` Quelle/System. Zusätzlich für das Profil-Matching sinnvoll: `x` Volltext (Plain Text), falls die Quelle ihn liefert.

## Übersicht

| Quelle | Key | CORS (`*`) | Liste enthält Volltext | Remote erkennbar | Gehalt | Datum | Typ |
|---|---|---|---|---|---|---|---|
| Greenhouse | nein | ja | ja (`content=true`, HTML escaped) | nur per Heuristik (Ortstext, Metadaten) | `pay_transparency=true` → `pay_input_ranges` | `first_published` | pro Firma |
| Lever (US) | nein | ja | ja | `workplaceType` | `salaryRange` (selten) | `createdAt` (ms) | pro Firma |
| Lever (EU) | nein | – | ja | `workplaceType` | wie US | wie US | pro Firma, kein echtes Board gefunden |
| Workable (Widget) | nein | ja | nein (nur Teaser) | `telecommuting` | nein | `published_on` | pro Firma, inoffiziell |
| SmartRecruiters | nein | ja | nein (Detail-Call je Stelle) | `location.remote` / `hybrid` | nein | `releasedDate` | pro Firma, Filter vorhanden |
| Arbeitnow | nein | ja | ja (HTML) | `remote` (bool) | nein | `created_at` (Unix s) | Aggregator DE, ca. 6.000 Stellen |
| Bundesagentur (`pc/v6`) | ja, öffentlich | **nein** | nein (Detail-Call je Stelle) | `homeofficemoeglich` | `gehaltsspanneVon/Bis` (selten) | `datumErsteVeroeffentlichung` | Aggregator DE, ca. 3.000 bis 25.000 Treffer je Suche |
| Jobicy | nein | ja | ja (HTML) | alles remote, `jobGeo` | `salaryMin/Max` | `pubDate` (ISO) | Aggregator remote |
| Himalayas | nein (Key optional) | **nein** | ja (HTML) | alles remote, `locationRestrictions` | `minSalary/maxSalary` | `pubDate` (Unix s) | Aggregator remote, ca. 122.000 Stellen |
| Personio (XML) | nein | ja | ja | nur Ortstext | nein | `createdAt` | pro Firma, eigene Subdomain |
| Recruitee | nein | ja (spiegelt Origin) | ja | `remote` / `hybrid` / `on_site` | `salary` (selten) | `published_at` | pro Firma, eigene Subdomain |

Wichtig für die Architektur: Ohne CORS (Bundesagentur, Himalayas) kann die HTML-Seite im Browser nicht direkt abfragen. In der Desktop-App läuft `curl` über `childProcess` (siehe `live()` in der HTML). Als Claude-Artifact geht es nur über einen Snapshot (`jobs.json`).

## 1. Greenhouse

- **Endpunkt:** `https://boards-api.greenhouse.io/v1/boards/{slug}/jobs?content=true`. HTTP 200, `application/json`. Unbekannter Slug: 404.
- **CORS:** `access-control-allow-origin: *`, Preflight (`OPTIONS`) liefert 200.
- **Gehalt:** `pay_transparency=true` ergänzt pro Stelle `pay_input_ranges` (`min_cents`, `max_cents`, `currency_type`, `title`, `blurb`). Ohne den Parameter fehlt das Feld. Verfügbar nur, wenn die Firma es pflegt (Anthropic: ja, GitLab: 110 von 231, Elastic: 267 von 364, Grafana und Helsing: keine).
- **Paginierung:** keine. `per_page` wird ignoriert, die Liste kommt komplett (Anthropic: 667 Stellen). `meta.total` nennt die Anzahl.
- **Größe:** Anthropic mit `content=true` ca. 10 MB, mit `pay_transparency=true` ca. 10,4 MB. Bei vielen Boards also schwer. Ohne `content` ist die Liste klein, dann fehlt der Volltext.
- **Volltext:** In der Liste enthalten mit `content=true`. Das Feld `content` ist HTML und **escaped** (`&lt;div&gt;…`), muss vor der Auswertung entescaped werden. Ein Detail-Call `/jobs/{id}` liefert dasselbe Feld und ist nicht nötig.
- **Feld-Mapping:**
  - `c` = `company_name` (oder Slug)
  - `t` = `title`
  - `d` = `departments[0].name`
  - `tm` = leer oder `departments[0].name` bei Kind-Abteilungen (`parent_id`)
  - `e` = nur in `metadata` (z. B. Celonis „Employment Type“, Elastic „Types of Hiring“). Kein Standardfeld.
  - `l` = `location.name` (frei, oft mit `;` oder ` - ` getrennt, z. B. `Remote, Canada; Remote, United States`), ergänzend `offices[].name`
  - `p` = `first_published.slice(0,10)` (ISO mit Offset, z. B. `2026-10-19T11:17:24-04:00`). `updated_at` ändert sich bei jeder Bearbeitung, `first_published` ist das echte Veröffentlichungsdatum.
  - `u` = `absolute_url`
  - `m` = aus `pay_input_ranges` formatieren (`min_cents/100 – max_cents/100 currency_type`)
- **Remote-Logik:** Kein Standardfeld. Praxis:
  - Anthropic: `metadata` „Location Type“ = On-Site / Hybrid / Remote (alle 667 Stellen gefüllt).
  - Grafana: alle 137 Orte enthalten `(Remote)`.
  - GitLab: 214 von 231 mit `Remote, …` im Ortsnamen.
  - Celonis: 17 mit `Remote, …`.
  - Elastic: nur Metadatenfeld „Target Remote Countries / States Locations“, Ort ist eine Stadt.
  - Helsing, Contentful: kein Hinweis.
  - Empfehlung: `r` = Ortstext oder Metadaten matchen auf `remote|anywhere|home office`, `w` aus „Location Type“ falls vorhanden, sonst leer.
- **Beispiel (gekürzt):**
  ```json
  {"id":5456619008,"title":"3P Revenue Accounting & Reporting","company_name":"Anthropic",
   "location":{"name":"San Francisco, CA | Seattle, WA"},
   "first_published":"2026-10-19T11:17:24-04:00",
   "absolute_url":"https://job-boards.greenhouse.io/anthropic/jobs/5456619008",
   "departments":[{"name":"Finance"}],
   "metadata":[{"name":"Location Type","value":"On-Site"}],
   "pay_input_ranges":[{"min_cents":19000000,"max_cents":23000000,"currency_type":"USD"}],
   "content":"&lt;div class=&quot;content-intro&quot;&gt;…"}
  ```
- **ToS/Attribution:** [Job Board API](https://developers.greenhouse.io/job-board.html) ist öffentlich und ohne Key für GET gedacht. Eine Attributionspflicht steht weder in der Antwort noch in der Doku-Übersicht, die ToS habe ich nicht im Detail geprüft.

## 2. Lever

- **Endpunkte:** `https://api.lever.co/v0/postings/{slug}?mode=json` (US) und `https://api.eu.lever.co/v0/postings/{slug}?mode=json` (EU). Beispiel Spotify: US 200 mit 110 Stellen, EU 404 `{"ok":false,"error":"Document not found"}`. Ein Board gibt es immer nur in einer Region.
- **EU-Region:** Mit dem Lever-Demo-Konto `leverdemo` antwortet EU mit 200 und 324 Stellen, die Route funktioniert also. Ein echtes Firmenboard auf `api.eu.lever.co` habe ich nicht gefunden (Mistral u. a. nicht unter `mistral`, `mistralai`). In `companies.json` steht deshalb kein EU-Eintrag. Wer ein Lever-Board prüft, fragt zuerst US und bei 404 EU.
- **CORS:** `Access-Control-Allow-Origin: *`.
- **Paginierung:** Ohne Parameter kommt die komplette Liste. `limit` und `skip` funktionieren (getestet: `limit=2&skip=1` → 2 Stellen). Filter `location=`, `team=`, `department=`, `commitment=` sind vorhanden (`location=Berlin` bei Spotify: 1 Treffer).
- **Volltext:** In der Liste enthalten: `descriptionPlain`, `description` (HTML), `lists[]` (Aufgaben, Anforderungen als HTML), `additionalPlain`, `openingPlain`. Für Matching reicht `descriptionPlain` plus `lists`.
- **Feld-Mapping:**
  - `t` = `text`
  - `d` = `categories.department`
  - `tm` = `categories.team`
  - `e` = `categories.commitment`
  - `l` = `categories.allLocations` (Array), sonst `categories.location`
  - `w` = `workplaceType`: `onsite` → OnSite, `hybrid` → Hybrid, `remote` → Remote (Spotify: 67 hybrid, 27 remote, 16 onsite; Veeva: 730 remote). `unspecified` kommt vor.
  - `r` = `workplaceType === 'remote'`
  - `p` = `new Date(createdAt).toISOString().slice(0,10)`. `createdAt` ist ein Integer in **Millisekunden** (z. B. `1796072328947`).
  - `u` = `hostedUrl`
  - `m` = `salaryRange` (`min`, `max`, `currency`, `interval`) oder Text `salaryDescriptionPlain`
- **Gehalt:** `salaryRange` ist selten gefüllt: Spotify 1 von 110, Pigment 35 von 124, Veeva und Palantir 0.
- **Beispiel (gekürzt):**
  ```json
  {"id":"a7434f24-4a92-4771-9a5e-82d3f73da02f","text":"2027 Summer Internship, Research Scientist - PhD, Content Platform (London)",
   "categories":{"commitment":"Internship","department":"Students","location":"London","team":"Students","allLocations":["London"]},
   "workplaceType":"hybrid","country":"GB","createdAt":1796072328947,
   "hostedUrl":"https://jobs.lever.co/spotify/a7434f24-…",
   "salaryRange":{"min":75645,"max":94556,"currency":"USD","interval":"per-year-salary"},
   "descriptionPlain":"Spotify is looking for …"}
  ```
- **ToS/Attribution:** [Postings API](https://github.com/lever/postings-api) ist die öffentliche, key-lose Schnittstelle für Karriereseiten. Attributionspflicht in der Antwort nicht erkennbar, ToS nicht im Detail geprüft.

## 3. Workable

- **Endpunkt (inoffiziell):** `https://apply.workable.com/api/v1/widget/accounts/{slug}`. Beispiel `huggingface`: 200, `application/json`, 9 Stellen, ca. 6 KB. Unbekannte Slugs habe ich nicht getestet, daher immer `jobs.length` prüfen.
- **Offizielle keyless-Alternative:** Nicht gefunden. Die offizielle Workable-API (`https://{subdomain}.workable.com/spi/v3/…`) braucht einen Bearer-Token des Kontoinhabers und taugt nicht für fremde Boards. Das Widget-API ist die einzige key-lose Route mit verlässlichem Format. Die Job-Suche auf `jobs.workable.com` ist ein anderer Host, nicht freigegeben und nicht geprüft.
- **CORS:** `access-control-allow-origin: *`.
- **Paginierung:** keine, alle Stellen in einem Aufruf.
- **Volltext:** Nicht in der Liste. Es gibt nur `description` auf Firmenebene. Die Stellenbeschreibung braucht einen Detail-Call über die Stellen-URL (`https://apply.workable.com/api/v2/accounts/{slug}/jobs/{shortcode}`, nicht getestet, Host `apply.workable.com` ist freigegeben).
- **Feld-Mapping:**
  - `t` = `title`
  - `d` = `department`
  - `e` = `employment_type` (z. B. `Full-time`)
  - `l` = `locations[]` (`city`, `region`, `country`) oder `city` + `country`
  - `r` = `telecommuting` (bool)
  - `p` = `published_on` (`YYYY-MM-DD`, direkt nutzbar)
  - `u` = `url`
  - `m` = nicht vorhanden
- **Beispiel (gekürzt):**
  ```json
  {"title":"Open-Source Machine Learning Engineer - EMEA Remote","shortcode":"81B46579FE",
   "employment_type":"Full-time","telecommuting":true,"department":"Open Source",
   "url":"https://apply.workable.com/j/81B46579FE","published_on":"2026-05-29",
   "country":"France","city":"Paris"}
  ```
- **ToS/Attribution:** Inoffiziell, keine Zusagen. Nicht geprüft, kann sich ohne Ankündigung ändern.
- **Reichweite:** Von allen getesteten DACH-Tech-Firmen hatte nur Hugging Face ein Workable-Board.

## 4. SmartRecruiters

- **Endpunkt:** `https://api.smartrecruiters.com/v1/companies/{companyIdentifier}/postings`. **Geht ohne Key**, 200, `application/json`. Die ID unterscheidet Groß-/Kleinschreibung und ist oft nicht der Firmenname: `BoschGroup` (5.130 Stellen), `Sixt` (725), `Continental` (521), `Ubisoft2` (240), `CERN` (64). `bosch` liefert 200 mit `totalFound: 0`, also immer `totalFound` prüfen.
- **CORS:** `access-control-allow-origin: *`.
- **Paginierung:** `limit` (max. 100, `101` wird auf 100 gekappt), `offset`. Antwort: `{offset, limit, totalFound, content[]}`.
- **Filter:** `q` (Volltext), `country` (ISO-2, klein, z. B. `de`), `region`, `city`, `department`, `language`, `releasedAfter` (ISO). Getestet: `q=software architect&country=de` → 76 Treffer, `country=de&releasedAfter=2026-12-01T00:00:00.000Z` → 96 Treffer bei Bosch.
- **Volltext:** **Nicht in der Liste.** Ein Detail-Call `/postings/{id}` liefert `jobAd.sections` (`companyDescription`, `jobDescription`, `qualifications`, `additionalInformation`, jeweils HTML), `postingUrl` und `applyUrl`. Für Matching also ein Aufruf pro Stelle.
- **Feld-Mapping (Liste):**
  - `t` = `name`
  - `d` = `function.label` oder `department.label`
  - `e` = `typeOfEmployment.label`
  - `l` = `[location.fullLocation]` (oder `city` + `country`)
  - `w` = `location.hybrid` → Hybrid, `location.remote` → Remote
  - `r` = `location.remote`
  - `p` = `releasedDate.slice(0,10)`
  - `u` = `https://jobs.smartrecruiters.com/{companyIdentifier}/{id}` (oder `postingUrl` aus dem Detail)
  - `m` = nicht vorhanden. `experienceLevel.label` ist zusätzlich nutzbar, Seniorität.
- **Beispiel (gekürzt):**
  ```json
  {"id":"744000165387458","name":"Associate Project Manager","company":{"identifier":"BoschGroup"},
   "releasedDate":"2026-12-05T15:19:50.190Z",
   "location":{"city":"bangalore","country":"in","remote":false,"hybrid":false,"fullLocation":"bangalore, , India"},
   "typeOfEmployment":{"label":"Full-time"},"experienceLevel":{"label":"Associate"}}
  ```
- **ToS/Attribution:** [Posting API](https://developers.smartrecruiters.com/docs/posting-api) ist öffentlich. Attributionspflicht nicht erkennbar, ToS nicht im Detail geprüft.

## 5. Arbeitnow

- **Endpunkt:** `https://www.arbeitnow.com/api/job-board-api`. 200, `application/json`, ca. 2,5 MB pro Seite.
- **CORS:** `access-control-allow-origin: *`.
- **Paginierung:** `?page=N`, **300 Stellen pro Seite**, sortiert nach `created_at` absteigend. Seite 20: 200 Stellen, Seite 30: 1 Stelle, Seite 40: leer. Das sind etwa 6.000 Stellen insgesamt. `links.next` ist `null` am Ende.
- **Rate-Limit:** Header `x-ratelimit-limit: 50` (`x-ratelimit-remaining: 49` nach dem ersten Aufruf). Ein Komplettabzug braucht ca. 30 Aufrufe, das passt in das Limit.
- **Filter:** `?search=` (Freitext, getestet), `?remote=true`, `?visa_sponsorship=true`. Beide Filter ändern die Ergebnismenge; im Test lieferte `remote=true` aber weiter Stellen mit `remote: false`, also das Flag clientseitig nachprüfen.
- **Volltext:** In der Liste enthalten: `description` ist HTML, im Schnitt ca. 7.600 Zeichen.
- **Feld-Mapping:**
  - `c` = `company_name`
  - `t` = `title`
  - `d` = `tags[0]` (grob)
  - `e` = `job_types[]` (z. B. `Unbefristeter arbeitsvertrag`, `berufseinstieg`)
  - `l` = `[location]`
  - `r` = `remote` (bool)
  - `w` = `Remote` bei `remote`, sonst leer
  - `p` = `new Date(created_at*1000).toISOString().slice(0,10)` (Unix **Sekunden**, z. B. `1796488244`)
  - `u` = `url`
  - `m` = nicht vorhanden
- **Beispiel (gekürzt):**
  ```json
  {"slug":"social-media-manager-schorndorf-218712","company_name":"Iwerta GmbH & Co. KG",
   "title":"Social Media Manager (m/w/d)","remote":false,"location":"Schorndorf",
   "tags":["Social Media Manager"],"job_types":["Unbefristeter arbeitsvertrag","berufseinstieg"],
   "created_at":1796488244,"url":"https://www.arbeitnow.com/jobs/companies/iwerta-gmbh-co-kg/…"}
  ```
- **ToS/Attribution:** Die Antwort selbst nennt es in `meta.terms`: *„This is a free public API for jobs, please do not abuse. I would appreciate linking back to the site. By using the API, you agree to the terms of service present on Arbeitnow.com. For commercial use, please get in touch …“* Also: Rückverlinkung erwünscht, nicht kommerziell, nicht übermäßig abfragen. Doku: [Blog zur API](https://www.arbeitnow.com/blog/job-board-api).

## 6. Bundesagentur für Arbeit (Jobsuche)

Ausführlicher Befund, weil mehrere Fallen.

- **Dokumentation:** [bundesAPI/jobsuche-api](https://github.com/bundesAPI/jobsuche-api). Dort steht der öffentliche Wert für den Header `X-API-Key` (die „clientId“). Der Wert steht **bewusst nicht im Repo**, bitte dort nachlesen. Er ist öffentlich dokumentiert, aber inoffiziell, die BA kann ihn ändern.
- **Basis:** `https://rest.arbeitsagentur.de/jobboerse/jobsuche-service`.
- **Pfad-Falle:** Suche funktioniert in dieser Umgebung nur über **`/pc/v6/jobs`** (200). `/pc/v4/jobs` (so steht es im Auftrag und in manchen Beispielen) sowie `v1`, `v2`, `v3` antworten **403** („No match found for request“, `text/plain`), auch mit gültigem Key. Ohne Key ebenfalls 403. Der **Detail-Call** funktioniert dagegen nur unter **`/pc/v4/jobdetails/{refnr in Base64}`** (200). Das ist so in der bundesAPI-Doku beschrieben: Suche v6, Details v4.
- **CORS:** Keine `Access-Control-Allow-*`-Header, auch nicht bei `Origin`-Header und `OPTIONS`. Die Abfrage aus dem Browser scheitert, es braucht `curl` über die Desktop-App oder einen Snapshot.
- **Parameter (alle getestet):**
  - `was` = Freitext (Titel/Beruf), z. B. `Engineering Manager`
  - `wo` = Ort, `umkreis` = Radius in km (`wo=Berlin&umkreis=50` → `suchmodus: UMKREISSUCHE`, Antwort enthält `entfernung`)
  - `veroeffentlichtseit` = Tage (0 bis 100), `7` und `30` getestet
  - `size` = Seitengröße, **maximal 500** (`size=250/300/500` → 200; ab `600` und bei `1000` → 400 `EINGABEN_UNVOLLSTAENDIG_ODER_FEHLERHAFT`). Unklar ist, ob zwischen 500 und 600 ein Wert gerade noch geht, ich habe nur 500 und 600 getestet.
  - `page` = 1-basiert. **Obergrenze:** `page × size ≤ 10.000`, getestet mit `size=100&page=101` → 400, `page=34` → 200.
  - `maxErgebnisse` in der Antwort nennt die Gesamtzahl (z. B. `size=3` mit `Engineering Manager`/Berlin/7 Tage: 8 Treffer; `was=Software` ohne Filter: 25.458; `veroeffentlichtseit=30`: 1.337 für `Software Engineer`).
  - `arbeitszeit=ho` liefert in dieser Version **0 Treffer**, auch ohne weitere Filter. Die gültigen Werte laut Facette sind `vz`, `tz`, `snw`, `mj`. Home-Office ist **kein Suchfilter**, sondern nur ein Feld der Treffer (siehe unten) und muss clientseitig gefiltert werden. Unbekannte Parameter (z. B. `homeoffice=true`) → 400.
  - Die Antwort enthält `facetten` (Beruf, Arbeitgeber, Region, Vergütung, Befristung …), nützlich für Statistik, aber groß.
- **Antwortformat Liste:** `{ergebnisliste[], maxErgebnisse, page, size, woOutput, facetten}`, pro Treffer u. a. `stellenangebotsTitel`, `firma`, `referenznummer` (= refnr, auch `refnr`-ähnlich in der URL), `stellenlokationen[].adresse` (`plz`, `ort`, `region`, `land`) mit Koordinaten, `datumErsteVeroeffentlichung` (`YYYY-MM-DD`), `aenderungsdatum` (ISO ohne Zone), `arbeitszeitVollzeit`, `vertragsdauer`, `externeURL` (nur bei ca. einem Drittel, sonst fehlt das Feld), `homeofficemoeglich` (bool, oft fehlend), `homeofficetyp`, `verguetungsangabe`, `gehaltsspanneVon`, `gehaltsspanneBis`, `artDerVerguetung`.
- **Remote/Homeoffice:** `homeofficemoeglich` in einer Stichprobe von 200 Treffern (`Software Engineer`, 30 Tage): 47 `true` (davon `NACH_VEREINBARUNG` 36, `ANGABE_IN_PROZENT` 11), 66 `false`, 87 ohne Wert. Das ist **teilweise Homeoffice**, nicht Full Remote. Für Full Remote taugt die Quelle kaum, eher für DACH-Stellen mit Hybrid.
- **Gehalt:** Nur wenn `verguetungsangabe` ≠ `KEINE_ANGABEN` (`JAHRESGEHALT` o. Ä.), dann `gehaltsspanneVon`/`gehaltsspanneBis`, z. B. 65.000 bis 70.000 €. In einer 50er-Stichprobe hatten 5 von 50 eine Angabe.
- **Volltext:** **Nicht in der Liste.** Der Detail-Call `GET /pc/v4/jobdetails/{base64(referenznummer)}` (200, ca. 5,5 KB) liefert `stellenangebotsBeschreibung` als Plain Text mit Zeilenumbrüchen und alle Listenfelder. Ein Aufruf pro Stelle. Bei `externeURL`-Stellen ist die Beschreibung teils kurz oder zeigt nur auf den Arbeitgeber. Der Detail-Call erfordert denselben Header.
- **Fremdstellen:** Die Liste enthält Stellen aus Österreich (AMS, `allianzpartnerName: arbeitsmarktservice.at`, Stellenort Wien) und der Schweiz, also DACH ist teilweise abgedeckt.
- **Feld-Mapping:**
  - `c` = `firma`
  - `t` = `stellenangebotsTitel`
  - `d` = `hauptberuf`
  - `e` = `arbeitszeitVollzeit` ? `Vollzeit` : `Teilzeit`, plus `vertragsdauer`
  - `l` = `stellenlokationen[].adresse.ort`
  - `r` = `homeofficemoeglich === true` (nur Homeoffice teilweise)
  - `w` = leer (kein Arbeitsmodell-Feld)
  - `p` = `datumErsteVeroeffentlichung`
  - `u` = `https://www.arbeitsagentur.de/jobsuche/jobdetail/{referenznummer}`
  - `m` = `gehaltsspanneVon`–`gehaltsspanneBis`
- **Beispiel (gekürzt):**
  ```json
  {"stellenangebotsTitel":"Software Engineer (m/w/d)","firma":"…","referenznummer":"11949-17436835-S",
   "stellenlokationen":[{"adresse":{"plz":"04109","ort":"Leipzig","land":"DEUTSCHLAND"}}],
   "homeofficemoeglich":true,"homeofficetyp":"NACH_VEREINBARUNG",
   "datumErsteVeroeffentlichung":"2026-11-30","gehaltsspanneVon":65000.0,"gehaltsspanneBis":70000.0}
  ```
- **Hinweis Antwortzeit/Limits:** Kein Rate-Limit-Header gesehen (`X-API-BLOCKED: 0`).
- **ToS/Attribution:** Inoffizielle Doku, Nutzung ohne Zusage. Die Nutzungsbedingungen der Jobbörse habe ich nicht geprüft. Bei Anzeige sollte auf die Originalstelle verlinkt werden (`u` oben).

## 7. Jobicy

- **Endpunkt:** `https://jobicy.com/api/v2/remote-jobs`. 200, `application/json`. Die Antwort enthält einen `migrationNotice`: Das neue Unified-Endpoint `https://jobicy.com/api/jobs` antwortet ebenfalls 200 (gleiche Felder), die v2-Route ist als „legacy“ markiert.
- **CORS:** `access-control-allow-origin: *`.
- **Parameter:** `count` (1 bis 100; `count=300` liefert 100), `geo`, `industry`, `tag`. Antwort mit `hasMore` und `nextCursor` (Cursor-Paginierung, Parameter-Name laut Doku [jobi.cy/apidocs](https://jobi.cy/apidocs), nicht getestet).
- **`geo`-Slugs** (aus `?get=locations`): `germany`, `austria`, `switzerland`, `europe`, `emea`, `anywhere`, außerdem Länder wie `netherlands`. `dach` ist **kein** Slug (400). Region-Slugs wie `apac`, `latam` existieren. `?get=industries` listet die Branchen-Slugs für `industry` (u. a. `data-science`, `admin` für DevOps & Infrastructure, `cybersecurity`); `industry=dev` wurde akzeptiert und im Echo als `engineering` ausgegeben.
- **Verhalten `geo`:** Der Filter liefert auch Stellen mit breiterem `jobGeo` (z. B. `EMEA, LATAM`, `Anywhere`, `Europe, USA`), die für das Land zulässig sind. `geo=anywhere`: 48 von 50 mit `jobGeo: Anywhere`. Für DACH reicht also `geo=germany`, `austria`, `switzerland`, danach clientseitig dedupen.
- **Volltext:** In der Liste enthalten: `jobDescription` (HTML) und `jobExcerpt`.
- **Feld-Mapping:**
  - `c` = `companyName`
  - `t` = `jobTitle`
  - `d` = `jobIndustry[0]`
  - `e` = `jobType[0]` (z. B. `Full-Time`)
  - `l` = `[jobGeo]`
  - `r` = `true` (alles remote)
  - `w` = `Remote`
  - `p` = `pubDate.slice(0,10)` (ISO mit Zone)
  - `u` = `url`
  - `m` = `salaryMin`–`salaryMax` `salaryCurrency`/`salaryPeriod` (Strings, z. B. `150000`/`180000`/`EUR`/`yearly`). Seniorität: `jobLevel`.
- **Beispiel (gekürzt):**
  ```json
  {"id":"167550","jobTitle":"Sales Director, CEMEA","companyName":"Temporal Technologies",
   "jobGeo":"Germany","jobLevel":"Director","jobType":["Full-Time"],
   "pubDate":"2026-12-05T11:43:29+00:00","url":"https://jobicy.com/jobs/167550-…",
   "salaryMin":"150000","salaryMax":"180000","salaryCurrency":"EUR","salaryPeriod":"yearly"}
  ```
- **ToS/Attribution:** Die Antwort sagt im `friendlyNotice`: *„Please ensure Jobicy is clearly credited with a direct link to the source, and all application buttons redirect to the original job URL provided in this feed.“* Also: Quelle nennen und verlinken, „Bewerben“ muss auf die `url` zeigen. Doku: [jobi.cy/apidocs](https://jobi.cy/apidocs).

## 8. Himalayas

- **Endpunkte** ([Doku](https://himalayas.app/api)):
  - Browse: `https://himalayas.app/jobs/api?limit=20&cursor=…`, 200. `limit` maximal **20** (höhere Werte werden still auf 20 gekappt, `limit=100` → 20). `offset` ist veraltet (max. 10.000, deprecated). `cursor` (aus `nextCursor`) ist der bevorzugte Weg. Länderfilter gibt es hier nicht (`country=Germany` wird ignoriert).
  - Search: `https://himalayas.app/jobs/api/search?q=…&country=…&worldwide=true&seniority=…&employment_type=…&company=…&timezone=…&sort=recent&page=N`. `country` akzeptiert ISO-2, Namen oder Slugs. Ein Länderfilter schließt Worldwide-Stellen ein, `exclude_worldwide` schließt sie aus. `ai_training=hide` blendet Datenannotations-Gigs aus.
  - Einzelstelle prüfen: `/jobs/api/companies/{company}/jobs/{slug}` (200 offen, 410 geschlossen).
- **CORS:** **Keine** `access-control-allow-origin`-Header (auch nicht mit `Origin`). Browser-Abfrage scheitert, nur `curl`/Snapshot.
- **Limits:** Ohne Key niedrig. Beim Test lief eine Suche nach wenigen Aufrufen in **429** mit `retry-after: 17272` (ca. 4,8 Stunden) und Hinweis auf einen kostenlosen Key. Mit Key: 60 Aufrufe/Minute und 10.000/Tag, Header `Authorization: Bearer …` (Key in der Umgebung ablegen, nie im Repo). Antworten aus dem Cache zählen nicht. Daher: Browse mit Cursor und lokal filtern, oder Key holen. Der Suchaufruf mit `worldwide=true&q=staff engineer` ging durch (11 Treffer).
- **Menge:** `totalCount` ca. 122.425 (Schätzung, bis zu einen Tag alt, kann zu hoch sein). Ein Komplettabzug sind 6.000+ Aufrufe zu 20 Stellen, für den Radar unpraktisch. Besser Search mit `q` je Rollenpreset und `country`/`worldwide`, `sort=recent`.
- **Volltext:** In der Liste enthalten: `description` (volles HTML), zusätzlich `excerpt`.
- **Feld-Mapping:**
  - `c` = `companyName`
  - `t` = `title`
  - `d` = `categories[0]` oder `parentCategories[0]`
  - `e` = `employmentType` (`Full Time`, `Contractor`, …)
  - `l` = `locationRestrictions[]` (leer = weltweit), Zeitzonen in `timezoneRestrictions[]`
  - `r` = `true` (nur Remote-Jobs)
  - `w` = `Remote`
  - `p` = `new Date(pubDate*1000)…` (Unix **Sekunden**). **Achtung:** `pubDate` ist laut Doku „zuletzt aktualisiert“, nicht Erstveröffentlichung.
  - `u` = `applicationLink` (**unverändert** für „Bewerben“ verwenden, siehe ToS)
  - `m` = `minSalary`–`maxSalary` `currency`/`salaryPeriod` (Zahlen, `null` wenn leer). Seniorität: `seniority[]`.
- **Beispiel (gekürzt):**
  ```json
  {"title":"Staff Engineer","companyName":"…","companySlug":"…","employmentType":"Full Time",
   "locationRestrictions":["Germany"],"timezoneRestrictions":[1],
   "minSalary":null,"maxSalary":null,"currency":null,"seniority":["Senior"],
   "pubDate":1796491070,"expiryDate":1801675068,
   "applicationLink":"https://himalayas.app/companies/…/jobs/…?utm_source=api","guid":"https://himalayas.app/companies/…"}
  ```
- **ToS/Attribution** (laut [API-Seite](https://himalayas.app/api)): Anzeige auf eigenen Seiten und Apps ohne Rückfrage erlaubt, aber (1) für jeden „Bewerben“-Button `applicationLink` unverändert nutzen, (2) sichtbarer Link auf die Stelle bei Himalayas oder auf himalayas.app als Quelle, (3) Stellen nur auf eigenen Seiten zeigen, **nicht** an andere Jobbörsen, Aggregatoren, Google Jobs oder LinkedIn weitergeben, (4) abgelaufene Stellen entfernen. Für einen privaten Radar passt das.

## 9. Personio und Recruitee

Jede Firma hat eine eigene Subdomain, die Umgebung lässt nur exakte Hosts zu. Freigegeben und getestet wurden sieben Hosts, ausgewählt per WebSearch:

### Personio (XML)

- **Endpunkt:** `https://{slug}.jobs.personio.de/xml` (alternativ `…jobs.personio.com/xml`). Antwort `text/xml`, Wurzel `<workzag-jobs>` mit `<position>`-Elementen. Optional `?language=en` (200).
- **Ergebnisse:**
  - `capmo.jobs.personio.de`: 200, 9 Stellen.
  - `westwing.jobs.personio.de`: 200, 57 Stellen, 1,2 MB.
  - `personio-jobs.personio.de`: **302** auf `personio-jobs.app.personio.com/xml`. Das ist ein neuer Host (`*.app.personio.com`), der nicht freigegeben ist, also nicht verifiziert. Hinweis: Personio leitet offenbar Boards auf `app.personio.com` um, weitere Firmen könnten künftig dort liegen.
  - `merantix-capital.jobs.personio.com`: Startseite 200, aber `/xml` **404** (HTML „Page Not Found“), also kein XML-Feed aktiv.
- **CORS:** `access-control-allow-origin: *` (Capmo, Westwing, Merantix).
- **Paginierung:** keine, Komplettliste.
- **Volltext:** In der Liste enthalten. `jobDescriptions/jobDescription` (je Abschnitt `name`/`value` als CDATA-HTML) und `jobDescriptionCombined` (alles zusammen, HTML).
- **Felder pro `<position>`:** `id`, `office`, `additionalOffices/office`, `subcompany` (nur teils), `department`, `recruitingCategory`, `name`, `employmentType` (z. B. `permanent`), `seniority` (z. B. `experienced`), `schedule` (`full-time`), `yearsOfExperience` (z. B. `5-7`), `keywords`, `occupation`, `occupationCategory`, `createdAt` (ISO mit Offset), `applyUrl` (Stellenseite, `…/job/{id}`).
- **Feld-Mapping:**
  - `t` = `name`
  - `d` = `department`
  - `tm` = `recruitingCategory`
  - `e` = `employmentType` + `schedule`
  - `l` = `[office, ...additionalOffices]`
  - `p` = `createdAt.slice(0,10)`
  - `u` = `applyUrl`
  - `r`/`w` = nicht vorhanden, nur Heuristik auf `office`/Titel (`remote`, `homeoffice`)
  - `m` = nicht vorhanden
- **Beispiel (gekürzt):**
  ```xml
  <position><id>2268501</id><office>Munich</office><additionalOffices><office>Berlin</office></additionalOffices>
   <department>Customer Experience</department><name>(Senior) Customer Success Manager (m/w/*)</name>
   <employmentType>permanent</employmentType><seniority>experienced</seniority><schedule>full-time</schedule>
   <createdAt>2025-07-29T15:16:30+00:00</createdAt><applyUrl>https://capmo.jobs.personio.de/job/2268501</applyUrl></position>
  ```
- **ToS/Attribution:** XML-Feed ist für Karriereseiten und Partner gedacht ([Personio-Dev-Doku](https://developer.personio.de/)), keine Attributionspflicht erkennbar, ToS nicht im Detail geprüft. Ein Auszug muss im Browser geparst werden (`DOMParser`).

### Recruitee

- **Endpunkt:** `https://{slug}.recruitee.com/api/offers/`. 200, `application/json; charset=utf-8`, Wurzel `{offers: […]}`.
- **Ergebnisse:** `machinelearningreply.recruitee.com` 15 Stellen, `vertigis.recruitee.com` 16, `swisspeakpartnersgmbh.recruitee.com` 40. Alle drei 200.
- **CORS:** Antwort spiegelt den `Origin` (`access-control-allow-origin: https://example.com`, `allow-credentials: true`), Browser-Abfrage funktioniert also.
- **Paginierung:** keine, Komplettliste (Test bis 40 Stellen).
- **Volltext:** In der Liste enthalten: `description` und `requirements` (HTML), außerdem `translations` für weitere Sprachen.
- **Feld-Mapping:**
  - `t` = `title`
  - `d` = `department`
  - `e` = `employment_type_code` (z. B. `fulltime_permanent`)
  - `l` = `locations[]` oder `[location]` (z. B. `Vienna, Wien, Austria`)
  - `w` = `remote` → Remote, `hybrid` → Hybrid, `on_site` → OnSite (jeweils bool)
  - `r` = `remote` (VertiGIS: 9 von 16 remote, SwissPeak 3 von 40)
  - `p` = `published_at.slice(0,10)` (`2026-12-01 15:16:04 UTC`)
  - `u` = `careers_url`
  - `m` = `salary` (`{min, max, period, currency}`, meist `null`; VertiGIS-Beispiel 60.000 bis 73.000 USD/Jahr)
  - Zusätzlich: `experience_code` (`mid_level`), `category_code`, `country_code`, `city`.
- **Beispiel (gekürzt):**
  ```json
  {"id":2849063,"title":"Full-Stack Engineer (m/f/d)","company_name":"Machine Learning Reply",
   "department":"Machine Learning Reply Austria","location":"Vienna, Wien, Austria",
   "remote":false,"hybrid":true,"on_site":true,"employment_type_code":"fulltime_permanent",
   "published_at":"2026-12-01 15:16:04 UTC",
   "careers_url":"https://machinelearningreply.recruitee.com/o/full-stack-engineer-mfd",
   "salary":{"min":null,"max":null,"period":null,"currency":null}}
  ```
- **ToS/Attribution:** Öffentliche Karriereseiten-API, keine Attributionspflicht erkennbar, ToS nicht im Detail geprüft.

## 10. Caching und Kompression

Live geprüft am 2026-12-05 mit `curl -D -` (Header), `curl --compressed` (Transfergröße) und Conditional Requests mit dem Validator aus der ersten Antwort. Größen beziehen sich auf je eine Beispielabfrage.

| Quelle (Beispiel) | ETag | Last-Modified | Cache-Control | Conditional → 304 | ohne → mit Kompression |
|---|---|---|---|---|---|
| Ashby (`n8n`) | ja, schwach (`W/"job-board:…"`) | nein | `public, max-age=60, stale-while-revalidate=60` | `If-None-Match` → 304, 0 B | 2,16 MB → 183 KB (br) |
| Greenhouse (`anthropic`, ohne `content`) | ja, schwach | nein | `max-age=0, private, must-revalidate` | `If-None-Match` → 304 | 744 KB → 57 KB (gzip); Detail 11 KB → 3,4 KB |
| Lever (`spotify`) | ja, schwach (Express) | nein | – | `If-None-Match` → 304, aber nur ohne `Cache-Control: no-cache` (siehe unten) | 1,02 MB → 122 KB (br) |
| Workable (`huggingface`) | nein | nein | – | nicht möglich | 6,3 KB → 1,1 KB (gzip) |
| SmartRecruiters (`Sixt`, `country=de`, 100) | ja, schwach (Express) | nein | – | `If-None-Match` → 304, wie Lever | 147 KB → 15 KB (gzip) |
| Personio (`westwing`) | ja, stark | nein | `public, s-maxage=3600` | `If-None-Match` → 304 | 1,2 MB, **keine** Kompression |
| Recruitee (`swisspeakpartnersgmbh`) | nein | nein | `max-age=0, private, must-revalidate` | nicht möglich | 359 KB → 48 KB (gzip) |
| Arbeitnow (Seite 1) | nein | ja (Stand des stündlichen Updates) | `private, max-age=432000` | `If-Modified-Since` → 304 | 2,49 MB → 544 KB (br) je Seite |
| Bundesagentur (`pc/v6/jobs`, 100) | nein | nein | `no-cache, no-store, must-revalidate` | nicht möglich | 156 KB → 23 KB (gzip) |
| Jobicy (`geo=germany`, 100) | nein | ja (Stand des Feeds, zwischen Aufrufen stabil) | – | `If-Modified-Since` → 304 | 696 KB → 136 KB (gzip) |
| Himalayas (Suche) | nein | ja | `public, max-age=0, s-maxage=14400, stale-while-revalidate=86400` | `If-Modified-Since` → 304 | 162 KB → 52 KB (gzip) |

Befunde:
- **Kompression lohnt sich überall außer bei Personio**: Faktor 4 bis 13. `curl --compressed` ist deshalb Pflicht, Node (`fetch`) fragt gzip/br von selbst an.
- **Falle `fetch` + Express:** Setzt man `If-None-Match` selbst, hängt `fetch` laut Spec `Cache-Control: no-cache` an. Express-Server (Lever, SmartRecruiters) antworten dann immer mit 200. Abhilfe: `Cache-Control: max-age=0` mitsenden, dann kommt 304. curl ist nicht betroffen.
- **Im Browser** lösen eigene `If-*`-Header CORS-Preflights aus. Der Jobradar setzt sie dort nicht und nutzt `cache: 'no-cache'`, der Browser revalidiert dann mit seinem eigenen HTTP-Cache.
- **Übertragene Bytes:** curl liefert sie per `%{size_download}`. `fetch` kennt sie nur bei `content-length`, was bei komprimierten Antworten meist fehlt.
- **Messung mit allen Default-Quellen über curl** (ohne BA, ohne Himalayas, 138 Requests): erster Lauf ca. 19,6 MB. Revalidieren aller Einträge („Alles neu laden“) ca. 0,24 MB, fast alles 304, neu geladen nur Workable, Recruitee und eine geänderte Jobicy-Seite. Innerhalb der TTL („Aktualisieren“) gibt es 0 Requests.

## Zusammenfassende Empfehlungen für den Umbau

1. **`s` pro Stelle** setzen: `ashby`, `greenhouse`, `lever`, `workable`, `smartrecruiters`, `personio`, `recruitee`, `arbeitnow`, `ba`, `jobicy`, `himalayas`.
2. **Firmen-Boards zuerst** (Greenhouse, Lever, Ashby, Recruitee, Personio): Alle CORS-offen und mit Volltext in der Liste (Ausnahmen: Workable, SmartRecruiters). Für Matching ist Greenhouse mit `content=true` am dicksten (bis 10 MB pro Board), deshalb in der Desktop-App per `curl` laden und vor dem Speichern auf Plain Text kürzen.
3. **Aggregatoren für DACH und Remote:** Arbeitnow (DE-Fokus, Volltext, Remote-Flag), Jobicy (`geo=germany|austria|switzerland|europe`, remote, Volltext, Gehalt), Himalayas (Remote weltweit, Volltext, Gehalt, Rate-Limit beachten, Key empfohlen), Bundesagentur (größte DACH-Menge, aber Detail-Call für Volltext, kein Remote-Filter).
4. **Ohne CORS:** Bundesagentur und Himalayas nur über `curl` (Desktop-App) oder Snapshot, nicht direkt im Browser/Artifact.
5. **Keine Schlüssel im Repo:** Der Key der Bundesagentur steht in der bundesAPI-Doku. Ein Himalayas-Key gehört, falls beschafft, in eine Umgebungsvariable.

## Offene Punkte

- Lever-EU: kein echtes Firmenboard gefunden (nur `leverdemo`).
- Workable-Detail-Call (`/api/v2/accounts/{slug}/jobs/{shortcode}`) und Jobicy-Cursor nicht getestet.
- BA: Zwischenwerte zwischen `size=500` und `600` nicht getestet.
- Himalayas-Suche nach `country` konnte wegen 429 nicht live bestätigt werden (Parameter laut Doku).
- Mistral und Personio (eigene Firma) auf den freigegebenen Systemen nicht auffindbar: siehe companies.json (`verified: false`).
- ToS der meisten Firmenboards (Greenhouse, Lever, SmartRecruiters, Personio, Recruitee) nicht im Detail gelesen.
