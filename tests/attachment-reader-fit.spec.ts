import { expect, test } from "@playwright/test";
import { build } from "esbuild";
import { readFileSync } from "node:fs";

// A short Markdown attachment (a title and one paragraph, no headings) opened
// in the attachment preview must fill the dialog at a reading measure. It used
// to land in the reader's empty 13rem rail track and hyphenate every line
// (#6588). Real reader component and styles, synthetic content.
let reader: string;
const styles = [
  "src/styles/globals/foundations.css",
  "src/styles/globals/themes.css",
  "src/styles/globals/primitives.css",
  "src/styles/document-reader.css",
  "src/styles/chat-attachment-reader.css",
].map((file) => readFileSync(file, "utf8")).join("\n");

test.beforeAll(async () => {
  const result = await build({
    stdin: {
      contents: `
        import React from "react";
        import { createRoot } from "react-dom/client";
        import { DocumentReader } from "./src/components/document-reader";
        import { LiveRegionProvider } from "./src/components/ui/live-region";
        const document = {
          title: "agent-pr-reviewer-follow-up",
          lede: "A question for code reviewers: what is the best question you have asked on an AI-assisted pull request? In our checkout example, it was what happens if the payment goes through but the confirmation never arrives. I would love to hear yours, especially what the answer changed.",
          sections: [],
        };
        createRoot(window.document.getElementById("root")).render(
          <LiveRegionProvider>
            <div className="chat-attachment-lightbox chat-attachment-lightbox--document">
              <div className="chat-attachment-reader">
                <DocumentReader document={document} navigation="rail" kicker="Markdown attachment"
                  collapsibleSections={false} renderLede={(text) => <p>{text}</p>} renderBlock={() => null} />
              </div>
            </div>
          </LiveRegionProvider>
        );
      `,
      resolveDir: process.cwd(),
      loader: "tsx",
    },
    bundle: true,
    write: false,
    platform: "browser",
    format: "iife",
    jsx: "automatic",
    tsconfig: "tsconfig.json",
    loader: { ".css": "empty" },
    define: { "process.env.NODE_ENV": '"production"' },
  });
  reader = result.outputFiles[0].text;
});

test("a sectionless Markdown attachment fills the preview at a reading measure", async ({ page }) => {
  await page.setContent(`<html data-theme="coven" data-mode="dark"><style>${styles}
    * { box-sizing:border-box; }
    html,body { margin:0; background:var(--bg-base); color:var(--text-primary); font-family:system-ui; }
    .chat-attachment-lightbox { display:flex; flex-direction:column; margin:var(--space-4) auto; }
  </style><div id="root"></div></html>`);
  await page.evaluate(() => {
    window.fetch = async () => new Response(JSON.stringify({ ok: true, preferences: {} }), {
      headers: { "content-type": "application/json" },
    });
  });
  await page.addScriptTag({ content: reader });
  await expect(page.locator(".document-reader__title")).toHaveText("agent-pr-reviewer-follow-up");
  await expect(page.locator(".document-reader__toc")).toHaveCount(0);

  for (const width of [1440, 900, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const geometry = await page.evaluate(() => {
      const pane = document.querySelector(".document-reader__scroll")!.getBoundingClientRect();
      const dialog = document.querySelector(".chat-attachment-lightbox")!.getBoundingClientRect();
      const column = document.querySelector(".document-reader__column")!.getBoundingClientRect();
      const title = document.querySelector(".document-reader__title")!;
      const range = document.createRange();
      range.selectNodeContents(title);
      return {
        pane: pane.width,
        dialog: dialog.width,
        column: column.width,
        columnCenter: column.left + column.width / 2,
        paneCenter: pane.left + pane.width / 2,
        titleLines: range.getClientRects().length,
      };
    });
    // The scroll pane spans the whole dialog: no empty rail track beside it.
    expect(geometry.pane, `pane at ${width}`).toBeGreaterThanOrEqual(geometry.dialog - 2);
    // Prose is centered and wide enough to read, not a ~150px strip.
    expect(Math.abs(geometry.columnCenter - geometry.paneCenter), `centered at ${width}`).toBeLessThanOrEqual(2);
    expect(geometry.column, `column at ${width}`).toBeGreaterThan(width >= 900 ? 500 : 300);
    // A desktop title fits on one or two lines instead of one syllable a line.
    if (width >= 900) expect(geometry.titleLines, `title lines at ${width}`).toBeLessThanOrEqual(2);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
});
