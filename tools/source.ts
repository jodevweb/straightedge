// Reads the app's code with the TypeScript compiler (not with regular expressions).
//
// It uses the JavaScript API of TypeScript 6 (package "typescript-6"): TypeScript 7, which compiles the
// project, is written in Go and has no stable API yet. The language is the same; only the parser is used here.
//
// It reads .ts and .tsx files alike (JSX is parsed; it holds no import, the compiler adds
// "straightedge/jsx-runtime" by itself).
//
// For each file, we get:
//   - its imports (static, re-exports, import() with a literal string);
//   - its calls to the framework factories (component, defineStore, defineStyles, defineFeature),
//     recognized by the type checker, whether imported from "straightedge" or by a relative path to
//     src/index.ts: a rename (import { component as c }) or a namespace import (L.component) does not hide them;
//   - what prevents checking: a factory used other than as a direct call
//     (const make = component), or an import() whose path is computed.

import ts from "typescript-6";
import { join, resolve } from "node:path";

export type Factory = "component" | "defineStore" | "defineStyles" | "defineFeature";

/** Where each factory is declared in the framework. */
const FACTORY_FILES: Readonly<Record<Factory, string>> = {
  component: "component.ts",
  defineStore: "store.ts",
  defineStyles: "styles.ts",
  defineFeature: "feature.ts",
};

export interface FactoryCall {
  readonly factory: Factory;
  /**
   * The declared name, if written literally:
   *   component / defineStore / defineFeature: the name property of the object passed;
   *   defineStyles: the first argument (the scope).
   * null if the name is computed (variable, concatenation…) or missing.
   */
  readonly name: string | null;
  readonly line: number;
}

export interface SourceAnalysis {
  /** Import specifiers as written ("./store.ts", "node:fs"…). */
  readonly imports: readonly string[];
  readonly calls: readonly FactoryCall[];
  /** Factories used other than as a direct call: what they create can no longer be checked. */
  readonly indirect: readonly { readonly factory: Factory; readonly line: number }[];
  /** Lines of the import() calls whose path is not a literal string. */
  readonly computedImports: readonly number[];
}

const OPTIONS: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.NodeNext,
  moduleResolution: ts.ModuleResolutionKind.NodeNext,
  allowImportingTsExtensions: true,
  noEmit: true,
  // Only name resolution matters here: no need for the DOM or Node types.
  noLib: true,
  types: [],
  skipLibCheck: true,
  // Same JSX settings as tsconfig.json, so .tsx files are read as the project compiles them.
  jsx: ts.JsxEmit.ReactJSX,
  jsxImportSource: "straightedge",
};

/** Normalizes a path to compare it with TypeScript's (forward slashes, case on Windows). */
function key(path: string): string {
  const normalized = resolve(path).split("\\").join("/");
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

/** Analyzes the given files. frameworkSrc: the framework's src/ folder. */
export function analyzeSources(paths: readonly string[], frameworkSrc: string): Map<string, SourceAnalysis> {
  const factoryFiles = Object.entries(FACTORY_FILES).map(([factory, file]) => ({
    factory: factory as Factory,
    path: join(frameworkSrc, file),
  }));
  const program = ts.createProgram({
    rootNames: [...paths, ...factoryFiles.map((entry) => entry.path)],
    options: OPTIONS,
  });
  const checker = program.getTypeChecker();

  // The factory declarations: every name we meet is compared with them.
  const declarations = new Map<ts.Node, Factory>();
  for (const { factory, path } of factoryFiles) {
    const source = program.getSourceFile(path);
    if (source === undefined) throw new Error(`[straightedge] framework file not found: ${path}`);
    for (const statement of source.statements) {
      if (ts.isFunctionDeclaration(statement) && statement.name?.text === factory) declarations.set(statement, factory);
    }
    if (![...declarations.values()].includes(factory)) {
      throw new Error(`[straightedge] function ${factory} is no longer declared in ${path}. Fix: update tools/source.ts.`);
    }
  }

  const factoryOf = (node: ts.Node): Factory | null => {
    let symbol = checker.getSymbolAtLocation(node);
    if (symbol === undefined) return null;
    if (symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
    for (const declaration of symbol.declarations ?? []) {
      const factory = declarations.get(declaration);
      if (factory !== undefined) return factory;
    }
    return null;
  };

  const results = new Map<string, SourceAnalysis>();
  for (const path of paths) {
    const source = program.getSourceFile(path) ?? program.getSourceFile(key(path));
    if (source === undefined) throw new Error(`[straightedge] file not analyzed: ${path}`);
    results.set(path, analyzeFile(source, factoryOf));
  }
  return results;
}

function analyzeFile(source: ts.SourceFile, factoryOf: (node: ts.Node) => Factory | null): SourceAnalysis {
  const imports: string[] = [];
  const calls: FactoryCall[] = [];
  const indirect: { factory: Factory; line: number }[] = [];
  const computedImports: number[] = [];
  const lineOf = (node: ts.Node): number => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;

  const visit = (node: ts.Node): void => {
    // Static imports and re-exports: import … from "x", export … from "x", import "x".
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier !== undefined) {
      if (ts.isStringLiteral(node.moduleSpecifier)) imports.push(node.moduleSpecifier.text);
    }
    // import x = require("x")
    if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      const expression = node.moduleReference.expression;
      if (ts.isStringLiteral(expression)) imports.push(expression.text);
    }
    // import("x")
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const [argument] = node.arguments;
      if (argument !== undefined && ts.isStringLiteralLike(argument)) imports.push(argument.text);
      else computedImports.push(lineOf(node));
    }

    // A name that refers to a factory: direct call, or indirect use.
    if (ts.isIdentifier(node) && !isDeclarationName(node)) {
      const factory = factoryOf(node);
      if (factory !== null) {
        const callee = ts.isPropertyAccessExpression(node.parent) && node.parent.name === node ? node.parent : node;
        const call = callee.parent;
        if (call !== undefined && ts.isCallExpression(call) && call.expression === callee) {
          calls.push({ factory, name: declaredName(factory, call), line: lineOf(call) });
        } else {
          indirect.push({ factory, line: lineOf(node) });
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { imports, calls, indirect, computedImports };
}

/** Names that declare or import (import { component }, export { component }): not uses. */
function isDeclarationName(node: ts.Identifier): boolean {
  const parent = node.parent;
  return (
    ts.isImportSpecifier(parent) ||
    ts.isExportSpecifier(parent) ||
    ts.isNamespaceImport(parent) ||
    ts.isImportClause(parent) ||
    // L.component: only the name "component" counts, not the namespace L.
    (ts.isPropertyAccessExpression(parent) && parent.expression === node)
  );
}

function literalText(node: ts.Node | undefined): string | null {
  return node !== undefined && ts.isStringLiteralLike(node) ? node.text : null;
}

function declaredName(factory: Factory, call: ts.CallExpression): string | null {
  const [first] = call.arguments;
  if (factory === "defineStyles") return literalText(first);
  if (first === undefined || !ts.isObjectLiteralExpression(first)) return null;
  for (const property of first.properties) {
    if (ts.isPropertyAssignment(property) && ts.isIdentifier(property.name) && property.name.text === "name") {
      return literalText(property.initializer);
    }
  }
  return null;
}
