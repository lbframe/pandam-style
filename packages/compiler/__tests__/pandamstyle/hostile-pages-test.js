/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Every place of a page where an author writes a name, with every sort of name
 * that the design system does not offer. The answers have to say where the
 * fault is, show no path of the disk, and be the same for a private, an
 * inherited and an unknown name.
 */

'use strict';

const fs = require('node:fs');
const {
  compiler,
  definitionWith,
  emptyMutation,
  openAgentProject,
} = require('./agent-helpers');

const LONG = 'x'.repeat(20000);
const HEADER =
  "import { create, props, recipes, themes, token } from '../generated/design.pandamstyle';\n";

/** The places, each on line 3. */
const PLACES = {
  'the name of a token': (name) => [
    `color: token(${JSON.stringify(`colors.${name}`)})`,
  ],
  'the whole name of a token': (name) => [
    `color: token(${JSON.stringify(name)})`,
  ],
  'a condition': (name) => [
    `color: { base: token('colors.text.primary'), ${JSON.stringify(name)}: token('colors.text.primary') }`,
  ],
  'a condition block': (name) => [
    `[${JSON.stringify(`_${name}`)}]: { color: token('colors.text.primary') }`,
  ],
  'a property': (name) => [`[${JSON.stringify(name)}]: 'block'`],
  'a value': (name) => [`display: ${JSON.stringify(name)}`],
};
const NAMES = {
  unknown: 'qzUnknown',
  private: 'qzPrivate',
  inherited: 'constructor',
  prototype: '__proto__',
  long: LONG,
};

const page = (place, name) =>
  `${HEADER}export const styles = create({ a: {\n  ${PLACES[place](name)}\n} });\nexport const a = props(styles.a);\n`;

let project;
let answers;
beforeAll(async () => {
  project = await openAgentProject('valid');
  const definition = definitionWith(project.fixture, (value) => {
    value.tokens.colors.qzPrivate = { value: '#010203', visibility: 'private' };
    value.tokens.qzPrivate = { a: { value: '#010203', visibility: 'private' } };
  });
  const files = [];
  Object.keys(PLACES).forEach((place, i) =>
    Object.keys(NAMES).forEach((name, j) => {
      const file = `src/qz-${i}-${j}.js`;
      fs.writeFileSync(project.fixture.src(file), page(place, NAMES[name]));
      files.push({ file, name, place });
    }),
  );
  const { revision } = await project.session.current();
  const applied = await project.session.applyChanges({
    ...emptyMutation(revision),
    added: files.map(({ file }) => file),
    definition,
  });
  const { diagnostics } = await project.session.validate(applied.revision);
  answers = files.map((entry) => ({
    ...entry,
    diagnostics: diagnostics.filter(({ location }) =>
      location?.file?.endsWith(entry.file),
    ),
  }));
}, 60000);
afterAll(() => project?.close());

/** The answer without the parts that name the file and what the page wrote. */
const comparable = ({ file, name, diagnostics }) =>
  JSON.stringify(diagnostics)
    .replaceAll(NAMES[name], '<name>')
    .replaceAll(file, '<file>')
    // The names have different lengths.
    .replace(/"(\w*[cC]olumn|start|end)":\d+/g, '"$1":0');

const labels = (entries) =>
  entries.map(({ place, name }) => `${place}: ${name}`);

test('each wrong name is refused, with its place, a rule and a public code', () => {
  const codes = new Set(Object.values(compiler.Codes));
  expect(
    labels(
      answers.filter(
        ({ diagnostics }) =>
          diagnostics.length === 0 ||
          diagnostics.some(
            ({ code, location, rule }) =>
              !codes.has(code) || !rule || !(location.line > 1),
          ),
      ),
    ),
  ).toEqual([]);
});

test('a private or an inherited name has the answer of an unknown one', () => {
  const answerOf = (place, name) =>
    comparable(
      answers.find((entry) => entry.place === place && entry.name === name),
    );
  expect(
    labels(
      answers.filter(
        ({ place, name }) =>
          name !== 'long' &&
          answerOf(place, name) !== answerOf(place, 'unknown'),
      ),
    ),
  ).toEqual([]);
});

test('a name of any length gives a message of a limited length', () => {
  expect(
    labels(
      answers.filter(({ diagnostics }) =>
        diagnostics.some(({ message }) => message.length > 2000),
      ),
    ),
  ).toEqual([]);
});

test('an agent reads no path of the disk', async () => {
  const rev = await project.revision();
  const reply = await project.dispatch('check', { rev }, { view: 'detail' });
  expect(reply.outcome).toBe('constraint-violation');
  const { document } = reply.result;
  expect(document.diagnosticsTotal).toBeGreaterThan(20);
  // The identity of the project is its folder: a decision still open in #405.
  const text = JSON.stringify(document).replaceAll(
    JSON.stringify(rev.projectId),
    '""',
  );
  expect(text).not.toContain(project.fixture.project);
});
