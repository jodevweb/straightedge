import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { analyzeSources } from "../tools/source.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SNEAKY = join(ROOT, "test/fixtures/arch-bad/features/alpha/Sneaky.ts");
const WIDGET = join(ROOT, "test/fixtures/arch-bad/features/alpha/Widget.tsx");
const FILTER_BAR = join(ROOT, "examples/todo/features/filters/FilterBar.tsx");

const analyses = analyzeSources([SNEAKY, WIDGET, FILTER_BAR], join(ROOT, "src"));
const sneaky = analyses.get(SNEAKY)!;

test("imports come from the code, not from comments", () => {
  assert.deepEqual(sneaky.imports, ["../../../../../src/index.ts"]);
});

test("a renamed factory is recognized, and its name found wherever it is in the object", () => {
  assert.deepEqual(sneaky.calls, [{ factory: "component", name: "Hidden", line: 7 }]);
});

test("a factory copied into a variable is reported", () => {
  assert.deepEqual(sneaky.indirect, [{ factory: "component", line: 10 }]);
});

test("an import() with a computed path is reported", () => {
  assert.deepEqual(sneaky.computedImports, [14]);
});

test("a .tsx file is read, and a factory imported from \"straightedge\" is recognized", () => {
  const widget = analyses.get(WIDGET)!;
  assert.deepEqual(widget.imports, ["straightedge", "../../../../../src/store.ts"]); // no jsx-runtime: implicit
  assert.deepEqual(widget.calls, [{ factory: "component", name: "Widget", line: 6 }]);
  assert.deepEqual(widget.indirect, []);
});

test("a real component from the example is read correctly", () => {
  const filterBar = analyses.get(FILTER_BAR)!;
  assert.deepEqual(
    filterBar.calls.map((call) => `${call.factory} ${call.name}`),
    ["component FilterButton", "component FilterBar"]
  );
  assert.deepEqual(filterBar.indirect, []);
});
