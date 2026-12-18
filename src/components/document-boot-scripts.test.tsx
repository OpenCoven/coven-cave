import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { useServerInsertedHTML } from "next/navigation";
import { DocumentBootScripts } from "./document-boot-scripts";

vi.mock("next/navigation", () => ({ useServerInsertedHTML: vi.fn() }));

test("startup markup only appears in the first server flush", () => {
  const markup = renderToStaticMarkup(
    <DocumentBootScripts><script id="boot" src="/scripts/theme-init.js" /></DocumentBootScripts>,
  );
  expect(markup).toBe("");
  const [[flush]] = vi.mocked(useServerInsertedHTML).mock.calls;
  expect(renderToStaticMarkup(<>{flush()}</>)).toContain('id="boot"');
  expect(flush()).toBeNull();
});
