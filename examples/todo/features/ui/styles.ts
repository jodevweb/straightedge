import { defineStyles } from "straightedge";

export const styles = defineStyles("ui", {
  card: {
    width: "100%",
    maxWidth: "480px",
    margin: "0 auto",
    background: "var(--card)",
    border: "1px solid var(--line)",
    borderRadius: "14px",
    padding: "24px",
  },
  title: { margin: "0 0 16px", fontSize: "1.6rem" },
  link: {
    border: "0",
    background: "transparent",
    color: "var(--muted)",
    textDecoration: "underline",
    padding: "0",
    font: "inherit",
    cursor: "pointer",
    "&:disabled": { opacity: "0.4", cursor: "default" },
  },
  empty: { color: "var(--muted)", padding: "12px 0", margin: "0" },
});
