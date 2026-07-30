export function registerCompactContext(pi, parameters) {
  let active = true;
  let request;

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
    if (!request || request.compacted) return;
    request.compacted = true;
    if (ctx?.hasUI && ctx.ui) ctx.ui.notify("Compaction completed.", "info");
    if (ctx.isIdle()) sendContinuation();
  });

  pi.on("agent_settled", () => {
    if (request?.compacted) sendContinuation();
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
