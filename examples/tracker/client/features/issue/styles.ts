import { defineStyles } from "straightedge";

export const styles = defineStyles("issue", {
  layout: {
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr) 280px",
    gap: "20px",
    alignItems: "start",
    "@media (max-width: 900px)": { gridTemplateColumns: "minmax(0, 1fr)" },
  },
  main: { display: "flex", flexDirection: "column", gap: "20px", minWidth: "0" },
  crumbs: { display: "inline-flex", alignItems: "center", gap: "6px" },
  crumbLink: { color: "var(--muted)", "&:hover": { color: "var(--accent)" } },
  ref: { fontFamily: "var(--mono)" },

  // --- Edit form ---
  form: { display: "flex", flexDirection: "column", gap: "4px" },
  row: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0 14px", "@media (max-width: 560px)": { gridTemplateColumns: "1fr" } },
  formError: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "12px",
    padding: "8px 8px 8px 12px",
    borderRadius: "var(--radius-sm)",
    background: "var(--danger-soft)",
    color: "var(--danger)",
  },
  formActions: { display: "flex", alignItems: "center", justifyContent: "flex-end", gap: "8px", paddingTop: "8px" },
  formState: { marginRight: "auto", display: "inline-flex", alignItems: "center", gap: "8px", color: "var(--muted)", fontSize: "12px" },
  stale: {
    padding: "8px 12px",
    borderRadius: "var(--radius-sm)",
    background: "var(--warning-soft)",
    color: "var(--warning)",
    fontSize: "13px",
  },

  // --- Details ---
  details: { display: "grid", gridTemplateColumns: "auto 1fr", gap: "10px 12px", margin: "0", alignItems: "center" },
  term: { color: "var(--muted)", fontSize: "12px" },
  value: { margin: "0", display: "flex", alignItems: "center", gap: "8px", minWidth: "0" },

  // --- Comments ---
  comments: { listStyle: "none", margin: "0", padding: "0", display: "flex", flexDirection: "column", gap: "14px" },
  comment: { display: "flex", gap: "10px" },
  commentBody: { flex: "1", minWidth: "0", display: "flex", flexDirection: "column", gap: "2px" },
  commentHead: { display: "flex", alignItems: "baseline", gap: "8px" },
  author: { fontWeight: "600" },
  time: { color: "var(--muted)", fontSize: "12px" },
  text: { color: "var(--text-2)", whiteSpace: "pre-wrap", overflowWrap: "anywhere" },
  commentForm: { display: "flex", flexDirection: "column", gap: "4px", paddingTop: "12px", borderTop: "1px solid var(--border)" },
  commentActions: { display: "flex", justifyContent: "flex-end", alignItems: "center", gap: "8px" },
  commentError: { color: "var(--danger)", fontSize: "12px", marginRight: "auto" },
});
