import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const source = readFileSync(new URL("./workspace.tsx", import.meta.url), "utf8");

test("workspace stores normalized split pane requests", () => {
  assert.match(source, /import \{[\s\S]*normalizeWorkspacePaneRequest[\s\S]*workspacePaneRequestKey[\s\S]*\} from "@\/lib\/workspace-pane-request"/);
  assert.match(source, /useState<WorkspacePaneRequest\[\]>\(\[\]\)/);
  assert.match(source, /normalizeWorkspacePaneRequest\(nextPaneInstanceId\(\), m\)/);
  assert.match(source, /addSecondaryWorkspaceTile\(prev, target, workspacePaneRequestKey\)/);
  assert.doesNotMatch(source, /type SplitTarget/);
});

test("workspace titles and split state derive from the page registry", () => {
  assert.match(source, /workspacePageDefinition\(request\.requestedPageId\)/);
  assert.match(source, /import \{ statusContextPolicy \} from "@\/lib\/workspace-destination-policy";/);
  assert.match(source, /const primaryStatusPageId = primaryPaneRequest\?\.requestedPageId \?\? mode;/);
  assert.match(source, /const statusBarVisibility = statusContextPolicy\(primaryStatusPageId\);/);
  assert.match(source, /const primaryDefinition = workspacePageDefinition\(primaryStatusPageId\);/);
  assert.match(
    source,
    /<WorkspacePanePage[\s\S]*instanceId="workspace-primary"[\s\S]*landmark=\{primaryDefinition\?\.landmark \?\? "Workspace"\}/,
  );
  assert.match(
    source,
    /<div className="min-h-0 min-w-0 flex-1">\{primaryDetail\}<\/div>\s*\{firstProjectGateOpen \? null : statusBar\}/,
  );
  assert.match(source, /renderSurface\(request\.pageId, \{ variant: request\.variant, instanceId: request\.instanceId \}\)/);
  assert.doesNotMatch(source, /const WORKSPACE_MODE_TITLES: Record/);
});

test("workspace deep links use the same pane request path for both sides", () => {
  assert.match(source, /const \[primaryPaneRequest, setPrimaryPaneRequest\] = useState<WorkspacePaneRequest \| null>\(null\)/);
  assert.match(source, /readModeParam\(\)[\s\S]*readSplitPageParam\(\)/);
  assert.match(source, /normalizeWorkspacePaneRequest\("workspace-primary-link", target\)/);
  assert.match(source, /normalizeWorkspacePaneRequest\("workspace-secondary-link", splitTarget\)/);
  assert.match(source, /renderPaneRequest\(primaryPaneRequest, \(\) => setPrimaryPaneRequest\(null\)\)/);
  assert.match(source, /primaryPaneRequestRef\.current = primaryPaneRequest/);
  assert.match(source, /const primary = primaryPaneRequestRef\.current[\s\S]*normalizeWorkspacePaneRequest\("primary", modeRef\.current\)/);
});

test("surfaces with a visible h1 replace the shell's hidden one (#6781)", () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
  // The shell wraps the primary pane so a surface can claim the page heading.
  assert.match(source, /import \{ WorkspacePageHeading \} from "@\/components\/page-heading";/);
  assert.match(
    source,
    /<WorkspacePageHeading\s+title=\{primaryDefinition\?\.title \?\? "CovenCave"\}\s+surfaceOwnsHeading=\{primaryDefinition\?\.heading === "surface" && !firstProjectGateOpen\}\s*>[\s\S]*?\{detailContent\}[\s\S]*?<\/WorkspacePageHeading>/,
  );
  assert.doesNotMatch(source, /<h1 className="sr-only">\{primaryDefinition/);

  // Memories always draws an h1: the "Memories" title or, in focus reading,
  // the document's title. Narrow panes hide the title visually, not from
  // assistive technology, so the page never loses its heading.
  assert.match(read("./grimoire-view.tsx"), /useOwnPageHeading\(\);/);
  const narrowTitle = /\.grimoire-header \.surface-compact-title \{\s*position: absolute;[\s\S]*?clip: rect\(0, 0, 0, 0\);[\s\S]*?\}/;
  assert.match(read("../styles/memory-exploration.css"), narrowTitle);
  assert.match(read("../styles/grimoire-launcher.css"), narrowTitle);
  assert.doesNotMatch(read("../styles/memory-exploration.css"), /\.surface-compact-title \{ display: none; \}/);
  assert.doesNotMatch(read("../styles/grimoire-launcher.css"), /\.surface-compact-title,\s*\n\s*\.grimoire-header \.surface-compact-search \{\s*display: none;/);

  // Routines' title lives in the list column, which an open detail hides on
  // phones (below md) and when a cron detail is expanded.
  const automations = read("./automations-view.tsx");
  assert.match(automations, /const listColumnBesideDetail = useMediaQuery\("\(min-width: 48rem\)"\);/);
  assert.match(automations, /useOwnPageHeading\(!detailOpen \|\| \(!cronDetailExpanded && listColumnBesideDetail\)\);/);
  assert.match(automations, /\$\{detailOpen \? \(cronDetailExpanded \? "hidden" : "hidden md:flex"\) : "flex"\}/);

  // The Chats list shows its h1 only outside the compact layout.
  const chatList = read("./chat-list.tsx");
  assert.match(chatList, /useOwnPageHeading\(!compact\);/);
  assert.match(chatList, /\{!compact && \(\s*<div className="chat-list-heading[^"]*">\s*<h1 className="chat-sessions-title/);
});
