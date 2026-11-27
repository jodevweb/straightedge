// Type tests for straightedge/testing: every line marked @ts-expect-error MUST be rejected by the compiler.
// This file is never executed.

import { render, screen, user, settle, within } from "straightedge/testing";
import { el } from "straightedge";

const view = render(() => el("p", {}, "hi"));

// Roles are a closed list: a typo is a compile error, not an empty result.
screen.getByRole("button", { name: "Save" });
// @ts-expect-error "buton" is not a role
screen.getByRole("buton");
// @ts-expect-error "textfield" is not a role (it is "textbox")
view.getByRole("textfield");

// level exists for headings only.
screen.getByRole("heading", { level: 2 });
// @ts-expect-error level is only for "heading"
screen.getByRole("button", { level: 2 });
// @ts-expect-error a heading level is 1 to 6
screen.getByRole("heading", { level: 7 });

// Roles a test reads values from are returned as native elements: no cast needed.
const title: string = screen.getByRole("textbox", { name: "Title" }).value;
const done: boolean = screen.getByRole("checkbox", { name: "Done" }).checked;
const href: string = screen.getByRole("link").href;
const picked: string = screen.getByLabel("Size").value;
// @ts-expect-error a button is an HTMLElement: it has no .value
screen.getByRole("button").value;
// @ts-expect-error getByLabel finds form controls, which have no .href
screen.getByLabel("Title").href;

// query* may return null.
// @ts-expect-error the result may be null
screen.queryByRole("button").click();

// find* and user.* are async.
async function flows(): Promise<void> {
  const button = await screen.findByRole("button", { name: "Add", timeout: 500 });
  await user.click(button);
  await user.press("Enter");
  await settle({ timeout: 100 });
  // @ts-expect-error findByText returns a promise, not an element
  screen.findByText("x").click();
  // @ts-expect-error user.type needs the text to type
  await user.type(button);
  // @ts-expect-error a query takes text or a RegExp, not a number
  within(button).getByText(3);
}

void [title, done, href, picked, flows];
