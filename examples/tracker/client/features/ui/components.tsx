// Shared UI: the Tracker's look, as components. Other features reuse it through these components, never by
// borrowing the classes (which stay private to this feature).

import { component, onMount } from "straightedge";
import type { Child, ClassName, Field, Reactive } from "straightedge";
import { PRIORITY_LABELS, STATUS_LABELS } from "../../../shared/schemas.ts";
import type { Member, Priority, Status } from "../../../shared/schemas.ts";
import { styles } from "./styles.ts";

// --- Buttons ---------------------------------------------------------------------------

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

const VARIANTS: Readonly<Record<ButtonVariant, ClassName>> = {
  primary: styles.primary,
  secondary: styles.secondary,
  ghost: styles.ghost,
  danger: styles.danger,
};

export interface ButtonProps {
  readonly children: Child;
  readonly variant?: ButtonVariant;
  readonly size?: "small" | "normal";
  /** "submit" inside a form; "button" (the default) everywhere else, so a click never submits by accident. */
  readonly type?: "button" | "submit";
  readonly disabled?: Reactive<boolean>;
  /** For toggles: aria-pressed, and the pressed look. */
  readonly pressed?: () => boolean;
  readonly onClick?: () => void;
}

export const Button = component({
  name: "Button",
  view: (_context, { children, variant = "secondary", size = "normal", type = "button", disabled = false, pressed, onClick }: ButtonProps) => (
    <button
      type={type}
      class={() => [styles.button, VARIANTS[variant], size === "small" && styles.small, pressed?.() === true && styles.pressed]}
      disabled={disabled}
      aria-pressed={pressed === undefined ? null : () => (pressed() ? "true" : "false")}
      onClick={() => onClick?.()}
    >
      {children}
    </button>
  ),
});

/** A small square button with a symbol. The label is what a screen reader says (and the tooltip). */
export const IconButton = component({
  name: "IconButton",
  view: (
    _context,
    { label, icon, disabled = false, onClick }: { label: Reactive<string>; icon: string; disabled?: Reactive<boolean>; onClick: () => void }
  ) => (
    <button type="button" class={styles.iconButton} aria-label={label} title={label} disabled={disabled} onClick={() => onClick()}>
      <span aria-hidden="true">{icon}</span>
    </button>
  ),
});

// --- Layout ----------------------------------------------------------------------------

export const Card = component({
  name: "Card",
  view: (_context, { title, actions, children }: { title?: string; actions?: Child; children: Child }) => (
    <section class={styles.card} aria-label={title ?? null}>
      {title === undefined ? null : (
        <header class={styles.cardHeader}>
          <h2 class={styles.cardTitle}>{title}</h2>
          {actions}
        </header>
      )}
      <div class={styles.cardBody}>{children}</div>
    </section>
  ),
});

export const PageHeader = component({
  name: "PageHeader",
  view: (
    _context,
    { title, eyebrow, subtitle, actions }: { title: Reactive<string>; eyebrow?: Child; subtitle?: Child; actions?: Child }
  ) => (
    <header class={styles.pageHeader}>
      <div class={styles.pageTitles}>
        {eyebrow === undefined ? null : <span class={styles.pageEyebrow}>{eyebrow}</span>}
        <h1>{title}</h1>
        {subtitle === undefined ? null : <p class={styles.pageSubtitle}>{subtitle}</p>}
      </div>
      {actions === undefined ? null : <div class={styles.pageActions}>{actions}</div>}
    </header>
  ),
});

// --- People ----------------------------------------------------------------------------

const HUES: readonly ClassName[] = [
  styles.hue0, styles.hue30, styles.hue60, styles.hue90, styles.hue120, styles.hue150,
  styles.hue180, styles.hue210, styles.hue240, styles.hue270, styles.hue300, styles.hue330,
];

/** The member's hue (0-359), rounded to the nearest of the 12 declared tones. */
function hueClass(hue: number): ClassName {
  return HUES[Math.round(hue / 30) % HUES.length] ?? styles.hue0;
}

/** Initials on the member's color. No member: a dashed circle, "Unassigned". */
export const Avatar = component({
  name: "Avatar",
  view: (_context, { member, size = "normal" }: { member: () => Member | undefined; size?: "small" | "normal" | "large" }) => (
    <span
      class={() => {
        const current = member();
        return [
          styles.avatar,
          size === "small" && styles.avatarSmall,
          size === "large" && styles.avatarLarge,
          current === undefined ? styles.avatarNone : hueClass(current.hue),
        ];
      }}
      role="img"
      aria-label={() => member()?.name ?? "Unassigned"}
      title={() => member()?.name ?? "Unassigned"}
    >
      {() => member()?.initials ?? "?"}
    </span>
  ),
});

// --- Badges ----------------------------------------------------------------------------

export type Tone = "neutral" | "accent" | "success" | "warning" | "danger" | "muted";

const TONES: Readonly<Record<Tone, ClassName>> = {
  neutral: styles.toneNeutral,
  accent: styles.toneAccent,
  success: styles.toneSuccess,
  warning: styles.toneWarning,
  danger: styles.toneDanger,
  muted: styles.toneMuted,
};

export const Badge = component({
  name: "Badge",
  view: (_context, { tone, dot = false, children }: { tone: Reactive<Tone>; dot?: boolean; children: Child }) => (
    <span class={() => [styles.badge, TONES[typeof tone === "function" ? tone() : tone]]}>
      {dot ? <span class={styles.dot} aria-hidden="true" /> : null}
      {children}
    </span>
  ),
});

const STATUS_TONES: Readonly<Record<Status, Tone>> = { todo: "neutral", doing: "accent", review: "warning", done: "success" };
const PRIORITY_TONES: Readonly<Record<Priority, Tone>> = { low: "muted", medium: "neutral", high: "warning", urgent: "danger" };

export const StatusBadge = component({
  name: "StatusBadge",
  view: (_context, { status }: { status: () => Status }) => (
    <Badge tone={() => STATUS_TONES[status()]} dot>
      {() => STATUS_LABELS[status()]}
    </Badge>
  ),
});

export const PriorityBadge = component({
  name: "PriorityBadge",
  view: (_context, { priority }: { priority: () => Priority }) => (
    <Badge tone={() => PRIORITY_TONES[priority()]}>{() => PRIORITY_LABELS[priority()]}</Badge>
  ),
});

// --- Dialog ----------------------------------------------------------------------------

/**
 * A modal dialog (the native <dialog>: focus stays inside, Escape closes it). Render it inside when(): it opens
 * when it appears, and onClose is called for Escape and the close button; the owner decides to remove it.
 */
export const Dialog = component({
  name: "Dialog",
  view: (_context, { title, onClose, children }: { title: string; onClose: () => void; children: Child }) => {
    const titleId = `dialog-title-${crypto.getRandomValues(new Uint32Array(1))[0] ?? 0}`;
    const dialog = (
      <dialog
        class={styles.dialog}
        aria-labelledby={titleId}
        onCancel={(event) => {
          event.preventDefault(); // Escape: the owner closes it, so its state stays the truth
          onClose();
        }}
      >
        <header class={styles.dialogHeader}>
          <h2 id={titleId}>{title}</h2>
          <IconButton label="Close" icon="✕" onClick={onClose} />
        </header>
        <div class={styles.dialogBody}>{children}</div>
      </dialog>
    ) as HTMLDialogElement; // JSX gives a Node; this one is a <dialog>, opened below
    onMount(() => dialog.showModal());
    return dialog;
  },
});

// --- States ----------------------------------------------------------------------------

export const EmptyState = component({
  name: "EmptyState",
  view: (_context, { title, children }: { title: string; children?: Child }) => (
    <div class={styles.empty}>
      <p class={styles.emptyTitle}>{title}</p>
      {children === undefined ? null : <p>{children}</p>}
    </div>
  ),
});

export const Spinner = component({
  name: "Spinner",
  view: (_context, { label }: { label: string }) => (
    <div class={styles.spinnerRow} role="status">
      <span class={styles.spinner} aria-hidden="true" />
      {label}
    </div>
  ),
});

/** What catchErrors shows instead of a crashed part of the page. */
export const ErrorPanel = component({
  name: "ErrorPanel",
  view: (_context, { title, error, retry }: { title: string; error: unknown; retry: () => void }) => (
    <div class={styles.errorPanel} role="alert">
      <p class={styles.errorTitle}>{title}</p>
      <p class={styles.errorDetail}>{error instanceof Error ? error.message : String(error)}</p>
      <Button size="small" onClick={retry}>
        Retry
      </Button>
    </div>
  ),
});

// --- Form fields -----------------------------------------------------------------------
// One label, one control bound to a form field (see defineForm), and the field's error under it.

export const TextField = component({
  name: "TextField",
  view: (_context, { label, field, placeholder = "" }: { label: string; field: Field<string>; placeholder?: string }) => (
    <div class={styles.field}>
      <label class={styles.label} for={field.id}>
        {label}
      </label>
      <input class={styles.input} placeholder={placeholder} {...field.bind()} />
      <p class={styles.fieldError} id={field.errorId}>
        {() => field.error() ?? ""}
      </p>
    </div>
  ),
});

export const TextAreaField = component({
  name: "TextAreaField",
  view: (_context, { label, field, placeholder = "" }: { label: string; field: Field<string>; placeholder?: string }) => (
    <div class={styles.field}>
      <label class={styles.label} for={field.id}>
        {label}
      </label>
      <textarea class={styles.textarea} placeholder={placeholder} {...field.bind()} />
      <p class={styles.fieldError} id={field.errorId}>
        {() => field.error() ?? ""}
      </p>
    </div>
  ),
});

export interface Option {
  readonly value: string;
  readonly label: string;
}

export const SelectField = component({
  name: "SelectField",
  view: (_context, { label, field, options }: { label: string; field: Field<string>; options: readonly Option[] }) => (
    <div class={styles.field}>
      <label class={styles.label} for={field.id}>
        {label}
      </label>
      <select class={styles.select} {...field.bind()}>
        {options.map((option) => (
          <option value={option.value}>{option.label}</option>
        ))}
      </select>
      <p class={styles.fieldError} id={field.errorId}>
        {() => field.error() ?? ""}
      </p>
    </div>
  ),
});

/** A small labelled select outside a form (filters). */
export const InlineSelect = component({
  name: "InlineSelect",
  view: (
    _context,
    { label, value, options, onChange }: { label: string; value: () => string; options: readonly Option[]; onChange: (value: string) => void }
  ) => (
    <label class={styles.inlineField}>
      <span class={styles.inlineLabel}>{label}</span>
      <select class={styles.compactSelect} value={value} onChange={(event) => onChange(event.currentTarget.value)}>
        {options.map((option) => (
          <option value={option.value}>{option.label}</option>
        ))}
      </select>
    </label>
  ),
});
