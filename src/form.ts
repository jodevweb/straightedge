// Forms: the schema that checks the request on the server also checks the form in the browser.
//
//   export const issueForm = defineForm({
//     name: "issueForm",
//     schema: issueInput,                                   // a schema.object(...)
//     initial: { title: "", points: "1", status: "todo" },  // what the inputs hold (text, or a boolean for a checkbox)
//   });
//
//   // in a component view (the form lives and dies with it):
//   const form = issueForm.open({ serverErrors: () => errorsOf(read.createStatus.get()) });
//
//   <form novalidate onSubmit={form.submit((values) => call.createIssue(values))}>
//     <input {...form.fields.title.bind()} />
//     <p id={form.fields.title.errorId}>{() => form.fields.title.error() ?? ""}</p>
//     <button>Create</button>
//   </form>
//
// What happens, in order:
//   - each field holds its raw value (a string, or a boolean for a boolean field); typing calls set(), which is
//     journaled as issueForm#3.title.set("Fix login") (keystrokes group into one entry);
//   - the raw values are parsed by the schema all the time (values(), valid()), but a field shows its error
//     (error()) only once it was left (blur) or after a submit attempt: no red text while the user is still typing;
//   - submit: marks every field touched; if the schema refuses, focuses the first invalid control and calls
//     nothing; otherwise calls the handler with the parsed, typed values (numbers converted, strings trimmed);
//   - server errors (the same Errors shape, from the same schema or the server's own rules) show on their field
//     until that field is edited; keys that are no field go to formError().
// Raw → parsed: number fields go through Number() ("" means "not given"); the rest is passed as is.
// The <form> must have novalidate: the browser's own bubbles would otherwise block submit before the schema runs.
// v1: fields are text, number, date, enum and boolean values; arrays and nested objects are refused.

import { computed, hasScope, isTracking } from "./signals.ts";
import type { ReadonlySignal } from "./signals.ts";
import { createStateCells } from "./state.ts";
import type { WritableState } from "./state.ts";
import { writeLocal } from "./local-write.ts";
import type { Errors, Schema, SchemaDescription } from "./schema.ts";

// --- Types -------------------------------------------------------------------

/** What an input holds for a value of type V: a boolean for a boolean field, text for everything else. */
export type RawValue<V> = [Exclude<V, undefined>] extends [boolean]
  ? boolean
  : [Exclude<V, undefined>] extends [string | number]
    ? string
    : never;

/** The raw values of a form whose schema produces T: every field, optional ones included (as ""). */
export type RawValuesOf<T> = { -readonly [K in keyof T]-?: RawValue<T[K]> };

export interface FormSpec<T extends object> {
  /** Used in instance names (issueForm#3), the journal, ids and errors. */
  readonly name: string;
  /** An object schema (schema.object): the same one the server uses. */
  readonly schema: Schema<T>;
  /** The raw value of every field when the form opens. */
  readonly initial: NoInfer<RawValuesOf<T>>;
}

export interface OpenFormOptions<T> {
  /** Overrides some initial values for this instance (e.g. editing an existing issue). */
  readonly initial?: Partial<RawValuesOf<T>>;
  /**
   * Errors reported by the server, read reactively (typically from a task status read through the contract).
   * A field's server error shows until that field is edited; keys that are no field go to formError().
   */
  readonly serverErrors?: () => Errors;
}

/** The props bind() gives a control: spread them on <input>, <textarea> or <select>. */
export type FieldProps = {
  readonly id: string;
  readonly name: string;
  readonly value?: () => string;
  readonly checked?: () => boolean;
  readonly type?: "number" | "date" | "email" | "checkbox";
  readonly onInput: (event: Event) => void;
  readonly onChange: (event: Event) => void;
  readonly onBlur: (event: Event) => void;
  readonly "aria-invalid": () => "true" | "false";
  readonly "aria-describedby": string;
  /** Native constraints from the schema (required, min, max, minlength, maxlength, step), for keyboards and assistive tech. */
  readonly attrs: Readonly<Record<string, string | number | boolean>>;
};

export interface Field<R> {
  /** The control's id (issueForm-3-title): use it in <label for={...}>. */
  readonly id: string;
  /** The id to give the element that shows the error: the control points to it with aria-describedby. */
  readonly errorId: string;
  readonly name: string;
  /** The raw value; inside a reactive function, also subscribes to it. */
  get(): R;
  peek(): R;
  /** Changes the raw value (bind() does it on every input). Journaled as issueForm#3.title.set(...). */
  set(raw: R): void;
  /** The error to show now (reactive): the schema's once the field was left or a submit was attempted, else the server's. */
  error(): string | undefined;
  /** True once the field was left (blur) or a submit was attempted. */
  touched(): boolean;
  /** Props for the control: value / checked, events, id, name, type and aria-* from the schema. */
  bind(): FieldProps;
}

export type FieldsOf<T> = { readonly [K in keyof RawValuesOf<T>]: Field<RawValuesOf<T>[K]> };

export interface Form<T> {
  /** The instance name, e.g. "issueForm#3". */
  readonly name: string;
  readonly fields: FieldsOf<T>;
  /**
   * The <form>'s onSubmit handler: prevents the page reload, marks every field touched, parses with the schema;
   * valid → handler(values), invalid → focuses the first invalid control and calls nothing.
   */
  submit(handler: (values: T) => void): (event: Event) => void;
  /** The parsed values, or null while the schema refuses them (reactive). */
  values(): T | null;
  /** Every current error, shown or not yet: the schema's, then the server's still standing (reactive). */
  errors(): Errors;
  /** True when the schema accepts the current values (reactive). Server errors do not count. */
  valid(): boolean;
  /** True when a raw value differs from the initial values (or those of the last reset). */
  dirty(): boolean;
  /** True once a submit was attempted (valid or not), until reset(). */
  submitted(): boolean;
  /** The error about the whole form: the schema's "" key (after a submit attempt), the server's "" and unknown keys. */
  formError(): string | undefined;
  /** Back to the initial values, untouched, server errors dismissed. With raw: those values become the new initial ones. */
  reset(raw?: Partial<RawValuesOf<T>>): void;
}

export interface FormDefinition<T extends object> {
  readonly name: string;
  readonly schema: Schema<T>;
  /** Opens one instance, inside a component view: its state lives and dies with the view. */
  open(options?: OpenFormOptions<T>): Form<T>;
}

// --- Implementation ----------------------------------------------------------

type FieldKind = "string" | "number" | "boolean" | "enum" | "date";

interface FieldInfo {
  readonly key: string;
  readonly kind: FieldKind;
  readonly optional: boolean;
  readonly description: SchemaDescription;
}

const WRITE_FIX =
  "change a form field in an event handler (bind() does it for you) or a component action, " +
  "never in a function that computes what is displayed.";

export function defineForm<T extends object>(spec: FormSpec<T>): FormDefinition<T> {
  const fields = describeFields(spec.name, spec.schema);
  const initial = checkRaw(spec.name, "initial", fields, spec.initial, true);
  let instances = 0;
  return {
    name: spec.name,
    schema: spec.schema,
    open(options = {}) {
      if (isTracking()) {
        throw new Error(
          `[straightedge] ${spec.name}.open() inside a reactive function: a new form would open on every rerun. ` +
            "Fix: open the form once, at the top of the component view."
        );
      }
      if (!hasScope()) {
        throw new Error(
          `[straightedge] ${spec.name}.open() outside a component view: nothing would ever dispose the form. ` +
            "Fix: call it inside the view of a component (mounted with mount()), once per instance."
        );
      }
      instances += 1;
      const start = { ...initial, ...checkRaw(spec.name, "open({ initial })", fields, options.initial ?? {}, false) };
      // Cast: the instance is built key by key from the schema, which TypeScript cannot follow.
      return openForm(`${spec.name}#${instances}`, spec.schema, fields, start, options.serverErrors) as unknown as Form<T>;
    },
  };
}

function describeFields(name: string, schema: Schema<unknown>): readonly FieldInfo[] {
  const description = schema.description;
  if (description.kind !== "object") {
    throw new Error(
      `[straightedge] defineForm "${name}": the schema is a ${description.kind}, a form needs an object. ` +
        "Fix: schema.object({ title: schema.string(), ... })."
    );
  }
  return Object.entries(description.fields).map(([key, field]) => {
    const optional = field.kind === "optional";
    const inner = field.kind === "optional" ? field.inner : field;
    if (inner.kind === "array" || inner.kind === "object" || inner.kind === "optional") {
      throw new Error(
        `[straightedge] defineForm "${name}": field "${key}" is ${inner.kind === "array" ? "a list" : "a nested " + inner.kind}, which forms do not support yet ` +
          "(text, number, date, enum and boolean only). Fix: give each value its own field, or build that part by hand."
      );
    }
    return { key, kind: inner.kind, optional, description: inner };
  });
}

/** Checks raw values from untyped code: known keys, right type; all keys when complete. */
function checkRaw(name: string, where: string, fields: readonly FieldInfo[], raw: object, complete: boolean): Record<string, unknown> {
  const known = new Map(fields.map((field) => [field.key, field]));
  for (const [key, value] of Object.entries(raw)) {
    const field = known.get(key);
    if (field === undefined) {
      throw new Error(
        `[straightedge] ${name} ${where}: "${key}" is not a field of the schema. Fix: use one of ${[...known.keys()].join(", ")}.`
      );
    }
    checkRawType(`${name} ${where}`, field, value);
  }
  if (complete) {
    const missing = fields.filter((field) => !(field.key in raw)).map((field) => field.key);
    if (missing.length > 0) {
      throw new Error(
        `[straightedge] ${name} ${where}: no initial value for ${missing.join(", ")}. ` +
          'Fix: give every field its raw value ("" for an empty input, false for an unchecked box).'
      );
    }
  }
  return { ...raw };
}

function checkRawType(where: string, field: FieldInfo, value: unknown): void {
  const expected = field.kind === "boolean" ? "boolean" : "string";
  if (typeof value !== expected) {
    throw new Error(
      `[straightedge] ${where}: "${field.key}" holds a ${expected} (what the input holds), got ${typeof value}. ` +
        (expected === "string" ? `Fix: pass text, e.g. "${field.kind === "number" ? "1" : ""}".` : "Fix: pass true or false.")
    );
  }
}

/** Raw value → what the schema parses: number fields are converted, "" meaning "not given". */
function toInput(field: FieldInfo, raw: unknown): unknown {
  if (field.kind !== "number") return raw;
  const text = String(raw).trim();
  return text === "" ? undefined : Number(text);
}

interface ServerState {
  readonly errors: Errors;
  /** Changes every time the source is recomputed: a field edited before version N still shows error N. */
  readonly version: number;
}

function openForm(
  instance: string,
  schema: Schema<unknown>,
  fields: readonly FieldInfo[],
  start: Record<string, unknown>,
  serverErrors: (() => Errors) | undefined
): Form<object> {
  const idBase = instance.replace(/[^A-Za-z0-9_-]/g, "-");
  const fieldKeys = new Set(fields.map((field) => field.key));
  const untouched = Object.fromEntries(fields.map((field) => [field.key, false]));
  const values = createStateCells(`${instance}.values`, start, `change a field with form.fields.<name>.set().`);
  const touched = createStateCells(`${instance}.touched`, untouched, "fields are touched by blur and submit.");
  // The server version each field's error was dismissed at (by an edit). 0: none.
  const dismissed = createStateCells(
    `${instance}.dismissedServerError`,
    Object.fromEntries(fields.map((field) => [field.key, 0])),
    "server errors are dismissed by editing the field."
  );
  const formState = createStateCells(`${instance}.form`, { submitted: false, baseline: start }, "use form.submit() or form.reset().");

  const cell = (cells: { readonly writable: Record<string, WritableState<unknown>> }, key: string): WritableState<unknown> =>
    cells.writable[key] as WritableState<unknown>;
  const read = (cells: { readonly readable: Record<string, ReadonlySignal<unknown>> }, key: string): ReadonlySignal<unknown> =>
    cells.readable[key] as ReadonlySignal<unknown>;
  const submittedRead = read(formState, "submitted") as ReadonlySignal<boolean>;
  const baselineRead = read(formState, "baseline") as ReadonlySignal<Record<string, unknown>>;

  const parsed = computed(
    () => schema.parse(Object.fromEntries(fields.map((field) => [field.key, toInput(field, read(values, field.key).get())]))),
    { name: `${instance}.parsed` }
  );

  let serverVersion = 0;
  const server = computed<ServerState>(
    () => {
      const errors = serverErrors?.() ?? {};
      if (typeof errors !== "object" || errors === null) {
        throw new Error(
          `[straightedge] ${instance}: serverErrors() returned ${String(errors)}. Fix: return an Errors object ({} when there is none).`
        );
      }
      serverVersion += 1;
      return { errors, version: serverVersion };
    },
    { name: `${instance}.serverErrors` }
  );

  const serverErrorOf = (key: string): string | undefined => {
    const { errors, version } = server.get();
    const message = errors[key];
    return message !== undefined && read(dismissed, key).get() !== version ? message : undefined;
  };

  const shownClientError = (key: string): string | undefined => {
    const result = parsed.get();
    if (result.ok) return undefined;
    const message = result.errors[key];
    return message !== undefined && (read(touched, key).get() === true || submittedRead.get()) ? message : undefined;
  };

  const formError = (): string | undefined => {
    const messages: string[] = [];
    const result = parsed.get();
    if (!result.ok && result.errors[""] !== undefined && submittedRead.get()) messages.push(result.errors[""]);
    for (const [key, message] of Object.entries(server.get().errors)) {
      if (!fieldKeys.has(key) && !messages.includes(message)) messages.push(message);
    }
    return messages.length > 0 ? messages.join(" ") : undefined;
  };

  const markTouched = (keys: Iterable<string>): void => {
    for (const key of keys) if (read(touched, key).peek() !== true) cell(touched, key).set(true);
  };

  const builtFields: Record<string, Field<unknown>> = {};
  for (const field of fields) {
    const { key } = field;
    const id = `${idBase}-${key}`;
    const errorId = `${id}-error`;
    const valueRead = read(values, key);

    const set = (raw: unknown): void => {
      checkRawType(`${instance}.${key}.set()`, field, raw);
      if (Object.is(raw, valueRead.peek())) return; // input then change with the same value: one write
      writeLocal({ state: `${instance}.values.${key}`, action: `${instance}.${key}.set`, args: [raw], fix: WRITE_FIX }, () => {
        cell(values, key).set(raw);
        // Editing answers the server's complaint about this field: hide it until the server speaks again.
        const { errors, version } = server.peek();
        if (errors[key] !== undefined && read(dismissed, key).peek() !== version) cell(dismissed, key).set(version);
      });
    };

    const error = (): string | undefined => shownClientError(key) ?? serverErrorOf(key);

    const fromControl = (event: Event): void => {
      const control = event.currentTarget as HTMLInputElement | null;
      if (control === null) return;
      requireNoValidate(instance, control.form);
      set(field.kind === "boolean" ? control.checked : control.value);
    };

    const onBlur = (event: Event): void => {
      requireNoValidate(instance, (event.currentTarget as HTMLInputElement | null)?.form ?? null);
      if (read(touched, key).peek() === true) return;
      writeLocal({ state: `${instance}.touched.${key}`, action: `${instance}.${key}.blur`, args: [], fix: WRITE_FIX }, () =>
        markTouched([key])
      );
    };

    const props: FieldProps = {
      id,
      name: key,
      ...(field.kind === "boolean" ? { checked: () => valueRead.get() as boolean } : { value: () => valueRead.get() as string }),
      ...typeOf(field),
      onInput: fromControl,
      onChange: fromControl,
      onBlur,
      "aria-invalid": () => (error() === undefined ? "false" : "true"),
      "aria-describedby": errorId,
      attrs: constraintsOf(field),
    };

    builtFields[key] = {
      id,
      errorId,
      name: key,
      get: () => valueRead.get(),
      peek: () => valueRead.peek(),
      set,
      error,
      touched: () => read(touched, key).get() === true || submittedRead.get(),
      bind: () => props,
    };
  }

  const focusFirstInvalid = (formElement: HTMLFormElement | null, errors: Errors): void => {
    const invalidIds = new Set(fields.filter((field) => errors[field.key] !== undefined).map((field) => `${idBase}-${field.key}`));
    if (invalidIds.size === 0) return;
    // In page order when the <form> is known: the first invalid control the user sees.
    for (const control of formElement?.elements ?? []) {
      if (invalidIds.has(control.id)) {
        (control as HTMLElement).focus();
        return;
      }
    }
    for (const id of invalidIds) {
      const control = (formElement?.ownerDocument ?? globalThis.document)?.getElementById(id);
      if (control !== null && control !== undefined) {
        control.focus();
        return;
      }
    }
  };

  const reset = (raw?: object): void => {
    const next = { ...baselineRead.peek(), ...checkRaw(instance, "reset()", fields, raw ?? {}, false) };
    writeLocal({ state: `${instance}.form`, action: `${instance}.reset`, args: raw === undefined ? [] : [raw], fix: WRITE_FIX }, () => {
      const { version } = server.peek();
      for (const field of fields) {
        if (!Object.is(read(values, field.key).peek(), next[field.key])) cell(values, field.key).set(next[field.key]);
        if (read(touched, field.key).peek() === true) cell(touched, field.key).set(false);
        if (server.peek().errors[field.key] !== undefined) cell(dismissed, field.key).set(version);
      }
      if (submittedRead.peek()) cell(formState, "submitted").set(false);
      if (raw !== undefined) cell(formState, "baseline").set(next);
    });
  };

  // Proxy: form.fields.titel from untyped code gets the list of fields instead of "cannot read bind of undefined".
  const fieldsView = new Proxy(Object.freeze(builtFields), {
    get(target, property, receiver) {
      if (typeof property === "string" && !(property in target) && property !== "then" && property !== "toJSON") {
        throw new Error(
          `[straightedge] ${instance}.fields.${property}: no such field. Fix: use one of ${Object.keys(target).join(", ")}.`
        );
      }
      return Reflect.get(target, property, receiver);
    },
  });

  return {
    name: instance,
    fields: fieldsView,
    submit(handler) {
      if (typeof handler !== "function") {
        throw new Error(`[straightedge] ${instance}.submit(handler): handler must be a function. Fix: form.submit((values) => ...).`);
      }
      return (event: Event) => {
        event.preventDefault();
        const formElement = (event.currentTarget as HTMLFormElement | null) ?? null;
        requireNoValidate(instance, formElement);
        writeLocal({ state: `${instance}.form`, action: `${instance}.submit`, args: [], fix: WRITE_FIX }, () => {
          markTouched(fieldKeys);
          if (!submittedRead.peek()) cell(formState, "submitted").set(true);
        });
        const result = parsed.peek();
        if (!result.ok) {
          focusFirstInvalid(formElement, result.errors);
          return;
        }
        handler(result.value as object);
      };
    },
    values: () => {
      const result = parsed.get();
      return result.ok ? (result.value as object) : null;
    },
    errors: () => {
      const result = parsed.get();
      const all: Record<string, string> = result.ok ? {} : { ...result.errors };
      for (const key of Object.keys(server.get().errors)) {
        const message = fieldKeys.has(key) ? serverErrorOf(key) : server.get().errors[key];
        if (message !== undefined && all[key] === undefined) all[key] = message;
      }
      return all;
    },
    valid: () => parsed.get().ok,
    dirty: () => {
      const baseline = baselineRead.get();
      return fields.some((field) => !Object.is(read(values, field.key).get(), baseline[field.key]));
    },
    submitted: () => submittedRead.get(),
    formError,
    reset,
  };
}

/** The browser's own validation would block submit (and show its bubbles) before the schema runs. */
function requireNoValidate(instance: string, formElement: HTMLFormElement | null): void {
  if (formElement === null || formElement.noValidate) return;
  throw new Error(
    `[straightedge] ${instance}: the <form> lets the browser validate, so its bubbles would block submit before the schema runs. ` +
      "Fix: <form novalidate onSubmit={form.submit(...)}>."
  );
}

function typeOf(field: FieldInfo): { readonly type?: "number" | "date" | "email" | "checkbox" } {
  if (field.kind === "number") return { type: "number" };
  if (field.kind === "date") return { type: "date" };
  if (field.kind === "boolean") return { type: "checkbox" };
  if (field.description.kind === "string" && field.description.email === true) return { type: "email" };
  return {};
}

function constraintsOf(field: FieldInfo): Record<string, string | number | boolean> {
  const attrs: Record<string, string | number | boolean> = {};
  const description = field.description;
  if (!field.optional && field.kind !== "boolean") attrs["required"] = true;
  if (description.kind === "string") {
    if (description.min !== undefined && description.min > 0) attrs["minlength"] = description.min;
    if (description.max !== undefined) attrs["maxlength"] = description.max;
  }
  if (description.kind === "number") {
    if (description.min !== undefined) attrs["min"] = description.min;
    if (description.max !== undefined) attrs["max"] = description.max;
    attrs["step"] = description.integer === true ? 1 : "any";
  }
  return attrs;
}
