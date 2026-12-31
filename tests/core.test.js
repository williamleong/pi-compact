import test from "node:test";
import assert from "node:assert/strict";

import { createCompactContextTool } from "../extensions/pi-compact/core.js";
import piCompactExtension from "../extensions/pi-compact/index.js";

const parameters = { type: "object" };

function createContext({ hasUI = true, compact } = {}) {
  const notifications = [];
  return {
    notifications,
    ctx: {
      hasUI,
      ...(hasUI ? { ui: { notify: (...args) => notifications.push(args) } } : {}),
      compact: compact ?? (() => {}),
    },
  };
}

test("builds the compact_context tool with its permission rules", () => {
  const tool = createCompactContextTool(parameters);

  assert.equal(tool.name, "compact_context");
  assert.equal(tool.label, "Compact Context");
  assert.equal(tool.parameters, parameters);
  assert.match(tool.description, /authorized/i);
  assert.ok(tool.promptGuidelines.some((line) => /70%/.test(line) && /own judgment/i.test(line)));
  assert.ok(tool.promptGuidelines.some((line) => /direct user request/i.test(line)));
  assert.ok(tool.promptGuidelines.some((line) => /safe task boundary/i.test(line)));
});

test("registers exactly one compact_context tool and its compaction lifecycle hooks", () => {
  const tools = [];
  const handlers = [];
  const forbidden = (surface) => () => assert.fail(`${surface} must not be registered`);
  const pi = {
    registerTool: (tool) => tools.push(tool),
    registerCommand: forbidden("commands"),
    on: (event, handler) => handlers.push([event, handler]),
    appendEntry: forbidden("persisted state"),
  };

  piCompactExtension(pi);

  assert.equal(tools.length, 1);
  assert.equal(tools[0].name, "compact_context");
  assert.deepEqual(Object.keys(tools[0].parameters.properties), ["customInstructions"]);
  assert.equal(tools[0].parameters.required, undefined);
  assert.deepEqual(handlers.map(([event]) => event), [
    "session_shutdown",
    "session_compact",
    "session_start",
    "session_tree",
    "turn_end",
  ]);
});

test("drops pending callbacks when the session runtime shuts down", async () => {
  const tools = [];
  const messages = [];
  const handlers = new Map();
  piCompactExtension({
    registerTool: (tool) => tools.push(tool),
    on: (event, handler) => handlers.set(event, handler),
    sendMessage: (...args) => messages.push(args),
  });
  const calls = [];
  const { ctx, notifications } = createContext({
    compact: (options) => calls.push(options),
  });
  ctx.isIdle = () => false;

  await tools[0].execute("call-1", {}, undefined, undefined, ctx);
  assert.equal(typeof handlers.get("session_shutdown"), "function");
  await handlers.get("session_shutdown")({ reason: "reload" }, ctx);

  calls[0].onError(new Error("cancelled by reload"));
  await handlers.get("session_compact")({ reason: "manual", willRetry: false }, ctx);

  assert.equal(messages.length, 0);
  assert.deepEqual(notifications, [["Compaction started.", "info"]]);
});

test("queues the continuation before the terminating agent turn settles", async () => {
  const tools = [];
  const messages = [];
  const handlers = new Map();
  piCompactExtension({
    registerTool: (tool) => tools.push(tool),
    on: (event, handler) => handlers.set(event, handler),
    sendMessage: (...args) => messages.push(args),
  });
  const calls = [];
  const { ctx } = createContext({ compact: (options) => calls.push(options) });
  ctx.isIdle = () => false;

  await tools[0].execute("call-1", {}, undefined, undefined, ctx);
  assert.equal(typeof handlers.get("session_compact"), "function");
  await handlers.get("session_compact")({ reason: "manual", willRetry: false }, ctx);
  calls[0].onError(new Error("Already compacted"));
  await handlers.get("session_compact")({ reason: "manual", willRetry: false }, ctx);

  assert.equal(messages.length, 1);
  assert.match(messages[0][0].content, /compaction completed/i);
  assert.deepEqual(messages[0][1], { deliverAs: "followUp", triggerTurn: true });
});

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
  const { ctx, notifications } = createContext({
    compact: (options) => calls.push(options),
  });
  ctx.isIdle = () => true;

  await tools[0].execute("call-1", {}, undefined, undefined, ctx);
  assert.equal(typeof handlers.get("session_compact"), "function");
  await handlers.get("session_compact")({ reason: "threshold", willRetry: false }, ctx);
  calls[0].onError(new Error("Already compacted"));
  await handlers.get("session_compact")({ reason: "threshold", willRetry: false }, ctx);

  assert.equal(messages.length, 1);
  assert.match(messages[0][0].content, /compaction completed/i);
  assert.ok(notifications.some(([text]) => text === "Compaction completed."));
  assert.equal(notifications.some(([text]) => /failed/i.test(text)), false);
});

test("does not overwrite an unresolved continuation request", async () => {
  const tools = [];
  const messages = [];
  const handlers = new Map();
  piCompactExtension({
    registerTool: (tool) => tools.push(tool),
    on: (event, handler) => handlers.set(event, handler),
    sendMessage: (...args) => messages.push(args),
  });
  const calls = [];
  const { ctx } = createContext({ compact: (options) => calls.push(options) });
  ctx.isIdle = () => true;

  await tools[0].execute("call-1", {}, undefined, undefined, ctx);
  calls[0].onComplete();
  const blocked = await tools[0].execute("call-2", {}, undefined, undefined, ctx);

  assert.equal(calls.length, 1);
  assert.deepEqual(blocked.details, { started: false, reason: "continuation_pending" });

  await handlers.get("session_compact")({ reason: "manual", willRetry: false }, ctx);
  assert.equal(messages.length, 1);
});

test("clears a genuine failed request before the next compaction", async () => {
  const tools = [];
  const messages = [];
  const handlers = new Map();
  piCompactExtension({
    registerTool: (tool) => tools.push(tool),
    on: (event, handler) => handlers.set(event, handler),
    sendMessage: (...args) => messages.push(args),
  });
  const calls = [];
  const { ctx, notifications } = createContext({
    compact: (options) => calls.push(options),
  });
  ctx.isIdle = () => true;

  await tools[0].execute("call-1", {}, undefined, undefined, ctx);
  calls[0].onError(new Error("provider unavailable"));
  await tools[0].execute("call-2", {}, undefined, undefined, ctx);
  await handlers.get("session_compact")({ reason: "manual", willRetry: false }, ctx);

  assert.equal(calls.length, 2);
  assert.equal(messages.length, 1);
  assert.ok(notifications.some(([text]) => text === "Compaction failed: provider unavailable"));
});

test("forwards custom instructions unchanged and reports lifecycle notifications", async () => {
  const calls = [];
  const { ctx, notifications } = createContext({
    compact(options) {
      calls.push(options);
    },
  });
  const tool = createCompactContextTool(parameters);

  const result = await tool.execute(
    "call-1",
    { customInstructions: "Keep decisions and constraints." },
    undefined,
    undefined,
    ctx,
  );

  assert.equal(calls.length, 1);
  assert.equal(calls[0].customInstructions, "Keep decisions and constraints.");
  assert.deepEqual(result.details, { started: true });
  assert.equal(result.terminate, true);
  assert.deepEqual(notifications, [["Compaction started.", "info"]]);

  calls[0].onComplete();
  assert.deepEqual(notifications, [["Compaction started.", "info"]]);
});

test("blocks concurrent compactions and permits another after completion", async () => {
  const calls = [];
  const { ctx } = createContext({ compact: (options) => calls.push(options) });
  const tool = createCompactContextTool(parameters);

  await tool.execute("call-1", {}, undefined, undefined, ctx);
  const blocked = await tool.execute("call-2", {}, undefined, undefined, ctx);

  assert.equal(calls.length, 1);
  assert.deepEqual(blocked.details, { started: false, reason: "in_flight" });

  calls[0].onComplete();
  await tool.execute("call-3", {}, undefined, undefined, ctx);
  assert.equal(calls.length, 2);
});

test("clears the guard and reports an asynchronous compaction failure", async () => {
  const calls = [];
  const { ctx, notifications } = createContext({ compact: (options) => calls.push(options) });
  const tool = createCompactContextTool(parameters);

  await tool.execute("call-1", {}, undefined, undefined, ctx);
  calls[0].onError(new Error("provider unavailable"));
  await tool.execute("call-2", {}, undefined, undefined, ctx);

  assert.equal(calls.length, 2);
  assert.ok(
    notifications.some(
      ([text, level]) => text === "Compaction failed: provider unavailable" && level === "error",
    ),
  );
});

test("does not access UI methods when UI is unavailable", async () => {
  const calls = [];
  const { ctx } = createContext({ hasUI: false, compact: (options) => calls.push(options) });
  const tool = createCompactContextTool(parameters);

  await tool.execute("call-1", {}, undefined, undefined, ctx);
  calls[0].onComplete();
  calls[0].onError(new Error("ignored notification"));

  assert.equal(calls.length, 1);
});

test("clears the guard and rethrows a synchronous compaction error", async () => {
  let attempts = 0;
  const error = new Error("compact unavailable");
  const { ctx, notifications } = createContext({
    compact() {
      attempts += 1;
      throw error;
    },
  });
  const tool = createCompactContextTool(parameters);

  await assert.rejects(
    tool.execute("call-1", {}, undefined, undefined, ctx),
    /compact unavailable/,
  );
  await assert.rejects(
    tool.execute("call-2", {}, undefined, undefined, ctx),
    /compact unavailable/,
  );

  assert.equal(attempts, 2);
  assert.ok(
    notifications.some(
      ([text, level]) => text === "Compaction failed: compact unavailable" && level === "error",
    ),
  );
});

function createUsageSession() {
  const tools = [];
  const handlers = new Map();
  piCompactExtension({
    registerTool: (tool) => tools.push(tool),
    on: (event, handler) => handlers.set(event, handler),
    sendMessage: () => {},
  });
  const { ctx } = createContext();
  return {
    ctx,
    tool: tools[0],
    start: (branch) =>
      handlers.get("session_start")(
        { type: "session_start", reason: "resume" },
        { ...ctx, sessionManager: { getBranch: () => branch } },
      ),
    switchBranch: (branch) =>
      handlers.get("session_tree")(
        { type: "session_tree" },
        { ...ctx, sessionManager: { getBranch: () => branch } },
      ),
    compacted: () => handlers.get("session_compact")({ reason: "threshold", willRetry: false }, ctx),
    async endTurn(percent, { outcome = "completed", entries = [] } = {}) {
      ctx.getContextUsage = () => percent === undefined ? undefined : { percent };
      return handlers.get("turn_end")({ type: "turn_end", outcome, entries }, ctx);
    },
  };
}

test("offers compaction once when context usage passes 70%", async () => {
  const session = createUsageSession();
  const earlier = { type: "custom", customType: "other-extension" };

  assert.equal(await session.endTurn(70), undefined);
  const result = await session.endTurn(71.4, { entries: [earlier] });

  assert.equal(result.entries.length, 2);
  assert.equal(result.entries[0], earlier);
  assert.equal(result.entries[1].type, "custom_message");
  assert.equal(result.entries[1].display, false);
  assert.match(result.entries[1].content, /passed 70%.*71\.4%/);
  assert.match(result.entries[1].content, /until the next compaction/i);
  assert.match(result.entries[1].content, /may compact/i);
  assert.equal(result.continue, undefined, "must not start another turn");

  assert.equal(await session.endTurn(80), undefined);
  assert.equal(await session.endTurn(95), undefined);
});

test("offers compaction again after usage has dropped", async () => {
  const session = createUsageSession();

  assert.ok(await session.endTurn(75));
  assert.equal(await session.endTurn(10), undefined);
  assert.ok(await session.endTurn(72));
});

test("renews the expired offer when a compaction leaves usage above 70%", async () => {
  const session = createUsageSession();

  assert.ok(await session.endTurn(75));
  await session.compacted();
  assert.equal(await session.endTurn(null), undefined);
  assert.ok(await session.endTurn(76));
  assert.equal(await session.endTurn(77), undefined);
});

test("follows the current branch after /tree navigation", async () => {
  const session = createUsageSession();
  const [notice] = (await session.endTurn(75)).entries;

  await session.switchBranch([{ type: "message" }]);
  assert.ok(await session.endTurn(75));
  await session.switchBranch([{ type: "message" }]);
  await session.switchBranch([notice]);
  assert.equal(await session.endTurn(75), undefined);
});

test("stays silent when usage is unknown", async () => {
  const session = createUsageSession();

  assert.equal(await session.endTurn(undefined), undefined);
  assert.equal(await session.endTurn(null), undefined);
});

test("defers the offer past a failed turn", async () => {
  const session = createUsageSession();

  assert.equal(await session.endTurn(75, { outcome: "error" }), undefined);
  assert.equal(await session.endTurn(75, { outcome: "aborted" }), undefined);
  assert.ok(await session.endTurn(75));
});

test("does not offer compaction while one is already requested", async () => {
  const session = createUsageSession();

  let compaction;
  session.ctx.compact = (options) => (compaction = options);
  await session.tool.execute("call-1", {}, undefined, undefined, session.ctx);

  assert.equal(await session.endTurn(75), undefined);
  compaction.onError(new Error("provider unavailable"));
  assert.ok(await session.endTurn(75), "the offer is deferred, not dropped");
});

test("does not repeat the offer when a session is reloaded or resumed", async () => {
  const original = createUsageSession();
  const [notice] = (await original.endTurn(75)).entries;
  const reply = { type: "message" };

  const resumed = createUsageSession();
  await resumed.start([reply, notice, reply]);
  assert.equal(await resumed.endTurn(76), undefined);

  const compacted = createUsageSession();
  await compacted.start([notice, { type: "compaction" }, reply]);
  assert.ok(await compacted.endTurn(76));
});
