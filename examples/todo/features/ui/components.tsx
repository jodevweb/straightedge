// Shared UI components. Other features reuse this look by using
// these components, never by borrowing the classes (which stay private to this feature).

import { component } from "straightedge";
import type { Child, Reactive } from "straightedge";
import { styles } from "./styles.ts";

export const Card = component({
  name: "Card",
  view: (_context, { title, children }: { title: string; children: Child }) => (
    <main class={styles.card}>
      <h1 class={styles.title}>{title}</h1>
      {children}
    </main>
  ),
});

export const LinkButton = component({
  name: "LinkButton",
  view: (
    _context,
    { label, onClick, disabled = false }: { label: string; onClick: () => void; disabled?: Reactive<boolean> }
  ) => (
    <button class={styles.link} disabled={disabled} onClick={() => onClick()}>
      {label}
    </button>
  ),
});

export const EmptyState = component({
  name: "EmptyState",
  view: (_context, { text }: { text: string }) => <p class={styles.empty}>{text}</p>,
});
