import { defineFeature } from "straightedge";
import { Card, EmptyState, LinkButton } from "./components.tsx";

export const ui = defineFeature({
  name: "ui",
  components: [Card, LinkButton, EmptyState],
  exports: { Card, LinkButton, EmptyState },
});
