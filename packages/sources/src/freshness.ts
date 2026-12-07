const HOUR_MS = 3_600_000;

/**
 * Freshness windows in milliseconds of sources that ask for fewer requests than the default of their kind (2 hours
 * for an aggregator), by source id: Remotive asks for no more than four requests a day. The apps pass them to the
 * runner's cache, where a user's own window replaces them.
 */
export const sourceFreshnessMs: Readonly<Record<string, number>> = { remotive: 6 * HOUR_MS };
