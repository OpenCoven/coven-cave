import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("./button.tsx", import.meta.url), "utf8");
const iconSource = readFileSync(new URL("./icon-button.tsx", import.meta.url), "utf8");
const styles = readFileSync(new URL("../../styles/globals/primitives.css", import.meta.url), "utf8");

assert.match(source, /<span\s+className=\{`ui-btn-spinner\$\{loading \? " is-visible" : ""\}`\}/, "Button keeps the loading spinner mounted and toggles it with a class");
assert.doesNotMatch(source, /loading \? <span className="ui-btn-spinner"/, "Button must not insert the spinner only while loading");
assert.doesNotMatch(source, /!loading && leadingIcon/, "Button must not unmount the leading icon slot while loading");
assert.doesNotMatch(source, /!loading && trailingIcon/, "Button must not unmount the trailing icon slot while loading");
assert.match(source, /ui-btn-icon-slot\$\{loading \? " is-hidden" : ""\}/, "Button hides configured icon slots with CSS during loading");
assert.match(styles, /\.ui-btn-spinner\.is-visible\s*\{[\s\S]*display:\s*inline-block/, "Button spinner visibility is class-driven");
assert.match(styles, /\.ui-btn-icon-slot\.is-hidden\s*\{[\s\S]*display:\s*none/, "Button icon slots are hidden by CSS while loading");
assert.match(iconSource, /type Variant = "ghost" \| "secondary" \| "primary"/, "IconButton exposes the canonical action hierarchy");
assert.match(iconSource, /variant = "ghost"/, "IconButton defaults to the quiet chrome treatment");
assert.match(iconSource, /variant === "ghost" \? "" : `ui-icon-btn--\$\{variant\}`/, "IconButton uses its base class for the default ghost treatment");
// The quiet primary (issue 7116): an accent tint under primary ink, shared
// with Button's primary, never a solid accent block.
assert.match(styles, /\.ui-icon-btn--primary,\n\.vault-btn--primary,\n\.cave-action-primary \{[^}]*background: linear-gradient\(to bottom, color-mix\(in oklch, var\(--accent-presence\)[^}]*color: var\(--text-primary\);/, "primary IconButton uses the shared quiet primary");
assert.doesNotMatch(styles, /\.ui-icon-btn--primary\s*\{[^}]*background:\s*var\(--accent-presence\)/, "primary IconButton is not a solid accent fill");
assert.match(styles, /\.ui-icon-btn--secondary\s*\{[\s\S]*border:\s*1px solid var\(--border-strong\)/, "secondary IconButton uses the shared raised treatment");

console.log("button.test.ts OK");
