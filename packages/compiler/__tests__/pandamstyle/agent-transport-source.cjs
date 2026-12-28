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
const MCP_BIN = 'bin/pandamstyle-agent-mcp.js';
const MCP_LAUNCH = 'src/mcp/launch.js';
const MCP_SDK = 'lib/mcp-sdk.js';
const MCP_ARGV = 'MCP launch options must come from the original argv';
const MCP_CALL = 'an MCP operation name must follow the option terminator';
const STAGE = 'src/stage.js';
const LAUNCHER = 'src/cli.js';
const INVOCATION = 'src/invocation.js';
const RUNNER = 'src/run.js';
const ARGV = 'CLI operation must come from the original argv';
const DISPATCH = 'CLI dispatch must preserve the parsed operation';
const STAGE_PATH = parseExpression(
  "fileURLToPath(new URL('./stage.js', import.meta.url))",
  {
    sourceType: 'module',
  },
);
const MCP_CALL_ARGS = parseExpression("[...args, '--', operation]");
// Stage 2 never inherits an output, and it inherits stdin only from the CLI.
const STAGE_STDIO = parseExpression(
  "[io.stdin === false ? 'ignore' : 'inherit', 'ignore', 'ignore', 'ipc']",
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
  assert(binding.constant, file + ': reassigned binding');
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

function firstElement(node) {
  if (
    types.isMemberExpression(node) &&
    node.computed &&
    (types.isNumericLiteral(node.property, { value: 0 }) ||
      types.isStringLiteral(node.property, { value: '0' }))
  )
    return node.object;
  if (
    types.isCallExpression(node) &&
    memberName(node.callee) === 'at' &&
    node.arguments.length === 1 &&
    types.isNumericLiteral(node.arguments[0], { value: 0 })
  )
    return node.callee.object;
  return null;
}

function callUsing(use) {
  const call = use.parentPath;
  return call.isCallExpression() && call.node.arguments[0] === use.node
    ? call
    : null;
}

// A one-argument Array.from is a copy only while the transport leaves the
// built-in intact. Follow aliases of the constructor, including globalThis.Array.
function assertArrayUse(value) {
  inspectUses(
    value,
    (use) => {
      const member = use.parentPath;
      if (member.node.callee === use.node) return;
      if (member.isBinaryExpression({ operator: 'instanceof' })) return;
      assert(member.node.object === use.node && memberName(member.node), ARGV);
      if (memberName(member.node) !== 'from') return;
      const parent = member.parentPath;
      assert(
        member.isReferenced() &&
          !parent.isUpdateExpression() &&
          !parent.isUnaryExpression({ operator: 'delete' }),
        ARGV,
      );
    },
    ARGV,
  );
}

function inspectArgvUses(value, inspect, label) {
  inspectUses(
    value,
    (use) => {
      const parent = use.parentPath;
      const expression = parent.parentPath;
      if (
        parent.isSpreadElement() &&
        expression.isArrayExpression() &&
        expression.node.elements.length === 1
      ) {
        inspectArgvUses(expression, inspect, label);
      } else if (
        parent.isCallExpression() &&
        parent.node.arguments.length === 1 &&
        parent.node.arguments[0] === use.node &&
        memberName(parent.node.callee) === 'from' &&
        types.isIdentifier(parent.node.callee.object, { name: 'Array' }) &&
        !parent.scope.getBinding('Array')
      ) {
        inspectArgvUses(parent, inspect, label);
      } else if (
        parent.node.object === use.node &&
        memberName(parent.node) === 'slice' &&
        expression.isCallExpression() &&
        expression.node.callee === parent.node &&
        (expression.node.arguments.length === 0 ||
          (expression.node.arguments.length === 1 &&
            types.isNumericLiteral(expression.node.arguments[0], { value: 0 })))
      ) {
        inspectArgvUses(expression, inspect, label);
      } else inspect(use);
    },
    label,
  );
}

function assertArgvSource(argv) {
  const slice = argv.parentPath;
  const tail = slice.parentPath;
  assert(
    slice.node.object === argv.node &&
      memberName(slice.node) === 'slice' &&
      tail.isCallExpression() &&
      tail.node.callee === slice.node &&
      tail.node.arguments.length === 1 &&
      types.isNumericLiteral(tail.node.arguments[0], { value: 2 }),
    ARGV,
  );
  const targets = [];
  inspectArgvUses(
    tail,
    (use) => {
      const call = callUsing(use);
      const execute = call?.scope.getBinding(call.node.callee.name);
      const [load] = execute?.constantViolations ?? [];
      assert(
        execute?.constantViolations.length === 1 &&
          load?.isAssignmentExpression({ operator: '=' }) &&
          types.isObjectPattern(load.node.left) &&
          load.node.left.properties.some(
            (field) =>
              types.isObjectProperty(field) &&
              !field.computed &&
              field.key.name === 'execute' &&
              field.value.name === execute.identifier.name,
          ) &&
          types.isAwaitExpression(load.node.right) &&
          types.isCallExpression(load.node.right.argument) &&
          types.isImport(load.node.right.argument.callee) &&
          load.node.right.argument.arguments[0]?.value === '../src/cli.js',
        ARGV,
      );
      targets.push(call);
    },
    ARGV,
  );
  assert.equal(targets.length, 1, ARGV);
}

function importedFunction(call, name, source) {
  const binding = call.scope.getBinding(call.node.callee.name)?.path;
  return (
    binding?.isImportSpecifier() &&
    binding.node.imported.name === name &&
    binding.parentPath.node.source.value === source
  );
}

function stageCall(call) {
  const stage = call.scope.getBinding(call.node.callee.name)?.path;
  return stage?.isFunctionDeclaration() && stage.node.id.name === 'runStage';
}

// Check where a nested function is called, not where its body is written.
// A hoisted function can run while the parser arguments are being evaluated.
function assertInitialized(binding, use, seen = new Set()) {
  const fn = use.getFunctionParent();
  if (fn !== binding.path.getFunctionParent()) {
    assert(fn && !seen.has(fn.node), DISPATCH);
    seen.add(fn.node);
    const check = (call) => assertInitialized(binding, call, seen);
    if (fn.isFunctionDeclaration()) {
      const local = fn.parentPath.scope.getBinding(fn.node.id.name);
      assert(local?.constant && local.path === fn, DISPATCH);
      for (const reference of local.referencePaths)
        inspectCalls(reference, check, DISPATCH);
    } else inspectCalls(fn, check, DISPATCH);
    seen.delete(fn.node);
    return;
  }
  const declaration = binding.path.parentPath;
  const statement = use.find(
    (path) => path.parentPath === declaration.parentPath,
  );
  if (statement === declaration) {
    const item = use.find((path) => path.parentPath === declaration);
    assert(item && item.key > binding.path.key, DISPATCH);
  } else {
    assert(
      declaration.inList && statement && statement.key > declaration.key,
      DISPATCH,
    );
  }
}

// Lexical bindings cannot yield a value before initialization. A hoisted
// var can yield undefined, including through a local alias of the result.
function assertStageInput(value) {
  while (value.isIdentifier()) {
    const binding = localDeclaration(value, DISPATCH);
    if (binding.kind === 'var') assertInitialized(binding, value);
    value = binding.path.get('init');
  }
}

function assertInvocationHandoff(parseCall) {
  let runs = 0;
  const stages = new Set();
  inspectUses(
    parseCall,
    (use) => {
      const parent = use.parentPath;
      if (
        parent.node.object === use.node &&
        ['failure', 'standalone'].includes(memberName(parent.node))
      )
        return;
      const call = callUsing(use);
      if (call && importedFunction(call, 'runInvocation', './run.js')) {
        runs += 1;
        return;
      }
      assert(
        parent.isCallExpression() &&
          parent.node.arguments[1] === use.node &&
          stageCall(parent),
        DISPATCH,
      );
      assertStageInput(use);
      stages.add(parent.node);
    },
    DISPATCH,
  );
  assert.equal(runs, 1, DISPATCH);
  return stages;
}

function assertLauncherArgs(fn) {
  const argv = fn.get('params.0');
  assert(argv.isIdentifier(), ARGV);
  const calls = [];
  const stages = [];
  const binding = fn.scope.getBinding(argv.node.name);
  assert(binding.constant, ARGV);
  for (const reference of binding.referencePaths)
    inspectArgvUses(
      reference,
      (use) => {
        const call = callUsing(use);
        assert(call, ARGV);
        if (importedFunction(call, 'parseInvocation', './invocation.js')) {
          calls.push(call);
          return;
        }
        // The stage receives the same argv for its process metadata. Its
        // request comes from the already parsed invocation over IPC.
        assert(stageCall(call), ARGV);
        stages.push(call);
      },
      ARGV,
    );
  assert.equal(calls.length, 1, ARGV);
  const [parseCall] = calls;
  // An argument of parseInvocation runs before the parser. A callback
  // declared above it can run later. Match each argv use to the very call
  // that receives the parser's result instead of comparing source offsets.
  const handoffs = assertInvocationHandoff(parseCall);
  for (const stage of stages) assert(handoffs.has(stage.node), ARGV);
}

function assertWorkspaceDispatch(call) {
  const receiver = call.get('callee.object');
  assert(receiver?.isIdentifier(), DISPATCH);
  const binding = receiver.scope.getBinding(receiver.node.name);
  assert(binding?.path.isVariableDeclarator(), DISPATCH);
  const writes = binding.constantViolations;
  assert(writes.length <= 1, DISPATCH);
  const create =
    writes.length === 0 ? binding.path.get('init') : writes[0].get('right');
  assert(
    create.isCallExpression() &&
      importedFunction(
        create,
        'createWorkspaceBinding',
        '@pandamstyle/compiler/agent/client',
      ),
    DISPATCH,
  );
  for (const reference of binding.referencePaths) {
    const parent = reference.parentPath;
    if (parent.isBinaryExpression() && types.isNullLiteral(parent.node.right))
      continue;
    const method = memberName(parent.node);
    assert(
      parent.node.object === reference.node &&
        ['dispatch', 'dispose', 'mintCapability'].includes(method) &&
        parent.parentPath.isCallExpression() &&
        parent.parentPath.node.callee === parent.node,
      DISPATCH,
    );
  }
}

function assertRunnerFrame(fn) {
  const invocation = fn.get('params.0');
  assert(invocation.isIdentifier(), DISPATCH);
  const binding = fn.scope.getBinding(invocation.node.name);
  assert(binding.constant, DISPATCH);
  const frames = [];
  for (const reference of binding.referencePaths) {
    const access = reference.parentPath;
    const field = memberName(access.node);
    assert(
      access.node.object === reference.node && typeof field === 'string',
      DISPATCH,
    );
    if (field === 'frame') frames.push(access);
  }
  assert.equal(frames.length, 1, DISPATCH);
  const spread = frames[0].parentPath;
  const object = spread.parentPath;
  assert(
    spread.isSpreadElement() &&
      object.isObjectExpression() &&
      object.node.properties[0] === spread.node &&
      object.node.properties
        .slice(1)
        .every(
          (property) =>
            types.isObjectProperty(property) &&
            !property.computed &&
            (property.key.name ?? property.key.value) === 'input',
        ),
    DISPATCH,
  );
  let dispatches = 0;
  inspectUses(
    object,
    (use) => {
      const parent = use.parentPath;
      if (
        parent.node.object === use.node &&
        memberName(parent.node) === 'input'
      )
        return;
      const call = callUsing(use);
      assert(call && memberName(call.node.callee) === 'dispatch', DISPATCH);
      assertWorkspaceDispatch(call);
      dispatches += 1;
    },
    DISPATCH,
  );
  assert.equal(dispatches, 1, DISPATCH);
}

function localDeclaration(value, label) {
  assert(value?.isIdentifier(), label);
  const binding = value.scope.getBinding(value.node.name);
  assert(binding?.constant && binding.path.isVariableDeclarator(), label);
  return binding;
}

function assertCommandUses(binding, forwarded, label) {
  const name = binding.identifier.name;
  const reads = [
    `${name}.length`,
    `ownerModes(${name})`,
    `OPERATION_BINDINGS[${name}]`,
    `PLANNED_OPERATIONS.includes(${name})`,
    `REVISION_OPERATIONS.includes(${name})`,
    `${name} === 'session.open'`,
  ].map((expression) => parseExpression(expression));
  for (const reference of binding.referencePaths)
    assert(
      reference.node === forwarded.node ||
        reads.some((read) =>
          types.isNodesEquivalent(reference.parentPath.node, read),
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
      const returns = [];
      const optionFailure = fn.scope.getBinding('optionFailure');
      fn.traverse({
        Function(nested) {
          nested.skip();
        },
        ReturnStatement(statement) {
          const value = statement.get('argument');
          if (
            value.isCallExpression() &&
            optionFailure &&
            value.scope.getBinding(value.node.callee.name) === optionFailure
          )
            return;
          returns.push(statement);
        },
      });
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
      const element = types.isArrayPattern(id) ? id.elements[0] : null;
      const selected = types.isAssignmentPattern(element)
        ? element.left
        : element;
      const positionals =
        selected?.name === operation.node.name
          ? name.path.get('init')
          : firstElement(init) != null
            ? name.path.get(
                types.isCallExpression(init)
                  ? 'init.callee.object'
                  : 'init.object',
              )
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
      const forwarded = objectField(parseCall.get('arguments.0'), 'args');
      const argv = fn.get('params.0');
      assert(
        importedFunction(parseCall, 'parseArgs', 'node:util') &&
          argv.isIdentifier(),
        label,
      );
      const forwardedUses = [];
      const argvBinding = fn.scope.getBinding(argv.node.name);
      assert(argvBinding.constant, label);
      for (const reference of argvBinding.referencePaths)
        inspectArgvUses(
          reference,
          (use) => {
            assert.equal(use.node, forwarded?.node, label);
            forwardedUses.push(use);
          },
          label,
        );
      assert.equal(forwardedUses.length, 1, label);
      for (const reference of positionalBinding.referencePaths) {
        if (reference.node === positionals.node) continue;
        const access = reference.parentPath;
        const element =
          memberName(access.node) === 'at' ? access.parentPath : access;
        const value =
          firstElement(element.node) === reference.node ? element : reference;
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

// The bundled MCP SDK is third-party text. It may load no module but the
// process object, so it holds no socket, file or process launcher.
const checkedBundles = new Set();
function assertMcpBundle(source) {
  if (checkedBundles.has(source)) return;
  assert.deepEqual(
    parseModuleImports(source, MCP_SDK).map(({ specifier }) => specifier),
    ['node:process'],
    MCP_SDK + ': unexpected import',
  );
  checkedBundles.add(source);
}

/** The call `serve(process.argv.slice(2), { stdin: process.stdin, ... })`. */
function serveCall(path) {
  const call = path.findParent((parent) => parent.isCallExpression());
  return call?.node.callee.name === 'serve' ? call : null;
}

function assertAgentTransport(sources) {
  const mcp = { argv: 0, stdin: 0, calls: 0 };
  const childProcessImports = [];
  const launches = [];
  const mutedStreams = [];
  const argvSources = [];
  const launcherEntries = [];
  const runnerEntries = [];
  for (const [file, source] of Object.entries(sources)) {
    if (file === MCP_SDK) {
      assertMcpBundle(source);
      continue;
    }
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
      FunctionDeclaration(fn) {
        if (
          file === LAUNCHER &&
          fn.node.id?.name === 'execute' &&
          fn.parentPath.isExportNamedDeclaration()
        ) {
          assertLauncherArgs(fn);
          launcherEntries.push(fn.node);
        }
        if (
          file === RUNNER &&
          fn.node.id?.name === 'runInvocation' &&
          fn.parentPath.isExportNamedDeclaration()
        ) {
          assertRunnerFrame(fn);
          runnerEntries.push(fn.node);
        }
      },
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
          assert(
            types.isNodesEquivalent(stdio, STAGE_STDIO),
            file + ': stage stdio',
          );
          launches.push(call);
        }
      },
      ReferencedIdentifier(path) {
        const { node, parentPath, scope } = path;
        if (node.name === 'parseInvocation' && file !== LAUNCHER) {
          assert(
            file === MCP_LAUNCH &&
              parentPath.isCallExpression() &&
              types.isNodesEquivalent(
                parentPath.node.arguments[0],
                MCP_CALL_ARGS,
              ),
            MCP_CALL,
          );
          mcp.calls += 1;
        }
        const member = memberName(parentPath.node);
        if (node.name === 'Array' && !scope.getBinding('Array'))
          assertArrayUse(path);
        if (
          (node.name === 'global' || node.name === 'globalThis') &&
          member === 'Array' &&
          !scope.getBinding(node.name)
        )
          assertArrayUse(parentPath);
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
        if (member === 'argv' && file === MCP_BIN) {
          const slice = parentPath.parentPath.parentPath;
          assert(
            types.isNodesEquivalent(
              slice.node,
              parseExpression('process.argv.slice(2)'),
            ) && serveCall(slice)?.node.arguments[0] === slice.node,
            MCP_ARGV,
          );
          mcp.argv += 1;
        } else if (member === 'argv') {
          assert(file === BIN && !scope.getBinding('process'), ARGV);
          assertArgvSource(parentPath);
          argvSources.push(parentPath.node);
        }
        if (member === 'stdin' && file === MCP_BIN) {
          const options = serveCall(parentPath)?.get('arguments.1');
          assert(
            options != null &&
              objectField(options, 'stdin')?.node === parentPath.node,
            file + ': stdin outside the MCP transport',
          );
          mcp.stdin += 1;
        } else assert(member !== 'stdin', file + ': unbounded stdin access');
        if (
          [BIN, MCP_BIN].includes(file) ||
          !['stdout', 'stderr'].includes(member)
        )
          return;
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
  assert.equal(mcp.argv, 1, MCP_ARGV);
  assert.equal(mcp.stdin, 1, MCP_BIN + ': one MCP input');
  assert.equal(mcp.calls, 1, MCP_CALL);
  assert.equal(childProcessImports.length, 1, 'one child_process import');
  assert.equal(launches.length, 1, 'one stage spawn');
  assert.equal(argvSources.length, 1, ARGV);
  assert.equal(launcherEntries.length, 1, ARGV);
  assert.equal(runnerEntries.length, 1, DISPATCH);
  assert.deepEqual(
    mutedStreams.sort(),
    ['stderr', 'stdout'],
    'mute both stage streams',
  );
}

module.exports = { assertAgentTransport };
