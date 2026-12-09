// @ts-nocheck
//
// Source-text guards for the Familiar Summoning Circle — the app's one
// creation-and-enhancement routine for familiars. Pins the contracts that
// matter: it posts to the create route (not onboarding), carries all three
// connection vessels (local runtime, SSH remote, OpenClaw agent), derives a
// live id, blocks duplicates, batches enhancement through the shipped
// persistence paths, and keeps the a11y + reduced-motion story intact.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = [
  await readFile(new URL("./familiar-summoning-circle.tsx", import.meta.url), "utf8"),
  await readFile(new URL("./familiar-summoning-model.ts", import.meta.url), "utf8"),
].join("\n");
const css = await readFile(
  new URL("../styles/summoning-circle.css", import.meta.url),
  "utf8",
);
const harnessesRoute = await readFile(
  new URL("../app/api/harnesses/route.ts", import.meta.url),
  "utf8",
);

// ── Creation posts to the app route, never the onboarding one ───────────────
assert.match(
  source,
  /fetch\("\/api\/familiars",\s*\{[\s\S]*?method:\s*"POST"/,
  "the circle should POST to /api/familiars",
);
assert.match(
  source,
  /vessel !== "local" \|\| h\.availability\?\.state === undefined \|\| h\.availability\.state === "ready"/,
  "Local runtime choices must exclude installed runners the shared preflight says are not launchable",
);
assert.doesNotMatch(
  source,
  /onboarding\/setup/,
  "the circle must not call the onboarding setup route",
);

// ── All vessels (connection paths) ──────────────────────────────────────────
assert.match(
  source,
  /type VesselKind = "local" \| "ssh" \| "openclaw" \| "hermes"/,
  "the vessel choice covers local, SSH, OpenClaw, and Hermes profiles",
);
assert.match(
  source,
  /fetch\("\/api\/harnesses"/,
  "local/SSH vessels list installed runtimes from /api/harnesses",
);
assert.match(
  source,
  /h\.installed &&[\s\S]{0,120}\(h\.availability\?\.state \?\? "ready"\) === "ready"/,
  "the familiar picker excludes runners that the shared availability contract cannot launch",
);
assert.match(
  source,
  /const unavailableHarness = \(harnesses \?\? \[\]\)\.find\([\s\S]*?h\.availability !== undefined[\s\S]*?h\.availability\.state !== "ready"[\s\S]*?const unavailableAvailability = unavailableHarness\?\.availability;[\s\S]*?unavailableAvailability\.message/,
  "the familiar picker surfaces shared availability remediation for both missing and unlaunchable runtimes",
);
assert.match(
  harnessesRoute,
  /runtimeHost: hostname\(\)/,
  "the harness probe reports the hostname of the Cave runtime host",
);
assert.match(
  source,
  /title: localHost \? `Local runtime — \$\{localHost\}` : "This Cave host"/,
  "the local vessel names the Cave runtime host and has an unambiguous fallback",
);
assert.match(
  source,
  /selectedVessel && !editingVessel \? \([\s\S]*?<SelectedChoice label="Vessel"/,
  "a selected vessel replaces the other options with a compact summary",
);
assert.match(source, /changeRef=\{vesselChangeRef\} onChange=\{\(\) => openChoices\("Vessel"/, "the vessel summary can reopen the options");
assert.match(
  source,
  /<span className="summoning-vessel__action" aria-hidden>[\s\S]*?\{active \? "Selected" : "Choose"\}/,
  "vessel cards name the hovered and selected action instead of relying on a border-only cue",
);
assert.match(
  source,
  /<span className=\{labelClass\}>Available runtimes<\/span>[\s\S]*?selectedRuntime && !editingRuntime \? \([\s\S]*?<SelectedChoice label="Runtime"[\s\S]*?className="summoning-runtime-grid"/,
  "local and SSH runtime lists collapse to the chosen value and reopen for changes",
);
assert.match(source, /selectedAgent && !editingAgent \? \([\s\S]*?<SelectedChoice label="OpenClaw agent"/, "OpenClaw agent options collapse after selection");
assert.match(source, /selectedProfile && !editingProfile \? \([\s\S]*?<SelectedChoice label="Hermes profile"/, "Hermes profile options collapse after selection");
assert.match(
  source,
  /summoning-runtime-option--active[\s\S]*?ph:check-circle-fill/,
  "the chosen runtime has a persistent checkmark in addition to its color treatment",
);
assert.match(
  css,
  /\.summoning-vessel:hover,[\s\S]*?background:[\s\S]*?box-shadow:/,
  "hovered vessel cards receive a visible raised surface treatment",
);
assert.match(
  css,
  /\.summoning-selected-choice \{[\s\S]*?\.summoning-runtime-grid \{[\s\S]*?width: 100%;/,
  "selected summaries and editable runtime options use the working width",
);
assert.match(
  source,
  /Runs on \$\{localHost\}, the host serving this Cave\./,
  "the local vessel explains what the hostname identifies",
);
assert.match(
  source,
  /` on \$\{localHost \?\? "this Cave host"\}`/,
  "the summoning recap uses the same runtime hostname or fallback",
);
assert.doesNotMatch(
  source,
  /title: "This machine"/,
  "the ambiguous local vessel label must not return",
);
assert.match(
  source,
  /fetch\("\/api\/openclaw-agents"/,
  "the OpenClaw vessel discovers agents from /api/openclaw-agents",
);
assert.match(source, /fetch\("\/api\/hermes-profiles"/, "the Hermes vessel discovers profiles from /api/hermes-profiles");
assert.match(source, /hermesReady=\{\(harnesses \?\? \[\]\)\.some\(/, "Hermes profiles are offered only when the local Hermes runtime is ready");
assert.match(source, /if \(!description\.trim\(\)\) setDescription\(profile\.description\)/, "Hermes identity seeding preserves an entered description");
assert.match(source, /hermesProfile: \{ id: selectedHermesProfile\.id, homePath: selectedHermesProfile\.homePath \}/, "Hermes selection posts an explicit profile binding");
assert.match(source, /No saved Hermes profiles found\. You can still summon bare local Hermes\./, "empty Hermes profiles preserve bare-runtime fallback copy");
assert.match(
  source,
  /role="radiogroup" aria-label="Hermes profile"[\s\S]*?tabIndex=\{hermesProfileId === profile\.id \|\| \(!hermesProfileId && index === 0\) \? 0 : -1\}[\s\S]*?onKeyDown=\{\(event\) => handleHermesProfileKeyDown\(event, index\)\}/,
  "Hermes profile radios use roving tabindex and keyboard navigation",
);
assert.match(
  source,
  /case "ArrowDown":[\s\S]*?case "ArrowRight":[\s\S]*?case "ArrowUp":[\s\S]*?case "ArrowLeft":[\s\S]*?case "Home":[\s\S]*?case "End":/,
  "Hermes profile radios support standard arrow, Home, and End keys",
);
assert.match(
  source,
  /fetch\("\/api\/onboarding\/ssh-check"/,
  "SSH connections are testable before summoning",
);
assert.match(
  source,
  /runtime: \{\s*\n\s*kind: "ssh",\s*\n\s*host: sshHost\.trim\(\),\s*\n\s*cwd: sshCwd\.trim\(\),/,
  "summoning a remote familiar sends the ssh runtime to the create route",
);
assert.match(
  source,
  /v\.kind === "ssh" && harness && isHostOnlyHarness\(harness\)\) setHarness\(null\)/,
  "switching a selected host-only runtime (Grok, Codex local mode) to SSH clears the unsupported selection",
);
assert.match(
  source,
  /harness !== null &&\s*!isHostOnlyHarness\(harness\) &&\s*sshHost\.trim\(\)\.length > 0/,
  "a persisted SSH draft cannot submit a host-only runtime (Grok, Codex local mode)",
);
assert.match(
  source,
  /vessel === "local" \|\| vessel === "hermes"\s*\n\s*\? \{ runtime: \{ kind: "local" \} \}/,
  "summoning a local or profile-bound Hermes familiar explicitly binds it to the Cave host",
);
assert.match(
  source,
  /openclawAgentId: selectedAgent\.id/,
  "summoning from an OpenClaw agent sends openclawAgentId",
);
assert.match(
  source,
  /never stores passwords or key material/,
  "SSH copy stays explicit that Cave holds no secrets",
);

// ── Identity: live id, duplicate guard, name dice ────────────────────────────
assert.match(
  source,
  /slugifyFamiliarId\(idOverride \?\? name\)/,
  "the id preview derives from the same slugifier the server applies",
);
assert.match(source, /idTaken/, "the circle computes whether the derived id is taken");
assert.match(
  source,
  /const descriptionComplete = description\.trim\(\)\.length > 0/,
  "the circle requires a non-empty familiar description",
);
assert.match(
  source,
  /const identityComplete = nameComplete && descriptionComplete/,
  "the identity stage requires both name and description",
);
assert.match(
  source,
  /disabled=\{!vesselComplete \|\| !identityComplete \|\| idTaken \|\| submitting\}/,
  "Summon must be disabled when the id is taken or a required description is missing",
);
assert.match(
  source,
  /description: description\.trim\(\)/,
  "the circle always sends the required description to the creation route",
);
assert.match(
  source,
  /htmlFor="summon-description">What it does \*</,
  "the description input is visibly required",
);
assert.match(source, /NAME_POOL/, "the name stage offers suggested names");
{
  const poolMatch = source.match(/const NAME_POOL = \[([\s\S]*?)\] as const;/);
  assert.ok(poolMatch, "NAME_POOL should stay a literal array so reserved-name filtering is reviewable");
  const poolSource = poolMatch[1] ?? "";
  for (const reserved of ["Nova", "Kitty", "Cody", "Charm", "Sage", "Astra", "Echo", "Salem"]) {
    assert.doesNotMatch(
      poolSource,
      new RegExp(`"${reserved}"`),
      `name dice must not suggest internal Coven familiar name ${reserved}`,
    );
  }
}
assert.doesNotMatch(
  source,
  /placeholder="e\.g\. Nova"/,
  "the default name example must not show an internal Coven familiar name",
);
assert.doesNotMatch(
  source,
  /Math\.random\(\) \* pool\.length\)\] \?\? "Nova"/,
  "empty suggestion fallback must not use an internal Coven familiar name",
);

// ── Form: shared glyph component, best-effort adornments ────────────────────
assert.match(
  source,
  /FamiliarGlyph glyph=\{\{ kind: "icon", name: g \}\}/,
  "starter sigils render through the shared FamiliarGlyph",
);
assert.match(
  source,
  /\/api\/familiars\/\$\{encodeURIComponent\((newId|familiar\.id)\)\}\/avatar/,
  "portraits upload to the familiar avatar route",
);
assert.match(
  source,
  /non-blocking/,
  "a failed avatar upload must not undo a successful summoning",
);

// ── Enhancement rite: shipped persistence paths, batched apply ──────────────
assert.match(
  source,
  /setFamiliarOverride\(familiar\.id/,
  "identity/aura enhancements ride the Cave override store",
);
assert.match(
  source,
  /setGlyphOverride\(familiar\.id/,
  "sigil enhancements ride the glyph override store (same as the Studio picker)",
);
assert.match(
  source,
  /fetch\("\/api\/config",\s*\{\s*\n\s*method: "PATCH"/,
  "model enhancements PATCH /api/config like the Studio Brain tab",
);
assert.match(
  source,
  /export function vitalityFor/,
  "enhancement vitality derives from live roster fields",
);
assert.doesNotMatch(
  source,
  /\bxp\b|experience points|level up/i,
  "vitality stays honest — no invented XP mechanics",
);

// ── Enhancement rite: vitality hints wire to their verbs (cave-mo4q) ─────────
assert.match(
  source,
  /action: "chat"/,
  "conversation hints carry a Start chat verb",
);
assert.match(
  source,
  /action: "daily-notes"/,
  "the no-memories hint carries an Open daily notes verb",
);
assert.match(
  source,
  /vitality\.action === "chat" && onStartChat \?[\s\S]*Start chat/,
  "the rite renders a Start chat action when the hint asks for one",
);
assert.match(
  source,
  /vitality\.action === "daily-notes" && onOpenDailyNotes \?[\s\S]*Open daily notes/,
  "the rite renders an Open daily notes action when the hint asks for one",
);
assert.match(
  source,
  /vitalityFor\(familiar, memoryCount\)/,
  "the rite feeds the known memory count into vitality",
);
assert.match(
  source,
  /No memories yet — open daily notes to seed its mind\./,
  "the no-memory vitality hint points at the daily notes verb",
);
assert.match(
  source,
  /role="group"/,
  "the vitality strip stays a labelled group so the hint action stays reachable to AT",
);

// ── A11y: trap, announcer, roles ─────────────────────────────────────────────
assert.match(source, /useFocusTrap\(true, dialogRef, \{ onEscape: handleClose \}\)/, "the circle traps focus and closes on Escape");
assert.match(source, /useAnnouncer\(\)/, "the circle announces through the shared live region");
assert.match(
  source,
  /has answered the summons/,
  "a successful summoning is announced to assistive tech",
);
assert.match(
  source,
  /grows stronger/,
  "a completed enhancement is announced to assistive tech",
);
assert.match(source, /role="alert"/, "failures render as alerts");
assert.match(source, /aria-current=\{stage === i && !summoned \? "step" : undefined\}/, "the active rite is exposed as the current step");

// ── The circle visualization: decorative, reduced-motion story at birth ─────
assert.match(source, /aria-hidden/, "the circle SVG is decorative — the stepper carries progress");
assert.match(
  css,
  /@media \(prefers-reduced-motion: reduce\)[\s\S]*animation: none/,
  "the orbit and flare collapse under prefers-reduced-motion",
);
assert.match(
  css,
  /--sc-accent: var\(--accent-presence\)/,
  "the circle accent falls back to the presence token",
);
assert.doesNotMatch(
  css,
  /#[0-9a-fA-F]{3,8}\b/,
  "summoning-circle.css uses tokens, not hardcoded hex colors",
);

// ── Long vessel lists scroll INSIDE the panel (cave-hpsz) ────────────────────
// With ~12 OpenClaw agents the list used to blow past the dialog's max-height
// and paint through the Cancel/Continue footer: the panel was the scroller,
// so flexbox shrank __content and its overflow escaped. The content is the
// one scroller; the panel clips; the grid row may shrink below its content.
assert.match(
  css,
  /\.summoning-panel \{[^}]*overflow: hidden;/,
  "the panel clips — heading and footer stay pinned",
);
assert.match(
  css,
  /\.summoning-panel__content \{[^}]*overflow-y: auto;/,
  "the stage content is the one scroller",
);
assert.match(
  css,
  /\.summoning-layout \{[^}]*grid-template-rows: minmax\(0, 1fr\);/s,
  "the layout row can shrink below a long vessel list",
);

// ── The circle is the only creation path (dialog fully replaced) ────────────
const familiarsView = await readFile(new URL("./familiars-view.tsx", import.meta.url), "utf8");
const settingsShell = await readFile(new URL("./settings-shell.tsx", import.meta.url), "utf8");
assert.match(familiarsView, /FamiliarSummoningCircle/, "the Chat familiars view opens the summoning circle");
assert.doesNotMatch(familiarsView, /CreateFamiliarDialog/, "the Chat familiars view no longer references the retired CreateFamiliarDialog");
assert.doesNotMatch(settingsShell, /FamiliarSummoningCircle/, "the retired Settings Familiars section no longer opens the summoning circle");
assert.doesNotMatch(settingsShell, /CreateFamiliarDialog/, "Settings no longer references the retired CreateFamiliarDialog");
assert.match(
  familiarsView,
  /onEnhance=\{\(\) => setEnhanceTarget\(selectedFamiliar\)\}/,
  "the familiar detail panel opens the Enhancement Rite",
);

// ── cave-uvv7: identity presets on the name stage ────────────────────────────
// The required "What it does" prose is where first-time users stall; a preset
// fills role + description in one click. Names stay personal — presets never
// set them.
assert.match(
  source,
  /const IDENTITY_PRESETS: \{ label: string; icon: IconName; role: string; description: string \}\[\]/,
  "identity presets carry a label, icon, role, and description",
);
for (const label of ["Code reviewer", "Research assistant", "Project planner", "Writing partner"]) {
  assert.match(
    source,
    new RegExp(`label: "${label}"`),
    `identity preset "${label}" exists`,
  );
}
assert.match(
  source,
  /IDENTITY_PRESETS\.map\(\(preset\) => \{[\s\S]*?setRole\(preset\.role\);\s*setDescription\(preset\.description\);/,
  "clicking a preset fills role and description",
);
// The template is optional (#3109): clicking the active preset again
// deselects it, clearing the role + description it filled in.
assert.match(
  source,
  /IDENTITY_PRESETS\.map\(\(preset\) => \{[\s\S]*?if \(active\) \{[\s\S]*?setRole\(""\);\s*setDescription\(""\);\s*return;/,
  "clicking the active preset again deselects it and clears role + description",
);
assert.doesNotMatch(
  source,
  /IDENTITY_PRESETS\.map\(\(preset\) => \{[\s\S]{0,1200}setName\(/,
  "presets never touch the name — it stays personal",
);
assert.match(
  source,
  /aria-pressed=\{active\}/,
  "the active preset is exposed via aria-pressed",
);

// ── cave-uvv7: the success stage hands focus to the next step ───────────────
// The Summon button unmounts with the form panel; without an explicit
// hand-off, keyboard users tab-hunt for "Begin the first conversation".
assert.match(
  source,
  /const primaryRef = useRef<HTMLButtonElement \| null>\(null\);\s*useEffect\(\(\) => \{\s*primaryRef\.current\?\.focus\(\);\s*\}, \[\]\);/,
  "the success stage focuses its primary action on mount",
);
assert.match(
  source,
  /<Button ref=\{primaryRef\} variant="primary" leadingIcon="ph:chat-circle-dots" onClick=\{onStartChat\}>/,
  "the focused primary action is Begin the first conversation when chat is wired",
);

// The circle is a modal. On a phone the bottom tab bar is sticky at z-index
// 150, so a backdrop below that leaves the tabs on top of the dialog's footer
// and Cancel cannot be pressed (#6713). It shares the modal layer: above app
// navigation, below portaled popovers (400).
const globals = await readFile(new URL("../styles/globals/primitives.css", import.meta.url), "utf8");
const backdropLayer = Number(css.match(/\.summoning-backdrop \{[^}]*?z-index:\s*(\d+);/)?.[1]);
const modalLayer = Number(globals.match(/\.ui-modal-backdrop \{[^}]*?z-index:\s*(\d+);/)?.[1]);
assert.ok(Number.isFinite(modalLayer) && modalLayer > 150, "the shared modal layer sits above mobile navigation");
assert.equal(backdropLayer, modalLayer, "the Summoning circle uses the shared modal layer");

console.log("familiar-summoning-circle.test.ts: ok");


// The first-familiar gate is mounted by the root layout on every route. It
// must reach the circle through next/dynamic and must not import the
// first-use picker or stylesheet statically: doing so put 191 KB of JS and a
// 13.7 KB sheet into every route's first load (#6797).
const gate = await readFile(new URL("./first-familiar-boundary.tsx", import.meta.url), "utf8");
const gateStaticImports = [...gate.matchAll(/^import\s[^;]*?from\s+"([^"]+)";|^import\s+"([^"]+)";/gm)].map(match => match[1] ?? match[2]);
assert.match(
  gate,
  /const SetupSummoningCircle = dynamic\(\(\) => import\("\.\/familiar-summoning-circle"\)/,
  "the gate loads the Summoning circle on demand",
);
for (const heavy of ["./first-use-assistant-picker", "./familiar-summoning-circle", "./onboarding-bootstrap-overlay", "./first-use-guide", "@/styles/first-use-guide.css", "@/styles/summoning-circle.css"]) {
  assert.ok(!gateStaticImports.includes(heavy), `the gate does not statically import ${heavy}`);
}
assert.ok(gateStaticImports.includes("@/styles/first-familiar-gate.css"), "the gate imports its own sheet");
const gateCss = await readFile(new URL("../styles/first-familiar-gate.css", import.meta.url), "utf8");
assert.ok(gateCss.length < 1024, "the gate's sheet stays small: it is root CSS");
assert.match(gateCss, /\.first-familiar-lede \{/);
assert.match(gateCss, /\.ui-modal-body:has\(> \.first-familiar-gate\) \{/);
