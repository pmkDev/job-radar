import { createInterface } from "node:readline";
import { JobRadarError } from "@job-radar/core";
import type { SetupTerminal } from "./setup.js";

const CTRL_C = "\u0003";
const CTRL_D = "\u0004";

/** Reads one line from a terminal in raw mode, so that a hidden answer is never shown. Typed characters are echoed unless `hidden`. */
function readTerminalLine(question: string, hidden: boolean): Promise<string> {
  const { stdin, stdout } = process;
  return new Promise((resolve, reject) => {
    let line = "";
    const finish = (action: () => void) => {
      stdin.off("data", onData);
      stdin.setRawMode(false);
      stdin.pause();
      stdout.write("\n");
      action();
    };
    const onData = (chunk: Buffer) => {
      for (const character of chunk.toString("utf8")) {
        if (character === "\r" || character === "\n") return finish(() => resolve(line));
        if (character === CTRL_C || character === CTRL_D) return finish(() => reject(new JobRadarError("INVALID_CONFIG", "Setup cancelled; nothing was written.")));
        if (character === "\u007f" || character === "\b") {
          if (line.length > 0) {
            line = line.slice(0, -1);
            if (!hidden) stdout.write("\b \b");
          }
        } else if (character >= " ") {
          line += character;
          if (!hidden) stdout.write(character);
        }
      }
    };
    stdout.write(question);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on("data", onData);
  });
}

/** The terminal the setup uses: raw-mode input on a TTY, plain lines from a pipe. */
export function nodeTerminal(): SetupTerminal {
  const interactive = process.stdin.isTTY === true && typeof process.stdin.setRawMode === "function";
  const lines = interactive ? undefined : createInterface({ input: process.stdin })[Symbol.asyncIterator]();
  const ask = async (question: string, hidden: boolean): Promise<string> => {
    if (!lines) return readTerminalLine(question, hidden);
    process.stdout.write(question);
    const next = await lines.next();
    process.stdout.write("\n");
    return next.done ? "" : next.value;
  };
  return {
    print: (text) => void process.stdout.write(`${text}\n`),
    ask: (question) => ask(question, false),
    askHidden: (question) => ask(question, true),
  };
}
