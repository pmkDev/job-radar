import type { ApplicationEventKind, KnownCompensation, OpenPositionTrend, RegionDefinition, RolePreset } from "@job-radar/core";
import { formatsFor } from "./formats.js";
import { enSetup } from "./en-setup.js";

const formats = formatsFor("en");
const { counted } = formats;

/** `count` with the English noun forms. */
const jobs = (count: number) => counted(count, { one: "job", other: "jobs" });

const markActions = {
  interesting: "Mark interesting",
  applied: "Mark applied",
  hidden: "Mark hidden",
};

/**
 * The English UI texts, the source of truth for every language: another language is a dictionary of
 * type `Messages`, so the type checker reports every text it misses.
 */
export const en = {
  /** The BCP 47 tag of the language, for `Intl` and the `lang` attribute. */
  locale: "en",
  /** The link under every notice that says what a press sends to an AI provider; it opens "Data and privacy". */
  privacyLink: "Data and privacy",
  appTitle: "job-radar",
  refresh: "Refresh",
  loading: "Loading jobs …",
  loadFailed: (message: string) => `Could not load jobs: ${message}`,
  jobCount: jobs,
  /** "3 of 10 jobs" while filters hide some. */
  jobCountOf: (shown: number, total: number) => `${formats.number(shown)} of ${jobs(total)}`,
  noJobs: "No jobs yet.",
  noJobsMatch: "No job matches these filters.",
  /** The generic regions and role presets are translated here; a user's own keep their label. */
  regionLabel: (region: RegionDefinition) => region.label,
  roleLabel: (preset: RolePreset) => preset.label,
  filters: {
    label: "Filters",
    region: "Region",
    anyRegion: "Anywhere",
    roles: "Role",
    text: "Title or team contains",
    workModel: "Work model",
    anyWorkModel: "Any",
    department: "Department",
    anyDepartment: "All departments",
    employmentType: "Employment type",
    anyEmploymentType: "All types",
    age: "Posted",
    anyAge: "Any time",
    ageHint: "Jobs without a posting date stay in the list with every setting.",
    lastDays: (days: number) => `Last ${formats.number(days)} days`,
    salaryGiven: "Only with salary",
    source: "Source",
    anySource: "All sources",
    /** Shown in the source dropdown while the sidebar selection holds several sources; choosing a single source replaces it. */
    severalSources: (count: number) => `${formats.number(count)} sources selected`,
    company: "Company",
    companyPlaceholder: "Search companies",
    /** The accessible name of the list of companies the loaded jobs offer while the user types. */
    companySuggestions: "Companies",
    /** The accessible name of one suggestion: the company and how many loaded jobs it has. */
    companySuggestion: (name: string, jobCount: string) => `${name}, ${jobCount}`,
    /** Said when no loaded job has a company that matches what was typed. */
    noCompany: (query: string) => `No loaded jobs from "${query}".`,
    /** The entry that starts a board search although the loaded jobs have suggestions. */
    searchBoards: "Search the job boards",
    /** Said while the job boards are searched for a company the loaded jobs do not know. */
    searchingBoards: (query: string) => `No loaded jobs from "${query}". Searching the job boards …`,
    /** Said when no job board has the company; the user can try the name the company's careers page uses. */
    boardsNone: (query: string) => `No job board lists open jobs for "${query}". Try the name from the company's careers URL.`,
    boardsFailed: (message: string) => `The search of the job boards failed: ${message}`,
    /** The confirmation after a company was found: its board, the board system and the board's open jobs. */
    boardFound: (name: string, system: string, openJobs: string) => `${name} on ${system} has ${openJobs}.`,
    boardAdded: "Added to your company list.",
    boardListed: "Already on your company list.",
    boardLoading: "Loading its jobs …",
    boardJobsInList: (count: number) => `In the list: ${jobs(count)}.`,
    boardOutsideRegion: "All of its jobs lie outside the chosen region.",
    boardNoneInList: "None of its jobs is in the list.",
    boardUndo: "Undo",
    alsoFound: "Also found:",
    reset: "Reset filters",
    active: "Active filters",
    /** The accessible name of the button that removes one active filter; `label` is the chip's text. */
    clear: (label: string) => `Remove filter: ${label}`,
  },
  marks: {
    /** The label of the group of list buttons. */
    views: "Postings",
    viewNames: {
      open: "Open",
      interesting: "Interesting",
      applied: "Applied",
      hidden: "Hidden",
      all: "All",
    },
    actions: markActions,
    /** The accessible name of a mark button: it names the posting, because every row has the same three buttons. */
    actionOn: (kind: "interesting" | "applied" | "hidden", posting: { title: string; company: string }) =>
      `${markActions[kind]}: ${posting.title} at ${posting.company}`,
    appliedOn: "Applied on",
    gone: "No longer advertised",
    emptyList: "Nothing in this list yet.",
    loadFailed: (message: string) => `Your marks could not be read and stay untouched: ${message}`,
    saveFailed: (message: string) => `Your marks could not be saved: ${message}`,
  },
  ratings: {
    /** The accessible name of the buttons of one posting and one variant. */
    group: (variant: string, posting: { title: string; company: string }) => `Rating for ${variant}: ${posting.title} at ${posting.company}`,
    rate: (rating: number, variant: string, posting: { title: string; company: string }) => `Rate ${rating} for ${variant}: ${posting.title} at ${posting.company}`,
    remove: (variant: string, posting: { title: string; company: string }) => `Remove the rating for ${variant}: ${posting.title} at ${posting.company}`,
    removeTitle: "Remove the rating",
    /** The tooltips of the four ratings. */
    scale: { 0: "Does not fit", 1: "Fits a little", 2: "Fits well", 3: "Fits very well" },
    heading: "Rating per role",
    /** Said in the detail view when the profile has no role variant to rate for. */
    noVariants: "Add a role variant in the settings to rate postings.",
    /** The tooltip of the rating buttons where a first rating cannot be saved. */
    noTextTitle: "Not available here: a rating keeps the full text, which this view cannot load",
    /** Said when a first rating needs the full text and the view has no way to load it. */
    noText: "The rating was not saved: the full text of this posting cannot be loaded in this view, and a rating keeps it.",
    textFailed: (message: string) => `The rating was not saved: the full text could not be loaded: ${message}`,
    saveFailed: (message: string) => `The rating could not be saved: ${message}`,
    loadFailed: (message: string) => `Your ratings could not be read and stay untouched: ${message}`,
    /** Said when some stored labels cannot be read; the readable ones still work. */
    someUnreadable: (count: number, message: string) => `Some of your ratings could not be read and stay untouched (${count}): ${message}`,
  },
  tailorCv: {
    heading: "Tailor CV",
    button: "Tailor CV",
    buttonAgain: "Tailor again",
    running: "Writing the CV …",
    needsText: "The full text of the posting has to be loaded first.",
    noText: "This view has no full text of the posting, so a CV cannot be tailored here.",
    noProfile: "Save a profile in the settings first: the CV is written from its facts.",
    noVariant: "Choose a role variant in the sidebar first: the CV is written from its facts.",
    off: 'The CV generation task is switched off. Switch it on under "AI tasks" in the settings.',
    notSetUp: (provider: string) => `${provider} is not set up in this visit. Add its key under "AI providers" in the settings; a reload forgets it unless "Remember the key in this browser" is on.`,
    noKey: (provider: string) => `${provider} has no key in this visit. Enter it again under "AI providers" in the settings.`,
    missingCapability: (provider: string) => `${provider} cannot do structured output, which the CV needs. Choose another provider under "AI tasks".`,
    /** Said before the first result: what is sent where. */
    sends: (provider: string, model: string, variant: string) => `Pressing the button sends this posting's text and the facts of the role variant "${variant}" to ${provider} (${model}). Your name and contact details are not sent.`,
    keeps: "The CV is saved as a version in this browser and shown again without a new request. Every line shows the profile facts it rests on and whether the check found them to support it. The check runs on this device; where the embedding task is on, lines the skill list cannot decide are also compared with their facts by embedding, which sends those texts to its provider.",
    saved: (savedAt: string) => `Saved version from ${savedAt}: shown from storage, no request was made.`,
    savedNew: "Saved as a new version in this browser.",
    notSaved: (message: string) => `The CV could not be saved, so it is shown only now: ${message}`,
    readFailed: (message: string) => `The saved CV versions could not be read and stay untouched: ${message}`,
    textLong: (limit: number) => `This posting is long: only its first ${formats.number(limit)} characters are sent, and the CV is based on them.`,
    cost: {
      title: "Tailor the CV with the AI model?",
      reasons: {
        "above-limit": "The estimated cost is above the limit of this task.",
        "price-unknown": "The price of this model is not known, so the cost cannot be estimated.",
      },
      beforeWithin: (cost: string, limit: string) => `Estimated cost: up to ${cost}, within the limit of this task (${limit}).`,
      beforeAbove: (cost: string, limit: string) => `Estimated cost: up to ${cost}, above the limit of this task (${limit}): you are asked to confirm before anything is sent.`,
      beforeUnknown: (model: string) => `Estimated cost: unknown, as the price of ${model} is not known: you are asked to confirm before anything is sent.`,
      /** Said next to the estimate when the judge stage can be asked about borderline lines (judge task on and calibrated). */
      judgeWithin: (model: string, cost: string, limit: string) => `Borderline lines may also go to the judge model (${model}) in one more call: up to ${cost}, within the limit of the judge task (${limit}).`,
      judgeAbove: (model: string, cost: string, limit: string) => `Borderline lines may also go to the judge model (${model}) in one more call: up to ${cost}, above the limit of the judge task (${limit}), so that call is skipped and they stay marked "not fully checked".`,
      judgeUnknown: (model: string) => `Borderline lines may also go to the judge model (${model}) in one more call: its price is not known, so that call is skipped and they stay marked "not fully checked".`,
      local: (provider: string, model: string) => `${model} runs locally with ${provider}: it costs nothing here, and the quality of the CV depends on that model, so check every line.`,
      estimate: (cost: string) => `Estimated cost: up to ${cost}`,
      estimateUnknown: "Estimated cost: unknown",
      limit: (limit: string) => `Limit of this task: ${limit}`,
      confirm: "Tailor anyway",
      decline: "Cancel",
    },
    failed: (message: string) => `The CV could not be written: ${message}`,
    result: (variant: string) => `CV for ${variant}`,
    /** The section headings of the CV itself come from the CV (its language), not from here. */
    facts: "Based on",
    factMissing: (id: string) => `${id} (not in your profile)`,
    status: {
      supported: "Supported",
      similar: "Similar",
      unsupported: "Unsupported",
      unchecked: "Not confirmed",
    },
    statusReasons: {
      supported: "The line names nothing beyond what its facts say, by its own words or by a synonym from a list of skills.",
      similar: "The line is close in meaning to its facts.",
      unsupported: "The line is not backed by its facts. Do not use it as it is.",
      unchecked: "Nothing found to be wrong, but nothing confirmed either: the list of skills and synonyms could not tell whether the facts support the line.",
    },
    unsupportedReasons: {
      "quote-not-in-posting": "The line cannot be traced to the posting.",
      "fact-not-in-profile": "A fact it names is not in your profile.",
      "quote-not-similar": "The line has little in common with its facts.",
      "quote-not-supporting": "The line names a skill that its facts do not name.",
    },
    unsupportedTerms: (terms: string) => `Not in its facts: ${terms}`,
    attention: (count: number) => (count === 1 ? "1 line is marked unsupported and needs your attention before you use this CV." : `${count} lines are marked unsupported and need your attention before you use this CV.`),
    allChecked: "No line is marked unsupported.",
    uncheckedNote: "Lines marked \"Not confirmed\" were not found to be wrong, but the check could not confirm them: read them against your facts.",
    emptyCv: "The CV has no lines.",
    edit: {
      button: "Edit CV",
      heading: "Edit the CV",
      intro: "Change, remove, move or add lines. Every change is checked again on this device, with no request to the AI model. Where the embedding task is on and its model is available, only lines the skill list cannot decide are also compared with their facts by embedding, which sends those texts to the embedding task's provider (nothing leaves the page with the browser model). Saving makes a new version; the earlier ones stay.",
      lineText: "Text of the line",
      up: "Up",
      down: "Down",
      sectionUp: (heading: string) => `Move ${heading} up`,
      sectionDown: (heading: string) => `Move ${heading} down`,
      remove: "Remove",
      confirm: "Confirm anyway",
      unconfirm: "Take confirmation back",
      confirmedFlag: "Confirmed by you",
      addHeading: "Add a line",
      addSection: "Section",
      addFact: "Profile fact",
      addFactNone: "Choose a fact",
      addText: "Text",
      add: "Add line",
      blank: "A line has no text: remove it or write it before saving.",
      save: "Save as new version",
      cancel: "Cancel",
      saveFailed: (message: string) => `The CV could not be saved: ${message}`,
      confirmedNote: (count: number) => (count === 1 ? "1 unsupported line was confirmed by you." : `${count} unsupported lines were confirmed by you.`),
      versions: "Versions of this CV",
      version: (savedAt: string) => `Version from ${savedAt}`,
      showVersion: "Show",
      shown: "shown",
      notSavedEdit: "The edited CV is shown now but could not be saved.",
      exportDocx: "Export DOCX",
      exportPdf: "Export PDF",
      exportBlocked: (count: number) => (count === 1 ? "Export is blocked until this unsupported line is edited, removed or confirmed:" : `Export is blocked until these ${count} unsupported lines are edited, removed or confirmed:`),
      exportUnsaved: "There are changes that are not saved. Export is off until you save them as a new version, so that a file always matches a saved version.",
      exportNotStored: "This CV is not saved, so it cannot be exported: a file always matches a saved version.",
      exportSaved: "Saved. The files hold this saved version.",
      close: "Close",
      exportHint: "The files hold the saved version of the CV shown here, with the name and contact from your profile. To use the DOCX in Google Docs, upload it to Google Drive and open it there.",
      exportFailed: (message: string) => `The CV could not be exported: ${message}`,
      linkFailed: (message: string) => `The file was downloaded, but the application could not be linked to this CV version: ${message}`,
      ats: {
        heading: "ATS check",
        intro: "Makes the PDF on this device, reads its text back and checks the layout rules and how many of the posting's must-have terms the CV names. Nothing is sent anywhere.",
        run: "Run ATS check",
        running: "Checking …",
        failed: (message: string) => `The ATS check could not run: ${message}`,
        stale: "The CV changed since this check; run it again.",
        rules: {
          "single-column": "One column",
          "standard-headings": "Standard headings",
          "extractable-text": "Text can be extracted",
          "reading-order": "Reading order",
        },
        passed: "Passed",
        failedRule: "Failed",
        overall: (passed: boolean): string => (passed ? "All layout rules passed." : "Some layout rules failed."),
        coverage: (percent: number, found: number, total: number) => `Must-have coverage: ${formats.percent(percent / 100)} (${found} of ${total} terms)`,
        missing: "Missing must-have terms",
        none: "None",
        unavailable: "Must-have coverage is not available: the posting has no explanation yet, and its must-have terms come from it.",
        explain: "Explain fit",
        explainHint: "Explain fit starts for this posting on this page (the same request as in the fit explanation, with its cost question where one applies). Run the ATS check again afterwards.",
        noTerms: "Must-have coverage is not available: the explanation of the posting lists no must-have terms.",
      },
    },
  },
  /** The shared container of the AI parts on the detail page. */
  aiPart: {
    badge: "AI",
    badgeTitle: "Generated by an AI model, not part of the posting",
    source: (provider: string, model: string) => `${provider} · ${model}`,
    collapse: "Collapse",
    expand: "Expand",
  },
  explanation: {
    heading: "Fit explanation",
    /** The button of one role variant; with several variants it names the variant. */
    button: "Explain fit",
    buttonFor: (variant: string) => `Explain fit: ${variant}`,
    /** The button of a variant whose verdict is out of date; with several variants it names the variant. */
    buttonAgain: "Explain again",
    buttonAgainFor: (variant: string) => `Explain again: ${variant}`,
    /** Said at the top of a verdict that was made for an earlier profile and is still shown. `skills` are the ones added since, none when the verdict was found stored for an earlier profile version. */
    stale: (skills: readonly string[]) =>
      skills.length === 0
        ? "This explanation was made for an earlier version of your profile and is out of date. Explain again to base it on your current profile."
        : `This explanation was made before you added ${skills.join(", ")} to your profile and is out of date. Explain again to take ${skills.length === 1 ? "it" : "them"} into account.`,
    running: "Explaining …",
    needsText: "The full text of the posting has to be loaded first.",
    noText: "This view has no full text of the posting, so it cannot be explained here.",
    noVariants: "Add a role variant in the settings to explain how a posting fits it.",
    noProfile: "Save a profile in the settings first: the explanation relies on its facts.",
    /** Why the explanation does not run; the first one is said when the user presses the button. */
    off: 'The explanation task is switched off. Switch it on under "AI tasks" in the settings.',
    notSetUp: (provider: string) => `${provider} is not set up in this visit. Add its key under "AI providers" in the settings; a reload forgets it unless "Remember the key in this browser" is on.`,
    noKey: (provider: string) => `${provider} has no key in this visit. Enter it again under "AI providers" in the settings.`,
    missingCapability: (provider: string) => `${provider} cannot do structured output, which the explanation needs. Choose another provider under "AI tasks".`,
    /** Said before the first result: what is sent where. */
    sends: (provider: string, model: string) => `Pressing the button sends this posting's text and the facts of the role variant to ${provider} (${model}).`,
    /** Said before the first result: the verdict stays in this browser and when it is used again. */
    keeps: "The verdict is stored in this browser and shown again without a new request until the posting's text, your profile, the role variant, the prompt or the model changes; then you can ask again.",
    /** Said under a verdict that came from the store. */
    stored: "Shown from the stored explanation: no request was made.",
    /** Said under a new verdict that could not be stored. */
    notStored: "The explanation could not be stored in this browser, so it will be requested again next time.",
    /** Said next to the button when the text is longer than what is sent. */
    textLong: (limit: number) => `This posting is long: only its first ${formats.number(limit)} characters are sent, and the explanation is based on them.`,
    /** Said under a verdict made from a cut text. */
    textCut: (limit: number) => `The posting text was cut after ${formats.number(limit)} characters: this verdict does not cover the end of the posting.`,
    /** Asked before the call when the estimate is above the limit of the task, or the model has no known price. */
    cost: {
      title: "Explain with the AI model?",
      reasons: {
        "above-limit": "The estimated cost is above the limit of this task.",
        "price-unknown": "The price of this model is not known, so the cost cannot be estimated.",
      },
      /** Said next to the button, before the press. */
      beforeWithin: (cost: string, limit: string) => `Estimated cost: up to ${cost}, within the limit of this task (${limit}).`,
      beforeAbove: (cost: string, limit: string) => `Estimated cost: up to ${cost}, above the limit of this task (${limit}): you are asked to confirm before anything is sent.`,
      beforeUnknown: (model: string) => `Estimated cost: unknown, as the price of ${model} is not known: you are asked to confirm before anything is sent.`,
      /** Said instead of an estimate when the model runs on the user's machine. */
      local: (provider: string, model: string) => `${model} runs locally with ${provider}: it costs nothing here, and the quality of the explanation depends on that model, so check its statements.`,
      estimate: (cost: string) => `Estimated cost: up to ${cost}`,
      estimateUnknown: "Estimated cost: unknown",
      limit: (limit: string) => `Limit of this task: ${limit}`,
      confirm: "Explain anyway",
      decline: "Cancel",
    },
    failed: (message: string) => `The explanation failed: ${message}`,
    result: (variant: string) => `Fit for ${variant}`,
    /** The explanation's own score, under its own name: later adjustments (the employer risk) are shown beside it and do not change it. */
    fitScore: "Fit score",
    score: (score: number) => `${score} of 100`,
    /** The rating of the explained posting for the explained variant: the same label as in the list and the detail view. */
    rating: {
      heading: "Your rating",
      hint: "Saved with your other ratings, so that it feeds the same dataset.",
    },
    mustHavesMet: "Must-haves that fit",
    mustHavesMissing: "Must-haves that are missing",
    niceToHavesMet: "Nice-to-haves that fit",
    niceToHavesMissing: "Nice-to-haves that are missing",
    none: "None",
    impression: "Impression",
    quote: "Posting",
    fact: "Profile",
    factUnknown: "Not in your profile",
    supported: "Supported",
    supportedReason: "The quote names the requirement, by its own words or by a synonym from a list of skills.",
    similar: "Similar",
    similarReason: "The quote is close in meaning to the requirement: the embedding model rates them as similar, though the quote does not name it in so many words.",
    unsupported: "Unsupported",
    unsupportedReasons: {
      "quote-not-in-posting": "The quote is not in the posting.",
      "fact-not-in-profile": "The fact is not in your profile.",
      "quote-not-similar": "The quote has little in common with the requirement: the embedding model rates them as not similar.",
      "quote-not-supporting": "The judge model, which is of another model family, found that the quote does not show that the requirement holds.",
    },
    /** Shown next to a borderline statement that no judge decided: it is "similar", but the judge stage did not run (off, not calibrated yet, over its cost limit) or failed. */
    notFullyChecked: "not fully checked",
    notFullyCheckedReason: "The embedding similarity of the quote and the requirement is between the two thresholds. The judge model, which would decide such statements, is off, not calibrated yet, over its cost limit or failed, so this statement is marked similar and not checked further.",
    /** Said under the verdict when some statement has no flag: the list could not decide it. */
    unchecked: "Statements without a flag were not found to be wrong, but they are not confirmed: neither the list of skills and synonyms nor, where the embedding task is on and its model is ready, the similarity of the quote to the requirement could tell whether the quote supports them.",
    /** Skills the posting asks for that the profile does not list: asked as questions, added to the profile on a click. */
    skills: {
      heading: "Skills you may have",
      intro: "The posting asks for these skills and your profile does not list them. Confirm only the ones you really have.",
      question: (skill: string) => `Do you have ${skill}?`,
      reasonLabel: "Why we ask",
      confirm: (skill: string) => `Yes, add ${skill} to my profile`,
      adding: "Adding …",
      hint: "Confirming adds the skill to your master profile only. Your role variants stay as they are. The version of your profile rises, so this explanation is out of date afterwards and can be requested again.",
      /** Said after a confirmation, where the verdict was: it was made for the earlier profile. */
      added: (skill: string, version: number) => `${skill} is now in your profile (profile version ${version}). This explanation was made for the earlier profile and is out of date: explain again to take the skill into account.`,
      alreadyListed: (skill: string) => `${skill} is already in your profile, so nothing was added.`,
      failed: (message: string) => `The skill could not be added: ${message}`,
    },
    /** The employer risk next to the fit: fit, penalty and total as three figures, the signals behind the penalty, and how it is calculated. */
    risk: {
      heading: "Employer risk",
      fit: "Fit score",
      penalty: "Risk penalty",
      total: "Total score",
      percent: (value: number) => `${value} %`,
      /** The demotion patterns next to the risk: their penalty is a figure of its own, apart from the fit and the risk penalty. */
      patternPenalty: "Pattern penalty",
      patterns: {
        heading: "Demotion patterns",
        notLoaded: "Text not loaded: your demotion patterns were not applied, so the total is unchanged.",
        noMatch: (active: number) => `None of your ${active} active patterns matches this posting.`,
        matched: (label: string, points: number) => `${label}: costs ${points} %`,
        matchedText: "Matched text",
        capped: (cap: number) => `The patterns add up to more than ${cap} %, so their penalty is capped at ${cap} %.`,
      },
      patternCalculation: (cap: number) =>
        `Demotion patterns you switched on are matched against the posting text without AI. Each pattern that matches costs its weight once; together they cost at most ${cap} %. The total is fit × (1 − risk penalty) × (1 − pattern penalty), rounded; a posting is demoted, never hidden, and without a loaded text or an active pattern nothing changes.`,
      signals: "Signals",
      /** "4 of 6 signals unknown": an unknown signal costs nothing, but it is not a safe one. */
      unknownCount: (unknown: number, all: number) => `${unknown} of ${all} signals unknown`,
      unknown: "Unknown",
      signalNames: { size: "Company size", funding: "Funding and finances", legal: "Legal disputes", layoffs: "Layoffs in the last 24 months", rating: "Employer ratings", growth: "Growth of open positions" },
      /** The size classes in the sentence about the weights used. */
      sizeClasses: { "under-50": "under 50 employees", "50-250": "50 to 250 employees", "250-1000": "250 to 1000 employees", "over-1000": "over 1000 employees" },
      sizeAssumed: (sizeClass: string) => `The company size is unknown, so the weights for ${sizeClass} are assumed.`,
      sizeKnown: (sizeClass: string) => `Weights for a company with ${sizeClass}.`,
      costs: (points: number) => `costs ${points === 1 ? "1 point" : `${points} points`}`,
      noPenalty: "no penalty",
      /** The kinds of legal dispute, as the party the company is in dispute with. */
      disputeKinds: { customers: "customers", employees: "employees", competitors: "competitors", authorities: "authorities" },
      /** One legal dispute in the list of signals: its kind, then its points and source. */
      dispute: (kind: string) => `Dispute with ${kind}`,
      disputeCalculation: (sizeClass: string) => `The legal disputes found cost these points at a company with ${sizeClass}, each with its kind and source:`,
      noDispute: "No dispute found",
      capped: (cap: number) => `The signals add up to more than ${cap} %, so the penalty is capped at ${cap} %.`,
      calculation: "How this is calculated",
      calculationText: (cap: number) =>
        `Total score = fit × (1 − risk penalty). The penalty is the sum of the points of every known signal that points to risk, from a table of weights that depends on the size of the company (under 50, 50 to 250, 250 to 1000, over 1000 employees; 50 to 250 while the size is unknown), and never more than ${cap} %, so risk only moves a posting down and never hides it. A signal that is unknown adds nothing, but it is counted: unknown does not mean safe. Legal disputes are weighed by kind (with customers, employees, competitors or authorities) and by size: the same dispute costs fewer points at a larger company. Nothing is guessed: the growth comes from the record of open positions that job-radar keeps, and size, funding, layoffs, employer ratings and legal disputes only from the employer research, each with a source (link, quoted text, date); a rating or dispute without one is unknown and costs nothing. Only pressing "Research employer" makes an AI call.`,
    },
  },
  companies: {
    open: "Companies",
    title: "Your companies",
    count: (count: number) => counted(count, { one: "company", other: "companies" }),
    empty: "No companies on your list yet.",
    remove: (name: string) => `Remove ${name}`,
    find: "Find a company",
    findHint: "A name, a slug or the address of a job board",
    findButton: "Find",
    searching: "Searching …",
    noBoards: (query: string) => `No board with open jobs found for "${query}".`,
    openJobs: (count: number) => counted(count, { one: "open job", other: "open jobs" }),
    add: (name: string) => `Add ${name}`,
    added: "On your list",
    someFailed: (count: number) => `${counted(count, { one: "board", other: "boards" })} could not be checked, so a board may be missing here.`,
    findFailed: (message: string) => `The search failed: ${message}`,
    notSaved: (message: string) => `The company list could not be saved: ${message}`,
    unreadable: (message: string) => `Your company list could not be read and stays untouched; the starter list is shown: ${message}`,
    export: "Export",
    import: "Import",
    importHint: "Adds the companies of a file in the format of the CLI's companies.json; exports never contain API keys.",
    imported: (added: number, skipped: number) =>
      `${counted(added, { one: "company", other: "companies" })} added, ${formats.number(skipped)} already on the list.`,
    importNotSaved: (added: number) => `${counted(added, { one: "company", other: "companies" })} added for this visit only: your stored company list could not be read and stays untouched.`,
    fileUnreadable: "The file could not be read.",
    importFailed: (message: string) => `The file could not be imported: ${message}`,
  },
  setup: enSetup,
  applications: {
    /** Said after marking a posting applied when its text could not be loaded: the application is made all the same. */
    textMissing: (title: string) => `Marked as applied. The text of "${title}" could not be loaded, so the application keeps the posting without its text.`,
    saveFailed: (message: string) => `Your application could not be saved: ${message}`,
    /** Said on start when applied marks from before the application log could not all be turned into applications; nothing was overwritten. */
    migrationFailed: (message: string) => `Some of your applied postings could not be migrated into the application log. Your marks and applications were left as they are. ${message}`,
    discardTitle: "Discard the application?",
    discardBody: (posting: { title: string; company: string }) =>
      `The application for ${posting.title} at ${posting.company} has more than the date: events after "applied" or notes. Removing the mark can discard it with them.`,
    discard: "Discard application",
    keep: "Keep application",
    cancel: "Cancel",
  },
  /** The application log: a page that lists the applications and opens each with its posting, timeline and notes. */
  applicationLog: {
    /** The sidebar entry and the title of the page. */
    title: "Applications",
    loading: "Loading applications …",
    loadFailed: (message: string) => `The applications could not be loaded: ${message}`,
    saveFailed: (message: string) => `The change could not be saved: ${message}`,
    empty: "No applications yet. Mark a posting as applied or add one you sent earlier to start your log.",
    listName: "Application list",
    columns: { company: "Company", title: "Title", status: "Status", lastEvent: "Last event", applied: "Applied" },
    /** The label of every event kind, also used as the status of an application. */
    kinds: {
      applied: "Applied",
      acknowledged: "Acknowledged",
      invitation: "Invitation",
      interview: "Interview",
      offer: "Offer",
      rejection: "Rejection",
      "no-answer": "No answer",
    } satisfies Record<ApplicationEventKind, string>,
    /** The status shown after an invitation when nothing happened for longer than the period (see the settings). */
    overdue: "Overdue",
    /** Why "no answer" or "overdue" is shown, under the status on the application page; `days` is the period in force. */
    silentHint: (days: number) => `Shown automatically because the last event is more than ${formats.number(days)} days old. Adding an event, or a longer period in the settings, shows the real status again.`,
    openApplication: (title: string, company: string) => `Open application: ${title} at ${company}`,
    back: "Back to the applications",
    detailPage: (title: string, company: string) => `Application: ${title} at ${company}`,
    posting: "Posting",
    postingFrozen: "This is the posting as it was when you applied. It stays readable if the company no longer advertises it.",
    textMissing: "The text of this posting could not be loaded when you applied, so only its facts were kept.",
    openPosting: "Open original posting",
    facts: "Details",
    variant: "Role variant",
    noVariant: "None",
    cvVersion: "CV version",
    cvVersionSaved: (day: string) => `saved ${day}`,
    appliedOn: "Applied on",
    timeline: "Timeline",
    timelineEmpty: "Nothing but the application yet.",
    addEvent: "Add event",
    eventKind: "Event",
    eventDay: "Day",
    add: "Add",
    edit: "Edit",
    editEvent: (kind: string, day: string) => `Edit ${kind} on ${day}`,
    removeEvent: (kind: string, day: string) => `Remove ${kind} on ${day}`,
    remove: "Remove",
    save: "Save",
    cancel: "Cancel",
    /** Shown beside the day field when the entered day is refused. */
    invalidDay: (message: string) => `This day is not valid: ${message}`,
    notes: "Notes and feedback",
    notesHint: "Stored on this device only.",
    saveNotes: "Save notes",
    notesSaved: "Notes saved.",
    /** The form for an application sent before using job-radar. */
    backfill: {
      open: "Add a past application",
      title: "Add an application you sent earlier",
      hint: "For an application you sent before using job-radar. It appears in the log like any other and is stored on this device only.",
      company: "Company",
      jobTitle: "Job title",
      url: "Posting link (optional)",
      appliedOn: "Applied on",
      text: "Posting text (optional)",
      textHint: "Paste the posting if you still have it. Without it the application says that its text is missing.",
      submit: "Add application",
      cancel: "Cancel",
      saving: "Saving …",
      problems: {
        company: { required: "Enter the company." },
        title: { required: "Enter the job title." },
        url: { "not-web-url": "Enter a link that starts with http:// or https://, or leave it empty." },
        appliedOn: { required: "Enter the day you applied as a real day.", "invalid-day": "This day does not exist. Enter a real day." },
      },
    },
    /** Shown for an application added with the form. */
    addedByHand: "You added this application yourself, so the posting comes from no source.",
    postingPasted: "This is the text you pasted when you added the application.",
    textNotGiven: "You added this application without the posting text, so only the facts you entered were kept.",
  },
  /** The statistics section of the application log: rates with the counts behind them, per variant, role preset and source. */
  applicationStatistics: {
    title: "Statistics",
    intro: (days: number) =>
      `Calculated on this device from your log, without AI. An application without an answer is pending until it is ${formats.number(days)} days old and left out of the rates; "no answer" counts as unanswered, and "overdue" (an invitation, then silence) as answered and invited. The answer rate counts applications with any event beyond "applied"; the invitation rate counts invitations, interviews and offers.`,
    thinNote: (size: number) => `"Thin" marks groups with fewer than ${formats.number(size)} rated applications: one more application would change their rates a lot.`,
    roleNote: "A title that names several role presets counts in each of them.",
    groupings: { variant: "By role variant", role: "By role preset", source: "By source" },
    columns: { group: "Group", applications: "Applications", answerRate: "Answer rate", invitationRate: "Invitation rate", timeToAnswer: "Median time to answer", pending: "Pending" },
    /** The group of applications without a variant, role preset or known source. */
    none: "None",
    thin: "thin",
    /** A rate with the counts behind it: "50 % (2 of 4)"; a dash where nothing is rated. */
    rate: (count: number, of: number) => (of === 0 ? "– (0 of 0)" : `${formats.percent(count / of)} (${formats.number(count)} of ${formats.number(of)})`),
    days: (days: number) => counted(days, { one: "day", other: "days" }),
    noTime: "–",
    count: formats.number,
  },
  /** The rejection summary on the application log page: an AI summary of recurring reasons, on click, after the estimate is shown. */
  rejectionSummary: {
    title: "Rejection patterns",
    intro: "Summarises with AI which reasons recur across your rejected applications. It reads the frozen posting texts and the excerpts you saved, never your notes. It runs only when you press the button; nothing is sent when this page loads. The result is not saved. Where the model proposes a pattern, it is shown as an inactive suggestion that you accept or ignore; nothing changes your patterns or scores on its own.",
    button: "Summarise rejection patterns",
    scope: (rejections: number) => `${counted(rejections, { one: "rejected application", other: "rejected applications" })} in the log.`,
    tooFew: (rejections: number, minimum: number) => `There ${rejections === 1 ? "is" : "are"} ${counted(rejections, { one: "rejected application", other: "rejected applications" })}; a summary needs at least ${formats.number(minimum)}. With fewer, a recurring reason would be a coincidence. Nothing was sent.`,
    off: 'The rejection summary task is switched off. Switch it on under "AI tasks" in the settings.',
    notSetUp: (provider: string) => `${provider} is not set up. Add it under "AI providers" in the settings.`,
    noKey: (provider: string) => `${provider} has no key in this visit. Enter it again under "AI providers" in the settings.`,
    missingCapability: (provider: string) => `${provider} cannot do structured output, which the rejection summary needs. Choose another provider under "AI tasks".`,
    confirm: {
      title: "Send and summarise?",
      sends: (provider: string, model: string, postings: number, excerpts: number) =>
        `Pressing "Send and summarise" sends the titles and texts of ${counted(postings, { one: "rejected posting", other: "rejected postings" })} and ${counted(excerpts, { one: "excerpt", other: "excerpts" })} you saved to ${provider} (${model}).`,
      sendsLocal: (provider: string, model: string, postings: number, excerpts: number) =>
        `Pressing "Send and summarise" sends the titles and texts of ${counted(postings, { one: "rejected posting", other: "rejected postings" })} and ${counted(excerpts, { one: "excerpt", other: "excerpts" })} you saved to ${provider} (${model}), which runs on this device: nothing leaves it.`,
      notSent: "Not sent: your notes, company names, links and dates.",
      cut: (used: number, cut: number) => `Only the newest ${formats.number(used)} rejected applications are covered; ${counted(cut, { one: "older one is", other: "older ones are" })} left out.`,
      local: "Estimated cost: none, the model runs on this device.",
      within: (cost: string, limit: string) => `Estimated cost: up to ${cost}, within the limit of this task (${limit}).`,
      above: (cost: string, limit: string) => `Estimated cost: up to ${cost}, above the limit of this task (${limit}). Pressing the button confirms that.`,
      unknown: (model: string) => `Estimated cost: unknown, as the price of ${model} is not known. Pressing the button confirms that.`,
      send: "Send and summarise",
      cancel: "Cancel",
    },
    running: "Summarising …",
    invalidAnswer: 'The model\'s answer could not be used, even after one more try. Nothing was changed. Try again, or choose another model under "AI tasks".',
    failed: (message: string) => `The summary failed: ${message}`,
    result: {
      title: "Result",
      basis: (used: number, model: string) => `Based on ${counted(used, { one: "rejected application", other: "rejected applications" })}, summarised by ${model}.`,
      cut: (cut: number) => `${counted(cut, { one: "older rejected application was", other: "older rejected applications were" })} not covered.`,
      none: "No reason recurs across these applications, or the model found none that two or more of them support.",
      relies: "Relies on",
      dropped: (count: number) => `${counted(count, { one: "reason was", other: "reasons were" })} left out because it did not rest on at least two applications of the log.`,
      caution: "A posting does not tell you why a company declined. Open the applications and check before you act on a reason. The result is not saved, and no pattern was added unless you accepted one.",
      open: (company: string, title: string) => `Open ${company}: ${title}`,
    },
    suggestion: {
      title: "Suggested pattern",
      inactive: "Inactive: this suggestion changes no score until you accept it.",
      evidence: (count: number) => `Evidence: the reason above, which rests on ${counted(count, { one: "application", other: "applications" })} of your log.`,
      patterns: "Patterns",
      weight: (weight: number) => `Accepting adds it to your demotion patterns, switched on, with a weight of ${formats.number(weight)} %. You can change or remove it under "Demotion patterns" in the settings.`,
      accept: "Accept and activate",
      ignore: "Ignore",
      accepted: (label: string) => `Added "${label}" to your demotion patterns, switched on.`,
      ignored: "Ignored. This suggestion will not be offered again.",
      unusable: "Unusable: this suggestion cannot be accepted.",
      unusableLine: (pattern: string, reason: string) => `${pattern}: ${reason}`,
      reasons: {
        empty: "is empty",
        "too-short": "is too short",
        "too-long": "is too long",
        invalid: "is not a valid regular expression",
        "too-broad": "is too broad: it would match almost any posting",
        "nested-quantifier": "could make matching very slow",
      },
      unreadable: (problem: string) => `Your demotion patterns cannot be read (${problem}), so nothing can be added. Nothing was changed.`,
      failed: (message: string) => `The suggestion could not be saved: ${message}`,
    },
  },
  rerankConfirmation: {
    title: "Rerank with the AI model?",
    /** Why the question comes: the reason of the cost guard, in the user's language. */
    reasons: {
      "above-limit": "The estimated cost is above the limit of this task.",
      "price-unknown": "The price of this model is not known, so the cost cannot be estimated.",
    },
    estimate: (cost: string) => `Estimated cost: up to ${cost}`,
    estimateUnknown: "Estimated cost: unknown",
    limit: (limit: string) => `Limit of this task: ${limit}`,
    scope: (postings: number, calls: number) => `${counted(postings, { one: "posting", other: "postings" })} to rerank in ${counted(calls, { one: "request", other: "requests" })}`,
    cached: (count: number) => `${counted(count, { one: "posting is", other: "postings are" })} not part of the estimate: their results from earlier runs are reused.`,
    confirm: "Rerank anyway",
    decline: "Use the fused ranking",
    declineHint: "Without reranking, the scores follow each posting's place in the fused ranking, not how well it fits.",
  },
  explanationBatch: {
    heading: "Explain the fit of several postings",
    intro: "Explains the fit of the postings in this list for your role variants in one go. Postings whose text is not loaded yet are loaded first, and explanations you already have are not asked for again.",
    selectionHint: (selected: number) => (selected === 0 ? "Nothing is ticked, so every posting in the list is explained. Tick postings to explain only those." : `${counted(selected, { one: "posting is", other: "postings are" })} ticked and explained; the others are left out.`),
    selectLabel: (title: string) => `Include ${title} in the batch`,
    variantsLegend: "Role variants",
    start: (postings: number) => `Explain the fit of ${counted(postings, { one: "posting", other: "postings" })}`,
    noVariantChosen: "Choose at least one role variant.",
    noPostings: "There are no postings in this list to explain.",
    preparing: "Loading texts and checking what is already explained...",
    estimate: (cost: string, limit: string) => `Estimated cost of the whole batch: up to ${cost} (limit of this task: ${limit}).`,
    estimateUnknown: (model: string) => `The price of ${model} is not known, so the cost cannot be estimated.`,
    local: "This runs on a local model and costs nothing.",
    progress: (done: number, total: number) => `${done} of ${total} explanations done`,
    stop: "Stop",
    stopping: "Stopping after the current explanation...",
    confirmation: {
      title: "Explain all these postings?",
      reasons: {
        "above-limit": "The estimated cost of the batch is above the limit of this task.",
        "price-unknown": "The price of this model is not known, so the cost cannot be estimated.",
      },
      estimate: (cost: string) => `Estimated cost: up to ${cost}`,
      estimateUnknown: "Estimated cost: unknown",
      limit: (limit: string) => `Limit of this task: ${limit}`,
      scope: (pairs: number, postings: number) => `${counted(pairs, { one: "explanation", other: "explanations" })} for ${counted(postings, { one: "posting", other: "postings" })}`,
      confirm: "Explain anyway",
      decline: "Cancel",
    },
    skipped: (count: number) => `${counted(count, { one: "explanation was", other: "explanations were" })} already stored and left out of the estimate.`,
    allStored: "Every chosen posting already has its explanation. Nothing was sent.",
    summary: (explained: number, failed: number) => `${counted(explained, { one: "explanation", other: "explanations" })} made${failed > 0 ? `, ${failed} failed` : ""}. Open a posting to read its verdict.`,
    allFailed: (failed: number) => `Nothing was explained: ${failed} failed.`,
    stopped: (explained: number, remaining: number, failed: number) => `Stopped: ${counted(explained, { one: "explanation", other: "explanations" })} made and kept, ${remaining} not started${failed > 0 ? `, ${failed} failed` : ""}.`,
    failedHeading: "Not explained",
    failedPosting: (title: string, reason: string) => `${title}: ${reason}`,
    failedPair: (title: string, variant: string, reason: string) => `${title} (${variant}): ${reason}`,
    fitInList: (variant: string, score: number) => `${variant}: ${score}`,
    fitInListLabel: (variant: string, score: number) => `Fit for ${variant}: ${score} of 100`,
  },
  embeddingConfirmation: {
    title: "Embed with the AI model?",
    reasons: {
      "above-limit": "The estimated cost is above the limit of the embedding task.",
      "price-unknown": "The price of the embedding model is not known, so the cost cannot be estimated.",
    },
    estimate: (cost: string) => `Estimated cost: up to ${cost}`,
    estimateUnknown: "Estimated cost: unknown",
    limit: (limit: string) => `Limit of this task: ${limit}`,
    scope: (texts: number, calls: number) => `${counted(texts, { one: "text", other: "texts" })} to embed in ${counted(calls, { one: "request", other: "requests" })}`,
    confirm: "Embed anyway",
    decline: "Rank without embeddings",
    declineHint: "Without embeddings, the order comes from the keyword search alone. Nothing is sent to the embedding model.",
  },
  /** The shortlist of one role variant: the whole matching pipeline, started by a button. */
  shortlist: {
    /** The sidebar entry and the heading of the view. */
    title: "Shortlist",
    heading: (variant: string) => `Shortlist: ${variant}`,
    intro: (size: number) =>
      `Runs the whole matching for this role variant on the postings loaded now: hard filters, full texts, keyword search, embeddings, fusion and reranking. It shows the top ${formats.number(size)} with a fit from 0 to 100 and a label, without an explanation. Where an employer research is kept for the company, the list is ordered by the total (the fit less the risk penalty, at most 30 %); a posting without one is marked "not researched" and counts by its fit. Switched-on demotion patterns (Settings > Demotion patterns) are matched against the loaded text of each listed posting and take off their weights (at most 30 % together, combined with the risk penalty by multiplication), shown beside the total; a posting whose text could not be loaded is marked "text not loaded" and is not demoted. The list never researches by itself. Nothing runs until you press the button, and a later run only computes new or changed postings.`,
    sizeLabel: "List length",
    sizeHint: (max: number) => `How many of the ranked postings are shown, from 1 to ${formats.number(max)}. A run keeps the best ${formats.number(max)}, so a change applies at once without a new run.`,
    sizeProblems: {
      empty: "Enter the number of postings to show.",
      "not-whole": "The length must be a whole number.",
      range: (max: number) => `The length must be between 1 and ${formats.number(max)}.`,
    },
    /** The count in the top bar: the rows shown, and of how many listed when the sidebar lists or the filters narrow the list. */
    count: (shown: number) => formats.counted(shown, { one: "posting", other: "postings" }),
    countOf: (shown: number, listed: number) => `${formats.number(shown)} of ${formats.counted(listed, { one: "posting", other: "postings" })}`,
    noRowsMatch: "No posting of this shortlist matches the chosen list and filters.",
    /** The dataset hints under the shortlist: where ratings are missing, and the coverage figure. */
    hints: {
      heading: "Rate more postings",
      coverage: (rated: number, of: number) => `Coverage: ${formats.number(rated)} of the top ${formats.number(of)} rated`,
      coverageHint: "The measurements of the evaluation are only as trustworthy as the share of the top postings that you rated. Rate the suggestions below to raise it.",
      listLabel: "Suggested postings to rate",
      none: "Nothing to suggest: every posting you marked and every posting of the top 20 is rated.",
      reasonsLabel: "Why",
      reasons: {
        marked: { interesting: "marked interesting, not rated", applied: "marked applied, not rated", hidden: "marked hidden, not rated" },
        top: (rank: number) => `unrated at place ${formats.number(rank)} of the shortlist`,
        disagreement: (lexicalRank: number, denseRank: number) => `keyword search ranks it ${formats.number(lexicalRank)}, embeddings rank it ${formats.number(denseRank)}`,
      },
    },
    chooseVariant: "Choose a role variant in the sidebar to see or compute its shortlist.",
    noPostings: "No postings are loaded, so there is nothing to rank.",
    compute: "Compute shortlist",
    computeAgain: "Compute again",
    cancel: "Cancel",
    leaveNote: "Leaving this view or choosing another role variant cancels the run.",
    /** Shown while a shortlist is read from this browser. */
    loading: "Reading the last shortlist …",
    readFailed: (reason: string) => `The last shortlist could not be read: ${reason}`,
    empty: "No shortlist for this role variant yet.",
    /** When the shown list was computed and from how many postings. */
    computed: (when: string, considered: number, passed: number) => `Computed ${when} from ${formats.counted(considered, { one: "posting", other: "postings" })}; ${formats.number(passed)} passed the hard filters.`,
    notStored: "This shortlist could not be kept in this browser, so it is gone when you leave the page.",
    stages: {
      "hard-filters": "Hard filters",
      "full-text": "Full texts",
      bm25: "Keyword search (BM25)",
      dense: "Embeddings",
      fused: "Fusion",
      reranked: "Reranking",
    },
    progressLabel: "Progress of the run",
    stageStatus: {
      waiting: "waiting",
      running: "running",
      skipped: "not used",
      done: (kept: number) => `done, ${formats.number(kept)} kept`,
    },
    cancelled: "The run was cancelled. The previous shortlist is unchanged.",
    failed: (stage: string, message: string) => `The stage "${stage}" failed: ${message} The previous shortlist is unchanged.`,
    failedNoStage: (message: string) => `The run failed: ${message} The previous shortlist is unchanged.`,
    /** The embedding task is off or runs on the page's model where the page has none: the dense stage is left out. */
    embeddingOff: "Embeddings are not used (switched off under Settings > AI tasks), so the ranking relies on keyword search alone.",
    /** The browser model is not downloaded yet: the run waits for the user to start the download. */
    needsModel: {
      title: "Download the embedding model first",
      text: "The embeddings run on a model in this browser, which is not downloaded yet. Start the download here; when the model is ready, press \"Compute shortlist\" again. Nothing is downloaded before you start it.",
    },
    /** The list was scored without an AI reranker. */
    rankOnly: "No AI reranking was used: scores and labels follow each posting's place in the ranking, not how well it fits.",
    rankOnlyReasons: {
      "no-reranker": "The reranking task is switched off, or its provider is not set up in this visit.",
      "unsupported-provider": "The provider of the reranking task cannot answer in a fixed format.",
      declined: "You declined the cost estimate.",
    },
    /** The list was ranked without embeddings because the user declined their cost estimate. */
    embeddingDeclined: "You declined the cost estimate of the embeddings: this list was ranked without them, by keyword search alone.",
    failedBatches: (count: number) => `${formats.counted(count, { one: "reranking request", other: "reranking requests" })} failed. Their postings carry a score from the ranking, not from the model.`,
    columns: { rank: "Rank", score: "Fit", label: "Label", total: "Total", posting: "Posting", link: "Link", mark: "Mark and rate" },
    /** The total of a posting with employer research: the fit less the risk penalty. */
    fitLess: (fit: number, penalty: number) => `fit ${formats.number(fit)} less ${formats.number(penalty)} % risk`,
    /** The demotion patterns that matched a posting, taken off the total. */
    patternLess: (points: number, labels: readonly string[]) => `less ${formats.number(points)} % for ${labels.length === 1 ? "pattern" : "patterns"} ${labels.join(", ")}`,
    patternTextNotLoaded: "text not loaded",
    patternTextNotLoadedHint: "The text of this posting could not be loaded, so your demotion patterns were not applied to it and the total is unchanged.",
    notResearched: "not researched",
    notResearchedHint: "No employer research is kept for this company, so the total is the fit. Open the posting and press \"Research employer\" to include the risk; the shortlist never researches by itself.",
    tableLabel: "Shortlist",
    labels: { strong: "strong", partial: "partial", weak: "weak" },
    scoreOf: (score: number) => `${formats.number(score)} of 100`,
    textMissing: "text missing",
    textMissingReasons: {
      "over-limit": "The full text was not loaded: this run's limit of full texts was used up. The posting is ranked by its listing alone.",
      "load-failed": "The full text could not be loaded. The posting is ranked by its listing alone.",
      replaced: "The posting left the list while the run was loading texts. It is ranked by its listing alone.",
    },
    /** The hard conditions a posting could not be judged on: kept in the list, marked with what was not checked. */
    unknownConditions: (names: readonly string[]) => `unknown: ${names.join(", ")}`,
    unknownConditionsHint: "The posting does not state these conditions, or they cannot be read, so they were not checked. The posting is kept; check them yourself.",
    conditionNames: {
      region: "region",
      "work-model": "work model",
      "minimum-salary": "salary",
      hours: "hours",
      "language-of-work": "language",
      seniority: "seniority",
      "employment-type": "employment type",
    },
    gone: "not in the current list",
    openPosting: "Open posting",
  },
  /** The employer research of one company on its detail page: what is sent, what it costs, and the signals with their sources. */
  research: {
    heading: "Employer research",
    intro: (company: string) =>
      `Searches the web for public sources about ${company}, and only about the company: its size, its funding and financial situation, layoffs in the last 24 months, its overall employer rating where a public rating page shows one, and legal disputes of the company with its customers, employees, competitors or authorities. job-radar opens no rating site itself: a rating counts only when the search cites the page that shows it. A signal needs a source with a quoted text; without one it stays unknown.`,
    /** Said in the panel in every state: how far the result can be trusted, and what is searched. */
    notice: "Results can be wrong or outdated, so open the sources and check them. Only public sources about the company are used, never about individuals.",
    button: "Research employer",
    again: "Research again",
    running: "Researching …",
    noCompany: "This posting names no company, so there is nothing to research.",
    /** Why the research is unavailable; said in the panel before any press, with the button off. */
    off: 'Employer research is unavailable: it is switched off. It needs a provider with web search (Anthropic or Gemini); switch it on under "AI tasks" in the settings.',
    notSetUp: (provider: string) => `Employer research is unavailable: ${provider} is not set up. Add its key under "AI providers" in the settings.`,
    noKey: (provider: string) => `Employer research is unavailable: ${provider} has no key in this visit. Enter it again under "AI providers" in the settings.`,
    missingCapability: (provider: string) => `Employer research is unavailable with ${provider}: it has no web search, which employer research needs. Choose Anthropic or Gemini for it under "AI tasks".`,
    /** Said before the first result: what is sent where. */
    sends: (provider: string, model: string, company: string) => `Pressing the button sends the name "${company}" to ${provider} (${model}) in eight web searches, one for each signal (size, funding, layoffs, employer rating) and one for each kind of legal dispute. Nothing else is sent. It researches this one company only.`,
    /** The estimate, said before the press, and the question asked when it is above the limit of the task or the model has no known price. */
    cost: {
      title: "Research this employer?",
      titleAgain: "Research this employer again?",
      /** Said when a new research would replace the result found earlier: that one stays unless the new one is made. */
      replaces: (day: string) => `A new research replaces the result of ${day}. If you cancel, the old result stays.`,
      reasons: {
        "above-limit": "The estimated cost is above the limit of this task.",
        "price-unknown": "The price of this model is not known, so the cost cannot be estimated.",
      },
      beforeWithin: (cost: string, limit: string) => `Estimated cost: up to ${cost}, within the limit of this task (${limit}).`,
      beforeAbove: (cost: string, limit: string) => `Estimated cost: up to ${cost}, above the limit of this task (${limit}): you are asked to confirm before anything is sent.`,
      beforeUnknown: (model: string) => `Estimated cost: unknown, as the price of ${model} is not known: you are asked to confirm before anything is sent.`,
      estimate: (cost: string) => `Estimated cost: up to ${cost}`,
      estimateUnknown: "Estimated cost: unknown",
      limit: (limit: string) => `Limit of this task: ${limit}`,
      confirm: "Research anyway",
      confirmAgain: "Research again",
      decline: "Cancel",
    },
    /** Said when a request failed; an earlier result stays as it was. */
    failed: (message: string) => `The research failed: ${message}`,
    /** Said under the signals of a result. */
    researchedOn: (day: string) => `Researched on ${day}.`,
    /** Said under a result that is still valid. */
    kept: (days: number) => `The result is kept in this browser for ${days} days and shown for every posting of this company without a new request. "Research again" asks for the estimate first and replaces it.`,
    /** Said under a result older than the validity: it is not deleted, and not used in the risk. */
    stale: (days: number) => `This result is older than ${days} days and may be outdated. It is not used in the risk penalty until you research again; it stays here until a new research replaces it.`,
    /** Said under a new result that could not be stored. */
    notStored: "The result could not be stored in this browser, so it will be requested again next time.",
    retrieved: (day: string) => `Retrieved ${day}`,
    source: "Source",
    quote: "Quoted text",
    signalsUnknown: (unknown: number, all: number) => `${unknown} of ${all} researched signals unknown`,
    /** The list of legal disputes under the signals: each kind with its finding and source. */
    disputes: {
      heading: "Legal disputes",
      kinds: { customers: "With customers", employees: "With employees", competitors: "With competitors", authorities: "With authorities" },
      found: "Dispute reported",
      none: "No dispute reported",
      /** Said under the list: a dispute needs a source, and unknown ones cost nothing. */
      note: "A dispute counts only with a source and a quoted text. One without stays unknown and costs nothing. Only the company is researched, never individuals.",
      unknown: (unknown: number, all: number) => `${unknown} of ${all} kinds of dispute unknown`,
    },
    /** What a known finding says, in words. */
    findings: {
      "under-50": "Under 50 employees",
      "50-250": "50 to 250 employees",
      "250-1000": "250 to 1000 employees",
      "over-1000": "Over 1000 employees",
      strained: "Financially strained",
      sound: "Financially sound",
      recent: "Layoffs reported",
      none: "No layoffs reported",
      low: "Low employer rating (below 3 out of 5)",
      fine: "Employer rating of 3 out of 5 or better",
    } as Readonly<Record<string, string>>,
    /** Why a signal is unknown. */
    unknownReasons: {
      "not-found": "No source found.",
      "no-citation": "Dropped: the answer named no usable source with a quoted text.",
      "unclear-answer": "Dropped: the answer could not be read.",
    },
  },
  /** The dialog on the application log page where a pasted mail is shown after local redaction. */
  mailPaste: {
    open: "Paste a mail",
    title: "Paste a mail",
    pasteHint: "Paste the text of a mail about one of your applications. Before anything else happens, you see it after email addresses, phone numbers, the signature and postal addresses were removed on this device.",
    pasteLabel: "Mail text",
    redact: "Redact and show preview",
    previewTitle: "Preview after redaction",
    previewLabel: "Mail text after redaction (you can edit it)",
    bestEffort: "Redaction is best effort and can miss things: a name in the text, an unusual number format or a signature without a sign-off can stay. Check the text below and edit it before it is used.",
    local: "Nothing is stored in this step, and nothing is sent until you press the button below.",
    nothingRemoved: "Nothing was removed: no email address, phone number, signature or postal address was found.",
    removedSummary: (parts: readonly string[]) => `Removed: ${parts.join(", ")}.`,
    emailAddresses: (count: number) => counted(count, { one: "email address", other: "email addresses" }),
    phoneNumbers: (count: number) => counted(count, { one: "phone number", other: "phone numbers" }),
    postalAddresses: (count: number) => counted(count, { one: "postal address", other: "postal addresses" }),
    signature: "signature",
    back: "Back to the pasted text",
    close: "Close",
    classify: {
      button: "Classify mail",
      sends: (provider: string, model: string) => `Pressing "Classify mail" sends this text, as shown above, to ${provider} (${model}). Nothing else of the mail is sent.`,
      sendsLocal: (provider: string, model: string) => `Pressing "Classify mail" sends this text, as shown above, to ${provider} (${model}), which runs on this device: nothing leaves it.`,
      off: 'The mail classification task is switched off. Switch it on under "AI tasks" in the settings.',
      notSetUp: (provider: string) => `${provider} is not set up. Add it under "AI providers" in the settings.`,
      noKey: (provider: string) => `${provider} has no key in this visit. Enter it again under "AI providers" in the settings.`,
      missingCapability: (provider: string) => `${provider} cannot do structured output, which mail classification needs. Choose another provider under "AI tasks".`,
      moreRemoved: "More was removed from the text: it still held something that redaction takes out. Check the text and press the button again.",
      running: "Classifying …",
      invalidAnswer: "The model's answer could not be used, even after one more try. Nothing was changed. Try again, or choose another model under \"AI tasks\".",
      failed: (message: string) => `Classifying failed: ${message}`,
      resultTitle: "Result",
      classLabel: "Class",
      company: "Company",
      role: "Role",
      confidence: "Confidence",
      unknown: "unknown",
      classes: { acknowledgement: "Acknowledgement", invitation: "Invitation", rejection: "Rejection", question: "Question", other: "Other" },
      percent: (confidence: number) => `${Math.round(confidence * 100)} %`,
      textCut: (limit: number) => `The mail is longer than ${limit} characters; the end was not sent.`,
      notSaved: "Nothing is saved yet. The result is a proposal; check it against the mail.",
      cost: {
        title: "Confirm the cost",
        unknown: (model: string) => `${model} has no known price, so the cost of this call cannot be estimated.`,
        above: (estimate: string, limit: string) => `This call is estimated at up to ${estimate}, above the limit of ${limit} for mail classification.`,
        confirm: "Classify anyway",
        decline: "Do not classify",
      },
    },
    match: {
      title: "Match to an application",
      hint: "Check the proposal and change what is wrong. Nothing is saved until you press \"Save to the log\"; only the status, the day and the passage you pick below are stored, never the mail.",
      application: "Application",
      choose: "Choose an application",
      proposed: "Proposed",
      others: "Other applications",
      option: (company: string, title: string) => `${company}: ${title}`,
      proposedOption: (company: string, title: string, percent: string) => `${company}: ${title} (${percent} match)`,
      noProposal: "No application fits the company and role of this mail. Choose one by hand, or cancel.",
      noApplications: "The log has no applications to match this mail to.",
      status: "Status",
      noteOnly: "Note only (no status change)",
      day: "Day of the mail",
      excerpt: "Passage to keep (optional)",
      excerptHint: "Optional. Select a passage in the mail text above and press \"Use selected text\", or type one. Email addresses and phone numbers are removed again when saving. At most 500 characters.",
      useSelection: "Use selected text",
      selectFirst: "Select a passage in the mail text above first.",
      noteLabel: (mailClass: string) => `Mail, ${mailClass}`,
      noteHint: "A question or another mail is stored as a line in the notes of the application, not as a status.",
      save: "Save to the log",
      cancel: "Cancel",
      saved: (company: string, title: string) => `Saved to ${company}: ${title}. The rest of the mail was not stored.`,
      savedNote: (company: string, title: string) => `Added a note to ${company}: ${title}. The rest of the mail was not stored.`,
      notSaved: "The change could not be saved. Nothing was changed.",
      refused: (reason: string) => `Not saved: ${reason}`,
    },
  },
  /** Where the app runs: the snapshot view and live queries in the claude.ai artifact. */
  runtime: {
    starting: "Starting …",
    snapshotTitle: "Snapshot",
    snapshotHint: "Live queries need this artifact installed as an app in the Claude desktop app. Here you can open a snapshot file that `job-radar snapshot` wrote (.job-radar/snapshot.json); it stays in this browser tab.",
    snapshotOpen: "Open a snapshot file",
    snapshotTaken: (ms: number) => `Snapshot taken ${formats.ago(ms)}.`,
    snapshotUnreadable: (message: string) => `The file cannot be shown: ${message}`,
    allowLive: "Allow live queries",
    allowLiveHint: "The desktop app asks once for full access, which lets this app run curl for the live queries.",
    liveDenied: "Live queries stay off: full access was not granted. You can allow it in the app's permissions.",
  },
  sourcesLabel: "Sources",
  /** The layout around the table: sidebar, top bar and filter card. */
  layout: {
    /** The accessible name of the button in the top bar that opens the sidebar as a drawer on narrow screens. */
    menu: "Menu",
    /** The accessible name of the sidebar. */
    sidebar: "Main navigation",
    lists: "Lists",
    /** The heading of the role variants in the sidebar; choosing one presets the region, work model and role filters. */
    variants: "Role variants",
    searchLabel: "Search jobs",
    searchPlaceholder: "Search title, department or team",
    /** The accessible name of the button that opens the filter card; `active` is the number of filters that narrow the list. */
    filtersButton: (active: number) => (active === 0 ? "Filters" : `Filters, ${formats.number(active)} active`),
    /** How old the loaded data is. */
    updated: (ms: number) => (ms < 60_000 ? "updated just now" : `updated ${formats.ago(ms)}`),
    close: "Close",
    /** Shown while the browser has no connection: the app starts from its stored data and cannot refresh. */
    offline: "You are offline. The list shows your last refresh and cannot be refreshed until you are back online.",
    /** Shown when a new version of the installed app has downloaded and waits; the app never reloads on its own. */
    update: { text: "A new version is ready.", action: "Reload" },
  },
  /** A notice that stays next to a source; see `source-notices.ts`. */
  sourceNotices: {
    recruitee: "Stops working on 10 Feb 2027: Recruitee then requires a token that belongs to the employer, which job-radar cannot get. Off by default.",
    adzuna: "Needs your own free key from developer.adzuna.com, which stays in this browser. The free tier is meant for evaluation. Germany only.",
  },
  /** A source answered HTTP 401: it needs a token or key that is missing or was not accepted. */
  unauthorized: (label: string) => `${label} refused the request (HTTP 401): it requires a token or key that is missing or not accepted.`,
  footer: {
    title: "Sources and terms",
    note: "Jobs link to the original posting, unchanged. Each source's terms apply; you are responsible for complying with them.",
    terms: "Terms",
    /** Only where the repository documents that a source's terms were not (fully) reviewed. */
    termsCheck: {
      "not-checked": "terms not yet checked",
      "not-in-detail": "terms not checked in detail",
    },
  },
  /** A posting's detail page. */
  detail: {
    back: "Back",
    /** The accessible name of the page: the posting it shows. */
    page: (title: string, company: string) => `Posting: ${title} at ${company}`,
    text: "Full text",
    /** The visible heading of the posting's own section. */
    postingHeading: "Posting text",
    loading: "Loading the full text …",
    failed: (message: string) => `The full text could not be loaded: ${message}`,
    /** Said where the app cannot load full texts (the snapshot view). */
    unavailable: "The full text is not available in this view. Open the posting to read it on the source's site.",
    gone: "This posting is no longer advertised by its source.",
    card: "Posting facts",
    facts: "Facts",
    breadcrumb: "Breadcrumb",
    jobs: "Jobs",
    /** The tooltip of the company in the breadcrumb, which filters the list to it. */
    companyJobs: (company: string) => `Show all jobs of ${company}`,
    stepper: "Step through the list",
    previous: "Previous job",
    next: "Next job",
    /** The place of the open posting in the list, "3 / 38". */
    position: (place: number, total: number) => `${place} / ${total}`,
    notStated: "Not stated",
    /** Said for a derived fact the title or text does not settle, and while the text loads. */
    unknown: "Unknown",
    /** The company's open positions over time, from the app's own record of past loads. */
    openPositions: {
      heading: "Open positions",
      loading: "Reading the history …",
      /** Said until the history holds enough observations over a long enough time. */
      notEnough: "Not enough data yet: the radar has not recorded this company's open positions often enough or for long enough.",
      failed: (message: string) => `The history of open positions could not be read: ${message}`,
      recordFailed: (message: string) => `The open positions of this load could not be fully recorded: ${message}`,
      /** The latest count and the earlier one, "12 open positions, 4 weeks ago 7", then the direction. */
      trend: ({ kind, open, earlier, daysEarlier }: Exclude<OpenPositionTrend, { kind: "not-enough-data" }>) => {
        const weeks = Math.max(1, Math.round(daysEarlier / 7));
        const positions = counted(open, { one: "open position", other: "open positions" });
        const direction = { growing: "The number is growing.", stable: "The number is stable.", shrinking: "The number is shrinking." }[kind];
        return `${positions}, ${counted(weeks, { one: "week", other: "weeks" })} ago ${formats.number(earlier)}. ${direction}`;
      },
    },
    /** What the app derives from the posting's title and text (not stated by the source). */
    derived: {
      language: "Language",
      seniority: "Seniority",
      hours: "Hours",
      /** The salary range read from the posting's own salary text, shown beside that text. */
      compensation: "Salary range",
      compensationText: ({ min, max, currency, period }: KnownCompensation) => {
        const amount = min === undefined ? `up to ${formats.number(max ?? 0)}` : max === undefined ? `from ${formats.number(min)}` : min === max ? formats.number(min) : `${formats.number(min)}–${formats.number(max)}`;
        return [currency, amount, period && { year: "per year", month: "per month", hour: "per hour" }[period]].filter(Boolean).join(" ");
      },
      languages: { de: "German", en: "English" },
      seniorities: { intern: "Intern or student", junior: "Junior", mid: "Mid-level", senior: "Senior", lead: "Lead or head" },
      hourKinds: { "full-time": "Full-time", "part-time": "Part-time", flexible: "Full-time or part-time" },
      percent: (min: number, max: number) => (min === max ? `${min}%` : `${min}-${max}%`),
      weeklyHours: (min: number, max: number) => (min === max ? `${min} h per week` : `${min}-${max} h per week`),
    },
  },
  columns: {
    company: "Company",
    title: "Title",
    locations: "Locations",
    workModel: "Work model",
    compensation: "Salary",
    posted: "Posted",
    source: "Source",
    link: "Link",
    mark: "Mark",
  },
  /** The compact sort control of narrow screens: a select of the columns and a button that reverses the direction. */
  sort: {
    label: "Sort by",
    ascending: "Ascending, switch to descending",
    descending: "Descending, switch to ascending",
  },
  openPosting: "Open posting",
  tableLabel: "Jobs table (scrolls sideways on narrow screens)",
  /** The title of the link of an aggregator's name in the source column. */
  openSource: (label: string) => `Visit ${label}`,
  /** Precedes the linked source name under the title of an aggregator's job. */
  via: "via",
  /** Shown in the date column of a job without a posting date. */
  noDate: "no date",
  /** A posting day (`YYYY-MM-DD`) in the date column. */
  day: formats.day,
  /** An amount of US dollars, for cost estimates and limits. */
  usd: formats.usd,
  workModels: {
    remote: "Remote",
    hybrid: "Hybrid",
    "on-site": "On-site",
    unknown: "Not stated",
  },
  sourceStates: {
    ok: "ok",
    partial: "partly failed",
    error: "failed",
    skipped: "skipped",
    off: "off",
    unavailable: "not available in the browser",
  },
  pageOrigins: {
    loaded: (count: number) => `${formats.number(count)} loaded`,
    unchanged: (count: number) => `${formats.number(count)} unchanged`,
    cache: (count: number) => `${formats.number(count)} from cache`,
    old: (count: number) => `${formats.number(count)} old state`,
  },
  /** The data quality of a source: the share of its jobs that lack a fact. A share under one percent but above zero shows as "<1". */
  dataQuality: {
    percent: (share: number) => {
      const n = share > 0 && share < 0.005 ? "<1" : formats.number(Math.round(share * 100));
      return `${n}%`;
    },
    location: (share: string) => `${share} without location`,
    date: (share: string) => `${share} without date`,
    text: (share: string) => `${share} without text`,
    textNotMeasured: "text: not measured",
  },
  applicationAnswers: {
    heading: "Answer an application question",
    questionLabel: "Question from the application form",
    questionPlaceholder: "Paste the question here",
    button: "Draft answer",
    buttonAgain: "Draft again",
    running: "Drafting the answer …",
    needsText: "The full text of the posting has to be loaded first.",
    noText: "This view has no full text of the posting, so an answer cannot be drafted here.",
    noProfile: "Save a profile in the settings first: the answer is written from its facts.",
    noVariant: "Choose a role variant in the sidebar first: the answer is written from its facts.",
    off: 'The CV generation task, which also drafts answers, is switched off. Switch it on under "AI tasks" in the settings.',
    notSetUp: (provider: string) => `${provider} is not set up in this visit. Add its key under "AI providers" in the settings; a reload forgets it unless "Remember the key in this browser" is on.`,
    noKey: (provider: string) => `${provider} has no key in this visit. Enter it again under "AI providers" in the settings.`,
    missingCapability: (provider: string) => `${provider} cannot do structured output, which the answer needs. Choose another provider under "AI tasks".`,
    sends: (provider: string, model: string, variant: string) => `Pressing the button sends the question, this posting's text and the facts of the role variant "${variant}" to ${provider} (${model}). Your name and contact details are not sent.`,
    noApplication: "Mark this posting as applied first: an answer is saved with the application, so it cannot be saved without one.",
    readFailed: (message: string) => `The saved answers could not be read and stay untouched: ${message}`,
    failed: (message: string) => `The answer could not be drafted: ${message}`,
    cost: {
      title: "Draft the answer with the AI model?",
      reasons: {
        "above-limit": "The estimated cost is above the limit of this task.",
        "price-unknown": "The price of this model is not known, so the cost cannot be estimated.",
      },
      beforeWithin: (cost: string, limit: string) => `Estimated cost: up to ${cost}, within the limit of this task (${limit}).`,
      beforeAbove: (cost: string, limit: string) => `Estimated cost: up to ${cost}, above the limit of this task (${limit}): you are asked to confirm before anything is sent.`,
      beforeUnknown: (model: string) => `Estimated cost: unknown, as the price of ${model} is not known: you are asked to confirm before anything is sent.`,
      /** Said next to the estimate when the judge stage can be asked about borderline lines (judge task on and calibrated). */
      judgeWithin: (model: string, cost: string, limit: string) => `Borderline lines may also go to the judge model (${model}) in one more call: up to ${cost}, within the limit of the judge task (${limit}).`,
      judgeAbove: (model: string, cost: string, limit: string) => `Borderline lines may also go to the judge model (${model}) in one more call: up to ${cost}, above the limit of the judge task (${limit}), so that call is skipped and they stay marked "not fully checked".`,
      judgeUnknown: (model: string) => `Borderline lines may also go to the judge model (${model}) in one more call: its price is not known, so that call is skipped and they stay marked "not fully checked".`,
      local: (provider: string, model: string) => `${model} runs locally with ${provider}: it costs nothing here, and the quality of the answer depends on that model, so check every sentence.`,
      estimate: (cost: string) => `Estimated cost: up to ${cost}`,
      estimateUnknown: "Estimated cost: unknown",
      limit: (limit: string) => `Limit of this task: ${limit}`,
      confirm: "Draft anyway",
      decline: "Cancel",
    },
    draftHeading: "Drafted answer",
    editHint: "Edit a sentence or remove it. Saving checks the edited sentences against your facts again; a sentence marked unsupported has to be fixed, removed or kept on purpose before the answer is saved.",
    sentence: "Sentence of the answer",
    editedNote: "Edited: checked when you save.",
    keepUnsupported: "Keep this sentence although it is unsupported",
    removeSentence: "Remove sentence",
    blocked: (count: number) => (count === 1 ? "1 sentence is still marked unsupported. Fix it, remove it or keep it on purpose, then save again." : `${count} sentences are still marked unsupported. Fix them, remove them or keep them on purpose, then save again.`),
    save: "Save with the application",
    savedNew: "Saved with the application.",
    saveFailed: (message: string) => `The answer could not be saved: ${message}`,
    vanished: "The saved answer is gone.",
    savedHeading: "Saved answers",
    savedOn: (date: string, versions: number) => (versions === 1 ? `Saved on ${date}.` : `Last saved on ${date}, ${versions} versions.`),
    versions: (count: number) => `Compare versions (${count})`,
    versionLabel: (date: string, edited: boolean) => (edited ? `Edited, ${date}:` : `Draft, ${date}:`),
    reuse: "Use this question again",
  },
  cacheAge: (ms: number) => `oldest cached data from ${formats.ago(ms)}`,
};

export type Messages = typeof en;
