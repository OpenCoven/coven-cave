/** A paired start/end event channel for a drag crossing workspace panels. */
export function windowDragEvents<Detail>(startEvent: string, endEvent: string) {
  return {
    start(detail: Detail) {
      window.dispatchEvent(new CustomEvent(startEvent, { detail }));
    },
    end() {
      window.dispatchEvent(new Event(endEvent));
    },
    listen(onStart: (detail: Detail | null | undefined) => void, onEnd: () => void) {
      const target = window;
      const receive = (event: Event) => onStart((event as CustomEvent<Detail>).detail);
      target.addEventListener(startEvent, receive);
      target.addEventListener(endEvent, onEnd);
      return () => {
        target.removeEventListener(startEvent, receive);
        target.removeEventListener(endEvent, onEnd);
      };
    },
  };
}
