// The names a JavaScript module uses without declaring them: its references to globals.
// A name counts as declared where an import, a parameter, a variable, a function, a class or a catch clause binds it,
// with the usual scoping, so an injected `fetch` parameter is not confused with the global `fetch`.
import { parse } from 'acorn';

type Node = { type: string; [key: string]: any };
type Scope = { names: Set<string>; parent: Scope | null; hoist: boolean };

/** Every module a source imports or re-exports from. A dynamic import of anything but a literal is reported as "(computed)". */
export function importedModules(source: string): string[] {
  const found: string[] = [];
  const walk = (node: any) => {
    if (!node || typeof node.type !== 'string') return;
    if ((node.type === 'ImportDeclaration' || node.type === 'ExportAllDeclaration' || node.type === 'ExportNamedDeclaration') && node.source) found.push(node.source.value);
    if (node.type === 'ImportExpression') found.push(node.source.type === 'Literal' ? String(node.source.value) : '(computed)');
    for (const [key, value] of Object.entries(node)) {
      if (key === 'type') continue;
      if (Array.isArray(value)) value.forEach(walk); else if (value && typeof value === 'object') walk(value);
    }
  };
  walk(parse(source, { ecmaVersion: 'latest', sourceType: 'module' }));
  return found;
}

export function freeNames(source: string): string[] {
  const program = parse(source, { ecmaVersion: 'latest', sourceType: 'module' }) as Node;
  const scopes = new Map<Node, Scope>();
  const uses: [string, Scope][] = [];
  const open = (node: Node, parent: Scope | null, hoist: boolean) => { const scope = { names: new Set<string>(), parent, hoist }; scopes.set(node, scope); return scope; };
  const hoistTarget = (scope: Scope) => { while (!scope.hoist && scope.parent) scope = scope.parent; return scope; };

  /** Binds every name a pattern introduces; default values and computed keys inside it are ordinary expressions. */
  function bind(pattern: Node | null, scope: Scope, at: Scope) {
    if (!pattern) return;
    if (pattern.type === 'Identifier') scope.names.add(pattern.name);
    else if (pattern.type === 'ObjectPattern') for (const p of pattern.properties) {
      if (p.type === 'RestElement') bind(p.argument, scope, at);
      else { if (p.computed) visit(p.key, at); bind(p.value, scope, at); }
    }
    else if (pattern.type === 'ArrayPattern') for (const e of pattern.elements) bind(e, scope, at);
    else if (pattern.type === 'RestElement') bind(pattern.argument, scope, at);
    else if (pattern.type === 'AssignmentPattern') { bind(pattern.left, scope, at); visit(pattern.right, at); }
    else visit(pattern, at);   // a member expression as an assignment target
  }

  function fn(node: Node, outer: Scope) {
    const scope = open(node, outer, true);
    if (node.type === 'FunctionExpression' && node.id) scope.names.add(node.id.name);
    if (node.type !== 'ArrowFunctionExpression') scope.names.add('arguments');
    for (const param of node.params) bind(param, scope, scope);
    if (node.body.type === 'BlockStatement') for (const s of node.body.body) visit(s, scope); else visit(node.body, scope);
  }

  function visit(node: Node | null, scope: Scope): void {
    if (!node) return;
    switch (node.type) {
      case 'Identifier': uses.push([node.name, scope]); return;
      case 'ImportDeclaration': for (const s of node.specifiers) scope.names.add(s.local.name); return;
      case 'ExportNamedDeclaration':
        if (node.declaration) visit(node.declaration, scope);
        else if (!node.source) for (const s of node.specifiers) visit(s.local, scope);
        return;
      case 'ExportAllDeclaration': return;
      case 'ExportDefaultDeclaration': visit(node.declaration, scope); return;
      case 'VariableDeclaration': {
        const target = node.kind === 'var' ? hoistTarget(scope) : scope;
        for (const d of node.declarations) { bind(d.id, target, scope); visit(d.init, scope); }
        return;
      }
      case 'FunctionDeclaration': if (node.id) scope.names.add(node.id.name); fn(node, scope); return;
      case 'FunctionExpression': case 'ArrowFunctionExpression': fn(node, scope); return;
      case 'ClassDeclaration': case 'ClassExpression': {
        if (node.type === 'ClassDeclaration' && node.id) scope.names.add(node.id.name);
        const inner = open(node, scope, false);
        if (node.id) inner.names.add(node.id.name);
        visit(node.superClass, scope);
        for (const member of node.body.body) {
          if (member.type === 'StaticBlock') { const block = open(member, inner, true); for (const s of member.body) visit(s, block); continue; }
          if (member.computed) visit(member.key, inner);
          visit(member.value, inner);
        }
        return;
      }
      case 'BlockStatement': case 'StaticBlock': { const inner = open(node, scope, false); for (const s of node.body) visit(s, inner); return; }
      case 'ForStatement': case 'ForInStatement': case 'ForOfStatement': {
        const inner = open(node, scope, false);
        for (const key of ['init', 'left', 'test', 'right', 'update', 'body']) visit(node[key], inner);
        return;
      }
      case 'SwitchStatement': {
        visit(node.discriminant, scope);
        const inner = open(node, scope, false);
        for (const c of node.cases) { visit(c.test, inner); for (const s of c.consequent) visit(s, inner); }
        return;
      }
      case 'CatchClause': { const inner = open(node, scope, false); bind(node.param, inner, inner); for (const s of node.body.body) visit(s, inner); return; }
      case 'MemberExpression': visit(node.object, scope); if (node.computed) visit(node.property, scope); return;
      case 'Property': case 'PropertyDefinition': case 'MethodDefinition': if (node.computed) visit(node.key, scope); visit(node.value, scope); return;
      case 'LabeledStatement': visit(node.body, scope); return;
      case 'BreakStatement': case 'ContinueStatement': case 'MetaProperty': case 'PrivateIdentifier': return;
      case 'AssignmentExpression': bind(node.left.type === 'Identifier' ? null : node.left, scope, scope); if (node.left.type === 'Identifier') visit(node.left, scope); visit(node.right, scope); return;
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === 'type' || key === 'start' || key === 'end') continue;
      if (Array.isArray(value)) { for (const item of value) if (item && typeof item.type === 'string') visit(item, scope); }
      else if (value && typeof value.type === 'string') visit(value, scope);
    }
  }

  const top = open(program, null, true);
  for (const statement of program.body) visit(statement, top);
  // Resolve after the walk, so a use before its declaration (hoisting, later `const`) still finds it.
  const free = new Set<string>();
  for (const [name, from] of uses) {
    let scope: Scope | null = from;
    while (scope && !scope.names.has(name)) scope = scope.parent;
    if (!scope) free.add(name);
  }
  return [...free].sort();
}
