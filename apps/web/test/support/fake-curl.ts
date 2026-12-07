import type { DesktopChildProcess, DesktopChildProcesses } from "../../src/artifact-api.js";

/** What the fake curl read: its command line and the options of the config on its standard input, in order. */
export interface CurlCall {
  command: string;
  args: string[];
  /** Config options in order; a bare option has the value `true`. */
  options: [string, string | true][];
}

/** The value of the option `name` in `call`, or undefined. */
export function option(call: CurlCall, name: string): string | true | undefined {
  return call.options.find(([key]) => key === name)?.[1];
}

/** Every value of the option `name` in `call`. */
export function options(call: CurlCall, name: string): (string | true)[] {
  return call.options.filter(([key]) => key === name).map(([, value]) => value);
}

/** What the fake curl answers: a response, a curl failure, or a process the desktop app refuses to start. */
export type CurlAnswer =
  | { status: number; body?: string; headers?: Record<string, string[]>; sizeDownload?: number; headerJson?: false }
  | { exitCode: number; stderr: string }
  | { refuse: string };

const UNQUOTED = /^([a-z-]+)\s*(?:=\s*(.*))?$/;

function unquote(value: string): string {
  if (!value.startsWith('"')) return value;
  const escapes: Record<string, string> = { "\\": "\\", '"': '"', n: "\n", r: "\r", t: "\t", v: "\v" };
  let result = "";
  for (let index = 1; index < value.length - 1; index++) {
    const character = value[index] ?? "";
    if (character === "\\") {
      const next = value[++index] ?? "";
      result += escapes[next] ?? next;
    } else {
      result += character;
    }
  }
  return result;
}

/** A curl config file as curl reads it: one option per line, a value after `=`, in double quotes with backslash escapes. */
function parseConfig(text: string): [string, string | true][] {
  return text
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => {
      const match = UNQUOTED.exec(line.trim());
      if (!match) throw new Error(`fake curl cannot read config line ${JSON.stringify(line)}`);
      const [, key = "", value] = match;
      return [key, value === undefined ? true : unquote(value)];
    });
}

/** curl's `--write-out` for an answer: `%{http_code}`, `%{size_download}` and `%{header_json}` filled in. */
function writeOut(format: string, answer: { status: number; headers?: Record<string, string[]>; sizeDownload?: number; headerJson?: false }, body: string): string {
  // An older curl does not know `%{header_json}` and writes nothing for it.
  const headerJson = answer.headerJson === false ? "" : JSON.stringify(answer.headers ?? {});
  return format
    .replace("%{http_code}", String(answer.status))
    .replace("%{size_download}", String(answer.sizeDownload ?? new TextEncoder().encode(body).byteLength))
    .replace("%{header_json}", headerJson);
}

/**
 * The desktop app's `childProcess` with a fake curl: it reads the config the page writes to its standard input, asks
 * `answer` and writes body and write-out to its standard output, as curl does, in chunks.
 */
export function fakeCurl(answer: (call: CurlCall) => CurlAnswer): DesktopChildProcesses & { calls: CurlCall[] } {
  const calls: CurlCall[] = [];
  return {
    calls,
    spawn(command, args = []) {
      const stdout: ((chunk: string) => void)[] = [];
      const stderr: ((chunk: string) => void)[] = [];
      const closed: ((code: number | null, signal: string | null) => void)[] = [];
      const failed: ((error: Error) => void)[] = [];
      let input = "";
      const run = () => {
        const call: CurlCall = { command, args, options: parseConfig(input) };
        calls.push(call);
        const result = answer(call);
        if ("refuse" in result) {
          for (const listener of failed) listener(new Error(result.refuse));
          return;
        }
        if ("exitCode" in result) {
          for (const listener of stderr) listener(result.stderr);
          for (const listener of closed) listener(result.exitCode, null);
          return;
        }
        const body = result.body ?? "";
        const format = option(call, "write-out");
        const output = body + (typeof format === "string" ? writeOut(format, result, body) : "");
        const half = Math.floor(output.length / 2);
        for (const listener of stdout) listener(output.slice(0, half));
        for (const listener of stdout) listener(output.slice(half));
        for (const listener of closed) listener(0, null);
      };
      const child: DesktopChildProcess = {
        stdout: { on: (_event, listener) => void stdout.push(listener) },
        stderr: { on: (_event, listener) => void stderr.push(listener) },
        stdin: {
          write: async (data) => {
            input += data;
          },
          end: async () => {
            queueMicrotask(run);
          },
        },
        on: ((event: "close" | "error", listener: never) => {
          if (event === "close") closed.push(listener);
          else failed.push(listener);
        }) as DesktopChildProcess["on"],
        kill: async () => undefined,
      };
      return child;
    },
  };
}
