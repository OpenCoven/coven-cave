/** A lazy, module-owned channel for synchronizing client stores across windows. */
export function createStoreBroadcast<Message>(name: string, onMessage: (message: Message) => void) {
  let channel: BroadcastChannel | null = null;

  function listen(): void {
    if (channel || typeof BroadcastChannel === "undefined") return;
    channel = new BroadcastChannel(name);
    channel.onmessage = (event: MessageEvent<Message>) => onMessage(event.data);
    // Node's BroadcastChannel must not keep short-lived processes running.
    (channel as { unref?: () => void }).unref?.();
  }

  function send(message: Message): void {
    listen();
    channel?.postMessage(message);
  }

  return { listen, send };
}
