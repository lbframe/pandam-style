/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// CE-15.2 (#84): what the property catalogue of the compiler says about each
// entry that an accepted profile requires. It reads the sources of this
// checkout, without a build: esbuild joins the policy modules in memory.

import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileFunction } from 'node:vm';

const require = createRequire(import.meta.url);
export const REPO = fileURLToPath(new URL('../../../', import.meta.url));
export const REGISTRY = 'docs/research/core-evolution-registry.v1.json';

const POLICY = 'packages/compiler/src/design-system/policy';
const ENTRY = `
export { descriptorKeys, descriptorOf } from './descriptors';
export { compositeForm, resourceKinds } from './composite-forms';
export { effectPropertyNames } from './effect-domains';
`;

function readPolicy() {
  const { outputFiles } = require('esbuild').buildSync({
    stdin: { contents: ENTRY, resolveDir: path.join(REPO, POLICY) },
    bundle: true,
    format: 'cjs',
    platform: 'node',
    write: false,
    logLevel: 'silent',
  });
  const module = { exports: {} };
  compileFunction(outputFiles[0].text, ['module', 'exports', 'require'])(
    module,
    module.exports,
    require,
  );
  return module.exports;
}

export const readJson = (file) =>
  JSON.parse(fs.readFileSync(path.join(REPO, file), 'utf8'));

export const camel = (name) =>
  name
    .replace(/^-/, '')
    .replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())
    .replace(
      /^(webkit|moz)/,
      (vendor) => vendor[0].toUpperCase() + vendor.slice(1),
    );

const isEmpty = (domain) =>
  domain == null ||
  [domain.values, domain.tokens, domain.resources].every(
    (list) => (list ?? []).length === 0,
  );

/**
 * For each required entry, how a definition or a page can write it:
 *
 *   default    a row that every project has
 *   approval   a row that `propertyDomains` has to approve
 *   platform   a row for one platform
 *   record     a composite form: `[{ … }]` or a tuple, never a free string
 *   resource   a kind of resource that gives the property
 *   longhands  no row of its own name, and each of its longhands has one
 *   none       nothing
 */
export function admissions(registry = readJson(REGISTRY)) {
  const policy = readPolicy();
  const webref = new Map(
    require('@webref/css/css.json').properties.map((one) => [one.name, one]),
  );
  const rows = new Map(
    policy.descriptorKeys().map((key) => {
      const row = policy.descriptorOf(key);
      return [row.css, row];
    }),
  );
  const effects = new Set(policy.effectPropertyNames());
  const kindsOf = (name) => {
    const key = camel(name);
    const own = Object.entries(policy.resourceKinds)
      .filter(
        ([, kind]) =>
          kind.properties.includes(key) || kind.approved?.includes(key),
      )
      .map(([kind]) => kind);
    // A layer of these two kinds declares each longhand of the shorthand.
    const group = /^(background|mask)-/.exec(name)?.[1];
    return group != null && effects.has(name) && !own.includes(group)
      ? [...own, group]
      : own;
  };
  const direct = (name) => {
    const by = [];
    const row = rows.get(name);
    // Recognized under its platform is not admitted: it needs a domain too.
    if (row?.status === 'platform') {
      if (row.default != null) by.push('platform');
    } else if (row != null) {
      const form = policy.compositeForm(row.key, row.longhands ?? []);
      if (!isEmpty(row.default)) by.push('default');
      else if (row.form !== 'rejected-composite') by.push('approval');
      if (form != null) by.push('record');
    }
    return { by, kinds: kindsOf(name) };
  };
  const isWritten = ({ by, kinds }) => by.length > 0 || kinds.length > 0;
  const longhandsOf = (name) => webref.get(name)?.longhands ?? [];
  return registry.entries
    .filter(({ requiredIn }) => requiredIn.length > 0)
    .map(({ name, capability }) => {
      const { by, kinds } = direct(name);
      const longhands = longhandsOf(name);
      const throughLonghands =
        !isWritten({ by, kinds }) &&
        longhands.length > 0 &&
        longhands.every((one) => isWritten(direct(one)));
      return {
        name,
        capability,
        admission: [
          ...by,
          ...kinds.map((kind) => `resource ${kind}`),
          ...(throughLonghands ? ['longhands'] : []),
        ],
        longhands,
        row: rows.get(name)?.key ?? null,
      };
    });
}
