/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

const assert = require('node:assert/strict');
const { parse, parseExpression } = require('@babel/parser');
const { traverse, types } = require('@babel/core');
const { parseModuleImports } = require('../../../../tools/pms/module-imports');

const BIN = 'bin/pandamstyle-agent.js';
const STAGE = 'src/stage.js';
const LAUNCHER = 'src/cli.js';
const INVOCATION = 'src/invocation.js';
const STAGE_PATH = parseExpression(
  "fileURLToPath(new URL('./stage.js', import.meta.url))",
  {
    sourceType: 'module',
  },
);
const FORBIDDEN_BUILTINS = new Set([
  'console',
  'fs',
  'net',
  'process',
  'readline',
  'worker_threads',
]);

function memberName(node) {
  if (
    node?.type !== 'MemberExpression' &&
    node?.type !== 'OptionalMemberExpression'
  )
    return null;
  return node.computed ? node.property.value : node.property.name;
}

function inspectBinding(binding, inspect, file) {
  assert(binding.constant, file + ': reassigned module loader binding');
  for (const reference of binding.referencePaths)
    inspectUses(reference, inspect, file);
}

function inspectUses(path, inspect, file) {
  const parent = path.parentPath;
  if (
    parent.isVariableDeclarator() &&
    parent.node.init === path.node &&
    types.isIdentifier(parent.node.id)
  ) {
    inspectBinding(parent.scope.getBinding(parent.node.id.name), inspect, file);
  } else inspect(path);
}

function inspectCalls(path, inspect, file) {
  inspectUses(
    path,
    (use) => {
      const call = use.parentPath;
      assert(
        (call.isCallExpression() || call.isOptionalCallExpression()) &&
          call.node.callee === use.node,
        file + ': indirect module loader call',
      );
      inspect(call);
    },
    file,
  );
}

function literalSpecifier(node) {
  if (types.isStringLiteral(node)) return node.value;
  if (types.isTemplateLiteral(node) && node.expressions.length === 0)
    return node.quasis[0].value.cooked;
  return null;
}

function objectField(object, name) {
  if (!object.isObjectExpression()) return null;
  const properties = object.get('properties');
  if (properties.some((p) => !p.isObjectProperty() || p.node.computed))
    return null;
  const fields = properties.filter(
    (property) => (property.node.key.name ?? property.node.key.value) === name,
  );
  return fields.length === 1 ? fields[0].get('value') : null;
}

function isFirstElement(node) {
  return (
    types.isMemberExpression(node) &&
    node.computed &&
    types.isNumericLiteral(node.property, { value: 0 })
  );
}

function localDeclaration(value, label) {
  assert(value?.isIdentifier(), label);
  const binding = value.scope.getBinding(value.node.name);
  assert(binding?.constant && binding.path.isVariableDeclarator(), label);
  return binding;
}

function assertCommandUses(binding, forwarded, label) {
  const name = binding.identifier.name;
  const ownerLookups = [
    `ownerModes(${name})`,
    `OPERATION_BINDINGS[${name}]`,
    `PLANNED_OPERATIONS.includes(${name})`,
    `${name} === 'session.open'`,
  ].map((expression) => parseExpression(expression));
  for (const reference of binding.referencePaths)
    assert(
      reference.node === forwarded.node ||
        ownerLookups.some((lookup) =>
          types.isNodesEquivalent(reference.parentPath.node, lookup),
        ),
      label,
    );
}

// Output probes cover the SDK boundary, but a finite set of absent names
// cannot establish how the parser constructs the frame for every name.
function assertPositionalFrame(ast) {
  const label = INVOCATION + ': frame.operation must come from positionals[0]';
  let proved = false;
  traverse(ast, {
    FunctionDeclaration(fn) {
      if (
        fn.node.id?.name !== 'parseInvocation' ||
        !fn.parentPath.isExportNamedDeclaration()
      )
        return;
      const returns = fn
        .get('body.body')
        .filter((statement) => statement.isReturnStatement());
      assert.equal(returns.length, 1, label);
      const frame = objectField(returns[0].get('argument'), 'frame');
      const binding = localDeclaration(frame, label);
      let operation = objectField(binding.path.get('init'), 'operation');
      let name = localDeclaration(operation, label);
      assertCommandUses(name, operation, label);
      while (
        name.path.get('id').isIdentifier() &&
        name.path.get('init').isIdentifier()
      ) {
        operation = name.path.get('init');
        const origin = localDeclaration(operation, label);
        assert(origin.path.node.start < name.path.node.start, label);
        assertCommandUses(origin, operation, label);
        name = origin;
      }
      const { id, init } = name.path.node;
      const positionals =
        types.isArrayPattern(id) && id.elements[0]?.name === operation.node.name
          ? name.path.get('init')
          : isFirstElement(init)
            ? name.path.get('init.object')
            : null;
      const positionalBinding = localDeclaration(positionals, label);
      const { id: pattern, init: parsed } = positionalBinding.path.node;
      assert(
        types.isObjectPattern(pattern) &&
          pattern.properties.some(
            (property) =>
              types.isObjectProperty(property) &&
              !property.computed &&
              types.isIdentifier(property.key, { name: 'positionals' }) &&
              types.isIdentifier(property.value, {
                name: positionals.node.name,
              }),
          ) &&
          types.isIdentifier(parsed),
        label,
      );
      const parserResult = positionalBinding.path.scope.getBinding(parsed.name);
      assert.equal(parserResult?.referencePaths.length, 1, label);
      const writes = parserResult.constantViolations;
      assert(writes.length <= 1, label);
      const parseCall =
        writes.length === 0
          ? parserResult.path.get('init')
          : writes[0].get('right');
      assert(parseCall.isCallExpression(), label);
      const parserImport = parseCall.scope.getBinding(
        parseCall.node.callee.name,
      )?.path;
      const forwarded = objectField(parseCall.get('arguments.0'), 'args');
      const argv = fn.get('params.0');
      assert(
        parseCall.get('callee').isIdentifier() &&
          parserImport?.isImportSpecifier() &&
          parserImport.node.imported.name === 'parseArgs' &&
          parserImport.parentPath.node.source.value === 'node:util' &&
          argv.isIdentifier() &&
          forwarded?.isIdentifier({ name: argv.node.name }) &&
          fn.scope.getBinding(argv.node.name)?.constant &&
          fn.scope.getBinding(argv.node.name).referencePaths.length === 1,
        label,
      );
      for (const reference of positionalBinding.referencePaths) {
        if (reference.node === positionals.node) continue;
        const access = reference.parentPath;
        const value = isFirstElement(access.node) ? access : reference;
        const length = value.parentPath.node;
        assert(
          length.object === value.node &&
            memberName(length) === 'length' &&
            value.parentPath.parentPath.isBinaryExpression(),
          label,
        );
      }

      for (const reference of binding.referencePaths) {
        if (reference.node === frame.node) continue;
        const access = reference.parentPath;
        const write = access.parentPath;
        const loop = write.findParent((parent) => parent.isForOfStatement());
        assert(
          access.isMemberExpression() &&
            access.node.object === reference.node &&
            access.node.computed &&
            types.isIdentifier(access.node.property) &&
            write.isAssignmentExpression({ operator: '=' }) &&
            write.node.left === access.node &&
            loop != null &&
            types.isNodesEquivalent(
              loop.node.left,
              types.variableDeclaration('const', [
                types.variableDeclarator(access.node.property),
              ]),
            ) &&
            types.isNodesEquivalent(
              loop.node.right,
              parseExpression("['requestId', 'view', 'maxResponseBytes']"),
            ),
          label,
        );
      }
      proved = true;
    },
  });
  assert(proved, label);
}

function assertAgentTransport(sources) {
  const childProcessImports = [];
  const launches = [];
  const mutedStreams = [];
  for (const [file, source] of Object.entries(sources)) {
    const ast = parse(source, { sourceType: 'module', sourceFilename: file });
    if (file === INVOCATION) assertPositionalFrame(ast);
    const checkImport = (specifier, kind) => {
      assert.notEqual(specifier, null, file + ': computed module import');
      const builtin = specifier.replace(/^node:/, '').split('/')[0];
      assert(
        !FORBIDDEN_BUILTINS.has(builtin),
        file + ': forbidden import ' + specifier,
      );
      if (builtin === 'module')
        assert.equal(kind, 'import', file + ': indirect module loader import');
      if (builtin === 'child_process') {
        assert.equal(file, LAUNCHER, file + ': second process launcher');
        childProcessImports.push(specifier);
      }
    };
    for (const { specifier, kind } of parseModuleImports(source, file))
      checkImport(specifier, kind);

    const inspectFactory = (factory) =>
      inspectCalls(
        factory,
        (loader) =>
          inspectCalls(
            loader,
            ({ node }) =>
              checkImport(literalSpecifier(node.arguments[0]), 'require'),
            file,
          ),
        file,
      );
    const inspectModule = (use) => {
      const member = use.parentPath;
      const name = memberName(member.node);
      assert(
        member.node.object === use.node && typeof name === 'string',
        file + ': indirect module namespace access',
      );
      if (name === 'createRequire') inspectFactory(member);
      if (name === 'Module' || name === 'default')
        inspectUses(member, inspectModule, file);
    };
    traverse(ast, {
      ImportDeclaration({ node, scope }) {
        if (['node:module', 'module'].includes(node.source.value)) {
          for (const specifier of node.specifiers) {
            const binding = scope.getBinding(specifier.local.name);
            const imported = specifier.imported;
            const name = imported?.name ?? imported?.value;
            if (name === 'createRequire')
              inspectBinding(binding, inspectFactory, file);
            if (name == null || name === 'default' || name === 'Module')
              inspectBinding(binding, inspectModule, file);
          }
          return;
        }
        if (
          !['node:child_process', 'child_process'].includes(node.source.value)
        )
          return;
        assert.equal(node.specifiers.length, 1, file + ': expected spawn only');
        const [binding] = node.specifiers;
        assert.equal(
          binding.imported?.name,
          'spawn',
          file + ': expected spawn only',
        );
        for (const reference of scope.getBinding(binding.local.name)
          .referencePaths) {
          const call = reference.parent;
          assert(
            call.type === 'CallExpression' && call.callee === reference.node,
            file + ': indirect spawn',
          );
          const [command, args, options] = call.arguments;
          assert(
            command?.object?.name === 'process' &&
              memberName(command) === 'execPath',
            file + ': spawn must use process.execPath',
          );
          const [stage, forwarded] = args?.elements ?? [];
          assert.equal(args?.elements?.length, 2, file + ': stage argv');
          assert(
            types.isNodesEquivalent(stage, STAGE_PATH),
            file + ': stage path',
          );
          assert(
            forwarded?.type === 'SpreadElement' &&
              forwarded.argument.name === 'args',
            file + ': stage argv',
          );
          assert.equal(call.arguments.length, 3, file + ': spawn arguments');
          assert.equal(
            options?.properties?.length,
            1,
            file + ': only stdio is allowed',
          );
          const { key, computed, value: stdio } = options.properties[0];
          assert(
            !computed && (key?.name ?? key?.value) === 'stdio',
            file + ': expected stdio',
          );
          assert.deepEqual(
            stdio?.elements?.map((element) => element?.value),
            ['inherit', 'ignore', 'ignore', 'ipc'],
            file + ': stage stdio',
          );
          launches.push(call);
        }
      },
      ReferencedIdentifier({ node, parentPath }) {
        const member = memberName(parentPath.node);
        assert(node.name !== 'console', file + ': console write');
        if (node.name === 'global' || node.name === 'globalThis')
          assert(
            !['console', 'process'].includes(member),
            file + ': indirect ' + member,
          );
        if (node.name !== 'process') return;
        assert(
          parentPath.node.object === node &&
            member != null &&
            member !== 'getBuiltinModule',
          file + ': indirect process access',
        );
        assert(member !== 'stdin', file + ': unbounded stdin access');
        if (file === BIN || !['stdout', 'stderr'].includes(member)) return;
        const writer = parentPath.parentPath;
        const assignment = writer.parentPath.node;
        assert(
          file === STAGE &&
            memberName(writer.node) === 'write' &&
            assignment.type === 'AssignmentExpression' &&
            assignment.left === writer.node &&
            assignment.operator === '=' &&
            assignment.right.name === 'discardWrite',
          file + ': second stream writer',
        );
        mutedStreams.push(member);
      },
    });
  }
  assert.equal(childProcessImports.length, 1, 'one child_process import');
  assert.equal(launches.length, 1, 'one stage spawn');
  assert.deepEqual(
    mutedStreams.sort(),
    ['stderr', 'stdout'],
    'mute both stage streams',
  );
}

module.exports = { assertAgentTransport };
