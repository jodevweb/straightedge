// Forms (src/form.ts): one schema, raw input values, errors shown at the right time, server errors, journal.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { defineForm } from "../src/form.ts";
import type { Form } from "../src/form.ts";
import { schema } from "../src/schema.ts";
import type { Errors, Infer } from "../src/schema.ts";
import { component } from "../src/component.ts";
import { mount } from "../src/dom.ts";
import { computed, signal } from "../src/signals.ts";
import { journal } from "../src/journal.ts";
import { jsx } from "../src/jsx-runtime.ts";

const window = new Window();
Object.assign(globalThis, {
  window,
  document: window.document,
  Node: window.Node,
  Element: window.Element,
  HTMLElement: window.HTMLElement,
  DocumentFragment: window.DocumentFragment,
  Event: window.Event,
});

let root: HTMLElement;
beforeEach(() => {
  document.body.innerHTML = '<div id="app"></div>';
  root = document.getElementById("app") as HTMLElement;
});

const issueInput = schema.object(
  {
    title: schema.string({ trim: true, min: 3, max: 80 }),
    points: schema.number({ integer: true, oneOf: [1, 2, 3, 5, 8] }),
    status: schema.enum(["todo", "doing", "done"]),
    due: schema.optional(schema.date()),
    urgent: schema.boolean(),
  },
  { check: (value) => (value.urgent && value.due === undefined ? { due: "An urgent issue needs a due date." } : {}) }
);
type IssueInput = Infer<typeof issueInput>;

const issueForm = defineForm({
  name: "issueForm",
  schema: issueInput,
  initial: { title: "", points: "1", status: "todo", due: "", urgent: false },
});

interface Rendered {
  readonly form: Form<IssueInput>;
  readonly element: HTMLFormElement;
  readonly submitted: IssueInput[];
  control(name: string): HTMLInputElement;
}

/** Mounts a component that opens the form, the way an app would write it (here with jsx(), Node cannot run .tsx). */
function render(options: Parameters<typeof issueForm.open>[0] = {}): Rendered {
  const submitted: IssueInput[] = [];
  let form: Form<IssueInput> | undefined;
  const IssueEditor = component({
    name: "IssueEditor",
    view: () => {
      const opened = issueForm.open(options);
      form = opened;
      const { title, points, status, due, urgent } = opened.fields;
      return jsx("form", {
        attrs: { novalidate: true },
        onSubmit: opened.submit((values) => submitted.push(values)),
        children: [
          jsx("input", title.bind()),
          jsx("p", { id: title.errorId, children: () => title.error() ?? "" }),
          jsx("input", points.bind()),
          jsx("select", {
            ...status.bind(),
            children: ["todo", "doing", "done"].map((value) => jsx("option", { value, children: value })),
          }),
          jsx("input", due.bind()),
          jsx("input", urgent.bind()),
          jsx("p", { children: () => opened.formError() ?? "" }),
        ],
      });
    },
  });
  mount(root, () => IssueEditor());
  const element = root.querySelector("form") as HTMLFormElement;
  return {
    form: form as Form<IssueInput>,
    element,
    submitted,
    control: (name) => element.querySelector(`[name="${name}"]`) as HTMLInputElement,
  };
}

function type(control: HTMLInputElement, value: string): void {
  control.value = value;
  control.dispatchEvent(new window.Event("input") as unknown as Event);
}
function blur(control: HTMLElement): void {
  control.dispatchEvent(new window.Event("blur") as unknown as Event);
}
function submit(element: HTMLFormElement): boolean {
  // dispatchEvent returns false when the handler called preventDefault().
  return element.dispatchEvent(new window.Event("submit", { cancelable: true }) as unknown as Event);
}

test("bind() gives the control its id, name, type and the schema's constraints", () => {
  const { control, form } = render();
  const title = control("title");
  assert.equal(title.id, form.fields.title.id);
  assert.match(title.id, /^issueForm-\d+-title$/);
  assert.equal(title.getAttribute("aria-describedby"), form.fields.title.errorId);
  assert.equal(title.getAttribute("required"), "");
  assert.equal(title.getAttribute("minlength"), "3");
  assert.equal(title.getAttribute("maxlength"), "80");
  assert.equal(control("points").getAttribute("type"), "number");
  assert.equal(control("due").getAttribute("type"), "date");
  assert.equal(control("due").hasAttribute("required"), false); // optional
  assert.equal(control("urgent").getAttribute("type"), "checkbox");
  assert.equal(control("urgent").hasAttribute("required"), false);
});

test("typing updates the raw value; values() follows, parsed", () => {
  const { control, form } = render();
  assert.equal(form.values(), null);
  type(control("title"), "  Fix login  ");
  assert.equal(form.fields.title.get(), "  Fix login  ");
  assert.deepEqual(form.values(), { title: "Fix login", points: 1, status: "todo", urgent: false });
  assert.equal(form.valid(), true);
});

test("a checkbox sets a boolean", () => {
  const { control, form } = render();
  const urgent = control("urgent");
  urgent.checked = true;
  urgent.dispatchEvent(new window.Event("change") as unknown as Event);
  assert.equal(form.fields.urgent.get(), true);
});

test("an error shows once the field is left, not while typing", () => {
  const { control, form, element } = render();
  const title = control("title");
  type(title, "ab");
  assert.equal(form.fields.title.error(), undefined);
  assert.equal(form.fields.title.touched(), false);
  assert.equal(title.getAttribute("aria-invalid"), "false");
  blur(title);
  assert.equal(form.fields.title.error(), "At least 3 characters.");
  assert.equal(element.querySelector(`#${form.fields.title.errorId}`)?.textContent, "At least 3 characters.");
  assert.equal(title.getAttribute("aria-invalid"), "true");
  type(title, "abc");
  assert.equal(form.fields.title.error(), undefined);
  // Every error is in errors(), shown or not.
  assert.deepEqual(form.errors(), {});
  type(control("points"), "abc");
  assert.deepEqual(form.errors(), { points: "A number is required." });
});

test("an invalid submit focuses the first invalid control and calls nothing", () => {
  const { control, form, element, submitted } = render();
  type(control("title"), "Fix login");
  type(control("points"), "4");
  assert.equal(submit(element), false); // preventDefault: no page reload
  assert.deepEqual(submitted, []);
  assert.equal(form.submitted(), true);
  assert.equal(document.activeElement, control("points"));
  assert.equal(form.fields.points.error(), "One of 1, 2, 3, 5, 8.");
  // After a submit attempt, every field shows its error, even never visited.
  assert.equal(form.fields.status.touched(), true);
});

test("a valid submit gives typed, parsed values", () => {
  const { control, element, submitted } = render();
  type(control("title"), "  Fix login ");
  type(control("points"), " 5 ");
  const status = element.querySelector("select") as HTMLSelectElement;
  status.value = "doing";
  status.dispatchEvent(new window.Event("change") as unknown as Event);
  type(control("due"), "2026-12-01");
  submit(element);
  assert.deepEqual(submitted, [{ title: "Fix login", points: 5, status: "doing", due: "2026-12-01", urgent: false }]);
});

test("the schema's cross-field check reports on its field", () => {
  const { control, form, element, submitted } = render();
  type(control("title"), "Fix login");
  const urgent = control("urgent");
  urgent.checked = true;
  urgent.dispatchEvent(new window.Event("change") as unknown as Event);
  submit(element);
  assert.deepEqual(submitted, []);
  assert.equal(form.fields.due.error(), "An urgent issue needs a due date.");
  assert.equal(document.activeElement, control("due"));
});

test("server errors show on their field until it is edited, unknown keys go to formError()", () => {
  const response = signal<Errors>({});
  const { control, form, element } = render({ serverErrors: () => response.get() });
  type(control("title"), "Fix login");
  assert.equal(form.formError(), undefined);

  response.set({ title: "This title is already taken.", "": "Could not save.", owner: "Unknown owner." });
  assert.equal(form.fields.title.error(), "This title is already taken.");
  assert.equal(control("title").getAttribute("aria-invalid"), "true");
  assert.equal(form.formError(), "Could not save. Unknown owner.");
  assert.equal(form.valid(), true); // the schema itself accepts the values
  assert.equal(form.errors()["title"], "This title is already taken.");

  type(control("title"), "Fix login page");
  assert.equal(form.fields.title.error(), undefined);
  assert.equal(form.errors()["title"], undefined);
  assert.equal(form.formError(), "Could not save. Unknown owner."); // until the server says otherwise

  // The server complains again (a new response): shown again, even though the field was edited before.
  response.set({ title: "Still taken." });
  assert.equal(form.fields.title.error(), "Still taken.");
  assert.equal(form.formError(), undefined);
  void element;
});

test("server errors given through a computed source keep their identity: an edit dismisses them", () => {
  const phase = signal<"idle" | "error">("idle");
  // A fresh object on every call, like errorsOf(status.error): form.ts caches it per change of the source.
  const { control, form } = render({ serverErrors: () => (phase.get() === "error" ? { title: "Taken." } : {}) });
  phase.set("error");
  assert.equal(form.fields.title.error(), "Taken.");
  type(control("title"), "Other");
  assert.equal(form.fields.title.error(), undefined);
  assert.equal(form.fields.title.error(), undefined);
});

test("the schema's whole-form error shows in formError() after a submit attempt", () => {
  const strict = defineForm({
    name: "strictForm",
    schema: schema.object(
      { a: schema.string(), b: schema.string() },
      { check: (value) => (value.a === value.b ? { "": "a and b must differ." } : {}) }
    ),
    initial: { a: "x", b: "x" },
  });
  let form: ReturnType<typeof strict.open> | undefined;
  const View = component({
    name: "StrictView",
    view: () => {
      form = strict.open();
      return jsx("form", { attrs: { novalidate: true }, onSubmit: form.submit(() => assert.fail("must not be called")) });
    },
  });
  mount(root, () => View());
  assert.equal(form!.formError(), undefined);
  submit(root.querySelector("form") as HTMLFormElement);
  assert.equal(form!.formError(), "a and b must differ.");
});

test("dirty() and reset()", () => {
  const response = signal<Errors>({});
  const { control, form } = render({ initial: { title: "Old title" }, serverErrors: () => response.get() });
  assert.equal(form.fields.title.get(), "Old title");
  assert.equal(form.dirty(), false);
  type(control("title"), "New title");
  blur(control("title"));
  assert.equal(form.dirty(), true);
  response.set({ points: "Too many points." });

  form.reset();
  assert.equal(control("title").value, "Old title");
  assert.equal(form.dirty(), false);
  assert.equal(form.fields.title.touched(), false);
  assert.equal(form.fields.points.error(), undefined); // dismissed by the reset

  // reset(raw): those values become the new starting point (e.g. after saving).
  form.reset({ title: "Saved title" });
  assert.equal(form.fields.title.get(), "Saved title");
  assert.equal(form.dirty(), false);
  type(control("title"), "Saved title!");
  assert.equal(form.dirty(), true);
});

test("the journal names every change; typing groups into one entry", () => {
  journal.enable();
  journal.clear();
  try {
    const { control, form, element } = render();
    const title = control("title");
    for (const text of ["F", "Fi", "Fix"]) type(title, text);
    blur(title);
    submit(element);
    const lines = journal.entries.peek().flatMap((entry) => journal.format(entry));
    const instance = form.name;
    assert.match(instance, /^issueForm#\d+$/);
    assert.ok(lines.some((line) => line.includes(`${instance}.title.set("Fix") ×3`)), lines.join("\n"));
    assert.ok(lines.some((line) => line.includes(`${instance}.values.title: "" → "Fix"`)), lines.join("\n"));
    assert.ok(lines.some((line) => line.includes(`${instance}.title.blur()`)), lines.join("\n"));
    assert.ok(lines.some((line) => line.includes(`${instance}.submit()`)), lines.join("\n"));
    assert.ok(lines.some((line) => line.includes(`${instance}.form.submitted: false → true`)), lines.join("\n"));
  } finally {
    journal.disable();
  }
});

test("set() inside a component action is part of that action", () => {
  journal.enable();
  journal.clear();
  try {
    let form: ReturnType<typeof issueForm.open> | undefined;
    const Prefill = component({
      name: "Prefill",
      local: { count: 0 },
      actions: ({ local }) => ({
        prefill() {
          local.count.set(1);
          form?.fields.title.set("From template");
        },
      }),
      view: ({ call }) => {
        form = issueForm.open();
        return jsx("button", { onClick: () => call.prefill() });
      },
    });
    mount(root, () => Prefill());
    (root.querySelector("button") as HTMLButtonElement).click();
    const entries = journal.entries.peek();
    assert.equal(entries.length, 1);
    assert.match(entries[0]!.label, /^Prefill#\d+\.actions\.prefill$/);
    assert.equal(form!.fields.title.get(), "From template");
  } finally {
    journal.disable();
  }
});

test("changing a field inside a reactive function is refused", () => {
  const Loop = component({
    name: "FormLoop",
    view: () => {
      const form = issueForm.open();
      const echo = computed(() => {
        form.fields.title.set("loop");
        return "never";
      });
      return jsx("p", { children: () => echo.get() });
    },
  });
  assert.throws(() => mount(root, () => Loop()), /issueForm#\d+\.values\.title" changed inside a reactive function.*event handler/);
});

test("open() outside a component view is refused", () => {
  assert.throws(() => issueForm.open(), /issueForm\.open\(\) outside a component view.*Fix: call it inside the view/);
});

test("a <form> without novalidate is refused with the fix", () => {
  const View = component({
    name: "NoValidate",
    view: () => {
      form = issueForm.open();
      return jsx("form", { onSubmit: form.submit(() => {}), children: jsx("input", form.fields.title.bind()) });
    },
  });
  let form: ReturnType<typeof issueForm.open> | undefined;
  mount(root, () => View());
  // Called directly: the DOM reports a listener's exception to window "error" instead of throwing it.
  const event = { currentTarget: root.querySelector("input") } as unknown as Event;
  assert.throws(() => form!.fields.title.bind().onInput(event), /the <form> lets the browser validate.*<form novalidate/);
});

test("misuse from untyped code gets explicit errors", () => {
  const { form } = render();
  const untyped = form as unknown as { fields: Record<string, { set(value: unknown): void }> };
  assert.throws(() => untyped.fields["titel"], /fields\.titel: no such field\. Fix: use one of title, points/);
  assert.throws(() => untyped.fields["urgent"]!.set("yes"), /"urgent" holds a boolean/);
  assert.throws(() => form.reset({ nope: "" } as never), /"nope" is not a field/);
  assert.throws(
    () => defineForm({ name: "bad", schema: schema.object({ tags: schema.array(schema.string()) }), initial: { tags: "" as never } }),
    /field "tags" is a list/
  );
  assert.throws(
    () => defineForm({ name: "partial", schema: schema.object({ a: schema.string(), b: schema.string() }), initial: { a: "" } as never }),
    /no initial value for b/
  );
  assert.throws(() => defineForm({ name: "notObject", schema: schema.string() as never, initial: {} as never }), /needs an object/);
});
