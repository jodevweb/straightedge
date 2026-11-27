// Per-feature styles: declared, prefixed and typed classes.
//
//   // features/todos/styles.ts — the only styles file of the "todos" feature
//   export const styles = defineStyles("todos", {
//     item: { display: "flex", gap: "10px", "&:hover": { background: "var(--line)" } },
//     titleDone: { color: "var(--muted)", textDecoration: "line-through" },
//   });
//
//   el("li", { class: () => [styles.item, todo.get().done && styles.titleDone] })
//
// Guarantees:
//   - `class` only accepts classes from defineStyles: a free-form string ("item") is
//     rejected by TypeScript, and an unknown class is rejected at runtime.
//   - Each class is prefixed with its scope ("todos-item"): two features cannot
//     collide. A given scope can only be declared once.
//   - CSS property names are checked (a typo is a compile error).
//   - Values are explicit strings: no "px" added behind your back.
//
// Placement rules (one styles.ts per feature, scope = feature name, no classes
// in global stylesheets) are checked by the architecture tool.

declare const CLASS_BRAND: unique symbol;

/** A class name produced by defineStyles. A plain string cannot be one. */
export type ClassName = string & { readonly [CLASS_BRAND]: true };

/** What the `class` prop accepts: one class, or a list whose falsy values are ignored. */
export type ClassList = ClassName | readonly (ClassName | false | null | undefined)[];

/** CSS property names (camelCase), taken from the DOM types. */
type CSSPropertyName = {
  [K in keyof CSSStyleDeclaration]: K extends string
    ? CSSStyleDeclaration[K] extends string
      ? K extends "cssText" | "cssFloat"
        ? never
        : K
      : never
    : never;
}[keyof CSSStyleDeclaration];

export type CSSProperties = { readonly [K in CSSPropertyName]?: string };

/**
 * A rule: properties, and optionally variants.
 *   "&:hover", "&:disabled", "& + &": relative selectors (& = the class itself);
 *   "@media (...)": the same rule under a condition.
 */
export type StyleRule = CSSProperties & {
  readonly [nested: `&${string}`]: CSSProperties;
} & {
  readonly [media: `@media ${string}`]: CSSProperties;
};

const SCOPE = /^[a-z][a-z0-9-]*$/;
const KEY = /^[a-z][a-zA-Z0-9]*$/;
const scopes = new Map<string, string>(); // scope -> generated CSS
const knownClasses = new Set<string>();

function kebab(name: string): string {
  const dashed = name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
  return /^(webkit|moz|ms)-/.test(dashed) ? `-${dashed}` : dashed;
}

function declarations(properties: CSSProperties): string {
  return Object.entries(properties)
    .filter(([key]) => !key.startsWith("&") && !key.startsWith("@"))
    .map(([key, value]) => `  ${kebab(key)}: ${String(value)};`)
    .join("\n");
}

function ruleToCss(selector: string, rule: StyleRule): string {
  const blocks: string[] = [`${selector} {\n${declarations(rule)}\n}`];
  for (const [key, value] of Object.entries(rule)) {
    if (key.startsWith("&")) {
      blocks.push(`${key.replaceAll("&", selector)} {\n${declarations(value as CSSProperties)}\n}`);
    } else if (key.startsWith("@media")) {
      blocks.push(`${key} {\n${selector} {\n${declarations(value as CSSProperties)}\n}\n}`);
    }
  }
  return blocks.join("\n");
}

export function defineStyles<K extends string>(
  scope: string,
  rules: { readonly [P in K]: StyleRule }
): { readonly [P in K]: ClassName } {
  if (!SCOPE.test(scope)) {
    throw new Error(`[straightedge] defineStyles("${scope}"): the scope must be the feature name (lowercase and dashes).`);
  }
  if (scopes.has(scope)) {
    throw new Error(
      `[straightedge] defineStyles("${scope}") called twice. ` +
        "Fix: a feature has a single styles.ts file, which declares all its classes."
    );
  }

  const classes: Record<string, ClassName> = {};
  const css: string[] = [];
  for (const [key, rule] of Object.entries(rules) as [string, StyleRule][]) {
    if (!KEY.test(key)) {
      throw new Error(`[straightedge] defineStyles("${scope}"): the key "${key}" must be camelCase (e.g. titleDone).`);
    }
    const className = `${scope}-${kebab(key)}`;
    classes[key] = className as ClassName;
    knownClasses.add(className);
    css.push(ruleToCss(`.${className}`, rule));
  }

  const text = css.join("\n\n");
  scopes.set(scope, text);
  if (typeof document !== "undefined") {
    const style = document.createElement("style");
    style.setAttribute("data-straightedge-styles", scope);
    style.textContent = text;
    document.head.appendChild(style);
  }
  return classes as { readonly [P in K]: ClassName };
}

/** The CSS generated for a scope (for tests and inspection). */
export function stylesheetOf(scope: string): string | undefined {
  return scopes.get(scope);
}

/** Turns the `class` value into text, checking that every class is declared. */
export function resolveClassList(value: unknown, tag: string): string {
  const list = Array.isArray(value) ? value : [value];
  const names: string[] = [];
  for (const item of list) {
    if (item === false || item === null || item === undefined) continue;
    if (typeof item !== "string" || !knownClasses.has(item)) {
      throw new Error(
        `[straightedge] Unknown class ${JSON.stringify(item)} on <${tag}>. ` +
          "Fix: declare it in the feature's defineStyles (styles.ts) and use styles.myClass."
      );
    }
    names.push(item);
  }
  return names.join(" ");
}
