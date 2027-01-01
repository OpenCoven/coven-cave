import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test, vi } from "vitest";
import { textContent } from "../../../tests/fixtures/react-rendered-text";
import { ReviewSection } from "./review-section";

vi.mock("@/lib/icon", () => ({ Icon: () => null }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let renderer: ReactTestRenderer;
afterEach(() => act(() => renderer.unmount()));

function show(expanded: boolean, onToggle = vi.fn()) {
  act(() => {
    renderer = create(
      <ReviewSection label="Checks" title="Checks" icon="ph:check" preview="2 failing" expanded={expanded} onToggle={onToggle} bodyClassName="body">
        <p>lint failed</p>
      </ReviewSection>,
    );
  });
  return { button: renderer.root.findByType("button"), onToggle };
}

test("a closed section shows its summary, not its details, and opens on click", () => {
  const { button, onToggle } = show(false);
  expect(button.props["aria-expanded"]).toBe(false);
  expect(button.props["aria-controls"]).toBeUndefined();
  const summary = renderer.root.find((node) => node.type === "span" && node.props.id === button.props["aria-describedby"]);
  expect(textContent(summary)).toBe("2 failing");
  expect(textContent(renderer.toJSON())).not.toContain("lint failed");
  act(() => button.props.onClick());
  expect(onToggle).toHaveBeenCalledTimes(1);
});

test("an open section ties its details to the button that opened it", () => {
  const { button } = show(true);
  const details = renderer.root.findByProps({ role: "group" });
  expect(textContent(details)).toBe("lint failed");
  expect(button.props["aria-controls"]).toBe(details.props.id);
  expect(details.props["aria-labelledby"]).toBe(button.props.id);
});
