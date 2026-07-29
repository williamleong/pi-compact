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
