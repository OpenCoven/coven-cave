import { useEffect, type RefObject } from "react";

type OutsidePressOptions = {
  enabled?: boolean;
  event?: "mousedown" | "pointerdown";
  target?: "window" | "document";
  delayMs?: number;
  closeWhenDetached?: boolean;
};

/** Share the listener lifecycle while leaving focus and Escape to the surface. */
export function useOutsidePress(
  ref: RefObject<HTMLElement | null>,
  onOutside: (() => void) | undefined,
  options: OutsidePressOptions = {},
): void {
  const { enabled, event, target, delayMs, closeWhenDetached } = options;
  useEffect(() => {
    if (enabled === false || !onOutside) return;
    const eventName = event ?? "mousedown";
    const scope = target === "document" ? document : window;
    const onPress = (press: Event) => {
      const element = ref.current;
      if (element ? !element.contains(press.target as Node) : closeWhenDetached) {
        onOutside();
      }
    };
    const listen = () => scope.addEventListener(eventName, onPress);
    const timer = delayMs ? window.setTimeout(listen, delayMs) : undefined;
    if (!delayMs) listen();
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      scope.removeEventListener(eventName, onPress);
    };
  }, [ref, onOutside, enabled, event, target, delayMs, closeWhenDetached]);
}
