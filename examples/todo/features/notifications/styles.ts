import { defineStyles } from "straightedge";

export const styles = defineStyles("notifications", {
  list: { display: "grid", gap: "8px", marginBottom: "12px", "&:empty": { display: "none" } },
  notification: {
    display: "flex",
    justifyContent: "space-between",
    gap: "12px",
    padding: "10px 12px",
    borderRadius: "8px",
    background: "color-mix(in srgb, #c0392b 12%, transparent)",
    fontSize: "0.9rem",
  },
});
