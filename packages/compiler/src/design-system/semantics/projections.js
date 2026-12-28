/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { canonicalJson, recordInfo } from '../../protocol/canonical-json';
import { isEmptySemantics } from './build';
import { addressKey } from './diagnostics';
import { kindOfAddress, ownValue } from './schema';
import { semanticsViewOf } from './views';

const SCHEMA_VERSION = 1;
const discoveryCache = new WeakMap();
const artifactCache = new WeakMap();
const policyCache = new WeakMap();

function enforcedFacts(manifest, address, conditions) {
  switch (kindOfAddress(address)) {
    case 'system':
      return {
        systemId: manifest.systemId,
        capabilities: manifest.capabilities,
        tokenCategories: manifest.tokenCategories,
      };
    case 'token':
      return {
        ...ownValue(manifest.tokens, address.token),
        ...ownValue(manifest.semanticTokens, address.token),
      };
    case 'theme':
      return ownValue(manifest.themeDetails, address.theme) ?? {};
    case 'condition':
      return conditions.get(address.condition);
    case 'recipe':
      return ownValue(manifest.recipes, address.recipe);
    case 'axis': {
      const recipe = ownValue(manifest.recipes, address.recipe);
      const value = ownValue(recipe.defaults, address.variant);
      return {
        values: ownValue(recipe.axes, address.variant),
        ...(value === undefined ? {} : { default: value }),
      };
    }
    case 'pattern':
      return ownValue(manifest.patterns, address.pattern);
    case 'property':
      return ownValue(manifest.properties.byProperty, address.property) ?? {};
    default:
      return {};
  }
}

function freezeProjection(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freezeProjection(child);
    Object.freeze(value);
  }
  return value;
}

function projectDiscovery(snapshot) {
  const view = semanticsViewOf(snapshot);
  const manifest = snapshot.tooling.manifest;
  const conditions = new Map(
    manifest.conditions.map(({ name, definition, kind, tree }) => [
      name,
      { definition, kind, tree },
    ]),
  );
  const indexes = new Map();
  const descendants = new Map();
  const records = view.entities.map((entry, index) => {
    const { entity, visibility, origin } = entry;
    indexes.set(addressKey(entity), index);
    if (entity.recipe !== undefined && kindOfAddress(entity) !== 'recipe') {
      if (!descendants.has(entity.recipe)) descendants.set(entity.recipe, []);
      descendants.get(entity.recipe).push(index);
    }
    const record = {
      kind: 'pandamstyle-entity',
      schemaVersion: SCHEMA_VERSION,
      entity,
      visibility,
      origin,
      enforced: enforcedFacts(manifest, entity, conditions),
      ...(Object.hasOwn(entry, 'meta') ? { meta: entry.meta } : {}),
    };
    return freezeProjection({ ...record, digest: recordInfo(record).sha256 });
  });
  const entities = Object.freeze(records.map((record) => record.digest));
  const schemaVersion = SCHEMA_VERSION;
  const digest = recordInfo([
    schemaVersion,
    snapshot.properties.digest,
    entities,
  ]).sha256;
  return {
    fingerprint: Object.freeze({ schemaVersion, digest, entities }),
    indexes,
    descendants,
    records: Object.freeze(records),
  };
}

function discovery(snapshot) {
  let projection = discoveryCache.get(snapshot);
  if (projection === undefined) {
    projection = projectDiscovery(snapshot);
    discoveryCache.set(snapshot, projection);
  }
  return projection;
}

export function discoveryOf(snapshot) {
  return discovery(snapshot).fingerprint;
}

export function entityRecordsOf(snapshot) {
  return discovery(snapshot).records;
}

/**
 * The public records followed by one record per property whose policy is the
 * compiler default. `describe` alone serves the additions: the discovery
 * fingerprint covers them through the property table digest, and searches,
 * impact and the published manifest keep the declared entities.
 */
export function policyRecordsOf(snapshot) {
  let records = policyCache.get(snapshot);
  if (records === undefined) {
    const { byProperty } = snapshot.tooling.manifest.properties;
    records = Object.freeze([
      ...entityRecordsOf(snapshot),
      ...Object.keys(byProperty)
        .filter((property) => byProperty[property].origin === undefined)
        .map((property) => {
          const record = {
            kind: 'pandamstyle-entity',
            schemaVersion: SCHEMA_VERSION,
            entity: { property },
            visibility: 'public',
            origin: { entity: 'compiler', meta: 'definition' },
            enforced: {
              ...byProperty[property],
              css: snapshot.properties.descriptors[property].css,
            },
          };
          return freezeProjection({
            ...record,
            digest: recordInfo(record).sha256,
          });
        }),
    ]);
    policyCache.set(snapshot, records);
  }
  return records;
}

/** `selectEntity` over `policyRecordsOf`. `entitiesTotal` counts declarations. */
export function selectPolicyEntity(snapshot, selector) {
  const selection = selectEntity(snapshot, selector);
  if (selection.rejected === undefined) return selection;
  const records = policyRecordsOf(snapshot);
  const index =
    selector.kind === 'index'
      ? selector.index
      : records.findIndex(
          ({ entity }) => addressKey(entity) === addressKey(selector.address),
        );
  if (records[index] === undefined) return selection;
  return {
    index,
    children: Object.freeze([]),
    entitiesTotal: entityRecordsOf(snapshot).length,
  };
}

export function selectEntity(snapshot, selector) {
  const { indexes, descendants, records } = discovery(snapshot);
  const index =
    selector.kind === 'index'
      ? selector.index
      : indexes.get(addressKey(selector.address));
  const record = records[index];
  if (record === undefined)
    return {
      rejected:
        selector.kind === 'index' ? 'index-out-of-range' : 'unknown-entity',
    };
  const children =
    kindOfAddress(record.entity) === 'recipe'
      ? (descendants.get(record.entity.recipe) ?? [])
      : [];
  return {
    index,
    children: Object.freeze(children),
    entitiesTotal: records.length,
  };
}

export function semanticsManifestOf(snapshot) {
  if (isEmptySemantics(snapshot.registry.semantics)) return null;
  let member = artifactCache.get(snapshot);
  if (member === undefined) {
    const view = semanticsViewOf(snapshot);
    const entities = view.entities.filter((entry) =>
      Object.hasOwn(entry, 'meta'),
    );
    member =
      entities.length === 0
        ? null
        : freezeProjection({
            schemaVersion: SCHEMA_VERSION,
            audience: view.audience,
            discoveryDigest: discoveryOf(snapshot).digest,
            componentTargets: view.componentTargets,
            entities,
          });
    artifactCache.set(snapshot, member);
  }
  return member;
}

function literalType(value) {
  if (Array.isArray(value))
    return `readonly [${value.map(literalType).join(', ')}]`;
  if (value !== null && typeof value === 'object') {
    const fields = Object.entries(value).map(
      ([key, child]) => `${canonicalJson(key)}: ${literalType(child)};`,
    );
    return `Readonly<{ ${fields.join(' ')} }>`;
  }
  return canonicalJson(value);
}

export function renderSemanticsDeclarations(member) {
  return member === null
    ? ''
    : `\nexport type PmsSemantics = ${literalType(member)};\n`;
}
