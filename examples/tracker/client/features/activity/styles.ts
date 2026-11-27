import { defineStyles } from "straightedge";

export const styles = defineStyles("activity", {
  list: { listStyle: "none", margin: "0", padding: "0", display: "flex", flexDirection: "column" },
  item: {
    display: "flex",
    alignItems: "flex-start",
    gap: "10px",
    padding: "9px 0",
    borderTop: "1px solid var(--border)",
    "&:first-child": { borderTop: "0", paddingTop: "0" },
  },
  text: { flex: "1", minWidth: "0", color: "var(--text-2)", lineHeight: "1.45" },
  actor: { color: "var(--text)", fontWeight: "600" },
  ref: { fontFamily: "var(--mono)", fontSize: "12px", color: "var(--accent)", "&:hover": { textDecoration: "underline" } },
  title: { color: "var(--text)" },
  time: { color: "var(--muted)", fontSize: "12px", whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" },
});
