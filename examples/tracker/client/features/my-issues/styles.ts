import { defineStyles } from "straightedge";

export const styles = defineStyles("my-issues", {
  list: { listStyle: "none", margin: "0", padding: "0", display: "flex", flexDirection: "column" },
  row: {
    display: "flex",
    alignItems: "center",
    gap: "10px",
    padding: "8px 10px",
    margin: "0 -10px",
    borderRadius: "var(--radius-sm)",
    "&:hover": { background: "var(--surface-2)" },
  },
  ref: { fontFamily: "var(--mono)", fontSize: "12px", color: "var(--muted)", minWidth: "56px" },
  title: { flex: "1", minWidth: "0", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontWeight: "500" },
  groups: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: "16px", alignItems: "start" },
  count: { color: "var(--muted)", fontWeight: "500", fontVariantNumeric: "tabular-nums" },
});
