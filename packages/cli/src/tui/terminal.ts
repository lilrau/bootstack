import { writeSync } from "node:fs";
import process from "node:process";
import { StringDecoder } from "node:string_decoder";
import { visibleWidth } from "../output";
import { createDecoder, type Input } from "./keys";

/**
 * Alternate screen, hidden cursor, no automatic line breaks, marked pastes. The
 * mouse is left alone, so selecting text works; terminals turn the wheel into
 * arrow keys on the alternate screen by themselves.
 */
const ENTER = "\u001b[?1049h\u001b[?25l\u001b[?7l\u001b[?2004h";
const LEAVE = "\u001b[0m\u001b[?2004l\u001b[?7h\u001b[?25h\u001b[?1049l";
/** Repaints between these two show up at once, on terminals that know them. */
const BEGIN = "\u001b[?2026h";
const END = "\u001b[?2026l";
const ASK_BACKGROUND = "\u001b]11;?\u001b\\";

/** Time to wait for the rest of an escape sequence before it counts as the Escape key. */
const ESCAPE_DELAY = 40;
const PASTE_DELAY = 1000;
/** Time for keys that were typed earlier to arrive, so they can be thrown away. */
const TYPED_BEFORE = 100;

/** What to write to turn one frame into the next. */
export function diffFrame(previous: readonly string[] | null, next: readonly string[], columns: number): string {
  const changes = next.flatMap((line, index) => {
    if (previous?.[index] === line) return [];
    // Erasing after a full line would take its last character with it.
    return `\u001b[${index + 1};1H${line}${visibleWidth(line) < columns ? "\u001b[K" : ""}`;
  });
  if (changes.length === 0) return "";
  return `${BEGIN}${previous ? "" : "\u001b[H\u001b[2J"}${changes.join("")}${END}`;
}

/** `rgb:RRRR/GGGG/BBBB`, as terminals answer when asked for a color. */
export function backgroundFrom(reply: string): "dark" | "light" | undefined {
  const match = /^11;rgba?:([0-9a-f]+)\/([0-9a-f]+)\/([0-9a-f]+)/i.exec(reply);
  if (!match) return undefined;
  const [red = 0, green = 0, blue = 0] = match.slice(1).map((part) => Number.parseInt(part, 16) / (16 ** part.length - 1));
  return 0.299 * red + 0.587 * green + 0.114 * blue > 0.5 ? "light" : "dark";
}

export const clipboardSequence = (text: string): string => `\u001b]52;c;${Buffer.from(text, "utf8").toString("base64")}\u0007`;

interface TerminalHandlers {
  input: (inputs: Input[]) => void;
  resize: () => void;
  /** The screen has to be drawn again from nothing. */
  redraw: () => void;
  /** The terminal went away or something broke. The screen is already restored. */
  fail: (error: unknown) => void;
}

/** Takes over the terminal and always gives it back, however the process ends. */
export class Terminal {
  private readonly stdin = process.stdin;
  private readonly stdout = process.stdout;
  private active = false;
  private frame: readonly string[] | null = null;
  private timer: NodeJS.Timeout | undefined;
  /** Comes back from a suspension nobody else ends. */
  private wake: NodeJS.Timeout | undefined;
  private readonly decoder = createDecoder();
  private readonly utf8 = new StringDecoder("utf8");

  constructor(private readonly handlers: TerminalHandlers) {}

  get size(): { columns: number; rows: number } {
    // A terminal that does not know its size reports zero.
    return {
      columns: this.stdout.columns || Number(process.env.COLUMNS) || 80,
      rows: this.stdout.rows || Number(process.env.LINES) || 24,
    };
  }

  open(askBackground: boolean): void {
    process.on("exit", this.restore);
    process.on("uncaughtExceptionMonitor", this.restore);
    process.on("SIGCONT", this.resume);
    for (const signal of ["SIGTERM", "SIGHUP", "SIGINT"] as const) process.on(signal, this.terminate);
    this.stdout.on("resize", this.handlers.resize);
    this.stdin.on("end", this.onEnd);
    this.stdin.on("error", this.onEnd);
    this.enter();
    if (askBackground) this.stdout.write(ASK_BACKGROUND);
  }

  close(): void {
    clearTimeout(this.wake);
    this.leave();
    process.off("exit", this.restore);
    process.off("uncaughtExceptionMonitor", this.restore);
    process.off("SIGCONT", this.resume);
    for (const signal of ["SIGTERM", "SIGHUP", "SIGINT"] as const) process.off(signal, this.terminate);
    this.stdout.off("resize", this.handlers.resize);
    this.stdin.off("end", this.onEnd);
    this.stdin.off("error", this.onEnd);
  }

  paint(frame: readonly string[]): void {
    if (!this.active) return;
    const changes = diffFrame(this.frame, frame, this.size.columns);
    this.frame = frame;
    // Writes to a terminal block, so on a slow connection keys pile up and share one repaint.
    if (changes !== "") this.stdout.write(changes);
  }

  /** Forgets what is on the screen, so the next frame is written in full. */
  invalidate(): void {
    this.frame = null;
  }

  write(sequence: string): void {
    if (this.active) this.stdout.write(sequence);
  }

  /** Gives the terminal to something else and takes it back afterwards. */
  async lend<T>(task: () => Promise<T>): Promise<T> {
    this.leave();
    // Signals belong to the other program now.
    for (const signal of ["SIGTERM", "SIGHUP", "SIGINT"] as const) process.off(signal, this.terminate);
    process.off("SIGCONT", this.resume);
    try {
      return await task();
    } finally {
      for (const signal of ["SIGTERM", "SIGHUP", "SIGINT"] as const) process.on(signal, this.terminate);
      process.on("SIGCONT", this.resume);
      this.enter();
      this.handlers.resize();
    }
  }

  /** Asks for a single key while the terminal is lent. What was typed before the question does not answer it. */
  waitForKey(question: string): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(ask);
        this.stdin.off("data", done);
        this.stdin.off("end", done);
        this.stdin.pause();
        this.stdin.setRawMode(false);
        resolve();
      };
      this.stdin.setRawMode(true);
      this.stdin.on("end", done);
      // Without a listener, what arrives is dropped.
      this.stdin.resume();
      const ask = setTimeout(() => {
        this.stdin.on("data", done);
        this.stdout.write(question);
      }, TYPED_BEFORE);
    });
  }

  /** Stops the process like any other program would on Ctrl+Z. */
  suspend(): void {
    this.leave();
    // The whole job stops, including a wrapper such as npx. Zero is this process group.
    process.kill(0, "SIGTSTP");
    // Without a shell that manages jobs the signal does nothing, and nobody sends SIGCONT.
    this.wake = setTimeout(this.resume, 100);
  }

  private readonly resume = (): void => {
    clearTimeout(this.wake);
    // The shell changed the terminal in the meantime, also when something else stopped the process.
    this.leave();
    this.enter();
    // A stopped process hears nothing about its window, and Node only asks for the size on this signal.
    process.kill(process.pid, "SIGWINCH");
    this.handlers.redraw();
  };

  private enter(): void {
    if (this.active) return;
    this.active = true;
    this.frame = null;
    this.stdout.write(ENTER);
    this.stdin.setRawMode(true);
    this.stdin.on("data", this.onData);
    this.stdin.resume();
  }

  private leave(): void {
    if (!this.active) return;
    clearTimeout(this.timer);
    this.stdin.off("data", this.onData);
    this.stdin.pause();
    this.restore();
  }

  /** Synchronous, because it also runs while the process is exiting. */
  private readonly restore = (): void => {
    if (!this.active) return;
    this.active = false;
    try {
      this.stdin.setRawMode(false);
      writeSync(this.stdout.fd, LEAVE);
    } catch {
      // The terminal is gone, so there is nothing to give back.
    }
  };

  private readonly terminate = (signal: NodeJS.Signals): void => {
    this.close();
    // Ending by the same signal tells the parent what happened.
    process.kill(process.pid, signal);
  };

  private readonly onEnd = (): void => {
    this.close();
    this.handlers.fail(null);
  };

  private readonly onData = (chunk: Buffer): void => {
    clearTimeout(this.timer);
    this.deliver(this.decoder.feed(this.utf8.write(chunk)));
    const waiting = this.decoder.waiting();
    if (waiting !== "no") this.timer = setTimeout(() => this.deliver(this.decoder.flush()), waiting === "paste" ? PASTE_DELAY : ESCAPE_DELAY);
  };

  private deliver(inputs: Input[]): void {
    if (inputs.length === 0) return;
    try {
      this.handlers.input(inputs);
    } catch (error) {
      this.close();
      this.handlers.fail(error);
    }
  }
}
