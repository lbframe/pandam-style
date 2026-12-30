/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// CE-15.0: the committed record is fresh and complete, and the measure sees a
// compiler that emits something else. It needs `yarn build`.
//
//   node --test tools/coverage/effective-checks.mjs

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { REPO } from './classify.mjs';
import { compareCss, longhandsOf } from './css-equality.mjs';
import {
  EFFECTIVE,
  loadCompiler,
  loadEffectiveInputs,
  measureEffective,
  recordProblems,
  serializeEffective,
} from './effective.mjs';

const compiler = loadCompiler();
const files = loadEffectiveInputs(
  JSON.parse(
    fs.readFileSync(
      path.join(
        REPO,
        'tests/core-evolution/corpus/calibration/baseline.v1.json',
      ),
      'utf8',
    ),
  ),
);
const committed = fs.readFileSync(path.join(REPO, EFFECTIVE), 'utf8');
const noneOf = (record, property) =>
  record.cases.filter((c) => c.result === 'none' && c.property === property);

test('the committed record is what the built compiler gives today', () => {
  assert.equal(
    serializeEffective(measureEffective(compiler, files)),
    committed,
    'stale: run `node tools/coverage/cli.mjs effective` and review the difference',
  );
});

test('every declaration has one result, and every `none` a disposition', () => {
  const record = JSON.parse(committed);
  assert.deepEqual(recordProblems(record, files), []);
  assert.equal(record.totals.all.declarations, 1902);
  assert.deepEqual(record.totals.noneByDisposition, {
    'invalid-input': 3,
    refused: 8,
  });

  const changed = (property, value, change) => {
    const copy = structuredClone(record);
    change(
      copy.cases.find((c) => c.property === property && c.value === value),
    );
    return recordProblems(copy, files).join('\n');
  };
  const lost = changed('outline', 'none', (c) => delete c.decision);
  assert.match(lost, /outline: none does not have its recorded disposition/);
  // Something refused is called expressed, and an expression is called a gap.
  const called = changed('outline', 'none', (c) => (c.result = 'approval'));
  assert.match(called, /outline: none is approval, and a decision refuses it/);
  assert.match(called, /the totals are not the ones of the cases/);
  const gap = changed('font', 'inherit', (c) => (c.result = 'none'));
  assert.match(gap, /is a gap of the compiler/);

  const short = structuredClone(record);
  short.cases.pop();
  assert.match(recordProblems(short, files).join('\n'), /has 0 results for/);
});

test('each expression of CE-14.1 needs its proof', () => {
  const without = (change) =>
    measureEffective({ ...compiler, ...change }, files);
  const changedCss = (from, to) => (rules) =>
    compiler.renderCss(rules).replace(from, to);
  for (const [property, from, to] of [
    ['-webkit-font-smoothing', 'smoothing:antialiased', 'smoothing:auto'],
    ['clip', 'inset(50%)', 'inset(49%)'],
    ['font', 'font-kerning:inherit', 'font-kerning:auto'],
  ])
    assert.ok(
      noneOf(without({ renderCss: changedCss(from, to) }), property).some(
        (c) => c.disposition === 'compiler-gap',
      ),
      property,
    );
  // The face is in the stylesheet of the design, not in the one of a style.
  const faceless = without({
    buildDesignSystem: (...args) => {
      const design = compiler.buildDesignSystem(...args);
      return {
        ...design,
        renderCss: () => design.renderCss().replace('400 700', '400'),
      };
    },
  });
  assert.equal(
    noneOf(faceless, 'font-weight').filter((c) => c.descriptor).length,
    1,
  );

  // The rewrite of `clip` is for a box out of flow only.
  const inFlow = structuredClone(
    Object.fromEntries(
      Object.entries(files).map(([id, { set }]) => [id, { bytes: '', set }]),
    ),
  );
  for (const { set } of Object.values(inFlow))
    for (const d of set.declarations)
      if (d.property === 'position') d.value = 'relative';
  assert.equal(noneOf(measureEffective(compiler, inFlow), 'clip').length, 1);
});

test('a compiler that emits another value loses the expression', () => {
  const faulty = {
    ...compiler,
    renderCss: (rules) =>
      compiler
        .renderCss(rules)
        .replace('display:grid', 'display:block')
        .replace('border-top-style:solid', 'border-top-style:dashed')
        .replace('minmax(0,1fr)', '1fr'),
  };
  const record = measureEffective(faulty, files);
  const grid = noneOf(record, 'display').filter((c) => c.value === 'grid');
  assert.equal(grid.length, 1);
  assert.equal(grid[0].disposition, 'compiler-gap');
  assert.ok(noneOf(record, 'border-top').length > 0);
  assert.ok(noneOf(record, 'grid-template-columns').length > 0);
  assert.match(
    recordProblems(record, files).join('\n'),
    /grid is a gap of the compiler/,
  );
  assert.notEqual(serializeEffective(record), committed);
});

test('a condition that the compiler refuses is not written', () => {
  const changed = structuredClone(
    Object.fromEntries(
      Object.entries(files).map(([id, { set }]) => [id, { bytes: '', set }]),
    ),
  );
  const { declarations } = changed['W-UTIL-343'].set;
  declarations.find((d) => d.denominator === 'alpha1-baseline').context.state =
    { pseudoClasses: [':not-a-state'] };
  const { conditions } = measureEffective(compiler, changed);
  assert.equal(conditions.notWritten, 1);
});

test('equal CSS is equal, and only equal CSS', () => {
  const equal = (property, value, emitted) =>
    assert.deepEqual(compareCss({ property, value }, emitted), {
      missing: [],
      different: [],
      added: [],
    });
  equal('opacity', '.45', [['opacity', '0.45']]);
  equal('transition-duration', '.16s', [['transition-duration', '160ms']]);
  equal('margin', '0 auto', [['margin', '0px auto 0']]);
  equal('flex', '1', [
    ['flex-grow', '1'],
    ['flex-shrink', '1'],
    ['flex-basis', '0%'],
  ]);
  equal('content', "''", [['content', '""']]);
  equal('text-decoration', 'underline dotted', [
    ['text-decoration-line', 'underline'],
    ['text-decoration-style', 'dotted'],
    ['text-decoration-color', 'currentColor'],
    ['text-decoration-thickness', 'auto'],
  ]);
  // CSS repeats a shorter list of a transition.
  equal('transition', 'color 1s,top 1s ease', [
    ['transition-property', 'color,top'],
    ['transition-duration', '1s'],
    ['transition-delay', '0s'],
    ['transition-timing-function', 'ease'],
    ['transition-behavior', 'normal'],
  ]);
  // The later declaration wins, as in one rule of CSS.
  equal('top', '2px', [
    ['top', '1px'],
    ['top', '2px'],
  ]);

  const differs = (property, value, emitted, expected) =>
    assert.deepEqual(compareCss({ property, value }, emitted), {
      missing: [],
      different: [],
      added: [],
      ...expected,
    });
  differs('flex', '1', [['flex', '1 1 auto']], { different: ['flex-basis'] });
  differs('gap', '4px 10px', [['row-gap', '4px']], { missing: ['column-gap'] });
  differs('top', '1px', [['inset', '1px']], {
    added: ['right', 'bottom', 'left'],
  });
  differs(
    'transition',
    'color 1s,top 2s',
    [['transition', 'color 1s,top 1s']],
    {
      different: ['transition-duration'],
    },
  );
  differs('width', '1px', [['width', '-1px']], { different: ['width'] });
  differs('content', '"a"', [['content', '"A"']], { different: ['content'] });
  differs('list-style', 'none', [['list-style-type', 'none']], {
    missing: ['list-style-position', 'list-style-image'],
  });
  // A shorthand resets what it omits.
  assert.equal(
    longhandsOf('font', '15px/1.5 x').get('font-kerning'),
    'initial',
  );
  assert.throws(() => longhandsOf('background', 'url(x)'), /unread/);
  assert.equal(longhandsOf('font', 'inherit').get('font-kerning'), 'inherit');
  assert.throws(() => longhandsOf('border', 'inherit'), /unread/);
});
