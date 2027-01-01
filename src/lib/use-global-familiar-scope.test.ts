import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { memoryStorage } from "../../tests/fixtures/memory-storage";
import { getFamiliarScope, setFamiliarScope } from "./familiar-memory";
import { selectGlobalFamiliar, useGlobalFamiliarScope } from "./use-global-familiar-scope";
import { readWorkspaceContext } from "./workspace-context-storage";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer | undefined;
let page: EventTarget;
let localStorage: Storage;

beforeEach(() => {
  page = new EventTarget();
  localStorage = memoryStorage();
  vi.stubGlobal("window", {
    localStorage,
    addEventListener: page.addEventListener.bind(page),
    removeEventListener: page.removeEventListener.bind(page),
    dispatchEvent: page.dispatchEvent.bind(page),
  });
});

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
  vi.unstubAllGlobals();
});

function Selection() {
  const scope = useGlobalFamiliarScope();
  return createElement("p", null, scope === null ? "not read yet" : scope.join(", ") || "All familiars");
}

const shown = () => renderer?.root.findByType("p").children.join("");
const workspaceSelection = () => readWorkspaceContext(localStorage, []).familiarIds;

test("the server says the selection is unknown instead of guessing everyone", () => {
  setFamiliarScope(["sage"]);
  expect(renderToString(createElement(Selection))).toContain("not read yet");
});

test("a page follows changes made here and in another tab", () => {
  act(() => { renderer = create(createElement(Selection)); });
  expect(shown()).toBe("All familiars");

  act(() => selectGlobalFamiliar("sage"));
  expect(shown()).toBe("sage");

  act(() => {
    localStorage.setItem("cave:familiar-scope", JSON.stringify(["nova", "echo"]));
    page.dispatchEvent(new Event("storage"));
  });
  expect(shown()).toBe("nova, echo");
});

test("a click picks one familiar, a modified click adds or removes, and All clears", () => {
  const steps: [() => void, string[]][] = [
    [() => selectGlobalFamiliar("sage"), ["sage"]],
    [() => selectGlobalFamiliar("nova", { multi: true }), ["nova", "sage"]],
    [() => selectGlobalFamiliar("sage", { multi: true }), ["nova"]],
    [() => selectGlobalFamiliar("echo"), ["echo"]],
    [() => selectGlobalFamiliar(null), []],
  ];
  for (const [step, expected] of steps) {
    step();
    expect([...getFamiliarScope()].sort()).toEqual(expected);
    expect(workspaceSelection()).toEqual(expected);
  }
});
