/** The address of the published web app; the origin Ollama has to allow for it. */
export const PAGES_ORIGIN = "https://pmkdev.github.io";

/** The operating systems the Ollama setup help names, in the order it lists them. */
export const OLLAMA_SYSTEMS = ["macos", "linux", "windows"] as const;
export type OllamaSystem = (typeof OLLAMA_SYSTEMS)[number];

/** What to run on each system to allow the origin of the published page; the same in every language. */
export const OLLAMA_ORIGIN_COMMANDS: Readonly<Record<OllamaSystem, string>> = {
  macos: `launchctl setenv OLLAMA_ORIGINS "${PAGES_ORIGIN}"`,
  linux: `sudo systemctl edit ollama.service\n# add under [Service]:\nEnvironment="OLLAMA_ORIGINS=${PAGES_ORIGIN}"\n# then:\nsudo systemctl daemon-reload && sudo systemctl restart ollama`,
  windows: `setx OLLAMA_ORIGINS "${PAGES_ORIGIN}"`,
};
