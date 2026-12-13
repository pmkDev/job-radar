import { BROWSER_MODEL, isCommitRevision, JobRadarError } from "@job-radar/core";

/** The subset of `fetch` the lookup needs, so that tests need no network. */
export type FetchJson = (address: string) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/**
 * The commit a model repository is at right now, asked from the model host. Used only when the comparison is started
 * by hand, for a candidate whose revision is not pinned; the commit goes into the run record, so the run can be repeated
 * at the same weights. Fails with `NETWORK` when the host is not reachable and `UNEXPECTED_RESPONSE` when it names no commit.
 */
export async function latestCommit(id: string, fetchJson: FetchJson = fetch): Promise<string> {
  let response: Awaited<ReturnType<FetchJson>>;
  try {
    response = await fetchJson(`${BROWSER_MODEL.host}/api/models/${id}`);
  } catch (error) {
    throw new JobRadarError("NETWORK", `Cannot reach ${BROWSER_MODEL.host} to find the commit of ${id}; give it with --revision ${id}=<commit>`, { cause: error });
  }
  if (!response.ok) throw new JobRadarError("NETWORK", `${BROWSER_MODEL.host} answered HTTP ${response.status} for the commit of ${id}; give it with --revision ${id}=<commit>`);
  const body: unknown = await response.json();
  const sha = typeof body === "object" && body !== null && "sha" in body ? body.sha : undefined;
  if (typeof sha !== "string" || !isCommitRevision(sha)) throw new JobRadarError("UNEXPECTED_RESPONSE", `${BROWSER_MODEL.host} named no full commit hash for ${id}`);
  return sha;
}
