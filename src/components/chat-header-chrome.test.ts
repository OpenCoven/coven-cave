// @ts-nocheck
import { readChatViewSource } from "./chat-view/chat-view-source.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const chatView = [
  readChatViewSource(),
  readFileSync(new URL("./chat-view/chat-header.tsx", import.meta.url), "utf8"),
].join("\n");
const groupChatView = readFileSync(new URL("./group-chat-view.tsx", import.meta.url), "utf8");
const rosterPopover = readFileSync(
  new URL("./coven-roster-popover.tsx", import.meta.url),
  "utf8",
);
const sessionHeader = readFileSync(new URL("./chat-session-header.tsx", import.meta.url), "utf8");
const activityCss = readFileSync(new URL("../styles/cave-chat/activity.css", import.meta.url), "utf8");

assert.doesNotMatch(
  chatView,
  /from "@\/components\/chat-participants"|<ChatParticipants\b/,
  "solo Chat must not render the participant identity/add cluster in its header",
);
assert.doesNotMatch(
  activityCss,
  /\.cave-chat-participants(?:__[\w-]+)?\b/,
  "the removed participant cluster must not leave dead CSS behind",
);
assert.match(
  chatView,
  /const promotableFamiliars = useMemo\([\s\S]{0,300}?addableFamiliars\(familiars, familiar\.id\)[\s\S]{0,200}?\[familiar\.id, familiars\]/,
  "solo Chat must derive one stable eligible-familiar set for every promotion affordance",
);
assert.match(
  chatView,
  /<SessionOverflowMenu[\s\S]{0,900}?promotableFamiliars=\{promotableFamiliars\}[\s\S]{0,300}?onPromoteToCoven=\{promoteToCoven\}/,
  "Session options must receive the accessible promotion candidates and existing mutation",
);
assert.match(
  sessionHeader,
  /<PopoverBody role="menu" ariaLabel="Chat options">[\s\S]*promotableFamiliars\.length > 0[\s\S]*<CovenSubmenu\s+familiars=\{promotableFamiliars\}/,
  "Session options must expose coven promotion as one submenu row (#6927 item 2)",
);
assert.match(
  sessionHeader,
  /<PopoverSubmenu\s+icon="ph:users-three"\s+label="Start a coven with…"\s+hint=\{familiars\.length\}/,
  "the coven submenu row is named and shows how many familiars it holds",
);
assert.match(
  sessionHeader,
  /const COVEN_SEARCH_THRESHOLD = 8;[\s\S]*const searchable = familiars\.length > COVEN_SEARCH_THRESHOLD;[\s\S]*panelRole=\{searchable \? "dialog" : "menu"\}/,
  "the coven submenu gains a search field (and a dialog panel) above eight familiars",
);
assert.match(
  sessionHeader,
  /useMenuKeyboard\(open, setSessionMenuOpen\)[\s\S]*onPointerDown=\{onTriggerPointerDown\}[\s\S]*onKeyDown=\{onTriggerKeyDown\}[\s\S]*<div ref=\{menuRef\} onKeyDown=\{onBodyKeyDown\}>/,
  "Session options applies shared menu keyboard behavior with its controlled opener",
);
assert.match(
  sessionHeader,
  /const setSessionMenuOpen = useCallback\(\(next: boolean\) => \{\s*if \(next\) setProjectPickerOpen\(false\);\s*setOpen\(next\);\s*\}, \[\]\);/,
  "Session options must use one controlled opener that closes the shared project picker first",
);
assert.match(
  sessionHeader,
  /onClick=\{\(\) => \{\s*setSessionMenuOpen\(!open\);/,
  "pointer activation uses the same controlled Session options opener",
);
assert.match(
  sessionHeader,
  /<CovenSubmenu[\s\S]{0,200}?onPick=\{\(id\) => \{\s*close\(\);\s*onPromoteToCoven\(id\);\s*\}\}[\s\S]*shown\.map\(\(candidate\) => \([\s\S]{0,100}?<PopoverItem[\s\S]{0,100}?leading=\{<span aria-hidden><FamiliarIcon familiar=\{candidate\} size="sm" \/><\/span>\}[\s\S]{0,200}?onSelect=\{\(\) => onPick\(candidate\.id\)\}[\s\S]{0,100}?\{candidate\.display_name\}/,
  "each eligible familiar must have a decorative icon and close Session options before promotion",
);
assert.match(
  chatView,
  /const handleFamiliarDrop = (?:useCallback\()?\([\s\S]{0,1000}?promoteToCoven\(dropped\)/,
  "dragging a familiar into a solo Chat must still promote it to a coven",
);
assert.match(
  chatView,
  /className="cave-chat-transcript[^\"]*"[\s\S]{0,500}?onDrop=\{!offlineReadOnly && familiarDrag \? handleFamiliarDrop : undefined\}/,
  "the writable solo transcript must retain the familiar-drop handler binding",
);
assert.match(
  chatView,
  /saveGroups\(groups\);\s*\n\s*markCovenTabPending\(\);\s*\n\s*markCovenGroupPending\(group\.id\);\s*\n\s*window\.dispatchEvent\(new CustomEvent\(CHAT_OPEN_COVEN_EVENT\)\);/,
  "solo promotion must persist the coven and hand off to its tab",
);
// The header's roster trigger opens the participant picker. It replaced a
// dashed "+ Add" pill: the same popover now also carries order and the
// in-the-next-run switch, so one trigger owns the whole roster.
assert.match(
  groupChatView,
  /<button[\s\S]{0,400}?className="coven-tab__roster-trigger focus-ring"[\s\S]{0,300}?onClick=\{\(\) => setPickerOpen\(\(v\) => !v\)\}/,
  "Group chat's roster control must open its picker",
);
assert.match(
  groupChatView,
  /<CovenRosterPopover[\s\S]{0,600}?onAdd=\{toggleParticipant\}[\s\S]{0,200}?onRemove=\{toggleParticipant\}/,
  "Group chat's picker rows must toggle the selected familiar",
);
assert.match(
  rosterPopover,
  /onClick=\{\(\) => onAdd\(familiar\.id\)\}/,
  "the roster's Add rows call through to the membership toggle",
);

console.log("chat-header-chrome.test.ts: ok");

// Delete is the menu's last item, alone (#6927). The guidance row and the
// coven list render before the danger section, never after it.
assert.match(
  sessionHeader,
  /<CovenSubmenu[\s\S]*?dangerSections\.map\([\s\S]*?<\/PopoverBody>/,
  "the danger section renders after the coven list, at the end of the menu",
);
assert.match(
  sessionHeader,
  /const leadingSections = sections\.filter\(\(section\) => !section\.some\(\(item\) => item\.danger\)\)/,
  "every non-destructive section renders before the coven list",
);
