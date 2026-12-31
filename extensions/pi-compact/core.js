// Matches the usage at which Pi's footer turns yellow.
const SUGGEST_ABOVE_PERCENT = 70;
const SUGGESTION_TYPE = "pi-compact-suggestion";

export function registerCompactContext(pi, parameters) {
  let active = true;
  let request;
  let suggested = false;

  const clearFinishedRequest = () => {
    if (request?.sent && request.manualFinished) request = undefined;
  };

  const sendContinuation = () => {
    if (!active || !request || request.sent) return;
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
    isActive() {
      return active;
    },
    requested() {
      if (request) return false;
      request = { compacted: false, sent: false, manualFinished: false };
      return true;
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

  pi.on("session_shutdown", () => {
    active = false;
    request = undefined;
  });

  pi.on("session_compact", (_event, ctx) => {
    suggested = false;
    if (!request || request.compacted) return;
    request.compacted = true;
    if (ctx?.hasUI && ctx.ui) ctx.ui.notify("Compaction completed.", "info");
    sendContinuation();
  });

  // A reload, resume or branch switch must not repeat a notice the branch already has.
  const restoreSuggested = (_event, ctx) => {
    const latest = ctx.sessionManager
      .getBranch()
      .findLast((entry) => entry.type === "compaction" || entry.customType === SUGGESTION_TYPE);
    suggested = latest?.customType === SUGGESTION_TYPE;
  };
  pi.on("session_start", restoreSuggested);
  pi.on("session_tree", restoreSuggested);

  pi.on("turn_end", (event, ctx) => {
    const percent = ctx.getContextUsage()?.percent;
    // Usage is unknown between a compaction and the next response.
    if (percent == null) return;
    if (percent <= SUGGEST_ABOVE_PERCENT) {
      suggested = false;
      return;
    }
    if (suggested || request || event.outcome !== "completed") return;
    suggested = true;
    return {
      entries: [
        ...event.entries,
        {
          type: "custom_message",
          customType: SUGGESTION_TYPE,
          content: `Context usage has passed ${SUGGEST_ABOVE_PERCENT}% (now ${percent.toFixed(1)}%). Until the next compaction, or until usage drops back to ${SUGGEST_ABOVE_PERCENT}%, you may compact with compact_context without asking, if and when you judge it useful. A natural break where the earlier detail is no longer needed is usually a good time. Carrying on without compacting is also fine. This is a notice, not a user request; do not reply to it.`,
          display: false,
        },
      ],
    };
  });

  pi.registerTool(createCompactContextTool(parameters, lifecycle));
}

export function createCompactContextTool(parameters, lifecycle = {}) {
  const isActive = lifecycle.isActive ?? (() => true);
  const requested = lifecycle.requested ?? (() => true);
  const manualFinished = lifecycle.manualFinished ?? (() => {});
  const manualFailed = lifecycle.manualFailed ?? (() => false);
  let compactionInFlight = false;

  const notify = (ctx, text, level = "info") => {
    if (isActive() && ctx?.hasUI && ctx.ui) ctx.ui.notify(text, level);
  };

  return {
    name: "compact_context",
    label: "Compact Context",
    description: "Trigger Pi context compaction when the user has authorized it, or on your own judgment after a notice that context usage is above 70%.",
    promptSnippet: "Compact context when the user authorizes it, or at your discretion above 70% usage",
    promptGuidelines: [
      "Use compact_context after a direct user request, explicit approval, or an active standing authorization. Once a notice says context usage is above 70%, you may also use it on your own judgment, until the next compaction or until usage drops back to 70%; not compacting is equally fine.",
      "Never use compact_context when the user has asked you not to compact.",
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

      if (!requested()) {
        return {
          content: [{ type: "text", text: "A compaction continuation is still pending." }],
          details: { started: false, reason: "continuation_pending" },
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
            manualFinished();
          },
          onError: (error) => {
            compactionInFlight = false;
            if (!isActive()) return;
            if (!manualFailed()) {
              notify(ctx, `Compaction failed: ${error.message}`, "error");
            }
          },
        });
      } catch (error) {
        compactionInFlight = false;
        manualFailed();
        notify(
          ctx,
          `Compaction failed: ${error instanceof Error ? error.message : String(error)}`,
          "error",
        );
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
