import type { Page } from "@playwright/test";

/** A tiny JPEG, for a page's picture. */
export const PICTURE = "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/yQALCAABAAEBAREA/8wABgAQEAX/2gAIAQEAAD8A0s8g/9k=";

/** Every command Cave sent to the desktop app, oldest first. */
export type NativeCall = { command: string; args: { label?: string; url?: string; sequence?: number } };

/**
 * Stand in for the desktop app's Browser. It answers the way the Rust side
 * does for a page that loads: `started`, then `finished`, then a title. A test
 * can also act as the page, or make an address fail or never answer.
 *
 * It proves what Cave asks for and shows. It does not prove that a real web
 * view does it: only the desktop app can.
 */
export async function installNativeBrowser(page: Page) {
  await page.addInitScript(() => {
    type Callback = (event: { event: string; id: number; payload: unknown }) => void;
    const callbacks = new Map<number, Callback>();
    const listeners = new Map<string, Set<number>>();
    let nextId = 1;
    const calls: { command: string; args: Record<string, unknown> }[] = [];
    const emit = (event: string, payload: unknown) => {
      for (const id of listeners.get(event) ?? []) callbacks.get(id)?.({ event, id, payload });
    };
    const sequences = new Map<string, number>();
    const load = (label: string, url: string, sequence: number) => {
      sequences.set(label, sequence);
      emit("browser:page-load", { label, url, phase: "started", sequence });
      emit("browser:page-load", { label, url, phase: "finished", sequence });
      emit("browser:title", { label, url, title: `Title of ${new URL(url).pathname}`, sequence });
    };
    const outcomes = new Map<string, string>();
    const answers = new Map<string, { value: unknown; wait: number }>();
    const native = {
      calls,
      emit,
      /** What asking for this address does from now on. */
      outcome: (url: string, result: string) => { outcomes.set(url, result); },
      /** What a command answers from now on, and how long it takes. */
      answer: (command: string, value: unknown, wait = 0) => { answers.set(command, { value, wait }); },
      /** The page moved itself: a link, a script or a redirect. */
      pageMoved: (label: string, url: string) => load(label, url, (sequences.get(label) ?? 0) + 1),
      /** The page changed its address without loading. */
      pageMovedWithin: (label: string, url: string, title: string) =>
        emit("browser:title", { label, url, title, sequence: sequences.get(label) ?? 0 }),
    };
    Object.assign(window, { __nativeBrowser: native });
    Object.defineProperty(window, "__TAURI_EVENT_PLUGIN_INTERNALS__", { value: { unregisterListener: (event: string, id: number) => listeners.get(event)?.delete(id) } });
    Object.defineProperty(window, "__TAURI_INTERNALS__", {
      configurable: true,
      value: {
        transformCallback: (callback: Callback) => { const id = nextId++; callbacks.set(id, callback); return id; },
        unregisterCallback: (id: number) => callbacks.delete(id),
        invoke: async (command: string, args: Record<string, unknown> = {}) => {
          if (command === "plugin:event|listen") {
            const event = String(args.event);
            listeners.set(event, (listeners.get(event) ?? new Set()).add(Number(args.handler)));
            return args.handler;
          }
          if (!command.startsWith("browser_") && command !== "shell_reveal_path") return null;
          calls.push({ command, args });
          const { value: answer, wait } = answers.get(command) ?? { value: undefined, wait: 0 };
          if (wait) await new Promise((done) => setTimeout(done, wait));
          if (answer === "refused") throw new Error("the page gave no answer");
          if (command === "browser_take_picture") return Uint8Array.from(atob(String(answer)), (letter) => letter.charCodeAt(0)).buffer;
          if (answer !== undefined) return answer;
          if (command === "browser_navigate") {
            const label = `cave-browser-${String(args.label)}`;
            const [url, sequence] = [String(args.url), Number(args.sequence)];
            const outcome = outcomes.get(url) ?? "opens";
            sequences.set(label, sequence); // A failed request counts too.
            if (outcome === "opens") setTimeout(() => load(label, url, sequence), 20);
            else if (outcome !== "never answers") setTimeout(() => emit("browser:failed", { label, url, reason: outcome, sequence }), 20);
          }
          return null;
        },
      },
    });
  });

  const run = <T>(action: string, ...args: unknown[]) =>
    page.evaluate(([name, rest]) => (window as unknown as { __nativeBrowser: Record<string, (...values: unknown[]) => unknown> }).__nativeBrowser[name](...rest), [action, args] as const) as Promise<T>;
  return {
    calls: (command: string) => page.evaluate((name) => (window as unknown as { __nativeBrowser: { calls: NativeCall[] } }).__nativeBrowser.calls
      .filter((call) => call.command === name), command),
    pageMoved: (label: string, url: string) => run<void>("pageMoved", label, url),
    pageMovedWithin: (label: string, url: string, title: string) => run<void>("pageMovedWithin", label, url, title),
    outcome: (url: string, result: string) => run<void>("outcome", url, result),
    answer: (command: string, value: unknown, wait = 0) => run<void>("answer", command, value, wait),
    emit: (event: string, payload: unknown) => run<void>("emit", event, payload),
  };
}
