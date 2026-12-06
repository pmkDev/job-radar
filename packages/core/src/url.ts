/** The first path segment of a URL, decoded; undefined when it is missing or has malformed percent-encoding. */
export function firstPathSegment(url: URL): string | undefined {
  try {
    return url.pathname.split("/").filter(Boolean).map(decodeURIComponent)[0];
  } catch {
    return undefined;
  }
}
