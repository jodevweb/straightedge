import { defineStyles } from "straightedge";

export const styles = defineStyles("filters", {
  bar: { display: "flex", gap: "6px", margin: "16px 0 8px" },
  button: {
    border: "1px solid var(--line)",
    background: "transparent",
    color: "var(--muted)",
    borderRadius: "999px",
    padding: "2px 12px",
  },
  active: { color: "var(--accent)", borderColor: "var(--accent)" },
});
