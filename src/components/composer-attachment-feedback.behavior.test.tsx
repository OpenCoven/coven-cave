import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { textContent } from "../../tests/fixtures/react-rendered-text.ts";
import { ComposerAttachmentFeedback } from "./composer-attachment-feedback";

const announce = vi.hoisted(() => vi.fn());
vi.mock("@/components/ui/live-region", () => ({ useAnnouncer: () => ({ announce }) }));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
beforeEach(() => announce.mockClear());
afterEach(() => act(() => renderer.unmount()));

const onDismiss = vi.fn();
const view = (props: Partial<Parameters<typeof ComposerAttachmentFeedback>[0]>) => (
  <ComposerAttachmentFeedback notice={null} reading={false} onDismiss={onDismiss} {...props} />
);
const show = (props: Parameters<typeof view>[0]) => act(() => { renderer = create(view(props)); });
const statuses = () => renderer.root.findAllByProps({ role: "status" }).map((node) => textContent(node));

test("nothing is shown while there is nothing to say", () => {
  show({});
  expect(renderer.toJSON()).toBeNull();
  expect(announce).not.toHaveBeenCalled();
});

test("reading files and checking references are each reported while they last", () => {
  show({ reading: true, checking: true });
  expect(statuses()).toEqual(["Reading attachments…", "Checking file references…"]);
  act(() => renderer.update(view({ checking: true })));
  expect(statuses()).toEqual(["Checking file references…"]);
});

test("a notice is read out at once, only when it changes, and can be dismissed", () => {
  show({ notice: "photo.heic is too large." });
  act(() => renderer.update(view({ notice: "photo.heic is too large.", reading: true })));
  expect(announce.mock.calls).toEqual([["photo.heic is too large.", "assertive"]]);
  expect(textContent(renderer.root.findByProps({ role: "region", "aria-label": "Attachment notice" }))).toBe("photo.heic is too large.");
  act(() => renderer.root.findByProps({ "aria-label": "Dismiss attachment notice" }).props.onClick());
  expect(onDismiss).toHaveBeenCalledOnce();
});
