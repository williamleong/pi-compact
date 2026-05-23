import { StringEnum, Type } from "@earendil-works/pi-ai";

import {
  STATE_ENTRY_TYPE,
  STATE_VERSION,
  advanceAgentEnd,
  advanceTurnEnd,
  buildCompactionInstructions,
  clearRules,
  createEmptyState,
  formatRule,
  formatRuleList,
  formatStatus,
  markToolObserved,
  sanitizeState,
  scheduleRule,
  statesEqual,
} from "./core.js";

const CompactControlParams = Type.Object({
  action: StringEnum(["schedule", "list", "clear"]),
  when: Type.Optional(
    Type.String({
      description:
        "Schedule target such as 'this task', '3 turns', 'context > 70%', 'agent_end', 'turn_end', or 'tool bash'",
    }),
  ),
  id: Type.Optional(Type.Number({ description: "Rule id to clear. Omit to clear all rules." })),
  instructions: Type.Optional(
    Type.String({ description: "Optional custom instructions to pass into the future compaction." }),
  ),
});

export default function (pi) {
  let state = createEmptyState();
  let compactionInFlight = false;

  function notify(ctx, text, level = "info") {
    if (ctx?.hasUI && ctx.ui) ctx.ui.notify(text, level);
  }

  function updateStatus(ctx) {
    if (!ctx?.hasUI || !ctx.ui) return;
    ctx.ui.setStatus("pi-compact", formatStatus(state));
  }

  function persistState(note) {
    pi.appendEntry(STATE_ENTRY_TYPE, {
      version: STATE_VERSION,
      nextId: state.nextId,
      rules: state.rules,
      note,
      timestamp: Date.now(),
    });
  }

  function setState(nextState, note, ctx) {
    if (statesEqual(state, nextState)) return false;
    state = sanitizeState(nextState);
    persistState(note);
    updateStatus(ctx);
    return true;
  }

  function reconstructState(ctx) {
    let nextState = createEmptyState();
    for (const entry of ctx.sessionManager.getBranch()) {
      if (entry.type === "custom" && entry.customType === STATE_ENTRY_TYPE) {
        nextState = sanitizeState(entry.data);
      }
    }
    state = nextState;
    updateStatus(ctx);
  }

  function startCompaction(ctx, matchedRules, previousState, reason) {
    if (!matchedRules.length) return;
    if (compactionInFlight) {
      notify(ctx, `Merged ${matchedRules.length} compact rule(s) into the in-flight compaction.`, "info");
      return;
    }

    const customInstructions = buildCompactionInstructions(matchedRules);
    compactionInFlight = true;
    notify(ctx, `Compacting: ${matchedRules.map(formatRule).join("; ")}`, "info");

    try {
      ctx.compact({
        customInstructions,
        onComplete: () => {
          compactionInFlight = false;
          notify(ctx, "Scheduled compaction completed.", "info");
        },
        onError: (error) => {
          compactionInFlight = false;
          state = sanitizeState(previousState);
          persistState(`restore:${reason}`);
          updateStatus(ctx);
          notify(ctx, `Scheduled compaction failed: ${error.message}`, "error");
        },
      });
    } catch (error) {
      compactionInFlight = false;
      state = sanitizeState(previousState);
      persistState(`restore:${reason}`);
      updateStatus(ctx);
      notify(ctx, `Scheduled compaction failed: ${error instanceof Error ? error.message : String(error)}`, "error");
    }
  }

  function scheduleFromText(ctx, when, instructions) {
    const result = scheduleRule(state, when, instructions);
    if (!result.ok) return result;

    setState(result.state, `schedule:${result.rule.kind}`, ctx);
    return {
      ok: true,
      message: `Scheduled ${formatRule(result.rule)}${result.rule.instructions ? " with custom instructions" : ""}.`,
      rule: result.rule,
    };
  }

  function clearFromId(ctx, id) {
    const result = clearRules(state, id);
    if (!result.ok) return result;
    setState(result.state, id === undefined ? "clear:all" : `clear:${id}`, ctx);
    return {
      ok: true,
      message:
        id === undefined ? `Cleared ${result.cleared} compact rule(s).` : `Cleared compact rule #${Number(id)}.`,
    };
  }

  pi.on("session_start", async (_event, ctx) => {
    compactionInFlight = false;
    reconstructState(ctx);
  });

  pi.on("session_tree", async (_event, ctx) => {
    compactionInFlight = false;
    reconstructState(ctx);
  });

  pi.on("session_shutdown", async (_event, ctx) => {
    compactionInFlight = false;
    if (ctx?.hasUI && ctx.ui) ctx.ui.setStatus("pi-compact", undefined);
  });

  pi.on("tool_call", async (event, ctx) => {
    const result = markToolObserved(state, event.toolName);
    if (result.changed) setState(result.state, `arm-tool:${event.toolName}`, ctx);
  });

  pi.on("turn_end", async (_event, ctx) => {
    const previousState = state;
    const usage = ctx.getContextUsage();
    const contextPercent = usage?.percent ?? null;
    const result = advanceTurnEnd(state, contextPercent);

    if (statesEqual(previousState, result.state) && result.matched.length === 0) return;
    setState(result.state, "turn_end", ctx);
    if (result.matched.length > 0) startCompaction(ctx, result.matched, previousState, "turn_end");
  });

  pi.on("agent_end", async (_event, ctx) => {
    const previousState = state;
    const result = advanceAgentEnd(state);
    if (statesEqual(previousState, result.state) && result.matched.length === 0) return;
    setState(result.state, "agent_end", ctx);
    if (result.matched.length > 0) startCompaction(ctx, result.matched, previousState, "agent_end");
  });

  pi.registerTool({
    name: "compact_control",
    label: "Compact Control",
    description:
      "Schedule, list, or clear future compactions. Use this when the user asks to compact after a task, after N turns, when context exceeds a threshold, after agent_end/turn_end, or after a specific tool call.",
    parameters: CompactControlParams,

    async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
      if (params.action === "list") {
        return {
          content: [{ type: "text", text: formatRuleList(state) }],
          details: { nextId: state.nextId, rules: state.rules },
        };
      }

      if (params.action === "clear") {
        const result = clearFromId(ctx, params.id);
        if (!result.ok) {
          return {
            content: [{ type: "text", text: `Error: ${result.error}` }],
            details: { nextId: state.nextId, rules: state.rules, error: result.error },
            isError: true,
          };
        }
        return {
          content: [{ type: "text", text: result.message }],
          details: { nextId: state.nextId, rules: state.rules },
        };
      }

      if (!params.when) {
        const error = "'when' is required for action 'schedule'.";
        return {
          content: [{ type: "text", text: `Error: ${error}` }],
          details: { nextId: state.nextId, rules: state.rules, error },
          isError: true,
        };
      }

      const result = scheduleFromText(ctx, params.when, params.instructions);
      if (!result.ok) {
        return {
          content: [{ type: "text", text: `Error: ${result.error}` }],
          details: { nextId: state.nextId, rules: state.rules, error: result.error },
          isError: true,
        };
      }

      return {
        content: [{ type: "text", text: result.message }],
        details: { nextId: state.nextId, rules: state.rules },
      };
    },
  });

  pi.registerCommand("compact-after", {
    description: "Schedule a future compaction, for example: /compact-after this task",
    handler: async (args, ctx) => {
      const result = scheduleFromText(ctx, args, undefined);
      if (!result.ok) {
        notify(ctx, result.error, "error");
        return;
      }
      notify(ctx, result.message, "info");
    },
  });

  pi.registerCommand("compact-rules", {
    description: "List scheduled compaction rules",
    handler: async (_args, ctx) => {
      notify(ctx, formatRuleList(state), "info");
    },
  });

  pi.registerCommand("compact-clear", {
    description: "Clear one compaction rule by id, or all rules with '/compact-clear all'",
    handler: async (args, ctx) => {
      const trimmed = String(args ?? "").trim().toLowerCase();
      const id = !trimmed || trimmed === "all" ? undefined : Number(trimmed);
      const result = clearFromId(ctx, id);
      if (!result.ok) {
        notify(ctx, result.error, "error");
        return;
      }
      notify(ctx, result.message, "info");
    },
  });
}
