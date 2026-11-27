import { defineStyles } from "straightedge";

export const styles = defineStyles("live", {
  status: { display: "inline-flex", alignItems: "center", gap: "6px", color: "var(--text-2)", fontSize: "12px" },
  dot: { width: "8px", height: "8px", borderRadius: "50%" },
  connecting: { background: "var(--border-strong)" },
  live: { background: "var(--success)", boxShadow: "0 0 0 3px color-mix(in srgb, var(--success) 22%, transparent)" },
  offline: { background: "var(--warning)" },
});
