import { test } from "node:test";
import assert from "node:assert/strict";
import { schema } from "../src/schema.ts";
import type { ParseResult } from "../src/schema.ts";

function errorsOf<T>(result: ParseResult<T>): Record<string, string> {
  assert.equal(result.ok, false, "expected the value to be refused");
  return result.ok ? {} : { ...result.errors };
}

function valueOf<T>(result: ParseResult<T>): T {
  if (!result.ok) assert.fail(`expected the value to be accepted, got ${JSON.stringify(result.errors)}`);
  return result.value;
}

test("string: required, trim, min, max, email, pattern, custom messages", () => {
  const title = schema.string({ trim: true, min: 3, max: 5 });
  assert.equal(valueOf(title.parse("  abc ")), "abc");
  assert.deepEqual(errorsOf(title.parse("")), { "": "Required." });
  assert.deepEqual(errorsOf(title.parse(12)), { "": "Required." });
  assert.deepEqual(errorsOf(title.parse(" ab ")), { "": "At least 3 characters." });
  assert.deepEqual(errorsOf(title.parse("abcdef")), { "": "At most 5 characters." });
  assert.deepEqual(errorsOf(schema.string({ email: true }).parse("ana@")), { "": "Not a valid email address." });
  assert.deepEqual(errorsOf(schema.string({ pattern: /^[a-z]+$/, messages: { pattern: "Lowercase only." } }).parse("Ab")), {
    "": "Lowercase only.",
  });
  assert.equal(valueOf(schema.string({ min: 0 }).parse("")), "");
});

test("number: type, integer, min, max, oneOf", () => {
  const points = schema.number({ integer: true, min: 1, max: 13, oneOf: [1, 2, 3, 5, 8, 13] });
  assert.equal(valueOf(points.parse(5)), 5);
  assert.deepEqual(errorsOf(points.parse("5")), { "": "A number is required." });
  assert.deepEqual(errorsOf(points.parse(Number.NaN)), { "": "A number is required." });
  assert.deepEqual(errorsOf(points.parse(2.5)), { "": "A whole number is required." });
  assert.deepEqual(errorsOf(points.parse(0)), { "": "At least 1." });
  assert.deepEqual(errorsOf(points.parse(4)), { "": "One of 1, 2, 3, 5, 8, 13." });
});

test("enum, boolean, date", () => {
  const status = schema.enum(["todo", "doing", "done"]);
  assert.equal(valueOf(status.parse("doing")), "doing");
  assert.deepEqual(errorsOf(status.parse("later")), { "": "One of: todo, doing, done." });
  assert.throws(() => schema.enum([]), /no value would ever be accepted.*Fix/);
  assert.equal(valueOf(schema.boolean().parse(false)), false);
  assert.deepEqual(errorsOf(schema.boolean().parse("false")), { "": "Yes or no is required." });
  assert.equal(valueOf(schema.date().parse("2026-11-06")), "2026-11-06");
  assert.deepEqual(errorsOf(schema.date().parse("2026-02-30")), { "": "Not a valid date." });
  assert.deepEqual(errorsOf(schema.date().parse("06/11/2026")), { "": "A date is required." });
});

test("optional: undefined, null and empty string mean absent", () => {
  const due = schema.optional(schema.date());
  assert.equal(valueOf(due.parse(undefined)), undefined);
  assert.equal(valueOf(due.parse(null)), undefined);
  assert.equal(valueOf(due.parse("")), undefined);
  assert.deepEqual(errorsOf(due.parse("soon")), { "": "A date is required." });
});

test("array: items checked one by one, errors keyed by index", () => {
  const tags = schema.array(schema.enum(["bug", "ui"]), { max: 2 });
  assert.deepEqual(valueOf(tags.parse(["bug"])), ["bug"]);
  assert.deepEqual(errorsOf(tags.parse(["bug", "x"])), { "1": "One of: bug, ui." });
  assert.deepEqual(errorsOf(tags.parse(["bug", "ui", "bug"])), { "": "At most 2 items." });
  assert.deepEqual(errorsOf(tags.parse("bug")), { "": "A list is required." });
});

test("object: every field checked, nested paths, unknown keys dropped, absent optionals omitted", () => {
  const issue = schema.object({
    title: schema.string({ trim: true, min: 3 }),
    due: schema.optional(schema.date()),
    tags: schema.array(schema.object({ name: schema.string() })),
  });
  assert.deepEqual(valueOf(issue.parse({ title: " Fix ", tags: [{ name: "a", extra: 1 }], admin: true })), {
    title: "Fix",
    tags: [{ name: "a" }],
  });
  assert.deepEqual(errorsOf(issue.parse({ title: "x", due: "no", tags: [{}] })), {
    title: "At least 3 characters.",
    due: "A date is required.",
    "tags.0.name": "Required.",
  });
  assert.deepEqual(errorsOf(issue.parse(null)), { "": "An object is required." });
  assert.deepEqual(errorsOf(issue.parse([])), { "": "An object is required." });
});

test("object check: cross-field rules run once every field is valid", () => {
  let checks = 0;
  const range = schema.object(
    { from: schema.date(), to: schema.date() },
    {
      check: (value) => {
        checks += 1;
        return value.to < value.from ? { to: "Must be after the start date." } : {};
      },
    }
  );
  assert.deepEqual(errorsOf(range.parse({ from: "2026-11-06", to: "2026-11-01" })), { to: "Must be after the start date." });
  assert.deepEqual(errorsOf(range.parse({ from: "bad", to: "2026-11-01" })), { from: "A date is required." });
  assert.equal(checks, 1); // not run while a field is invalid
});

test("descriptions expose the rules, for forms and tools", () => {
  const issue = schema.object({ title: schema.string({ min: 3, max: 80 }), points: schema.optional(schema.number({ min: 1 })) });
  assert.deepEqual(issue.description, {
    kind: "object",
    fields: {
      title: { kind: "string", min: 3, max: 80 },
      points: { kind: "optional", inner: { kind: "number", min: 1 } },
    },
  });
});
