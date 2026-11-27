// Fake server for the demo: delayed responses, and any task containing "error" is rejected.
// Honors cancellation (AbortSignal), like fetch().
//
// The delay is artificial: it makes the "Loading…" and "saving…" states visible.
// Set it in the URL: ?latency=0 (instant), ?latency=2000 (slow). Default: 300 ms.

const DEFAULT_LATENCY_MS = 300;

function latencyMs(): number {
  if (typeof location === "undefined") return DEFAULT_LATENCY_MS; // outside a browser (scripts, tests)
  const param = new URLSearchParams(location.search).get("latency");
  const value = param === null ? Number.NaN : Number(param);
  return Number.isFinite(value) && value >= 0 ? value : DEFAULT_LATENCY_MS;
}

export interface TodoDto {
  readonly id: string;
  readonly title: string;
  readonly done: boolean;
}

// The fake server's "database": the only thing mutated in place, it simulates remote storage.
const database: { id: string; title: string; done: boolean }[] = [
  { id: "a1", title: "Read the signal engine", done: true },
  { id: "a2", title: "Read the DOM renderer", done: false },
  { id: "a3", title: "Write the docs", done: false },
];

function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(signal.reason);
    });
  });
}

export const api = {
  async listTodos(signal: AbortSignal): Promise<readonly TodoDto[]> {
    await delay(latencyMs(), signal);
    return database.map((todo) => ({ ...todo }));
  },

  async createTodo(input: { readonly id: string; readonly title: string }, signal: AbortSignal): Promise<TodoDto> {
    await delay(latencyMs(), signal);
    if (/error/i.test(input.title)) throw new Error('the server rejects tasks containing "error"');
    const saved: TodoDto = { id: input.id, title: input.title, done: false };
    database.push(saved);
    return saved;
  },

  async renameTodo(input: { readonly id: string; readonly title: string }, signal: AbortSignal): Promise<TodoDto> {
    await delay(latencyMs(), signal);
    if (/error/i.test(input.title)) throw new Error('the server rejects tasks containing "error"');
    const found = database.find((todo) => todo.id === input.id);
    if (found === undefined) throw new Error("this task no longer exists on the server");
    found.title = input.title;
    return { ...found };
  },
};
