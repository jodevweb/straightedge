// Schemas: the shape of data, declared once, checked everywhere.
//
//   export const issueInput = schema.object({
//     title: schema.string({ trim: true, min: 3, max: 80 }),
//     points: schema.number({ integer: true, oneOf: [1, 2, 3, 5, 8, 13] }),
//     status: schema.enum(["todo", "doing", "done"]),
//     due: schema.optional(schema.date()),
//   });
//   type IssueInput = Infer<typeof issueInput>;
//
//   issueInput.parse(data)   → { ok: true, value } | { ok: false, errors: { title: "At least 3 characters." } }
//
// The same schema validates a form in the browser (src/form.ts) and the request on the server
// (src/server.ts): a rule is written once, and the server never trusts the browser.
// No DOM, no Node API: this file runs on both sides.
//
// Errors are plain sentences, keyed by path ("title", "tags.0", "" for the whole value).
// Every rule takes an optional custom message: { min: 3, messages: { min: "Too short." } }.

export type Errors = Readonly<Record<string, string>>;

export type ParseResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly errors: Errors };

export interface Schema<T> {
  readonly kind: SchemaKind;
  /** Checks unknown data (a request body, form values) and returns typed data or the errors. */
  parse(input: unknown): ParseResult<T>;
  /** For tools and forms: what this schema accepts. */
  readonly description: SchemaDescription;
  /** Type-level only: the type of the parsed value. */
  readonly _type?: T;
}

export type SchemaKind = "string" | "number" | "boolean" | "enum" | "date" | "optional" | "array" | "object";

export type SchemaDescription =
  | { readonly kind: "string"; readonly min?: number; readonly max?: number; readonly email?: boolean }
  | { readonly kind: "number"; readonly min?: number; readonly max?: number; readonly integer?: boolean; readonly oneOf?: readonly number[] }
  | { readonly kind: "boolean" }
  | { readonly kind: "enum"; readonly values: readonly string[] }
  | { readonly kind: "date" }
  | { readonly kind: "optional"; readonly inner: SchemaDescription }
  | { readonly kind: "array"; readonly of: SchemaDescription }
  | { readonly kind: "object"; readonly fields: Readonly<Record<string, SchemaDescription>> };

/** The type a schema produces: Infer<typeof issueInput>. */
export type Infer<S> = S extends Schema<infer T> ? T : never;

type Shape = Record<string, Schema<unknown>>;

type OptionalKeys<S extends Shape> = { [K in keyof S]: S[K] extends Schema<infer T> ? (undefined extends T ? K : never) : never }[keyof S];
type RequiredKeys<S extends Shape> = Exclude<keyof S, OptionalKeys<S>>;

/** An object type from its shape: optional schemas become optional keys. */
export type ObjectOf<S extends Shape> = {
  readonly [K in RequiredKeys<S>]: Infer<S[K]>;
} & {
  readonly [K in OptionalKeys<S>]?: Exclude<Infer<S[K]>, undefined>;
};

// --- Rules -------------------------------------------------------------------

export interface StringRules {
  /** Removes spaces at both ends before checking (and in the result). */
  readonly trim?: boolean;
  readonly min?: number;
  readonly max?: number;
  readonly pattern?: RegExp;
  readonly email?: boolean;
  readonly messages?: { readonly required?: string; readonly min?: string; readonly max?: string; readonly pattern?: string; readonly email?: string };
}

export interface NumberRules {
  readonly min?: number;
  readonly max?: number;
  readonly integer?: boolean;
  readonly oneOf?: readonly number[];
  readonly messages?: { readonly required?: string; readonly min?: string; readonly max?: string; readonly integer?: string; readonly oneOf?: string };
}

export interface ArrayRules {
  readonly min?: number;
  readonly max?: number;
  readonly messages?: { readonly min?: string; readonly max?: string };
}

export interface ObjectRules<T> {
  /** Rules across fields, run once every field is valid: return the errors by field ({} if none). */
  readonly check?: (value: T) => Errors;
}

const ok = <T>(value: T): ParseResult<T> => ({ ok: true, value });
const fail = (message: string, path = ""): ParseResult<never> => ({ ok: false, errors: { [path]: message } });

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;

function string(rules: StringRules = {}): Schema<string> {
  const m = rules.messages ?? {};
  return {
    kind: "string",
    description: {
      kind: "string",
      ...(rules.min === undefined ? {} : { min: rules.min }),
      ...(rules.max === undefined ? {} : { max: rules.max }),
      ...(rules.email === true ? { email: true } : {}),
    },
    parse(input) {
      if (typeof input !== "string") return fail(m.required ?? "Required.");
      const value = rules.trim === true ? input.trim() : input;
      if (value === "" && (rules.min ?? 1) > 0) return fail(m.required ?? "Required.");
      if (rules.min !== undefined && value.length < rules.min) return fail(m.min ?? `At least ${plural(rules.min, "character")}.`);
      if (rules.max !== undefined && value.length > rules.max) return fail(m.max ?? `At most ${plural(rules.max, "character")}.`);
      if (rules.email === true && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return fail(m.email ?? "Not a valid email address.");
      if (rules.pattern !== undefined && !rules.pattern.test(value)) return fail(m.pattern ?? "Invalid format.");
      return ok(value);
    },
  };
}

function number(rules: NumberRules = {}): Schema<number> {
  const m = rules.messages ?? {};
  return {
    kind: "number",
    description: {
      kind: "number",
      ...(rules.min === undefined ? {} : { min: rules.min }),
      ...(rules.max === undefined ? {} : { max: rules.max }),
      ...(rules.integer === true ? { integer: true } : {}),
      ...(rules.oneOf === undefined ? {} : { oneOf: rules.oneOf }),
    },
    parse(input) {
      if (typeof input !== "number" || Number.isNaN(input)) return fail(m.required ?? "A number is required.");
      if (rules.integer === true && !Number.isInteger(input)) return fail(m.integer ?? "A whole number is required.");
      if (rules.min !== undefined && input < rules.min) return fail(m.min ?? `At least ${rules.min}.`);
      if (rules.max !== undefined && input > rules.max) return fail(m.max ?? `At most ${rules.max}.`);
      if (rules.oneOf !== undefined && !rules.oneOf.includes(input)) return fail(m.oneOf ?? `One of ${rules.oneOf.join(", ")}.`);
      return ok(input);
    },
  };
}

function boolean(): Schema<boolean> {
  return {
    kind: "boolean",
    description: { kind: "boolean" },
    parse: (input) => (typeof input === "boolean" ? ok(input) : fail("Yes or no is required.")),
  };
}

function enumOf<const V extends string>(values: readonly V[], messages: { readonly required?: string } = {}): Schema<V> {
  if (values.length === 0) {
    throw new Error("[straightedge] schema.enum([]): no value would ever be accepted. Fix: list the allowed values.");
  }
  return {
    kind: "enum",
    description: { kind: "enum", values },
    parse: (input) =>
      typeof input === "string" && (values as readonly string[]).includes(input)
        ? ok(input as V)
        : fail(messages.required ?? `One of: ${values.join(", ")}.`),
  };
}

/** A calendar date as an ISO string, "2026-11-06" (no time, no time zone: what <input type="date"> gives). */
function date(messages: { readonly required?: string } = {}): Schema<string> {
  return {
    kind: "date",
    description: { kind: "date" },
    parse(input) {
      if (typeof input !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(input)) return fail(messages.required ?? "A date is required.");
      const parsed = new Date(`${input}T00:00:00Z`);
      if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== input) return fail("Not a valid date.");
      return ok(input);
    },
  };
}

/** The value may be absent: undefined, null and "" all mean "not given". */
function optional<T>(inner: Schema<T>): Schema<T | undefined> {
  return {
    kind: "optional",
    description: { kind: "optional", inner: inner.description },
    parse: (input) => (input === undefined || input === null || input === "" ? ok(undefined) : inner.parse(input)),
  };
}

function array<T>(of: Schema<T>, rules: ArrayRules = {}): Schema<readonly T[]> {
  const m = rules.messages ?? {};
  return {
    kind: "array",
    description: { kind: "array", of: of.description },
    parse(input) {
      if (!Array.isArray(input)) return fail("A list is required.");
      if (rules.min !== undefined && input.length < rules.min) return fail(m.min ?? `At least ${plural(rules.min, "item")}.`);
      if (rules.max !== undefined && input.length > rules.max) return fail(m.max ?? `At most ${plural(rules.max, "item")}.`);
      const values: T[] = [];
      const errors: Record<string, string> = {};
      input.forEach((item: unknown, index) => {
        const result = of.parse(item);
        if (result.ok) values.push(result.value);
        else for (const [path, message] of Object.entries(result.errors)) errors[join(String(index), path)] = message;
      });
      return Object.keys(errors).length > 0 ? { ok: false, errors } : ok(values);
    },
  };
}

function object<const S extends Shape>(shape: S, rules: ObjectRules<ObjectOf<S>> = {}): Schema<ObjectOf<S>> {
  const fields: Record<string, SchemaDescription> = {};
  for (const [key, field] of Object.entries(shape)) fields[key] = field.description;
  return {
    kind: "object",
    description: { kind: "object", fields },
    parse(input) {
      if (typeof input !== "object" || input === null || Array.isArray(input)) return fail("An object is required.");
      const source = input as Record<string, unknown>;
      const value: Record<string, unknown> = {};
      const errors: Record<string, string> = {};
      for (const [key, field] of Object.entries(shape)) {
        const result = field.parse(source[key]);
        if (result.ok) {
          if (result.value !== undefined) value[key] = result.value;
        } else {
          for (const [path, message] of Object.entries(result.errors)) errors[join(key, path)] = message;
        }
      }
      // Unknown keys are dropped: what passes is exactly what is declared.
      if (Object.keys(errors).length > 0) return { ok: false, errors };
      const typed = value as ObjectOf<S>;
      const crossErrors = rules.check?.(typed) ?? {};
      return Object.keys(crossErrors).length > 0 ? { ok: false, errors: crossErrors } : ok(typed);
    },
  };
}

function join(head: string, tail: string): string {
  return tail === "" ? head : `${head}.${tail}`;
}

export const schema = { string, number, boolean, enum: enumOf, date, optional, array, object };
