// Straightedge's public API.
// Application code imports from this file only.

export { signal, computed, effect, batch, untrack, createScope, onCleanup } from "./signals.ts";
export type { ReadonlySignal, Signal, EffectResult } from "./signals.ts";

export { el, when, each, mount, onMount, catchErrors, match } from "./dom.ts";
export type { Child, Props, Reactive, EachOptions, EventHandlers, TagName } from "./dom.ts";

export { defineStore } from "./store.ts";
export type { Store, StateRef, ActionRef, TaskRefs, WritableState, StoreDescription } from "./store.ts";

export { component } from "./component.ts";

export { journal } from "./journal.ts";
export type { JournalEntry, JournalOptions, StateChange, EntryKind } from "./journal.ts";
export type { Component, Contract, ViewContext, LocalCell, LocalStateOf } from "./component.ts";

export type { Concurrency, TaskStatus } from "./task.ts";

export { defineFeature } from "./feature.ts";
export type { Feature, FeatureDefinition, Exportable } from "./feature.ts";

export { defineStyles } from "./styles.ts";
export type { ClassName, ClassList, CSSProperties, StyleRule } from "./styles.ts";

export { createRouter } from "./router.ts";
export type { Router, RouterOptions, RouteOf, RouteTarget, ParamsOf, LinkProps } from "./router.ts";

export { schema } from "./schema.ts";
export type { Schema, Infer, Errors, ParseResult, ObjectOf, SchemaDescription } from "./schema.ts";

export { defineForm } from "./form.ts";
export type { Form, FormDefinition, FormSpec, OpenFormOptions, Field, FieldProps, FieldsOf, RawValue, RawValuesOf } from "./form.ts";

export { defineApi, endpoint, connect, ApiError, reject, errorsOf } from "./api.ts";
export type { Api, AnyApi, Endpoint, InputOf, OutputOf, EventOf, Client, ConnectOptions, CallOptions, EventMeta } from "./api.ts";
