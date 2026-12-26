import assert from "node:assert/strict";
import { test } from "node:test";

import { chatSummaryTitle } from "./cave-chat-titles.ts";

// #7104 part 3: a new chat's name is three or four words and reads like a
// name. Every prompt here is invented. The expected title is what a person
// would accept in a list, so change a rule to fit the table, not the reverse.
const TITLES: ReadonlyArray<readonly [prompt: string, title: string]> = [
  // Asking for a change
  ["please fix the search bar", "Fix the search bar"],
  ["Can you fix the login page so it works on Safari again? It broke yesterday after the deploy.", "Fix login page"],
  ["help me migrate the auth service to OAuth", "Migrate auth service"],
  ["Refactor the payment webhook handler to use async queues", "Refactor payment webhook handler"],
  ["Add dark mode to the settings page and remember the choice", "Add dark mode"],
  ["We need to rename the Foo class to Bar everywhere", "Rename Foo class"],
  ["Remove unused dependencies from package.json and run the tests", "Remove unused dependencies"],
  ["Make the header sticky on mobile", "Make header sticky"],
  ["Can we make the onboarding flow less confusing for new users?", "Improve onboarding flow"],
  ["Fix typo in the pricing page headline", "Fix typo in headline"],
  ["optimize the SQL query that loads the dashboard, it takes 9 seconds", "Optimize SQL query"],
  ["Thanks! Now deploy the staging branch to Vercel", "Deploy staging branch"],
  ["Set up CI for the monorepo with pnpm and Turborepo", "Set up monorepo CI"],
  ["Create a Dockerfile for a Python FastAPI service", "Create Python FastAPI Dockerfile"],
  // Writing and tests
  ["I want you to write unit tests for the invoice parser, covering the empty and malformed cases", "Write invoice parser tests"],
  ["Write a short summary of the Q3 planning meeting notes", "Write meeting notes summary"],
  ["Update the README with install instructions for Linux", "Update README with instructions"],
  ["Draft an email to my landlord about the broken heater", "Draft email to landlord"],
  ["Write a haiku about autumn rain in Kyoto", "Write autumn rain haiku"],
  ["Translate this paragraph into French: The ferry leaves at noon.", "Translate paragraph into French"],
  ["Summarize this article about coral reef bleaching", "Summarize reef bleaching article"],
  // Questions
  ["How do I configure retry backoff?", "Configure retry backoff"],
  ["Why is the build failing on Windows but not on macOS?", "Build failing on Windows"],
  ["Why does the build fail on Windows?", "Build failing on Windows"],
  ["Why is startup so slow?", "Slow startup issue"],
  ["what's the difference between Postgres and SQLite for a small desktop app", "Postgres vs SQLite"],
  ["Is it safe to delete node_modules while the dev server is running?", "Safe to delete node_modules"],
  ["hey! quick question, is there a way to undo the last commit in git without losing my changes?", "Undo last commit"],
  ["Explain how OAuth refresh tokens work", "OAuth refresh tokens"],
  ["What are the best practices for structuring a large TypeScript monorepo?", "TypeScript monorepo best practices"],
  ["I'm trying to understand how React Server Components stream data to the client. Can you explain it?", "React Server Components"],
  // Describing a problem
  ["The sidebar flickers every time I switch projects", "Sidebar flickering issue"],
  ["Our checkout page keeps crashing when the cart is empty", "Checkout page crashing"],
  ["npm install fails with ERESOLVE unable to resolve dependency tree", "npm install failing"],
  ["TypeError: Cannot read properties of undefined (reading 'map') in ProductList.tsx, what's wrong?", "TypeError in ProductList.tsx"],
  ["Debug why the websocket reconnects every 30 seconds", "Debug websocket reconnects"],
  ["Investigate memory leak in the image resizing worker", "Investigate memory leak"],
  ["I have been working on a small game in Godot for a few months. The enemy pathfinding is really slow when there are more than fifty units. Could you help me profile it?", "Slow enemy pathfinding"],
  // Reviewing
  ["Review https://github.com/acme/widgets/pull/482 and tell me if it's safe to merge", "Review widgets PR #482"],
  ["Do a security review of the file upload endpoint", "Upload endpoint security review"],
  ["Can you look at the failing tests in src/lib/billing/invoice.test.ts and fix them", "Failing tests in invoice.test.ts"],
  ["Compare Next.js and Remix for a content-heavy marketing site", "Compare Next.js and Remix"],
  // Not about code
  ["Plan a 5 day trip to Japan in April for two people", "Plan Japan trip"],
  ["Generate a weekly meal plan for a vegetarian family of four", "Generate weekly meal plan"],
  ["I need to prepare for a system design interview next week", "Prepare for design interview"],
  ["Brainstorm names for a coffee shop with a library theme", "Brainstorm coffee shop names"],
  ["What should I cook tonight with chicken, rice and broccoli?", "Cook with chicken"],
  // Found by trying prompts the rules had not seen
  ["Can you please figure out why the checkout page throws a 500 when the cart is empty?", "Checkout page 500 error"],
  ["The nightly backup job has been failing since Tuesday with a permissions error", "Nightly backup job failing"],
  ["Help me understand how database indexes work and when I should add one", "How database indexes work"],
  ["Draft an email to my landlord asking them to fix the heating", "Draft email to landlord"],
  ["The login button does nothing when I click it on my phone", "Login button does nothing"],
  ["Search results are missing items that were added today", "Search results missing items"],
  ["What changed in the last release of React?", "Last release changes"],
  ["Should we use Redis or Memcached for session storage?", "Redis vs Memcached"],
  ["Is there a simpler way to handle form validation in this component?", "Handle form validation"],
  ["why does my docker container exit immediately after starting", "Docker container exiting"],
  ["Create a workout plan for someone recovering from a knee injury", "Create workout plan"],
  ["I'd like to learn the basics of watercolor painting", "Learn watercolor painting basics"],
  // Lists and lines
  ["Fix the settings header\n- logo is too big\n- nav overlaps the title", "Fix settings header"],
  ["Hi Sage,\n\nCould you review the release checklist before Friday?\n\nThanks", "Review release checklist"],
];

test("the table is large and varied enough to mean something", () => {
  assert.ok(TITLES.length >= 40);
  assert.equal(new Set(TITLES.map(([prompt]) => prompt)).size, TITLES.length);
});

for (const [prompt, title] of TITLES) {
  test(`names "${prompt.slice(0, 60).replace(/\n/g, " ")}"`, () => {
    assert.equal(chatSummaryTitle({ userText: prompt }), title);
    const count = title.split(" ").length;
    assert.ok(count === 3 || count === 4, `${title}: three or four words`);
    assert.doesNotMatch(title, /…/);
    assert.ok(title.length <= 40);
  });
}
