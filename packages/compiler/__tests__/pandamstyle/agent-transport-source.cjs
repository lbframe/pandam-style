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

function assertAgentTransport(sources) {
  let childProcessImports = 0;
  const launches = [];
  const mutedStreams = [];
  for (const [file, source] of Object.entries(sources)) {
    const ast = parse(source, { sourceType: 'module', sourceFilename: file });
    for (const { specifier } of parseModuleImports(source, file)) {
      assert.notEqual(specifier, null, file + ': computed module import');
      const builtin = specifier.replace(/^node:/, '').split('/')[0];
      assert(
        !FORBIDDEN_BUILTINS.has(builtin),
        file + ': forbidden import ' + specifier,
      );
      if (builtin === 'child_process') {
        assert.equal(file, LAUNCHER, file + ': second process launcher');
        childProcessImports++;
      }
    }
    traverse(ast, {
      ImportDeclaration({ node, scope }) {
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
  assert.equal(childProcessImports, 1, 'one child_process import');
  assert.equal(launches.length, 1, 'one stage spawn');
  assert.deepEqual(
    mutedStreams.sort(),
    ['stderr', 'stdout'],
    'mute both stage streams',
  );
}

module.exports = { assertAgentTransport };
