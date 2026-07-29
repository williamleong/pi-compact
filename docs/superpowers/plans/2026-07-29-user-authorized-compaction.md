# User-Authorized Compaction Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the scheduled-compaction package with one user-authorized `compact_context` tool and a companion policy skill.

**Architecture:** `extensions/pi-compact/core.js` will build the dependency-free tool definition and own the in-flight guard. `extensions/pi-compact/index.js` will supply the TypeBox parameter schema and register the tool. The skill will govern authorization, while the README will document the reduced public surface.

**Tech Stack:** Node.js 22, ECMAScript modules, Pi extension API, TypeBox schema through `@earendil-works/pi-ai`, Node’s built-in test runner.

## Global Constraints

- Compaction requires a direct request, explicit approval, or active standing authorization.
- Standing authorization may apply for the current session within user-defined boundaries.
- Authorization remains advisory through skill and tool guidance; do not add conversation parsing or confirmation dialogs.
- Expose only `compact_context`; remove scheduling rules and scheduling commands.
- Call `ctx.compact()` without automatic retries.
- Preserve custom instructions unchanged.
- Do not commit or push without explicit user approval.

---

## File Map

- `extensions/pi-compact/core.js`: Build the tool definition, manage the in-flight guard, call `ctx.compact()`, and report lifecycle notifications.
- `extensions/pi-compact/index.js`: Define the `customInstructions` schema and register `compact_context`.
- `tests/core.test.js`: Verify tool metadata, parameter forwarding, lifecycle reset, concurrent-call rejection, notifications, and synchronous errors.
- `skills/pi-compact/SKILL.md`: Define authorization and safe-use policy.
- `tests/policy.test.js`: Assert that the shipped skill and README retain required policy language and omit obsolete scheduling surfaces.
- `README.md`: Document installation, authorization flows, tool behavior, and compaction lossiness.
- `package.json`: Replace the scheduler-oriented package description and add the development dependency needed to load the public extension entrypoint in tests.
- `package-lock.json`: Lock development dependencies for reproducible tests.
- `.github/workflows/test.yml`: Install locked dependencies before syntax checks and tests.

### Task 1: Replace the scheduling engine with the direct compaction tool

**Files:**
- Modify: `tests/core.test.js`
- Modify: `extensions/pi-compact/core.js`
- Modify: `extensions/pi-compact/index.js`

**Interfaces:**
- Produces: `createCompactContextTool(parameters)` returning a Pi tool definition named `compact_context`, plus `registerCompactContext(pi, parameters)` registering exactly that tool.
- Consumes: `ctx.compact({ customInstructions, onComplete, onError })`, `ctx.hasUI`, and `ctx.ui.notify(text, level)`.

- [ ] **Step 1: Replace scheduler tests with failing direct-tool tests**

Write tests that create the tool with a sentinel schema and a fake context. Cover:

```js
const parameters = { type: "object" };
const tool = createCompactContextTool(parameters);
assert.equal(tool.name, "compact_context");
assert.equal(tool.parameters, parameters);
assert.match(tool.description, /authorized/i);
assert.ok(tool.promptGuidelines.some((line) => /explicit/i.test(line)));
```

Test execution and callbacks with:

```js
const calls = [];
const notifications = [];
const ctx = {
  hasUI: true,
  ui: { notify: (...args) => notifications.push(args) },
  compact(options) { calls.push(options); },
};

const result = await tool.execute("call-1", { customInstructions: "Keep decisions." }, undefined, undefined, ctx);
assert.equal(calls.length, 1);
assert.equal(calls[0].customInstructions, "Keep decisions.");
assert.equal(result.details.started, true);
assert.equal(result.terminate, true);
```

Import the public default extension factory from `index.js` and invoke it with a fake Pi API. Prove it registers exactly one `compact_context` tool with only optional `customInstructions`, and never calls `registerCommand`, `on`, or `appendEntry`. Add separate tests proving that an in-flight second call does not call `ctx.compact()`, `onComplete` permits a later call, `onError` permits a later call and notifies an error, `hasUI: false` does not access `ctx.ui`, and a synchronous throw clears the guard before rethrowing.

- [ ] **Step 2: Run the direct-tool tests and verify failure**

Run:

```bash
npm test
```

Expected: FAIL because `createCompactContextTool` does not exist and scheduler exports/tests no longer match.

- [ ] **Step 3: Rewrite `core.js` as the minimal tool builder**

Implement this shape:

```js
export function registerCompactContext(pi, parameters) {
  pi.registerTool(createCompactContextTool(parameters));
}

export function createCompactContextTool(parameters) {
  let compactionInFlight = false;

  const notify = (ctx, text, level = "info") => {
    if (ctx?.hasUI && ctx.ui) ctx.ui.notify(text, level);
  };

  return {
    name: "compact_context",
    label: "Compact Context",
    description: "Trigger Pi context compaction after the user has authorized it.",
    promptSnippet: "Compact context only after user authorization",
    promptGuidelines: [
      "Use compact_context only after a direct user request, explicit approval, or an active standing authorization.",
      "Call compact_context as a final standalone action at a safe task boundary, not during unfinished work.",
    ],
    parameters,
    async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
      if (compactionInFlight) {
        return {
          content: [{ type: "text", text: "Compaction is already in progress." }],
          details: { started: false, reason: "in_flight" },
          terminate: true,
        };
      }

      compactionInFlight = true;
      notify(ctx, "Compaction started.");

      try {
        ctx.compact({
          customInstructions: params.customInstructions,
          onComplete: () => {
            compactionInFlight = false;
            notify(ctx, "Compaction completed.");
          },
          onError: (error) => {
            compactionInFlight = false;
            notify(ctx, `Compaction failed: ${error.message}`, "error");
          },
        });
      } catch (error) {
        compactionInFlight = false;
        notify(ctx, `Compaction failed: ${error instanceof Error ? error.message : String(error)}`, "error");
        throw error;
      }

      return {
        content: [{ type: "text", text: "Compaction initiated." }],
        details: { started: true },
        terminate: true,
      };
    },
  };
}
```

Do not retain schedule parsing, persisted state, event listeners, commands, or retry logic.

- [ ] **Step 4: Rewrite `index.js` to register only the direct tool**

Use:

```js
import { Type } from "@earendil-works/pi-ai";
import { registerCompactContext } from "./core.js";

const CompactContextParams = Type.Object({
  customInstructions: Type.Optional(
    Type.String({ description: "Optional instructions for the compaction summary." }),
  ),
});

export default function (pi) {
  registerCompactContext(pi, CompactContextParams);
}
```

- [ ] **Step 5: Run tests and syntax checks**

Run:

```bash
npm run check
npm test
```

Expected: syntax check passes and all direct-tool tests pass.

- [ ] **Step 6: Review the task diff without committing**

Run:

```bash
git diff -- extensions/pi-compact/core.js extensions/pi-compact/index.js tests/core.test.js
```

Expected: only direct compaction behavior remains. Do not commit without explicit approval.

### Task 2: Replace the scheduling skill with authorization policy

**Files:**
- Create: `tests/policy.test.js`
- Modify: `skills/pi-compact/SKILL.md`

**Interfaces:**
- Consumes: the `compact_context` tool from Task 1.
- Produces: model policy for one-time requests, proposal approval, standing session authorization, safe boundaries, ambiguity, summary preservation, and failure behavior.

- [ ] **Step 1: Write failing policy-content tests**

Read the skill as text and assert that it contains the required concepts:

```js
const skill = await readFile(new URL("../skills/pi-compact/SKILL.md", import.meta.url), "utf8");
for (const phrase of [
  "compact_context",
  "direct user request",
  "explicit approval",
  "standing authorization",
  "current session",
  "safe task boundary",
  "ask",
  "modified files",
  "unresolved issues",
]) {
  assert.match(skill.toLowerCase(), new RegExp(phrase));
}
assert.doesNotMatch(skill, /compact_control|context >|after \d+ turns|compact-after/);
```

- [ ] **Step 2: Run the policy test and verify failure**

Run:

```bash
node --test tests/policy.test.js
```

Expected: FAIL because the current skill documents `compact_control` and scheduled rules.

- [ ] **Step 3: Rewrite `SKILL.md`**

Keep the frontmatter name `pi-compact`. Make the description trigger for direct compaction requests, approval of proposed compaction, standing session rules, and questions about safe compaction.

Define these sections with concrete examples:

- Authorization required.
- One-time authorization.
- Standing authorization for the current session.
- Proposal and approval flow.
- Safe task boundaries.
- Custom summary instructions preserving decisions, constraints, read/modified files, unresolved issues, next steps, and active standing authorization.
- Ambiguous requests require a question.
- Failures are reported without automatic retry.
- Prohibited behavior: autonomous compaction without authorization, mid-task calls, and compaction merely for tidiness.

- [ ] **Step 4: Run the policy tests**

Run:

```bash
node --test tests/policy.test.js
npm test
```

Expected: all tests pass.

- [ ] **Step 5: Review the task diff without committing**

Run:

```bash
git diff -- skills/pi-compact/SKILL.md tests/policy.test.js
```

Expected: the skill maps only to `compact_context` and contains no scheduler policy. Do not commit without explicit approval.

### Task 3: Replace public scheduler documentation and metadata

**Files:**
- Modify: `tests/policy.test.js`
- Modify: `README.md`
- Modify: `package.json`
- Create: `package-lock.json`
- Modify: `.github/workflows/test.yml`

**Interfaces:**
- Consumes: final tool name and policy from Tasks 1–2.
- Produces: accurate package installation and usage documentation.

- [ ] **Step 1: Extend policy tests with failing README and metadata assertions**

Add:

```js
const readme = await readFile(new URL("../README.md", import.meta.url), "utf8");
const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));

assert.match(readme, /compact_context/);
assert.match(readme, /direct request/i);
assert.match(readme, /standing authorization/i);
assert.match(readme, /lossy/i);
assert.match(readme, /JSONL/);
assert.doesNotMatch(readme, /compact_control|compact-after|compact-rules|compact-clear|context >|after N turns/i);
assert.match(pkg.description, /user-authorized/i);
```

- [ ] **Step 2: Run the policy tests and verify failure**

Run:

```bash
node --test tests/policy.test.js
```

Expected: FAIL because README and package metadata still describe scheduling.

- [ ] **Step 3: Rewrite README and package description**

Document:

- `pi install git:github.com/williamleong/pi-compact` and `/reload`;
- the single `compact_context` tool;
- direct request example: “Compact now and preserve the current implementation decisions”;
- proposal example: model proposes, user approves, model calls the tool;
- standing example: “For this session, compact between discrete tasks”;
- advisory policy and absence of redundant dialogs;
- safe-boundary behavior and no automatic retry;
- Pi compaction is lossy, while full history remains in the session JSONL.

Add `@earendil-works/pi-ai` version `^0.82.1` as a development dependency, lock it in `package-lock.json`, and add `npm ci --legacy-peer-deps` to the CI workflow before checks. This lets tests import the public extension entrypoint with the real TypeBox schema.

Change `package.json` description to:

```json
"description": "Pi package for user-authorized context compaction through an agent tool and policy skill."
```

- [ ] **Step 4: Run all checks**

Run:

```bash
npm run check
npm test
```

Expected: all syntax checks and tests pass.

- [ ] **Step 5: Scan for obsolete scheduler references**

Run:

```bash
rg -n "compact_control|compact-after|compact-rules|compact-clear|context_percent|remainingTurns|scheduleRule|after N turns" . --glob '!docs/superpowers/**' --glob '!.git/**'
```

Expected: no matches.

- [ ] **Step 6: Review the task diff without committing**

Run:

```bash
git diff -- README.md package.json tests/policy.test.js
```

Expected: docs and metadata describe only user-authorized direct compaction. Do not commit without explicit approval.

### Task 4: Final verification against the approved design

**Files:**
- Verify: `docs/superpowers/specs/2026-07-29-user-authorized-compaction-design.md`
- Verify: all changed package files

**Interfaces:**
- Consumes: deliverables from Tasks 1–3.
- Produces: evidence that the replacement meets every success criterion.

- [ ] **Step 1: Run the complete verification suite**

Run:

```bash
npm run check
npm test
git diff --check
```

Expected: all commands exit 0.

- [ ] **Step 2: Inspect repository state and final diff**

Run:

```bash
git status --short
git diff --stat
git diff
```

Expected: only the approved extension, tests, skill, README, metadata, design spec, and implementation plan have changed.

- [ ] **Step 3: Compare results with every design requirement**

Confirm explicitly:

- one tool named `compact_context`;
- no scheduler commands, events, or persisted rules;
- one-time and standing authorization documented;
- no tool-level confirmation dialog;
- custom instructions forwarded unchanged;
- in-flight guard and lifecycle notifications tested;
- no automatic retry;
- lossy compaction and retained JSONL history documented.

- [ ] **Step 4: Report completion without committing**

Summarize changed paths and verification output. Ask separately whether the user wants the changes committed. Do not commit or push without explicit approval.
