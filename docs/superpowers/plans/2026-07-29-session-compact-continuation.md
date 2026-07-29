# Event-Authoritative Compaction Continuation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Continue autonomously after whichever Pi compaction—manual or automatic—successfully saves the compacted session.

**Architecture:** Replace manual `onComplete` as the continuation authority with a one-shot request state consumed by Pi's `session_compact` event. Deliver immediately when idle or once after `agent_settled`; treat a later error from the losing manual attempt as non-fatal after success has already been observed.

**Tech Stack:** Node.js ES modules, Pi extension API, `node:test`, strict assertions.

## Global Constraints

- Preserve explicit user authorization and safe-boundary policy.
- Do not disable or alter Pi automatic compaction settings.
- Send at most one continuation for each authorized tool invocation.
- Do not persist continuation state across extension reloads or session replacement.
- Ask for explicit confirmation before any git commit or push.

---

### Task 1: Consume successful compaction events exactly once

**Files:**
- Modify: `tests/core.test.js`
- Modify: `extensions/pi-compact/core.js`

**Interfaces:**
- Consumes: Pi `session_compact` and `agent_settled` lifecycle events; tool context methods `compact()` and `isIdle()`.
- Produces: `registerCompactContext(pi, parameters)` with one-shot post-compaction continuation and `createCompactContextTool(parameters, lifecycle)` with lifecycle callbacks for request, completion, and failure.

- [ ] **Step 1: Replace callback-authority tests with a failing auto/manual race test**

Update the registration assertion to expect both lifecycle hooks:

```js
assert.deepEqual(handlers.map(([event]) => event), ["session_compact", "agent_settled"]);
```

Add a test that starts the tool, emits successful automatic compaction while idle, then invokes the losing manual callback:

```js
test("continues once when automatic compaction wins the manual race", async () => {
  const tools = [];
  const messages = [];
  const handlers = new Map();
  piCompactExtension({
    registerTool: (tool) => tools.push(tool),
    on: (event, handler) => handlers.set(event, handler),
    sendMessage: (...args) => messages.push(args),
  });
  const calls = [];
  const { ctx, notifications } = createContext({ compact: (options) => calls.push(options) });
  ctx.isIdle = () => true;

  await tools[0].execute("call-1", {}, undefined, undefined, ctx);
  await handlers.get("session_compact")({ reason: "threshold", willRetry: false }, ctx);
  calls[0].onError(new Error("Already compacted"));
  await handlers.get("session_compact")({ reason: "threshold", willRetry: false }, ctx);
  await handlers.get("agent_settled")();

  assert.equal(messages.length, 1);
  assert.match(messages[0][0].content, /compaction completed/i);
  assert.equal(notifications.some(([text]) => /failed/i.test(text)), false);
});
```

Replace the old busy-agent test body with event-authoritative ordering:

```js
const calls = [];
const { ctx } = createContext({ compact: (options) => calls.push(options) });
ctx.isIdle = () => false;

await tools[0].execute("call-1", {}, undefined, undefined, ctx);
await handlers.get("session_compact")({ reason: "manual", willRetry: false }, ctx);
assert.equal(messages.length, 0);

await handlers.get("agent_settled")();
await handlers.get("agent_settled")();
assert.equal(messages.length, 1);
assert.match(messages[0][0].content, /compaction completed/i);
assert.deepEqual(messages[0][1], { deliverAs: "followUp", triggerTurn: true });
```

- [ ] **Step 2: Run the focused test and verify RED**

Run:

```bash
node --test --test-name-pattern="automatic compaction wins|terminating agent turn" tests/core.test.js
```

Expected: FAIL because `session_compact` is not registered and continuation still depends on manual `onComplete`.

- [ ] **Step 3: Implement one-shot lifecycle state**

In `registerCompactContext`, replace `continuationPending` with one request object. Register both hooks and keep the successful tombstone until both continuation delivery and the manual callback finish:

```js
let request;

const clearFinishedRequest = () => {
  if (request?.sent && request.manualFinished) request = undefined;
};

const sendContinuation = () => {
  if (!request || request.sent) return;
  request.sent = true;
  pi.sendMessage(
    {
      customType: "pi-compact-continuation",
      content:
        "Compaction completed successfully. Continue autonomously from the preserved summary and address any pending user request; if none remains, briefly confirm completion.",
      display: false,
    },
    { deliverAs: "followUp", triggerTurn: true },
  );
  clearFinishedRequest();
};

const lifecycle = {
  requested() {
    request = { compacted: false, sent: false, manualFinished: false };
  },
  manualFinished() {
    if (!request) return;
    request.manualFinished = true;
    clearFinishedRequest();
  },
  manualFailed() {
    if (!request?.compacted) {
      request = undefined;
      return false;
    }
    request.manualFinished = true;
    clearFinishedRequest();
    return true;
  },
};

pi.on("session_compact", (_event, ctx) => {
  if (!request || request.compacted) return;
  request.compacted = true;
  if (ctx?.hasUI && ctx.ui) ctx.ui.notify("Compaction completed.", "info");
  if (ctx.isIdle()) sendContinuation();
});

pi.on("agent_settled", () => {
  if (request?.compacted) sendContinuation();
});
```

Pass `lifecycle` into `createCompactContextTool`. Call `lifecycle.requested()` immediately before `ctx.compact()`. In `onComplete`, clear the in-flight guard and call `lifecycle.manualFinished()` without sending or notifying. In `onError`, clear the guard and call `lifecycle.manualFailed()`; notify only when it returns `false`. In the synchronous `catch`, call `lifecycle.manualFailed()`, notify, and rethrow. Give `createCompactContextTool` no-op defaults for all three lifecycle methods so its focused tests remain independent.

- [ ] **Step 4: Run focused tests and verify GREEN**

Run:

```bash
node --test --test-name-pattern="automatic compaction wins|terminating agent turn|asynchronous compaction failure" tests/core.test.js
```

Expected: PASS with one continuation in both idle and busy orderings and no false failure notification after the race.

- [ ] **Step 5: Run the full verification suite**

Run:

```bash
npm test
npm run check
git diff --check
```

Expected: all tests pass, syntax checks pass, and no whitespace errors appear.

- [ ] **Step 6: Review the final diff**

Confirm the diff changes only `tests/core.test.js` and `extensions/pi-compact/core.js`, preserves authorization guidance, does not change Pi settings, and has no duplicate-delivery path.

- [ ] **Step 7: Request commit and push authorization**

Present verification evidence and ask before running `git add`, `git commit`, or `git push`. If approved, use:

```bash
git add tests/core.test.js extensions/pi-compact/core.js
git commit -m "fix: continue after successful compaction event"
git push origin main
```

- [ ] **Step 8: Update and verify the installed package**

After push authorization and successful push, run:

```bash
pi update --extension git:github.com/williamleong/pi-compact
git -C ~/.pi/agent/git/github.com/williamleong/pi-compact rev-parse HEAD
npm --prefix ~/.pi/agent/git/github.com/williamleong/pi-compact test
```

Ask the user to run `/reload` before a separately authorized end-to-end compaction test.
