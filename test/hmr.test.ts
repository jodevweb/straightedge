// State-preserving reload (src/hmr.ts): snapshot of the stores, restore at creation.

import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { defineStore } from "../src/store.ts";
import { READ, CALL } from "../src/contract.ts";
import { resetStoreRegistry, snapshotStores } from "../src/hmr.ts";
import type { DevGlobals } from "../src/hmr.ts";

const devGlobals = globalThis as DevGlobals;
let warnings: string[] = [];
const originalWarn = console.warn;

beforeEach(() => {
  devGlobals.__STRAIGHTEDGE_DEV__ = true;
  delete devGlobals.__STRAIGHTEDGE_RESTORE__;
  resetStoreRegistry();
  warnings = [];
  console.warn = (...args: unknown[]) => void warnings.push(args.map(String).join(" "));
});
afterEach(() => {
  console.warn = originalWarn;
  delete devGlobals.__STRAIGHTEDGE_DEV__;
  delete devGlobals.__STRAIGHTEDGE_RESTORE__;
  resetStoreRegistry();
});

const counterStore = (name: string) =>
  defineStore({
    name,
    state: { count: 0, label: "start" },
    actions: ({ state }) => ({
      increment() {
        state.count.update((count) => count + 1);
      },
    }),
  });

test("snapshotStores returns the current state of every store, by name", () => {
  const store = counterStore("counter");
  store.actions.increment[CALL]();
  store.actions.increment[CALL]();
  assert.deepEqual(snapshotStores(), { counter: { count: 2, label: "start" } });
});

test("a store with the same keys starts from the saved state", () => {
  devGlobals.__STRAIGHTEDGE_RESTORE__ = { counter: { count: 5, label: "saved" } };
  const store = counterStore("counter");
  assert.equal(store.state.count[READ].get(), 5);
  assert.equal(store.state.label[READ].get(), "saved");
  assert.deepEqual(devGlobals.__STRAIGHTEDGE_HMR__?.restored, ["counter"]);
  assert.deepEqual(warnings, []);
  // Used once: the saved value is consumed.
  assert.equal(devGlobals.__STRAIGHTEDGE_RESTORE__ && "counter" in devGlobals.__STRAIGHTEDGE_RESTORE__, false);
});

test("a changed shape is ignored, with a warning giving the reason", () => {
  devGlobals.__STRAIGHTEDGE_RESTORE__ = { counter: { count: 5, title: "old" } };
  const store = counterStore("counter");
  assert.equal(store.state.count[READ].get(), 0);
  assert.equal(store.state.label[READ].get(), "start");
  assert.equal(warnings.length, 1);
  assert.match(warnings[0] ?? "", /\[straightedge\] Reload: the saved state of store "counter" was ignored/);
  assert.match(warnings[0] ?? "", /new keys: label; removed keys: title/);
  assert.deepEqual(devGlobals.__STRAIGHTEDGE_HMR__?.ignored, ["counter"]);
});

test("a store holding a non-JSON value is skipped, with a warning naming it", () => {
  defineStore({ name: "calendar", state: { day: new Date(0), note: "x" } });
  counterStore("counter");
  assert.deepEqual(snapshotStores(), { counter: { count: 0, label: "start" } });
  assert.equal(warnings.length, 1);
  assert.match(warnings[0] ?? "", /store "calendar" was not saved, calendar\.day \(Date\) is not a JSON value/);
});

test("nested non-JSON values (undefined, NaN) are found too", () => {
  defineStore({ name: "deep", state: { list: [{ id: "a", extra: undefined }] } });
  defineStore({ name: "nan", state: { value: Number.NaN } });
  assert.deepEqual(snapshotStores(), {});
  assert.match(warnings[0] ?? "", /deep\.list\[0\]\.extra \(undefined\)/);
  assert.match(warnings[1] ?? "", /nan\.value \(NaN\)/);
});

test("task statuses are not part of the snapshot and start idle", () => {
  devGlobals.__STRAIGHTEDGE_RESTORE__ = { loader: { items: ["a"] } };
  const store = defineStore({
    name: "loader",
    state: { items: [] as string[] },
    tasks: ({ task }) => ({
      load: task({
        concurrency: "restart",
        run: async () => ["b"],
        onSuccess: ({ state }, items) => state.items.set(items),
        onError: () => {},
      }),
    }),
  });
  assert.deepEqual(store.state.items[READ].get(), ["a"]);
  assert.equal(store.tasks.load.status[READ].get().phase, "idle");
  assert.deepEqual(snapshotStores(), { loader: { items: ["a"] } });
});

test("outside dev, nothing is registered and nothing is restored", () => {
  delete devGlobals.__STRAIGHTEDGE_DEV__;
  devGlobals.__STRAIGHTEDGE_RESTORE__ = { counter: { count: 5, label: "saved" } };
  const store = counterStore("counter");
  assert.equal(store.state.count[READ].get(), 0);
  assert.deepEqual(snapshotStores(), {});
});

test("two stores with the same name are not saved, with a warning", () => {
  counterStore("twin");
  counterStore("twin");
  assert.deepEqual(snapshotStores(), {});
  assert.match(warnings[0] ?? "", /store "twin" was not saved, the name is used by several stores/);
});
