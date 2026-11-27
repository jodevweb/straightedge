import { defineStyles } from "straightedge";

export const styles = defineStyles("notifications", {
  region: {
    position: "fixed",
    right: "16px",
    bottom: "64px",
    zIndex: "50",
    display: "flex",
    flexDirection: "column",
    gap: "8px",
    width: "min(360px, calc(100vw - 32px))",
    pointerEvents: "none",
  },
  toast: {
    display: "flex",
    alignItems: "flex-start",
    gap: "10px",
    padding: "10px 10px 10px 14px",
    borderRadius: "var(--radius)",
    border: "1px solid var(--border)",
    borderLeftWidth: "3px",
    background: "var(--surface)",
    boxShadow: "var(--shadow)",
    pointerEvents: "auto",
    animation: "toast-in 160ms ease-out",
  },
  info: { borderLeftColor: "var(--accent)" },
  success: { borderLeftColor: "var(--success)" },
  error: { borderLeftColor: "var(--danger)" },
  text: { flex: "1", paddingTop: "2px" },
});
