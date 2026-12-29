// @ts-nocheck
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Projects is a section of the Familiar page (#6731). Chat is conversations
// only, and every entry point goes through one helper.
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const surface = read("./chat-surface.tsx");
const familiar = read("./chat-familiar-capabilities.tsx");
const settings = read("./familiar-tab-settings.tsx");
const projectsView = read("./projects-view.tsx");
const workspace = read("./workspace.tsx");
const boardInspector = read("./board-inspector.tsx");
const chatView = [
  read("./chat-view.tsx"),
  read("./chat-view/chat-overlays.tsx"),
].join("\n");
const events = read("../lib/familiar-projects-events.ts");
const chatEvents = read("../lib/chat-tab-events.ts");
const css = read("../styles/familiar-tab.css");

// ── One home ─────────────────────────────────────────────────────────────────
assert.match(events, /FAMILIAR_OPEN_PROJECTS_EVENT = "cave:familiar-open-projects"/, "the open event names the Familiar page");
assert.match(events, /PROJECTS_FOCUS_PROJECT_EVENT = "cave:projects-focus-project"/, "the focus event names the console");
assert.doesNotMatch(chatEvents, /PROJECTS_EVENT|FOCUS_PROJECT|ProjectsTabPending|ProjectFocus/, "the chat tab events module no longer carries Projects handoffs");
assert.doesNotMatch(
  [surface, familiar, settings, projectsView, workspace, boardInspector, chatView].join("\n"),
  /CHAT_OPEN_PROJECTS_EVENT|CHAT_FOCUS_PROJECT_EVENT|markProjectsTabPending|consumeProjectsTabPending/,
  "no caller still speaks the retired Chat → Projects protocol",
);

// ── Chat no longer hosts it ──────────────────────────────────────────────────
assert.doesNotMatch(surface, /ProjectsView/, "Chat does not mount the Projects console");
assert.doesNotMatch(surface, /\{\s*id:\s*"projects",\s*label:\s*"Projects"\s*\}/, "Chat has no Projects tab");
assert.doesNotMatch(surface, /startProjectChat/, "the console's unused new-chat bridge is gone with it");
assert.doesNotMatch(surface, /CHAT_SECTION_ITEMS|PageTabs/, "with one section left, Chat has no section tablist");
assert.match(
  surface,
  /if \(scope === "projects"\) \{\s*setScope\("conversation"\);\s*openFamiliarProjects\(\);/,
  "a restored projects scope redirects to Familiar → Projects",
);
assert.match(
  surface,
  /hasFamiliarSettingsPending\(\) \|\| hasFamiliarProjectsPending\(\) \|\| scope === "familiar"[\s\S]{0,200}?mode: "familiar"/,
  "a pending Projects latch sends a mounting Chat to the Familiar page, which consumes it",
);
assert.doesNotMatch(surface, /consumeFamiliarProjectsPending/, "Chat never consumes the latch: the Familiar page does");
assert.match(
  workspace,
  /if \(next === "chat"\) \{[\s\S]{0,260}?hasFamiliarSettingsPending\(\) \|\| hasFamiliarProjectsPending\(\)[\s\S]{0,80}?commitMode\("familiar"\)/,
  "the Workspace mode choke point applies the same redirect",
);

// ── Familiar hosts it ────────────────────────────────────────────────────────
assert.match(familiar, /type FamiliarSectionId = "identity" \| "skills" \| "mcp" \| "projects" \| "settings";/, "Projects is a Familiar section");
assert.match(
  familiar,
  /\{ id: "mcp", label: "Connectors" \},\s*\{ id: "projects", label: "Projects" \},\s*\{ id: "settings", label: "Studio" \},/,
  "the Projects tab sits between MCP and Studio",
);
assert.match(familiar, /import \{ ProjectsView \} from "@\/components\/lazy-surfaces"/, "the console stays a lazy chunk");
assert.match(
  familiar,
  /section === "projects" \? \([\s\S]{0,260}?<ProjectsView familiars=\{familiars\} activeFamiliarId=\{familiar\.id\} lockFamiliar \/>/,
  "the page's familiar drives the console, which shows no picker of its own",
);
assert.match(familiar, /settingsOpen=\{section === "settings" \|\| section === "projects"\}/, "the hero gives Projects the same room it gives Settings");
assert.match(
  familiar,
  /const open = \(event\?: Event\) => \{\s*const pending = consumeFamiliarProjectsPending\(\);[\s\S]{0,400}?\};\s*open\(\);\s*window\.addEventListener\(FAMILIAR_OPEN_PROJECTS_EVENT, open\);/,
  "the latch is consumed on mount and by the live event, as the Skills latch is",
);
assert.match(
  familiar,
  /requestedFamiliarId && pageFamiliarId && requestedFamiliarId !== pageFamiliarId\) \{\s*onFamiliarScopeChange\(requestedFamiliarId, \{ preserveSurface: true \}\);/,
  "a request about another familiar moves the page to that familiar",
);
assert.match(
  familiar,
  /projectsRequest=\{!requestedFamiliarId \|\| requestedFamiliarId === detailFamiliar\.id \? projectsRequest : null\}/,
  "Projects opens only once the page is on the requested familiar",
);
assert.match(
  familiar,
  /if \(target\.tab === "projects"\) \{\s*setSection\("projects"\);\s*return;/,
  "a stored projects Settings target selects the Projects section",
);
// Not on one familiar: Projects stays reachable, with its own picker.
assert.match(familiar, /function FamiliarRosterSections\(/, "the roster states share one sectioned shell");
assert.match(
  familiar,
  /\{ id: "familiars", label: "Familiars" \},\s*\{ id: "projects", label: "Projects" \},/,
  "the roster shell offers Familiars and Projects",
);
assert.match(
  familiar,
  /<ProjectsView familiars=\{familiars\} activeFamiliarId=\{projectsFamiliarId\} \/>/,
  "without a page familiar the console keeps its picker",
);
assert.equal(familiar.match(/<FamiliarRosterSections /g)?.length, 2, "all/subset and the empty roster both get the shell");
// The sidebar is the console's familiar picker on this page.
assert.equal(familiar.match(/startOnProjects=\{projectsOpen\}/g)?.length, 3, "Projects stays open across a familiar switch, in every shell");
assert.match(familiar, /useEffect\(\(\) => \{ onProjectsOpenChange\?\.\(section === "projects"\); \}, \[section, onProjectsOpenChange\]\);/, "the page reports whether Projects is on screen");

// ── The console can be hosted ────────────────────────────────────────────────
assert.match(projectsView, /lockFamiliar\?: boolean;/, "the console takes a lock from its host");
assert.equal(projectsView.match(/!lockFamiliar && familiars\.length > 0 && familiar \?/g)?.length, 2, "both pickers (Access and Activity) hide when locked");
assert.match(projectsView, /const ProjectsTitle = lockFamiliar \? "h3" : "h2";/, "the title is a section heading under the familiar's name");
assert.doesNotMatch(projectsView, /onNewChat|onSessionsChanged|onSessionsDeleted|SessionRow/, "the console's unused chat props are gone");
assert.match(css, /\.familiar-tab__section\[data-section="projects"\] \{\s*overflow: hidden;/, "the section hands the console its height instead of nesting a scroller");
assert.match(css, /\.familiar-tab__section\[data-section="projects"\] > \.projects-access \{[^}]*flex: 1;[^}]*background: transparent;/, "the hosted console fills the section over the page backdrop");

// ── Seven entry points, one helper ───────────────────────────────────────────
assert.match(workspace, /if \(e\.key === "9"\) \{\s*e\.preventDefault\(\);\s*openFamiliarProjects\(\);/, "⌘9");
assert.match(workspace, /case "\/projects":\s*openFamiliarProjects\(\);/, "/projects");
assert.match(workspace, /intent\.kind === "open-project"[\s\S]{0,520}?openFamiliarProjects\(\{ root: intent\.root \}\);/, "global search project results");
assert.match(boardInspector, /function openProjectsSurface\(\) \{[\s\S]{0,240}?openFamiliarProjects\(\);/, "Board inspector");
assert.match(chatView, /onOpenProjectAccess: \(\) => openFamiliarProjects\(\{ familiarId: familiar\.id \}\),/, "an access refusal, for the chat's familiar");
assert.match(chatView, /projectsFixNeeded\s*\? \(\) => openFamiliarProjects\(\{ familiarId: familiar\.id \}\)/, "a project that needs fixing");
assert.match(
  chatView,
  /projectsRetryCarry\.save\([\s\S]{0,1400}?openFamiliarProjects\(\{ root, familiarId: familiar\.id \}\);/,
  "a private-state refusal saves the Retry carry, then opens the project's row",
);
assert.match(settings, /if \(initialTab === "projects"\) onOpenProjects\?\.\(\);/, "a projects Settings target is an in-page section switch");
assert.match(familiar, /onOpenProjects=\{openProjectsSection\}/, "the Familiar page wires that switch");

// ── Retry survives the visit ─────────────────────────────────────────────────
assert.match(
  surface,
  /useState<ProjectsRetryRoute \| null>\(\(\) => readProjectsRetryRoute\(\)\)/,
  "Chat reads the retry route when it mounts, since the visit to Projects unmounted it",
);
assert.match(
  surface,
  /initialProjectsRetryRoute=\{readProjectsRetryRoute\(\) === projectsRetryRoute \? projectsRetryRoute : null\}/,
  "a carry that was used or dropped since is not replayed",
);

console.log("familiar-projects-section.test.ts: ok");
