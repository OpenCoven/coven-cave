import { randomUUID } from "node:crypto";

/** Resolved by the host from the active chat, registered runtime and grants. */
export type CommandReview = {
  sessionId: string;
  familiarId: string;
  projectId: string;
  hostKind: "local" | "ssh";
  host: string;
  cwd: string;
  interpreter: "/bin/bash";
  access: "write";
  script: string;
};

export type TerminalAttachment = {
  snapshot(): { output: string; exitCode: number | null; exited: boolean };
  write(input: string): void;
  stop(): void;
};

type ReviewedRun = {
  owner: string;
  review: Readonly<CommandReview>;
  expiresAt: number;
  terminal?: TerminalAttachment;
  launchAttempted: boolean;
};

export class CommandReviewError extends Error {
  readonly status: number;
  /** Tells the phone whether anything can have run. */
  readonly code: "refused" | "not_started" | "launch_failed" | "expired" | "gone";
  constructor(status: number, message: string, code: CommandReviewError["code"] = "refused") {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function stillRunning(terminal: TerminalAttachment | undefined): boolean {
  try {
    return terminal !== undefined && !terminal.snapshot().exited;
  } catch {
    return false; // Its host dropped off, so nobody can follow it any more.
  }
}

export class ChatCommandRuns {
  private readonly runs = new Map<string, ReviewedRun>();

  private readonly authorize: (review: Readonly<CommandReview>) => Promise<CommandReview>;
  private readonly launch: (review: Readonly<CommandReview>, id: string) => TerminalAttachment;
  private readonly now: () => number;

  constructor(authorize: ChatCommandRuns["authorize"], launch: ChatCommandRuns["launch"], now: () => number = Date.now) {
    this.authorize = authorize;
    this.launch = launch;
    this.now = now;
  }

  /** Preparation is passive. Only the returned opaque id can be approved. */
  prepare(owner: string, review: CommandReview) {
    const now = this.now();
    for (const [id, run] of this.runs) {
      if (run.expiresAt <= now && !stillRunning(run.terminal)) this.runs.delete(id);
    }
    if (this.runs.size >= 128) throw new CommandReviewError(429, "Command terminal limit reached.");
    const id = randomUUID();
    const snapshot = Object.freeze({ ...review });
    this.runs.set(id, { owner, review: snapshot, expiresAt: now + 5 * 60_000, launchAttempted: false });
    return { id, ...snapshot };
  }

  private async current(owner: string, id: string) {
    const run = this.runs.get(id);
    if (!run || run.owner !== owner) throw new CommandReviewError(404, "Command review unavailable.", "gone");
    let fresh: CommandReview;
    try {
      fresh = await this.authorize(run.review);
    } catch (error) {
      if (!run.launchAttempted) this.runs.delete(id);
      throw error;
    }
    if (!Object.entries(run.review).every(([key, value]) => fresh[key as keyof CommandReview] === value)) {
      if (!run.launchAttempted) this.runs.delete(id);
      throw new CommandReviewError(409, "Command details changed. Review the command again.");
    }
    if (this.runs.get(id) !== run) throw new CommandReviewError(410, "Command review unavailable.", "gone");
    if (!run.launchAttempted && run.expiresAt <= this.now()) {
      throw new CommandReviewError(410, "Command review expired.", "expired");
    }
    return run;
  }

  async approve(owner: string, id: string) {
    const run = await this.current(owner, id);
    // No await between the reservation and spawn. A failed or uncertain launch
    // consumes the approval too; retry never starts a second process.
    if (!run.launchAttempted) {
      run.launchAttempted = true;
      run.expiresAt = this.now() + 24 * 60 * 60_000;
      try {
        run.terminal = this.launch(run.review, id);
      } catch (error) {
        throw new CommandReviewError(error instanceof CommandReviewError ? error.status : 503,
          "Command launch unavailable.", "launch_failed");
      }
    }
    if (!run.terminal) throw new CommandReviewError(409, "Command launch unavailable.", "launch_failed");
    return run.terminal.snapshot();
  }

  async operate(owner: string, id: string, action: "attach" | "input" | "stop", input?: string) {
    const { terminal, launchAttempted } = await this.current(owner, id);
    if (!terminal) {
      throw new CommandReviewError(409, "Command has no terminal.", launchAttempted ? "launch_failed" : "not_started");
    }
    if (action === "input") {
      if (terminal.snapshot().exited) throw new CommandReviewError(409, "Command has exited.");
      if (typeof input !== "string") throw new CommandReviewError(400, "Terminal input required.");
      terminal.write(input);
    } else if (action === "stop" && !terminal.snapshot().exited) {
      terminal.stop();
    }
    return terminal.snapshot();
  }
}
