// Type tests for src/api.ts and src/server.ts: every line marked @ts-expect-error MUST be rejected by the compiler.
// This file is never executed.

import { schema } from "../src/schema.ts";
import { defineApi, endpoint, connect } from "../src/api.ts";
import type { EventOf } from "../src/api.ts";
import { createServer } from "../src/server.ts";

const issue = schema.object({ id: schema.string(), title: schema.string(), points: schema.optional(schema.number()) });

const issuesApi = defineApi({
  name: "typesIssues",
  endpoints: {
    list: endpoint({ input: schema.object({ projectId: schema.string() }), output: schema.array(issue) }),
    create: endpoint({ input: schema.object({ title: schema.string() }), output: issue }),
  },
  events: { changed: schema.object({ issueId: schema.string(), kind: schema.enum(["created", "updated", "deleted"]) }) },
});

// --- Client ---------------------------------------------------------------------------

const issues = connect(issuesApi, { baseUrl: "/api" });

async function client(): Promise<void> {
  const list = await issues.list({ projectId: "p1" });
  const first: string | undefined = list[0]?.title;
  void first;
  const created = await issues.create({ title: "New" }, { signal: new AbortController().signal });
  const points: number | undefined = created.points;
  void points;

  // @ts-expect-error -- wrong input: projectId is a string
  await issues.list({ projectId: 3 });
  // @ts-expect-error -- missing input field
  await issues.create({});
  // @ts-expect-error -- unknown endpoint
  await issues.remove({ id: "1" });
  // @ts-expect-error -- the output is typed: no "missing" field on an issue
  created.missing;
}
void client;

issues.on("changed", (event, { fromThisTab }) => {
  const kind: "created" | "updated" | "deleted" = event.kind;
  const mine: boolean = fromThisTab;
  void kind;
  void mine;
  // @ts-expect-error -- the payload is typed from the event schema
  event.title;
});
// @ts-expect-error -- unknown event
issues.on("renamed", () => {});

const payload: EventOf<typeof issuesApi, "changed"> = { issueId: "1", kind: "created" };
void payload;

// --- Server ---------------------------------------------------------------------------

const app = createServer({
  context: async (request) => ({ user: request.headers["x-user"] ?? "anonymous" }),
});

app.implement(issuesApi, {
  list: async (input, ctx) => {
    const project: string = input.projectId;
    const user: string = ctx.user;
    const client: string | null = ctx.clientId;
    void project;
    void user;
    void client;
    return [];
  },
  create: async (input, ctx) => {
    ctx.publish(issuesApi, "changed", { issueId: "1", kind: "created" });
    // @ts-expect-error -- unknown event
    ctx.publish(issuesApi, "renamed", { issueId: "1" });
    // @ts-expect-error -- wrong event payload
    ctx.publish(issuesApi, "changed", { issueId: "1", kind: "moved" });
    // @ts-expect-error -- the context has no "admin"
    ctx.admin;
    return { id: "1", title: input.title };
  },
});

app.implement(issuesApi, {
  list: async () => [],
  // @ts-expect-error -- wrong handler output: title is missing
  create: async () => ({ id: "1" }),
});

app.implement(issuesApi, {
  list: async () => [],
  // @ts-expect-error -- wrong input type used in the handler
  create: async (input) => ({ id: "1", title: input.title.toFixed() }),
});

// @ts-expect-error -- a missing handler (create) is a type error
app.implement(issuesApi, { list: async () => [] });

app.implement(issuesApi, {
  list: async () => [],
  create: async (input) => ({ id: "1", title: input.title }),
  // @ts-expect-error -- unknown endpoint in the handlers
  remove: async () => ({}),
});

app.publish(issuesApi, "changed", { issueId: "1", kind: "deleted" });
// @ts-expect-error -- wrong event payload outside a request
app.publish(issuesApi, "changed", { issueId: 1, kind: "deleted" });

// Without context, ctx only has the request tools.
createServer().implement(issuesApi, {
  list: async (_input, ctx) => {
    // @ts-expect-error -- no context: no user
    ctx.user;
    return [];
  },
  create: async (input) => ({ id: "1", title: input.title }),
});
