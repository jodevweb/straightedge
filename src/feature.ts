// Feature: Straightedge's unit of architecture.
//
//   export const todos = defineFeature({
//     name: "todos",
//     dependsOn: [filters, notifications],
//     stores: [todoStore],
//     components: [TodoList, TodoItem, NewTodoForm, TodoFooter],
//     exports: { TodoList, NewTodoForm, TodoFooter, remaining: todoStore.derived.remaining },
//   });
//
// A feature is private by default: other features only see its `exports`.
// It declares its dependencies (`dependsOn`) and its full inventory (`stores`, `components`).
//
// These rules are checked here, at definition time. The rules on files and imports
// (one feature per folder, entry only through index.ts, no cycles...) are checked by
// the architecture tool: `npm run check` (see tools/architecture.ts).

import type { Contract } from "./component.ts";
import type { StoreDescription } from "./store.ts";
import { isActionRef, isStateRef } from "./contract.ts";
import type { ActionRef, StateRef } from "./contract.ts";

/** What a feature can export: state references, action references, and components. */
export type Exportable = StateRef<unknown> | ActionRef<never> | { readonly contract: Contract };

type Exports = Record<string, Exportable>;

export interface FeatureDefinition<E extends Exports> {
  /** The feature's name. Must match its folder name (features/<name>/). */
  readonly name: string;
  /** The features whose exports this one uses. */
  readonly dependsOn?: readonly AnyFeature[];
  /** Inventory: every store of the feature. */
  readonly stores?: readonly { readonly description: StoreDescription }[];
  /** Inventory: every component of the feature, exported or not. */
  readonly components?: readonly { readonly contract: Contract }[];
  /** The public API. Everything else is private. */
  readonly exports: E;
}

export interface Feature<E extends Exports> {
  readonly kind: "feature";
  readonly name: string;
  readonly dependsOn: readonly string[];
  readonly stores: readonly StoreDescription[];
  readonly components: readonly Contract[];
  /** Full names of what is exported, for the report. */
  readonly exported: readonly string[];
  readonly exports: E;
}

export type AnyFeature = Feature<Exports>;

const NAME = /^[a-z][a-z0-9-]*$/;
const registered = new Map<string, AnyFeature>();
const storeOwners = new Map<string, string>(); // store name -> feature

function fail(feature: string, message: string): never {
  throw new Error(`[straightedge] Feature "${feature}": ${message}`);
}

function isComponent(value: unknown): value is { readonly contract: Contract } {
  return typeof value === "function" && "contract" in value;
}

export function isFeature(value: unknown): value is AnyFeature {
  return (value as { kind?: unknown } | null)?.kind === "feature";
}

export function defineFeature<E extends Exports>(definition: FeatureDefinition<E>): Feature<E> {
  const { name } = definition;
  if (!NAME.test(name)) {
    fail(name, 'the name must be lowercase with dashes (e.g. "todo-list"), like its folder.');
  }
  if (registered.has(name)) {
    fail(name, "defined twice. Fix: one feature = one folder = one defineFeature.");
  }

  const dependsOn = definition.dependsOn ?? [];
  for (const dependency of dependsOn) {
    if (!isFeature(dependency)) fail(name, "dependsOn must only contain features (imported through their index.ts).");
    if (dependency.name === name) fail(name, "a feature cannot depend on itself.");
  }

  const stores = (definition.stores ?? []).map((store) => store.description);
  for (const store of stores) {
    const owner = storeOwners.get(store.name);
    if (owner !== undefined && owner !== name) {
      fail(name, `store "${store.name}" already belongs to feature "${owner}". A store has exactly one feature.`);
    }
    storeOwners.set(store.name, name);
  }
  const ownStores = new Set(stores.map((store) => store.name));
  const components = (definition.components ?? []).map((component) => component.contract);
  const ownComponents = new Set(definition.components ?? []);

  // A feature only exports what it owns: no re-exporting other features.
  const exported: string[] = [];
  for (const [key, value] of Object.entries(definition.exports)) {
    if (isStateRef(value) || isActionRef(value)) {
      const storeName = value.label.split(".")[0] ?? "";
      if (!ownStores.has(storeName)) {
        fail(
          name,
          `exports.${key} (${value.label}) comes from store "${storeName}", which is not in its stores. ` +
            "Fix: add the store to `stores`, or, if it belongs to another feature, do not export its references: " +
            "the features that need them must depend on that feature directly."
        );
      }
      exported.push(value.label);
    } else if (isComponent(value)) {
      if (!ownComponents.has(value)) {
        fail(name, `exports.${key} (component ${value.contract.name}) is not in its components. Fix: add it to the inventory.`);
      }
      exported.push(`component ${value.contract.name}`);
    } else {
      fail(name, `exports.${key} is neither a store reference nor a component.`);
    }
  }

  const feature: Feature<E> = {
    kind: "feature",
    name,
    dependsOn: dependsOn.map((dependency) => dependency.name),
    stores,
    components,
    exported,
    exports: definition.exports,
  };
  registered.set(name, feature as AnyFeature);
  return feature;
}
