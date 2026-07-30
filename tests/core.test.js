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

test("builds the user-authorized compact_context tool", () => {
  const tool = createCompactContextTool(parameters);

  assert.equal(tool.name, "compact_context");
  assert.equal(tool.label, "Compact Context");
  assert.equal(tool.parameters, parameters);
  assert.match(tool.description, /authorized/i);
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
    "agent_settled",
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
  await handlers.get("agent_settled")({}, ctx);

  assert.equal(messages.length, 0);
  assert.deepEqual(notifications, [["Compaction started.", "info"]]);
});

test("waits for the terminating agent turn to settle before continuing", async () => {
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
  assert.equal(messages.length, 0);

  await handlers.get("agent_settled")();
  await handlers.get("agent_settled")();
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
  await handlers.get("agent_settled")();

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
