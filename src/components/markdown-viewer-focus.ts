// Rendering a diagram can replace the Markdown DOM while a viewer is open.
// Keep the opener's position within this turn so focus can follow it.
export function captureViewerFocus(trigger: HTMLElement, selector: string): () => void {
  const scope = trigger.closest("[data-turn-id]") ?? trigger.closest(".cave-md");
  const position = scope ? Array.from(scope.querySelectorAll(selector)).indexOf(trigger) : -1;
  return () => {
    if (trigger.isConnected) trigger.focus();
    else if (scope?.isConnected && position >= 0) scope.querySelectorAll<HTMLElement>(selector)[position]?.focus();
  };
}
