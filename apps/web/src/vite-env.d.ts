/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** The base URL of the job-radar proxy (`apps/proxy`); the Bundesagentur runs in the browser through it. Unset: off. */
  readonly VITE_JOB_RADAR_PROXY_URL?: string;
}
