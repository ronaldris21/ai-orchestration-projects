/**
 * Static walk behind tests/unit/input-boundary.test.ts (CLK-49). Three rules, all over the TypeScript program of src/:
 *
 * 1. Every entry point parses its arguments with zod. Entry points are where a request reaches our code: every export of
 *    a "use server" module, every route handler, src/proxy.ts, and every page or layout export that takes `params` or
 *    `searchParams`. A parameter is parsed when a value derived from it is passed to `<zod schema>.parse/safeParse`, or
 *    to a function of ours whose own parameter is parsed (followed into src/server and src/lib, any depth). A parameter
 *    the function never reads needs no parse. The walk is per parameter, not per field: one parsed field of an object
 *    satisfies it, so tests/integration/garbage-input.test.ts feeds the fields one by one.
 *    An entry point the walk can't follow (a wrapped function, say) is a problem too.
 * 2. Every zod string schema has a `.max`/`.length`, every date schema has both bounds, and no schema is
 *    `any`, `unknown` or `custom`.
 * 3. `z` is the only value imported from zod, so rule 2 sees every schema.
 */
import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";

export type Problem = { key: string; message: string };

type Fn = ts.FunctionLikeDeclaration & { body: ts.ConciseBody };

const PARSE_METHODS = new Set(["parse", "safeParse", "parseAsync", "safeParseAsync"]);
/** Schemas that accept a string of any length unless the chain says otherwise. */
const STRINGS = new Set(["string", "email", "url", "emoji", "base64", "base64url", "jwt", "iso.datetime", "iso.time", "iso.duration", "coerce.string"]);
const DATES = new Set(["date", "coerce.date", "iso.date", "iso.datetime"]);
/** Schemas that check nothing about the value, or nothing this walk can read. */
const UNCHECKED = new Set(["any", "unknown", "custom"]);
/** The exports of a page or layout that Next calls with the request's params. */
const PAGE_ENTRIES = new Set(["default", "generateMetadata"]);
export const ROUTE_HANDLERS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((f) => /\.[tj]sx?$/.test(f) && !/\.(test|spec)\.[tj]sx?$/.test(f) && !f.endsWith(".d.ts"))
    .map((f) => join(dir, f));
}

/** The program over `root`/src. `virtual` adds or replaces files (paths relative to `root`), for the check's own tests. */
export function createProgram(root: string, virtual: Record<string, string>): { program: ts.Program; files: string[] } {
  const config = ts.getParsedCommandLineOfConfigFile(join(root, "tsconfig.json"), {}, {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: (d) => {
      throw new Error(ts.flattenDiagnosticMessageText(d.messageText, "\n"));
    },
  });
  if (!config) throw new Error("tsconfig.json not found");
  const options = { ...config.options, incremental: false, noEmit: true };
  const host = ts.createCompilerHost(options);
  const added = new Map(Object.entries(virtual).map(([path, text]) => [join(root, path), text]));
  const { fileExists, readFile, getSourceFile } = host;
  host.fileExists = (f) => added.has(f) || fileExists.call(host, f);
  host.readFile = (f) => added.get(f) ?? readFile.call(host, f);
  host.getSourceFile = (f, version, ...rest) => {
    const text = added.get(f);
    return text === undefined ? getSourceFile.call(host, f, version, ...rest) : ts.createSourceFile(f, text, version, true);
  };
  const files = [...new Set([...sourceFiles(join(root, "src")), ...added.keys()])];
  return { program: ts.createProgram(files, options, host), files };
}

export const isFn = (node: ts.Node | undefined): node is Fn =>
  !!node && (ts.isFunctionDeclaration(node) || ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isMethodDeclaration(node)) && !!node.body;

export function walk(node: ts.Node, visit: (n: ts.Node) => void): void {
  visit(node);
  ts.forEachChild(node, (child) => walk(child, visit));
}

function bindingNames(name: ts.BindingName): ts.Identifier[] {
  if (ts.isIdentifier(name)) return [name];
  return name.elements.flatMap((e) => (ts.isBindingElement(e) ? bindingNames(e.name) : []));
}

export const hasUseServer = (statements: ts.NodeArray<ts.Statement>): boolean =>
  statements.some((s) => ts.isExpressionStatement(s) && ts.isStringLiteral(s.expression) && s.expression.text === "use server");

/** The function or value behind a declaration. */
function valueOf(declaration: ts.Declaration): ts.Node | undefined {
  if (ts.isExportAssignment(declaration)) return declaration.expression;
  return ts.isVariableDeclaration(declaration) || ts.isPropertyAssignment(declaration) ? declaration.initializer : declaration;
}

export class Analysis {
  private readonly checker: ts.TypeChecker;
  private readonly memo = new Map<string, boolean>();

  constructor(program: ts.Program) {
    this.checker = program.getTypeChecker();
  }

  private symbolOf(node: ts.Identifier): ts.Symbol | undefined {
    if (ts.isShorthandPropertyAssignment(node.parent) && node.parent.name === node) return this.checker.getShorthandAssignmentValueSymbol(node.parent);
    return this.checker.getSymbolAtLocation(node);
  }

  private reads(node: ts.Node, derived: Set<ts.Symbol>): boolean {
    let found = false;
    walk(node, (n) => {
      if (found || !ts.isIdentifier(n)) return;
      const symbol = this.symbolOf(n);
      if (symbol && derived.has(symbol)) found = true;
    });
    return found;
  }

  private bind(name: ts.BindingName, derived: Set<ts.Symbol>): void {
    for (const id of bindingNames(name)) {
      const symbol = this.checker.getSymbolAtLocation(id);
      if (symbol) derived.add(symbol);
    }
  }

  /** `names` plus every local that is declared or assigned from one of them. */
  private derive(fn: Fn, names: ts.BindingName[]): Set<ts.Symbol> {
    const derived = new Set<ts.Symbol>();
    for (const name of names) this.bind(name, derived);
    for (let size = -1; size !== derived.size; ) {
      size = derived.size;
      walk(fn.body, (n) => {
        if (ts.isVariableDeclaration(n) && n.initializer && this.reads(n.initializer, derived)) this.bind(n.name, derived);
        if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(n.left) && this.reads(n.right, derived)) {
          this.bind(n.left, derived);
        }
      });
    }
    return derived;
  }

  /** The declaration of ours behind a callee, or undefined for a library call or a value we can't follow. */
  resolve(expression: ts.Node): Fn | undefined {
    const at = ts.isPropertyAccessExpression(expression) ? expression.name : expression;
    let symbol = this.checker.getSymbolAtLocation(at);
    if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = this.checker.getAliasedSymbol(symbol);
    for (const declaration of symbol?.declarations ?? []) {
      if (declaration.getSourceFile().fileName.includes("/node_modules/")) return undefined;
      const value = valueOf(declaration);
      if (isFn(value)) return value;
    }
    return undefined;
  }

  private isZodParse(call: ts.CallExpression): boolean {
    const callee = call.expression;
    if (!ts.isPropertyAccessExpression(callee) || !PARSE_METHODS.has(callee.name.text)) return false;
    return !!this.checker.getTypeAtLocation(callee.expression).getProperty("_zod");
  }

  private callParses(call: ts.CallExpression, derived: Set<ts.Symbol>): boolean {
    const tainted = call.arguments.map((a) => this.reads(a, derived));
    if (!tainted.includes(true)) return false;
    if (this.isZodParse(call)) return true;
    const target = this.resolve(call.expression);
    if (!target) return false;
    return tainted.some((isTainted, i) => isTainted && !!target.parameters[i] && this.parses(target, i, [target.parameters[i].name]));
  }

  /** Whether what `names` binds (parameter `index` of `fn`) reaches a zod parse. */
  parses(fn: Fn, index: number, names: ts.BindingName[]): boolean {
    const key = `${fn.getSourceFile().fileName}:${fn.pos}:${index}`;
    const known = this.memo.get(key);
    if (known !== undefined) return known;
    this.memo.set(key, false); // a cycle parses nothing by itself
    const derived = this.derive(fn, names);
    let found = false;
    walk(fn.body, (n) => {
      if (!found && ts.isCallExpression(n)) found = this.callParses(n, derived);
    });
    this.memo.set(key, found);
    return found;
  }

  isRead(fn: Fn, names: ts.BindingName[]): boolean {
    const derived = new Set<ts.Symbol>();
    for (const name of names) this.bind(name, derived);
    return this.reads(fn.body, derived);
  }

  exportsOf(file: ts.SourceFile): [string, Fn | undefined][] {
    const symbol = this.checker.getSymbolAtLocation(file);
    if (!symbol) return [];
    return this.checker.getExportsOfModule(symbol).flatMap((exported): [string, Fn | undefined][] => {
      const target = exported.flags & ts.SymbolFlags.Alias ? this.checker.getAliasedSymbol(exported) : exported;
      if (!(target.flags & ts.SymbolFlags.Value)) return []; // a type
      return [[exported.name, (target.declarations ?? []).map(valueOf).find(isFn)]];
    });
  }
}

type EntryKind = "action" | "route" | "page" | null;

const isZod = (specifier: string) => specifier === "zod" || specifier.startsWith("zod/");

/** A file whose exports Next serves as HTTP handlers, in each extension it takes. */
export const isRouteFile = (path: string): boolean => /^src\/app\/(.*\/)?route\.[tj]sx?$/.test(path);

function entryKind(path: string, file: ts.SourceFile): EntryKind {
  if (hasUseServer(file.statements)) return "action";
  if (isRouteFile(path) || path === "src/proxy.ts") return "route";
  return /^src\/app\/(.*\/)?(page|layout|template|default)\.tsx$/.test(path) ? "page" : null;
}

/** The names of a parameter that carry request data: all of them, except a page's props other than params and searchParams. */
function requestNames(kind: EntryKind, parameter: ts.ParameterDeclaration): ts.BindingName[] {
  if (kind !== "page" || !ts.isObjectBindingPattern(parameter.name)) return [parameter.name];
  return parameter.name.elements
    .filter((e) => ["params", "searchParams"].includes((e.propertyName ?? e.name).getText()))
    .map((e) => e.name);
}

function entryProblems(analysis: Analysis, path: string, file: ts.SourceFile): Problem[] {
  const kind = entryKind(path, file);
  if (!kind) return [];
  return analysis.exportsOf(file).flatMap(([name, fn]): Problem[] => {
    if (kind === "route" && !ROUTE_HANDLERS.has(name) && name !== "proxy") return [];
    if (!fn) {
      if (kind === "page" && !PAGE_ENTRIES.has(name)) return []; // metadata and route segment config
      return [{ key: `${path}:${name}`, message: `${path}: can't follow the export "${name}"; declare it as a function` }];
    }
    return fn.parameters.flatMap((parameter, i) => {
      const names = requestNames(kind, parameter);
      if (names.length === 0 || !analysis.isRead(fn, names) || analysis.parses(fn, i, names)) return [];
      const label = ts.isIdentifier(parameter.name) ? parameter.name.text : names.map((n) => n.getText()).join(",");
      return [{ key: `${path}:${name}(${label})`, message: `${path}: ${name}() never parses "${label}" with a zod schema` }];
    });
  });
}

/** `z.iso.date` from `z.iso.date(...)` when `z` is zod's import; null for any other call. */
function zodFactory(checker: ts.TypeChecker, call: ts.CallExpression): string | null {
  const parts: string[] = [];
  let at: ts.Expression = call.expression;
  while (ts.isPropertyAccessExpression(at)) {
    parts.unshift(at.name.text);
    at = at.expression;
  }
  if (!ts.isIdentifier(at) || parts.length === 0) return null;
  const declaration = checker.getSymbolAtLocation(at)?.declarations?.[0];
  if (!declaration || !(ts.isImportSpecifier(declaration) || ts.isNamespaceImport(declaration) || ts.isImportClause(declaration))) return null;
  const from = ts.findAncestor(declaration, ts.isImportDeclaration)?.moduleSpecifier;
  return from && ts.isStringLiteral(from) && isZod(from.text) ? parts.join(".") : null;
}

/** The methods chained onto a schema call: `z.string().trim().max(3)` gives trim and max. */
function chainOf(call: ts.CallExpression): string[] {
  const methods: string[] = [];
  let at: ts.Node = call;
  while (ts.isPropertyAccessExpression(at.parent) && ts.isCallExpression(at.parent.parent) && at.parent.parent.expression === at.parent) {
    methods.push(at.parent.name.text);
    at = at.parent.parent;
  }
  return methods;
}

const boundsBoth = (chain: string[]) => chain.includes("min") && chain.includes("max");

/** Whether an expression is a date schema with both bounds: a bounded z.date() chain, boundedDate(), or a name for either. */
function isBoundedDate(checker: ts.TypeChecker, expression: ts.Node): boolean {
  if (ts.isIdentifier(expression)) {
    let symbol = checker.getSymbolAtLocation(expression);
    if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
    const declaration = symbol?.declarations?.[0];
    return !!declaration && ts.isVariableDeclaration(declaration) && !!declaration.initializer && isBoundedDate(checker, declaration.initializer);
  }
  let found = false;
  walk(expression, (n) => {
    if (!ts.isCallExpression(n)) return;
    if (ts.isIdentifier(n.expression) && n.expression.text === "boundedDate") found = true;
    if (zodFactory(checker, n) === "date" && boundsBoth(chainOf(n))) found = true;
  });
  return found;
}

/** A date whose chain has no bounds is still bounded when its declaration pipes it into a bounded date. */
function pipedIntoBounds(checker: ts.TypeChecker, call: ts.CallExpression): boolean {
  let found = false;
  walk(ts.findAncestor(call, (n) => ts.isPropertyAssignment(n) || ts.isVariableStatement(n)) ?? call, (n) => {
    if (!ts.isCallExpression(n) || !ts.isPropertyAccessExpression(n.expression) || n.expression.name.text !== "pipe") return;
    if (n.arguments[0] && isBoundedDate(checker, n.arguments[0])) found = true;
  });
  return found;
}

/** "rangeInput.from" for the schema at `call`: stable across line moves, so the exemption list can name it. */
function schemaName(call: ts.Node): string {
  const names: string[] = [];
  for (let at: ts.Node | undefined = call; at; at = at.parent) {
    if (ts.isPropertyAssignment(at)) names.unshift(at.name.getText());
    if (ts.isVariableDeclaration(at)) return [at.name.getText(), ...names].join(".");
  }
  return names.join(".") || "(inline)";
}

function unbounded(checker: ts.TypeChecker, call: ts.CallExpression): string | null {
  const factory = zodFactory(checker, call);
  if (!factory) return null;
  if (UNCHECKED.has(factory)) return `z.${factory}() accepts any value`;
  const chain = chainOf(call);
  if (STRINGS.has(factory) && !chain.includes("max") && !chain.includes("length")) return `z.${factory}() has no .max`;
  if (!DATES.has(factory) || boundsBoth(chain) || (factory.startsWith("iso.") && chain.includes("refine"))) return null;
  return pipedIntoBounds(checker, call) ? null : `z.${factory}() has no min and max date`;
}

function schemaProblems(checker: ts.TypeChecker, path: string, file: ts.SourceFile): Problem[] {
  const problems: Problem[] = [];
  walk(file, (n) => {
    const why = ts.isCallExpression(n) ? unbounded(checker, n) : null;
    if (!why) return;
    const line = file.getLineAndCharacterOfPosition(n.getStart()).line + 1;
    problems.push({ key: `${path}:${schemaName(n)}`, message: `${path}:${line}: ${schemaName(n)}: ${why}` });
  });
  return problems;
}

/** The names an import takes from its module at runtime; type-only ones are left out. */
function valueImports(clause: ts.ImportClause): string[] {
  if (clause.isTypeOnly) return [];
  const bindings = clause.namedBindings;
  const whole = clause.name ? [clause.name.text] : [];
  if (!bindings) return whole;
  if (ts.isNamespaceImport(bindings)) return [...whole, `* as ${bindings.name.text}`];
  return [...whole, ...bindings.elements.filter((e) => !e.isTypeOnly).map((e) => (e.propertyName ?? e.name).text)];
}

/** `string()` from `import { string } from "zod"` is a schema rule 2 can't see, so only `z` comes from zod. */
function zodImports(path: string, file: ts.SourceFile): Problem[] {
  return file.statements.filter(ts.isImportDeclaration).flatMap((statement): Problem[] => {
    const from = statement.moduleSpecifier;
    if (!ts.isStringLiteral(from) || !isZod(from.text) || !statement.importClause) return [];
    return valueImports(statement.importClause)
      .filter((name) => name !== "z")
      .map((name) => ({ key: `${path}:zod(${name})`, message: `${path}: import { z } from "${from.text}", not "${name}"` }));
  });
}

/** A server action declared inside a component is an entry point the walk can't see: keep them in "use server" modules. */
function inlineActions(path: string, file: ts.SourceFile): Problem[] {
  const problems: Problem[] = [];
  walk(file, (n) => {
    if (isFn(n) && ts.isBlock(n.body) && hasUseServer(n.body.statements)) {
      problems.push({ key: `${path}:inline`, message: `${path}: move the inline server action into a "use server" module` });
    }
  });
  return problems;
}

/** The problems, and the name of every server action that takes an argument (the garbage suite must call each). */
export function analyzeInputs(root: string, virtual: Record<string, string> = {}): { problems: Problem[]; actions: string[] } {
  const { program, files } = createProgram(root, virtual);
  const analysis = new Analysis(program);
  const checker = program.getTypeChecker();
  const actions: string[] = [];
  const problems = files.flatMap((name) => {
    const file = program.getSourceFile(name)!;
    const path = relative(root, name);
    if (entryKind(path, file) === "action") {
      actions.push(...analysis.exportsOf(file).flatMap(([action, fn]) => (fn?.parameters.length ? [action] : [])));
    }
    return [...entryProblems(analysis, path, file), ...inlineActions(path, file), ...zodImports(path, file), ...schemaProblems(checker, path, file)];
  });
  return { problems, actions };
}
