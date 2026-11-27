// Type guarantees of schemas. Never executed: every @ts-expect-error line MUST be rejected by the compiler.
import { schema } from "../src/schema.ts";
import type { Infer } from "../src/schema.ts";

const issue = schema.object({
  title: schema.string(),
  points: schema.number(),
  status: schema.enum(["todo", "doing", "done"]),
  due: schema.optional(schema.date()),
  tags: schema.array(schema.string()),
});
type Issue = Infer<typeof issue>;

const complete: Issue = { title: "Fix", points: 3, status: "todo", due: "2026-11-06", tags: [] };
const withoutOptional: Issue = { title: "Fix", points: 3, status: "doing", tags: ["ui"] };
void complete;
void withoutOptional;

// @ts-expect-error -- a required field is missing
const missing: Issue = { title: "Fix", status: "todo", tags: [] };
// @ts-expect-error -- not one of the enum values
const badStatus: Issue = { title: "Fix", points: 3, status: "later", tags: [] };
// @ts-expect-error -- wrong field type
const badPoints: Issue = { title: "Fix", points: "3", status: "todo", tags: [] };
void missing;
void badStatus;
void badPoints;

const parsed = issue.parse({});
if (parsed.ok) {
  const status: "todo" | "doing" | "done" = parsed.value.status;
  void status;
  // @ts-expect-error -- parsed values are read-only
  parsed.value.title = "x";
} else {
  const message: string | undefined = parsed.errors["title"];
  void message;
}

schema.object(
  { from: schema.date(), to: schema.date() },
  {
    // the cross-field check receives typed values
    check: (value) => (value.to < value.from ? { to: "After the start." } : {}),
  }
);
schema.object(
  { from: schema.date() },
  {
    // @ts-expect-error -- the check only sees declared fields
    check: (value) => (value.until === undefined ? {} : {}),
  }
);
