import { JobRadarError } from "./errors.js";
import type { JobSummary } from "./posting.js";
import { foldText, mentionsAny } from "./text.js";

/**
 * A region as data. A job is in the region when one of its locations names one of `places`
 * (whole words, ignoring case and accents). Remote jobs can be admitted on wider terms.
 */
export interface RegionDefinition {
  /** Lower case letters, digits and hyphens. */
  id: string;
  /** English name; apps translate the generic ids. */
  label: string;
  /** Countries, regions and cities, and the words a source uses for an area ("EMEA"). */
  places: readonly string[];
  /** A remote job is also in the region when a location names one of these. */
  remotePlaces?: readonly string[];
  /** A remote job without any location is in the region. */
  remoteWithoutPlace?: boolean;
}

const GERMANY = [
  "germany", "deutschland", "berlin", "munich", "muenchen", "munchen", "hamburg", "frankfurt", "cologne", "koeln", "koln",
  "stuttgart", "dusseldorf", "duesseldorf", "leipzig", "dresden", "nuremberg", "nuernberg", "nurnberg", "hanover", "hannover",
  "bremen", "dortmund", "essen", "bonn", "mannheim", "karlsruhe", "heidelberg", "freiburg", "augsburg", "muenster", "munster",
  "aachen", "potsdam", "mainz", "wiesbaden", "darmstadt", "regensburg", "ulm", "kiel", "luebeck", "lubeck", "rostock", "erlangen",
  "ingolstadt", "wolfsburg", "braunschweig", "jena", "bochum", "duisburg", "bielefeld", "walldorf", "baden-wuerttemberg",
  "baden-wurttemberg", "bavaria", "bayern", "nordrhein-westfalen", "north rhine-westphalia", "nrw", "hessen", "hesse",
  "niedersachsen", "lower saxony", "sachsen", "saxony", "thueringen", "thuringia", "brandenburg", "schleswig-holstein",
  "rheinland-pfalz", "saarland", "mecklenburg-vorpommern",
];

const AUSTRIA = ["austria", "oesterreich", "osterreich", "vienna", "wien", "graz", "linz", "salzburg", "innsbruck", "klagenfurt"];

const SWITZERLAND = [
  "switzerland", "schweiz", "suisse", "svizzera", "zurich", "zuerich", "geneva", "genf", "geneve", "basel", "bern", "berne",
  "lausanne", "lucerne", "luzern", "zug", "st. gallen", "st gallen", "winterthur", "lugano", "liechtenstein",
];

const DACH = [...GERMANY, ...AUSTRIA, ...SWITZERLAND, "dach"];

/** Words a source uses for Europe or an area of it. */
const EUROPE_AREAS = ["europe", "european union", "eu", "emea", "cet"];

const EUROPE = [
  ...DACH,
  ...EUROPE_AREAS,
  "united kingdom", "uk", "england", "scotland", "cardiff", "london", "manchester", "ireland", "dublin", "france", "paris",
  "lyon", "spain", "madrid", "barcelona", "portugal", "lisbon", "lisboa", "porto", "netherlands", "nederland", "amsterdam",
  "rotterdam", "belgium", "brussels", "bruxelles", "italy", "italia", "milan", "milano", "rome", "roma", "poland", "warsaw",
  "krakow", "sweden", "stockholm", "denmark", "copenhagen", "norway", "oslo", "finland", "helsinki", "czech republic",
  "czechia", "prague", "estonia", "tallinn", "latvia", "riga", "lithuania", "vilnius", "romania", "bucharest", "bulgaria",
  "sofia", "greece", "athens", "hungary", "budapest", "croatia", "zagreb", "serbia", "belgrade", "slovakia", "slovenia",
  "bosnia", "albania", "kosovo", "montenegro", "moldova", "luxembourg", "iceland", "malta", "cyprus", "ukraine",
];

const UNITED_STATES = [
  "united states", "usa", "u.s.", "u.s.a.", "us", "new york", "san francisco", "seattle", "austin", "boston", "chicago",
  "los angeles", "denver", "washington, dc", "atlanta", "miami", "san diego", "san jose", "portland, or", "dallas", "houston",
  "philadelphia", "pittsburgh", "minneapolis", "raleigh", "salt lake city", "phoenix", "palo alto", "mountain view",
  "sunnyvale", "california", "texas", "florida", "massachusetts", "illinois", "colorado", "virginia", "oregon", "utah",
  "arizona", "north carolina", "new jersey", "michigan", "ohio", "pennsylvania", "minnesota", "maryland",
];

const WORLDWIDE = ["worldwide", "world wide", "global", "globally", "anywhere", "weltweit", "international"];

/** The regions the repository ships. They describe places, not anyone's search. */
export const REGIONS: readonly RegionDefinition[] = [
  { id: "dach", label: "DACH (Germany, Austria, Switzerland)", places: DACH },
  {
    id: "dach-or-remote",
    label: "DACH or remote (Europe or worldwide)",
    places: DACH,
    remotePlaces: [...EUROPE_AREAS, ...WORLDWIDE],
    remoteWithoutPlace: true,
  },
  { id: "europe", label: "Europe", places: EUROPE },
  { id: "germany", label: "Germany", places: GERMANY },
  { id: "us", label: "United States", places: UNITED_STATES },
  { id: "remote-worldwide", label: "Remote worldwide", places: WORLDWIDE, remoteWithoutPlace: true },
];

/** The generic region with this id. */
export function findRegion(id: string): RegionDefinition | undefined {
  return REGIONS.find((region) => region.id === id);
}

/**
 * The id of `region` when it is one of the generic regions, the object of `REGIONS` itself. A
 * user's region, also one that replaces a generic one under the same id, has none. Plugins translate
 * only the generic regions into their own request parameters.
 */
export function genericRegionId(region: RegionDefinition | undefined): string | undefined {
  return region && REGIONS.includes(region) ? region.id : undefined;
}

/** A location that only says the job is remote, such as "Remote" or "Home Office". */
const REMOTE_MARKER = /^(?:(?:fully |100 ?% )?(?:remote(?:[- ]first| work)?|home[- ]?office|work from home|wfh|telecommut\w*)(?: ?[/&,] ?|$))+$/;

function namedPlaces(job: Pick<JobSummary, "locations">): string[] {
  return job.locations.filter((location) => !REMOTE_MARKER.test(foldText(location).trim()));
}

/** Whether the job names a place at all; no location, or only "Remote", names none. */
export function namesPlace(job: Pick<JobSummary, "locations">): boolean {
  return namedPlaces(job).length > 0;
}

/**
 * Whether the job's locations place it in the region. The title is not looked at, and a location
 * that only says "Remote" counts as no place.
 */
export function inRegion(job: Pick<JobSummary, "locations" | "remote">, region: RegionDefinition): boolean {
  const named = namedPlaces(job);
  const places = named.join(" | ");
  if (mentionsAny(places, region.places)) return true;
  if (!job.remote) return false;
  if (named.length === 0) return region.remoteWithoutPlace === true;
  return region.remotePlaces !== undefined && mentionsAny(places, region.remotePlaces);
}

const REGION_FIELDS = new Set(["id", "label", "places", "remotePlaces", "remoteWithoutPlace"]);
const ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

function invalid(detail: string): JobRadarError {
  return new JobRadarError("INVALID_CONFIG", `Invalid region definitions: ${detail}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function wordList(value: unknown, where: string): string[] {
  if (!Array.isArray(value) || value.some((word) => typeof word !== "string" || word.trim() === "")) {
    throw invalid(`${where} must be a list of non-empty strings`);
  }
  return value.map((word: string) => word.trim());
}

/** Region definitions from untrusted JSON, for example the user's local configuration. */
export function parseRegionDefinitions(input: unknown): RegionDefinition[] {
  if (!Array.isArray(input)) throw invalid("expected a list");
  const seen = new Set<string>();
  return input.map((entry, index) => {
    const where = `entry ${index + 1}`;
    if (!isRecord(entry)) throw invalid(`${where} is not an object`);
    for (const field of Object.keys(entry)) if (!REGION_FIELDS.has(field)) throw invalid(`${where} has the unknown field "${field}"`);
    const { id, label, remotePlaces, remoteWithoutPlace } = entry;
    if (typeof id !== "string" || !ID_PATTERN.test(id)) throw invalid(`${where} needs an id of lower case letters, digits and hyphens`);
    if (seen.has(id)) throw invalid(`the id "${id}" is used twice`);
    seen.add(id);
    if (typeof label !== "string" || label.trim() === "") throw invalid(`${where} needs a label`);
    if (remoteWithoutPlace !== undefined && typeof remoteWithoutPlace !== "boolean") throw invalid(`${where}: remoteWithoutPlace must be true or false`);
    return {
      id,
      label: label.trim(),
      places: wordList(entry["places"], `${where}: places`),
      ...(remotePlaces === undefined ? {} : { remotePlaces: wordList(remotePlaces, `${where}: remotePlaces`) }),
      ...(remoteWithoutPlace === undefined ? {} : { remoteWithoutPlace }),
    };
  });
}
