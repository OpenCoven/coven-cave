/** What a terminal pane says when its shell is not simply running, and the way
 *  back it offers (#7104 part 4). */
export type TerminalNotice =
  | { kind: "reconnecting" }
  | { kind: "lost"; detail: string }
  | { kind: "replaced" }
  | { kind: "exited"; code: number };

/** Plain words for why a terminal's connection failed. */
export function terminalFailureReason(detail: string): string {
  if (/timed out/i.test(detail)) return "Cave didn't answer in time.";
  const code = /\(close (\d+)/.exec(detail)?.[1];
  if (code) return `Cave closed the connection (code ${code}). It may be restarting, or the chat's folder may have moved.`;
  return detail.replace(/^Error:\s*/, "");
}

export function terminalNoticeCopy(notice: TerminalNotice): { text: string; action: string | null } {
  switch (notice.kind) {
    case "reconnecting": return { text: "Connection lost. Reconnecting…", action: null };
    case "lost": return { text: `Cave couldn't reconnect the terminal. ${terminalFailureReason(notice.detail)}`, action: "Reconnect" };
    case "replaced": return { text: "This terminal is open in another window.", action: "Use it here" };
    case "exited": return {
      text: notice.code === 0 ? "The shell ended." : `The shell ended (exit code ${notice.code}).`,
      action: "Start a new shell",
    };
  }
}
