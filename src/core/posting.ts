/** One job advertisement in the platform-independent format every plugin returns. */
export interface JobPosting {
  title: string;
  /** The company as the platform identifies it (for Ashby: the slug from the URL, unchanged). */
  company: string;
  location: string;
  descriptionText: string;
  /** Present only when the platform publishes a salary band. */
  compensation?: { summary: string };
  postingUrl: string;
  applyUrl: string;
  source: string;
}
