import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

test("the first-project gate is a detail-scoped dialog with no dismiss path", () => {
  const src = read("./first-project-gate.tsx");
  assert.doesNotMatch(src, /import \{ createPortal \} from "react-dom"/, "does not portal to document.body");
  assert.match(src, /if \(!open\) return null;/, "visibility is controlled entirely by Workspace policy");
  assert.doesNotMatch(src, /const visible = open \|\| Boolean\(pendingGrant\);/, "pending retry no longer bypasses Workspace policy locally");
  assert.match(src, /<section[\s\S]*role="dialog"[\s\S]*aria-modal="true"[\s\S]*aria-labelledby=\{titleId\}[\s\S]*aria-describedby=\{copyId\}/, "renders a labelled, described dialog scoped to the detail pane (#5528)");
  assert.match(src, /useFocusTrap\(open, dialogRef, \{\s*focusFirst: false,\s*restoreFocus: \(\) => !leavingForTasksRef\.current,\s*\}\)/, "Tab stays inside the gate; leaving for Tasks doesn't hand focus back to <body>");
  assert.match(src, /\[background:var\(--backdrop-scrim\)\]/, "the scrim is the shared token, not a raw color");
  assert.doesNotMatch(src, /bg-black\//, "no raw black scrim");
  assert.match(src, /onOpenTasks \? \([\s\S]*?Open Tasks[\s\S]*?\) : null/, "keyboard users have an in-gate way out");
  assert.match(
    src,
    /const frame = window\.requestAnimationFrame\(\(\) => \{\s*wasVisibleRef\.current = true;\s*initialFocusTarget\?\.focus/,
    "initial focus is only marked done once it lands, so a cancelled frame retries",
  );
  assert.match(src, /className="absolute inset-0[^\"]*"/, "covers only the detail area, not the whole viewport");
  assert.doesNotMatch(src, /className="fixed inset-0/, "does not use a viewport-fixed scrim");
  assert.match(src, /aria-hidden=\{pickerOpen \|\| undefined\}/, "hides the underlying gate subtree from assistive tech while the picker is open");
  assert.match(src, /inert=\{pickerOpen \|\| undefined\}/, "makes the underlying gate subtree inert while the picker is open");
  assert.doesNotMatch(src, />\s*Close\s*</, "does not offer a close button");
  assert.doesNotMatch(src, />\s*Cancel\s*</, "does not offer a cancel button");
  assert.doesNotMatch(src, />\s*Skip\s*</, "does not offer a skip action");
});

test("the gate copy explains when a project is required", () => {
  const src = read("./first-project-gate.tsx");
  assert.match(src, /Create your first project/, "the no-project state names the first-project task directly");
  assert.match(src, /Give this familiar project access/, "an existing project gets an explicit access-recovery state");
  assert.match(src, /This action requires a project/, "copy explains the requirement for the requested operation");
  assert.match(src, /Grant access so this familiar can use it in chat/, "registered-but-inaccessible projects are explained truthfully");
});

test("the gate stays prop-driven and focuses the correct first control on first visibility", () => {
  const src = read("./first-project-gate.tsx");
  assert.match(
    src,
    /type FirstProjectGateProps = \{[\s\S]*open: boolean;[\s\S]*familiarId: string \| null;[\s\S]*pendingGrant: PendingFirstProjectAccessSnapshot \| null;[\s\S]*onPendingGrantChange: \(snapshot: PendingFirstProjectAccessSnapshot \| null\) => void;[\s\S]*loadingProjects: boolean;[\s\S]*projectsError: string \| null;[\s\S]*registeredProjects: CaveProject\[\];[\s\S]*createProjectOrThrow: \(\s*name: string,\s*root: string,\s*options\?: CreateProjectOptions,\s*\) => Promise<CaveProject>;\s*reloadProjects: \(\) => void;/,
    "the gate stays prop-driven with the required integration fields",
  );
  assert.match(src, /const nameInputRef = useRef<HTMLInputElement \| null>\(null\);/, "keeps a stable ref for the project-name field");
  assert.match(src, /const submitButtonRef = useRef<HTMLButtonElement \| null>\(null\);/, "keeps a stable ref for the primary action");
  assert.match(
    src,
    /if \(!open\) \{\s*wasVisibleRef\.current = false;\s*return;\s*\}\s*if \(wasVisibleRef\.current\) return;/,
    "the focus helper only runs on a false-to-true visibility transition",
  );
  assert.match(
    src,
    /const initialFocusTarget = lockedProject \? submitButtonRef\.current : nameInputRef\.current;[\s\S]*window\.requestAnimationFrame\(\(\) => \{\s*wasVisibleRef\.current = true;\s*initialFocusTarget\?\.focus\(\{ preventScroll: true \}\);\s*\}\);/,
    "requestAnimationFrame restores initial focus to a grant or retry action when a project is selected, otherwise the name field",
  );
  assert.match(src, /ref=\{nameInputRef\}/, "the stable focus ref is wired to the project-name input");
  assert.match(src, /ref=\{submitButtonRef\}/, "the stable submit ref is wired to the primary action");
  assert.doesNotMatch(src, /autoFocus/, "initial focus no longer depends on DOM-order-sensitive autoFocus");
});

test("the registered-project default never overwrites an explicit create-new selection", () => {
  const src = read("./first-project-gate.tsx");
  assert.match(
    src,
    /const existingProjectSelectionInitializedRef = useRef\(false\);/,
    "tracks whether the automatic existing-project default has already run",
  );
  assert.match(
    src,
    /if \(registeredProject \|\| availableProjects\.length === 0 \|\| existingProjectSelectionInitializedRef\.current\) return;\s*existingProjectSelectionInitializedRef\.current = true;\s*setSelectedExistingProjectId\(availableProjects\[0\]!\.id\);/,
    "defaults once when projects arrive, then preserves the explicit empty create-new option",
  );
  assert.doesNotMatch(
    src,
    /registeredProject \|\| selectedExistingProjectId \|\| availableProjects\.length === 0/,
    "does not mistake the intentional empty select value for an uninitialized selection",
  );
});

test("workspace wires the first-project gate through pending-aware policy and renders it inside the detail area", () => {
  const src = read("./workspace.tsx");
  assert.match(src, /import \{ FirstProjectGate \} from "@\/components\/first-project-gate";/, "workspace eagerly imports the first-project gate");
  assert.match(src, /import \{ useProjects \} from "@\/lib\/use-projects";/, "workspace eagerly imports useProjects");
  assert.match(src, /import \{ useArchivedFamiliars \} from "@\/lib\/cave-familiar-archive";/, "workspace reuses the archived familiar filter for the gate target");
  assert.match(src, /import \{ resolveFirstProjectGatePolicy \} from "@\/lib\/first-project-gate-policy";/, "workspace uses a shared gate policy helper");
  assert.match(
    src,
    /import \{[\s\S]*clearPendingFirstProjectAccessSnapshot,[\s\S]*readPendingFirstProjectAccessSnapshot,[\s\S]*resolvePendingFirstProjectAccessSnapshot,[\s\S]*type PendingFirstProjectAccessSnapshot,[\s\S]*\} from "@\/lib\/first-project-gate-retry";/,
    "workspace owns pending retry hydration and reconciliation",
  );
  assert.match(
    src,
    /const \{\s*projects: registeredProjects,\s*loading: projectsLoading,\s*error: projectsError,\s*loadedSuccessfully: projectsLoadedSuccessfully,\s*reload: reloadProjects,\s*createProjectOrThrow,\s*\} = useProjects\(\);/,
    "workspace destructures the unscoped projects hook with collision-safe names",
  );
  assert.match(src, /const onboardingResolved = true;/, "Workspace only mounts after the server resolves startup onboarding");
  assert.match(src, /const \[projectsInitiallyResolved, setProjectsInitiallyResolved\] = useState\(false\);/, "project-load resolution starts false");
  assert.match(src, /const archivedFamiliars = useArchivedFamiliars\(\);/, "workspace reads the archived familiar map");
  assert.match(
    src,
    /const visibleFamiliars = useMemo\(\s*\(\) => familiars\.filter\(\(familiar\) => !\(familiar\.id in archivedFamiliars\)\),\s*\[familiars, archivedFamiliars\],\s*\);/,
    "workspace derives the non-archived familiar list for gate targeting",
  );
  assert.match(
    src,
    /const \[pendingFirstProjectGrant, setPendingFirstProjectGrant\] = useState<PendingFirstProjectAccessSnapshot \| null>\(\(\) => readPendingFirstProjectAccessSnapshot\(\)\);/,
    "workspace initializes pending retry state from safe storage",
  );
  assert.match(
    src,
    /const canReconcilePendingFirstProjectGrant = familiarsLoaded && familiarRosterLoadedSuccessfully && projectsLoadedSuccessfully;/,
    "pending retry reconciliation waits for both the roster and a successful unscoped projects load",
  );
  assert.match(
    src,
    /const reconciledPendingFirstProjectGrant = resolvePendingFirstProjectAccessSnapshot\(\{[\s\S]*snapshot: pendingFirstProjectGrant,[\s\S]*projects: registeredProjects,[\s\S]*visibleFamiliars,[\s\S]*familiarsLoaded,[\s\S]*familiarRosterLoadedSuccessfully,[\s\S]*projectsLoadedSuccessfully,[\s\S]*\}\);/,
    "workspace preserves pending retries through failed project loads, then reconciles them once the unscoped projects list succeeds",
  );
  assert.match(
    src,
    /useEffect\(\(\) => \{\s*if \(!canReconcilePendingFirstProjectGrant \|\| !pendingFirstProjectGrant \|\| reconciledPendingFirstProjectGrant\) return;[\s\S]*clearPendingFirstProjectAccessSnapshot\(\);[\s\S]*setPendingFirstProjectGrant\(null\);[\s\S]*\}, \[canReconcilePendingFirstProjectGrant, pendingFirstProjectGrant, reconciledPendingFirstProjectGrant\]\);/,
    "stale pending retries are cleared once the live projects+roster prove the target is gone",
  );
  assert.match(
    src,
    /const \{[\s\S]*open: legacyFirstProjectGateOpen,[\s\S]*familiarId: projectGateFamiliarId,[\s\S]*\} = resolveFirstProjectGatePolicy\(\{[\s\S]*pendingGrant: reconciledPendingFirstProjectGrant,[\s\S]*\}\);/,
    "workspace delegates project-gate access and actor selection to the shared policy",
  );
  assert.match(
    src,
    /const firstProjectGateOpen = Boolean\(reconciledPendingFirstProjectGrant\) && legacyFirstProjectGateOpen && firstUse.loaded/,
    "an existing pending grant still opens the repair gate",
  );
  assert.match(
    src,
    /<FirstProjectGate[\s\S]*familiarId=\{projectGateFamiliarId\}[\s\S]*pendingGrant=\{reconciledPendingFirstProjectGrant\}[\s\S]*onPendingGrantChange=\{setPendingFirstProjectGrant\}[\s\S]*loadingProjects=\{projectsLoading\}[\s\S]*projectsError=\{projectsError\}[\s\S]*createProjectOrThrow=\{createProjectOrThrow\}[\s\S]*reloadProjects=\{reloadProjects\}/,
    "workspace passes the policy target, reconciled pending retry, and update callback into the gate",
  );
  assert.match(
    src,
    /const detailContent = renderSurface\(mode\);[\s\S]*const defaultDetail = \([\s\S]*\{firstProjectGateOpen \? \([\s\S]*<FirstProjectGate[\s\S]*\) : null\}[\s\S]*<div[\s\S]*className="workspace-detail-content flex h-full min-h-0 min-w-0 flex-1 flex-col"[\s\S]*aria-hidden=\{firstProjectGateOpen \? true : undefined\}[\s\S]*inert=\{firstProjectGateOpen \|\| undefined\}[\s\S]*>[\s\S]*?\{detailContent\}\s*<\/div>[\s\S]*<\/div>/,
    "workspace renders the gate as an absolute sibling overlay and puts the underlying surface inside an inert, full-height wrapper",
  );
  assert.match(src, /mode === "chat" \? \(\s*<ChatSurface/, "Chat stays a direct render branch");
  assert.match(src, /mode === "browser" \? \(\s*<BrowserPane/, "Browser stays a direct render branch");
  assert.doesNotMatch(src, /<HomeComposer/, "the legacy gate does not mount Home");
  assert.doesNotMatch(
    src,
    /\{\(onboardingOpen \|\| onboardingMounted\) && \([\s\S]*<OnboardingOverlay[\s\S]*\)\}\s*\n\s*<FirstProjectGate/,
    "the gate no longer lives beside the global onboarding overlays",
  );
});

test("workspace setup loads only when its guide opens or its nudge has something to say (#6813)", () => {
  const workspace = read("./workspace.tsx");
  const provider = read("./first-use-provider.tsx");
  const guide = read("./first-use-guide.tsx");
  assert.doesNotMatch(
    workspace,
    /import \{[^}]*\} from "@\/components\/first-use-guide";/,
    "workspace does not carry the setup guide in Home's first load",
  );
  assert.match(
    workspace,
    /const loadFirstUseGuide = \(\) => import\("@\/components\/first-use-guide"\);[\s\S]{0,400}const FirstUseGuide = lazy\([\s\S]{0,200}const FirstUseNudge = lazy\(/,
    "the guide and its nudge come from one lazily loaded module",
  );
  assert.match(
    workspace,
    /if \(firstUse\.open && !firstUseGuideMounted\) setFirstUseGuideMounted\(true\);/,
    "the guide mounts when it first opens and stays mounted",
  );
  assert.match(
    workspace,
    /\{firstUseGuideMounted \? \(\s*<Suspense fallback=\{null\}>\s*<FirstUseGuide/,
    "the guide renders only once mounted",
  );
  assert.match(
    workspace,
    /const firstUseNudgeWanted = !firstUseNudgeHidden\(firstUse\);[\s\S]*setupNotice=\{mode === "chat" && !activeChatSessionId && firstUseNudgeWanted \? <Suspense fallback=\{null\}><FirstUseNudge \/><\/Suspense> : null\}/,
    "the nudge is fetched only when it would show",
  );
  assert.match(provider, /export function firstUseNudgeHidden\(/, "the provider owns when the nudge is hidden");
  assert.match(
    guide,
    /export function FirstUseNudge\(\) \{[\s\S]{0,400}if \(firstUseNudgeHidden\(firstUse\)\) return null;/,
    "the nudge and the loader share one rule, so they cannot drift",
  );
});

test("the gate browses with native shell fallback and seeds the drafts from the chosen path", () => {
  const src = read("./first-project-gate.tsx");
  assert.match(
    src,
    /const DirectoryPickerModal = lazy\(\(\) =>\s*import\("@\/components\/directory-picker-modal"\)/,
    "loads the shared web directory picker when it is first opened (#6813)",
  );
  assert.doesNotMatch(src, /import \{ DirectoryPickerModal \} from/, "the gate does not carry the folder browser in its own bundle");
  assert.match(
    src,
    /if \(pickerOpen && !pickerMounted\) setPickerMounted\(true\);[\s\S]*\{pickerMounted \? \(\s*<Suspense fallback=\{null\}>\s*<DirectoryPickerModal/,
    "the folder browser mounts on its first opening and stays mounted",
  );
  assert.match(src, /import \{ isTauri \} from "@\/lib\/tauri-platform"/, "checks the current platform");
  assert.match(src, /invoke<string \| null>\("shell_pick_directory"\)/, "uses the native folder chooser in Tauri");
  assert.match(src, /catch \{[\s\S]*setPickerOpen\(true\);/, "falls back to the web directory picker if the native dialog fails");
  assert.match(src, /setRootDraft\(trimmed\);/, "picking a folder assigns the chosen absolute root draft directly");
  assert.match(src, /<DirectoryPickerModal[\s\S]*onSelect=\{\(dir\) => \{[\s\S]*setPickerOpen\(false\);[\s\S]*applyPickedRoot\(dir\);/, "web selection closes the picker and applies the chosen path");
  assert.match(src, /setNameDraft\(\(current\) => \(current\.trim\(\) \? current : pathBasename\(trimmed\)\)\);/, "picking a folder seeds the name only when the name draft is still empty");
});

test("the gate keeps drafts through failures, blocks blank or busy submits, and surfaces retryable alerts", () => {
  const src = read("./first-project-gate.tsx");
  assert.match(src, /import \{ addChatProject, type CreateProjectOptions \} from "@\/lib\/chat-add-project"/, "uses the shared register+grant helper");
  assert.match(src, /const project = await createProjectOrThrow\(name, root, options\);/, "forwards createProject options so addChatProject can suppress the creation-time registry emission");
  assert.match(
    src,
    /import \{[\s\S]*canPersistPendingFirstProjectAccessSnapshot,[\s\S]*clearPendingFirstProjectAccessSnapshot,[\s\S]*writePendingFirstProjectAccessSnapshot,[\s\S]*type PendingFirstProjectAccessSnapshot,[\s\S]*\} from "@\/lib\/first-project-gate-retry";/,
    "the gate uses shared helpers for pending-grant persistence",
  );
  assert.doesNotMatch(src, /useState<PendingFirstProjectAccessSnapshot \| null>\(\(\) => readPendingFirstProjectAccessSnapshot\(\)\);/, "pending-grant hydration now lives in Workspace");
  assert.match(src, /const registeredProject = pendingGrant\?\.project \?\? null;/, "derived locked fields come from the reconciled pending project snapshot");
  assert.match(src, /const submitFamiliarId = pendingGrant\?\.familiarId \?\? familiarId;/, "retries keep using the stored target familiar");
  assert.match(
    src,
    /const snapshot: PendingFirstProjectAccessSnapshot = \{\s*familiarId,\s*project: \{\s*id: project\.id,\s*name: project\.name,\s*root: project\.root,?\s*\},\s*\};[\s\S]*onPendingGrantChange\(snapshot\);[\s\S]*if \(!writePendingFirstProjectAccessSnapshot\(snapshot\)\) \{[\s\S]*throw new Error\(STORAGE_RETRY_ERROR\);[\s\S]*\}/,
    "create success keeps a sticky in-session snapshot and blocks the grant if persistence unexpectedly fails",
  );
  assert.match(src, /const submitName = lockedProject\?\.name \?\? nameDraft\.trim\(\);/, "retries use the stored project name instead of mutable drafts");
  assert.match(src, /const submitRoot = lockedProject\?\.root \?\? rootDraft\.trim\(\);/, "retries use the stored project root instead of mutable drafts");
  assert.match(
    src,
    /if \(submitFamiliarId && !pendingGrant && !lockedProject && !canPersistPendingFirstProjectAccessSnapshot\(\)\) \{[\s\S]*setSubmitError\(STORAGE_REQUIRED_ERROR\);[\s\S]*return;[\s\S]*\}/,
    "first-time create is blocked before project registration when session storage cannot durably hold the retry snapshot",
  );
  assert.match(
    src,
    /if \(submitFamiliarId && pendingGrant && !writePendingFirstProjectAccessSnapshot\(pendingGrant\)\) \{[\s\S]*setSubmitError\(STORAGE_RETRY_ERROR\);[\s\S]*return;[\s\S]*\}/,
    "retry access re-attempts persistence before the grant call and stays blocked when storage is still unavailable",
  );
  assert.match(src, /existingProjectId: lockedProject\?\.id/, "retries and existing-project grants use the registered id instead of creating a duplicate");
  assert.match(src, /name: submitName/, "passes the stored-or-drafted name through addChatProject");
  assert.match(src, /const createdProjectName = lockedProject\?\.name \?\? submitName;/, "success uses the existing project name when granting access");
  assert.match(src, /clearPendingFirstProjectAccessSnapshot\(\);[\s\S]*onPendingGrantChange\(null\);/, "success clears persisted retry state only after the grant succeeds");
  assert.match(
    src,
    /else \{\s*setSubmitError\(result\.error\);\s*setSubmitErrorCode\(result\.code \?\? null\);\s*\}/,
    "the gate preserves addChatProject's actionable creation failure and its server code",
  );
  assert.match(src, /lockedProject \? "Granted" : "Created"/, "the live announcement distinguishes a grant from project creation");
  assert.match(src, /if \(submitting \|\| loadingProjects \|\| Boolean\(projectsError\)\) return;/, "the submit handler rejects busy or registry-blocked submits before any mutation");
  assert.match(src, /if \(!lockedProject && !submitName\) \{[\s\S]*setSubmitError\("Enter a project name\."\);/, "blank project names are blocked before the first registration");
  assert.match(src, /if \(!lockedProject && !submitRoot\) \{[\s\S]*setSubmitError\("Enter an absolute project root\."\);/, "blank project roots are blocked before the first registration");
  assert.doesNotMatch(src, /setNameDraft\(""\)|setRootDraft\(""\)/, "failure paths do not clear either draft");
  assert.match(src, /const \{ announce \} = useAnnouncer\(\)/, "announces success through the shared live region");
  assert.match(src, /setSubmitError\(error instanceof Error \? error\.message : "Could not create that project\."\);/, "actionable create-project errors are displayed exactly from the thrown message");
  assert.match(src, /role="alert"/, "errors announce via alerts");
  assert.match(src, /onClick=\{reloadProjects\}/, "project-list failures expose a Retry action");
  assert.match(src, /disabled=\{submitting \|\| loadingProjects \|\| Boolean\(projectsError\) \|\| !canSubmit\}/, "creation stays blocked while the registry is still loading or errored");
  assert.match(src, /disabled=\{Boolean\(registeredProject\) \|\| submitting\}/, "name, root, and Browse controls lock once only the access grant needs retry");
  assert.match(src, /\{registeredProject \? "Retry access" : lockedProject \? "Grant access" : "Create"\}/, "the submit action distinguishes retry, existing-project grant, and creation");
  assert.match(src, /ref=\{submitButtonRef\}/, "Retry access can receive initial focus via the enabled submit button");
  assert.match(src, /Project <span className="font-medium text-\[var\(--text-primary\)\]">\{registeredProject\.name\}<\/span> was[\s\S]*Retry access so the required familiar can use[\s\S]*\{registeredProject\.root\}/, "copy explains that the project was created and only access still needs retry without rebinding to another familiar");
  assert.doesNotMatch(src, /Project created, but chat still needs access:/, "retry context lives in the descriptive copy, not as a prefixed error wrapper");
});

test("the gate exposes the exact root field plus Browse and Create-or-retry actions through shared buttons", () => {
  const src = read("./first-project-gate.tsx");
  assert.match(src, /import \{ Button \} from "@\/components\/ui\/button"/, "uses the shared Button primitive");
  assert.doesNotMatch(src, /<button\b/, "does not hand-roll raw button controls");
  assert.match(src, />\s*Absolute root\s*</, "the root field keeps its exact label");
  assert.match(src, /htmlFor="first-project-gate-root"/, "the root label stays wired to the root input");
  assert.match(src, /id="first-project-gate-root"/, "the exact root input id stays stable");
  assert.match(src, /placeholder="\/absolute\/path\/to\/project"/, "the root field explains the required absolute-path format");
  assert.match(src, />\s*Browse\s*</, "the gate exposes a Browse action next to the root field");
  assert.match(src, /"Create"/, "the gate exposes a Create action for the first project");
  assert.match(src, /\{registeredProject \? "Retry access" : lockedProject \? "Grant access" : "Create"\}/, "the primary action distinguishes Create, Grant access, and Retry access");
});

console.log("first-project-gate.test.ts OK");
