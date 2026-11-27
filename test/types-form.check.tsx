// Type tests for forms (src/form.ts): every line marked @ts-expect-error MUST be rejected by the compiler.
// Written in .tsx on purpose: bind() must spread on <input>, <textarea> and <select>. Never executed.

import { component, schema } from "straightedge";
import { defineForm } from "../src/form.ts";
import type { Form } from "../src/form.ts";

const issueInput = schema.object({
  title: schema.string({ trim: true, min: 3 }),
  body: schema.optional(schema.string()),
  points: schema.number({ integer: true }),
  status: schema.enum(["todo", "doing", "done"]),
  due: schema.optional(schema.date()),
  urgent: schema.boolean(),
});

const issueForm = defineForm({
  name: "issueFormTypes",
  schema: issueInput,
  initial: { title: "", body: "", points: "1", status: "todo", due: "", urgent: false },
});

// --- 1. initial: every field, with what the input holds -----------------------

defineForm({
  name: "t1",
  schema: issueInput,
  // @ts-expect-error -- a number field holds text in its input ("1"), not a number
  initial: { title: "", body: "", points: 1, status: "todo", due: "", urgent: false },
});
defineForm({
  name: "t2",
  schema: issueInput,
  // @ts-expect-error -- a boolean field holds a boolean (a checkbox), not text
  initial: { title: "", body: "", points: "1", status: "todo", due: "", urgent: "no" },
});
defineForm({
  name: "t3",
  schema: issueInput,
  // @ts-expect-error -- every field needs its initial value (optional ones too: "")
  initial: { title: "", points: "1", status: "todo", urgent: false },
});
defineForm({
  name: "t4",
  schema: issueInput,
  // @ts-expect-error -- a key that is no field of the schema
  initial: { title: "", body: "", points: "1", status: "todo", due: "", urgent: false, owner: "" },
});
defineForm({
  name: "t5",
  schema: schema.object({ tags: schema.array(schema.string()) }),
  // @ts-expect-error -- lists are not form fields (v1): no raw value can be given
  initial: { tags: "" },
});

// --- 2. In a view: fields, values, handlers ----------------------------------

export const IssueEditor = component({
  name: "IssueEditorTypes",
  view: () => {
    const form = issueForm.open({ initial: { title: "Old" } });
    issueForm.open({
      // @ts-expect-error -- open({ initial }) is checked the same way
      initial: { points: 3 },
    });

    // @ts-expect-error -- a field that does not exist
    form.fields.titel;
    // @ts-expect-error -- set() takes the raw value: text for a number field
    form.fields.points.set(3);
    // @ts-expect-error -- and a boolean for a boolean field
    form.fields.urgent.set("true");
    const title: string = form.fields.title.get();
    const urgent: boolean = form.fields.urgent.get();

    const onSubmit = form.submit((values) => {
      const points: number = values.points;
      const status: "todo" | "doing" | "done" = values.status;
      const due: string | undefined = values.due;
      // @ts-expect-error -- the parsed points are a number, not text
      const asText: string = values.points;
      // @ts-expect-error -- an optional field may be absent
      const body: string = values.body;
      void [points, status, due, asText, body];
    });
    // @ts-expect-error -- the handler receives the parsed values, typed from the schema
    form.submit((values: { title: number }) => values);

    const parsed = form.values();
    // @ts-expect-error -- values() is null while the schema refuses the input
    parsed.title;
    void [title, urgent];

    return (
      <form novalidate onSubmit={onSubmit}>
        <label for={form.fields.title.id}>Title</label>
        <input {...form.fields.title.bind()} placeholder="What is wrong?" />
        <p id={form.fields.title.errorId}>{() => form.fields.title.error() ?? ""}</p>
        <textarea {...form.fields.body.bind()} />
        <input {...form.fields.points.bind()} />
        <select {...form.fields.status.bind()}>
          <option value="todo">To do</option>
        </select>
        <input {...form.fields.urgent.bind()} />
        <p>{() => form.formError() ?? ""}</p>
        <button disabled={() => !form.valid() || !form.dirty()}>Create</button>
      </form>
    );
  },
});

// A form's type names its parsed values.
export type IssueEditorForm = Form<{ readonly title: string }>;
