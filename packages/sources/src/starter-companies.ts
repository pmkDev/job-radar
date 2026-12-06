import type { CompanyEntry } from "./companies.js";

/**
 * The neutral starter list: companies a new user's first snapshot runs against. Contributions come
 * by pull request; `parseCompanyList` checks them. The rule for choosing entries is in
 * `docs/starter-companies.md`; names here are company boards, never taken from anyone's own list.
 */
export const starterCompanies: readonly CompanyEntry[] = [
  { system: "ashby", slug: "Ashby", name: "Ashby" },
  { system: "ashby", slug: "ramp", name: "Ramp" },
  { system: "ashby", slug: "notion", name: "Notion" },
  { system: "lever", slug: "pigment", name: "Pigment" },
  { system: "lever", slug: "spotify", name: "Spotify" },
  { system: "greenhouse", slug: "greenhouse", name: "Greenhouse" },
  { system: "greenhouse", slug: "airbnb", name: "Airbnb" },
  { system: "greenhouse", slug: "robinhood", name: "Robinhood" },
  { system: "smartrecruiters", slug: "Continental", name: "Continental" },
  { system: "smartrecruiters", slug: "CERN", name: "CERN" },
  { system: "personio", slug: "personio", name: "Personio" },
  { system: "personio", slug: "vivid", name: "Vivid" },
  { system: "recruitee", slug: "bunq", name: "bunq" },
];
