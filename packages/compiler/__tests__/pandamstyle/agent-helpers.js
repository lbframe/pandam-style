/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Shared helpers for the AG-01.1 agent contract suites. The agent layer is
 * reached through the private inspection bundle, together with the session
 * whose module-private hooks it uses: the two must come from one module graph.
 */

'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { openProject } = require('./session-helpers');
const { evaluateDefinitionText } = require('./pms-helpers');

function loadCompiler() {
  // eslint-disable-next-line
  return require(
    path.resolve(
      __dirname,
      '../../../../.pms-test-support/compiler-inspection.cjs',
    ),
  );
}

const inspected = loadCompiler();
const { classifyError, REGISTRY } = inspected;

/**
 * Runs `check` on each refusal that a real handler answers with or throws, as
 * the dispatcher classifies it. The dispatcher itself does not look at what the
 * operation declares: it serves any reason unchanged.
 */
function observeRefusals(handlers, check) {
  return Object.fromEntries(
    Object.entries(handlers).map(([name, handler]) => [
      name,
      async (context) => {
        // `repair.simulate` runs this check itself, and has its own contract.
        const report = (classified) => {
          if (classified != null && context.repairCheck == null)
            check(name, classified);
        };
        try {
          const handled = await handler(context);
          report(handled.classified);
          return handled;
        } catch (error) {
          report(classifyError(error));
          throw error;
        }
      },
    ]),
  );
}

const undeclared = [];
function noteUndeclared(name, { outcome, reason, diagnostics }) {
  const triple = { outcome, code: diagnostics?.[0]?.code ?? null, reason };
  if (outcome !== 'success' && !declares(REGISTRY.byName[name], triple))
    undeclared.push({ name, ...triple });
}
const observedRegistry = inspected.createRegistry(
  inspected.REGISTRY_ENTRIES,
  observeRefusals(inspected.AGENT_HANDLERS, noteUndeclared),
);

/**
 * The compiler, whose bindings report every refusal that a handler raises and
 * its operation does not declare. The test that met it fails, in each suite
 * that uses this module. A test with its own `registry` is left alone.
 */
const compiler = {
  ...inspected,
  createAgentBinding: (options) =>
    inspected.createAgentBinding({ registry: observedRegistry, ...options }),
  createWorkspaceBinding: (options) =>
    inspected.createWorkspaceBinding({
      registry: observedRegistry,
      ...options,
    }),
};
afterEach(() => {
  expect(undeclared.splice(0)).toEqual([]);
});

/** A request in the agent protocol. */
function request(operation, input, extra = {}) {
  return {
    protocolVersion: 1,
    operation,
    ...(input === undefined ? {} : { input }),
    ...extra,
  };
}

/**
 * A bound project on a fresh fixture copy. `definition` replaces the shared
 * definition before the session starts; `sessionOptions` reach the session.
 */
async function openAgentProject(name = 'valid', options = {}) {
  const fixture = openProject(name);
  if (options.prepare != null) {
    options.prepare(fixture);
    fixture.reloadDefinition();
  }
  const session = fixture.openPublicSession({
    ...(options.definition === undefined
      ? {}
      : { definition: options.definition }),
    ...(options.sessionOptions ?? {}),
  });
  const binding = await compiler.createAgentBinding({
    session,
    initialize: options.initialize ?? true,
    ...(options.limits === undefined ? {} : { limits: options.limits }),
  });
  const capability = binding.mintCapability({ grants: ['consult'] });
  const dispatch = (operation, input, extra = {}, dispatchOptions = {}) =>
    binding.dispatch(request(operation, input, extra), {
      capability,
      ...dispatchOptions,
    });
  const status = async () => (await dispatch('session.status', {})).identities;
  return {
    fixture,
    session,
    binding,
    capability,
    dispatch,
    async revision() {
      return (await status()).revision;
    },
    definition() {
      return evaluateDefinitionText(fixture.sharedDefinitionPath);
    },
    async close() {
      await session.close();
    },
  };
}

/** The shared fixture definition, freshly evaluated, then edited. */
function definitionWith(fixture, edit) {
  const definition = evaluateDefinitionText(fixture.sharedDefinitionPath);
  edit(definition);
  return definition;
}

function emptyMutation(baseRevision) {
  return {
    baseRevision,
    mode: 'full-discovery',
    changed: [],
    added: [],
    removed: [],
    renamed: [],
  };
}

/** SHA-256 of every file under `dir`, keyed by relative path. */
function hashTree(dir) {
  const out = {};
  const walk = (current) => {
    if (!fs.existsSync(current)) return;
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const abs = path.join(current, entry.name);
      if (entry.name === 'node_modules') continue;
      if (entry.isDirectory()) walk(abs);
      else if (entry.isFile())
        out[path.relative(dir, abs)] = crypto
          .createHash('sha256')
          .update(fs.readFileSync(abs))
          .digest('hex');
    }
  };
  walk(dir);
  return out;
}

/** Dispatches a reference exactly as the response returned it. */
function follow(dispatch, reference) {
  return dispatch(reference.operation, reference.input, {
    view: reference.view,
  });
}

/**
 * The continuation a response returns for `request`: present exactly when the
 * page is truncated, and equal to the request with only the offset advanced
 * (every selector, the view and the limit preserved, R2).
 */
function continuationOf(response, request, nextOffset, limit) {
  // A read continues the same record; a read of another address (the next
  // bootstrap record) is a different list member, not this continuation.
  const continuations = response.references.filter(
    (reference) =>
      reference.operation === request.operation &&
      JSON.stringify(reference.input.address) ===
        JSON.stringify(request.input.address),
  );
  if (nextOffset == null) {
    expect(continuations).toEqual([]);
    return null;
  }
  expect(continuations).toEqual([
    {
      operation: request.operation,
      view: request.view,
      input: { ...request.input, page: { offset: nextOffset, limit } },
    },
  ]);
  return continuations[0];
}

/**
 * Reads a whole record through `records.read`, following only the
 * continuations the responses return.
 */
async function readReferenced(dispatch, first) {
  let reference = first;
  let text = '';
  let last = null;
  for (let guard = 0; guard < 100000; guard += 1) {
    const response = await follow(dispatch, reference);
    if (response.outcome !== 'success') return { response, text: null };
    last = response.result;
    text += last.chunk;
    if (last.nextOffset != null)
      expect(last.nextOffset).toBeGreaterThan(last.offset);
    reference = continuationOf(
      response,
      reference,
      last.nextOffset,
      reference.input.page.limit,
    );
    if (reference == null) break;
  }
  return { text, bytes: last.bytes, sha256: last.sha256 };
}

/** Reads a record from its first chunk request, then by its references. */
function readRecord(dispatch, rev, address, chunk, view = 'compact') {
  return readReferenced(dispatch, {
    operation: 'records.read',
    view,
    input: { rev, address, page: { offset: 0, limit: chunk } },
  });
}

function sha256(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

/** The (outcome, code, reason) triple an envelope reports. */
function observedTriple(envelope) {
  return {
    outcome: envelope.outcome,
    code: envelope.diagnostics[0]?.code ?? null,
    reason: envelope.failure?.reason ?? null,
  };
}

/** True when `triple` is covered by one of the entry's declared contracts. */
function declares(entry, triple) {
  return entry.errors.some(
    (error) =>
      error.outcome === triple.outcome &&
      // A null code stands for the verdict's or definition's own diagnostics.
      (error.code === triple.code || error.code === null) &&
      error.reasons.includes(triple.reason),
  );
}

function formatSample(format) {
  switch (format) {
    case 'request-id':
      return 'r-1';
    case 'project-relative-path':
      return 'src/page.js';
    case 'sha256':
      return 'a'.repeat(64);
    case 'hex-digest':
      return 'ac409b6b43e77a38';
    case 'uuid':
      return '00000000-0000-4000-8000-000000000000';
    case 'chunk':
      return '{"a":1}';
    default:
      throw new Error(format);
  }
}

/** A valid sample of `schema`: every declared property present. */
function sampleOf(schema) {
  if (schema.oneOf != null) return sampleOf(schema.oneOf[0]);
  if ('const' in schema) return schema.const;
  const types = Array.isArray(schema.type) ? schema.type : [schema.type];
  const type = types.find((candidate) => candidate !== 'null') ?? 'null';
  switch (type) {
    case 'object':
      return Object.fromEntries(
        Object.entries(schema.properties ?? {}).map(([name, child]) => [
          name,
          sampleOf(child),
        ]),
      );
    case 'array':
      return schema.maxItems > 0 ? [sampleOf(schema.items)] : [];
    case 'string':
      if (schema.enum != null) return schema.enum[0];
      if (schema.format != null) return formatSample(schema.format);
      return 'a'.repeat(Math.max(schema.minLength ?? 0, 1));
    case 'integer':
      return schema.minimum ?? 0;
    case 'boolean':
      return true;
    default:
      return null;
  }
}

/** One mutated sample per keyword at every node: each must fail. */
function mutationsOf(schema) {
  const out = [];
  const sample = sampleOf(schema);
  if (schema.oneOf != null) {
    const branch = schema.oneOf[0];
    const discriminator = Object.keys(branch.properties).find(
      (name) => 'const' in branch.properties[name],
    );
    out.push({
      keyword: 'oneOf',
      value: { ...sample, [discriminator]: '~none~' },
    });
    for (const mutation of mutationsOf(branch))
      if (mutation.keyword !== 'const' || mutation.path?.[0] !== discriminator)
        out.push(mutation);
    return out;
  }
  if ('const' in schema) {
    out.push({
      keyword: 'const',
      value:
        typeof schema.const === 'number'
          ? schema.const + 1
          : `${schema.const}~`,
    });
    return out;
  }
  const types = Array.isArray(schema.type) ? schema.type : [schema.type];
  const wrong = types.includes('boolean')
    ? 'not-a-boolean'
    : types.includes('string')
      ? 42
      : true;
  out.push({ keyword: 'type', value: wrong });
  if (types.includes('object') && schema.format !== 'record') {
    out.push({
      keyword: 'additionalProperties',
      value: { ...sample, zzUnknown: 1 },
    });
    for (const name of schema.required ?? []) {
      const { [name]: _dropped, ...rest } = sample;
      void _dropped;
      out.push({ keyword: 'required', value: rest });
    }
    for (const [name, child] of Object.entries(schema.properties ?? {})) {
      for (const mutation of mutationsOf(child))
        out.push({
          keyword: mutation.keyword,
          path: [name, ...(mutation.path ?? [])],
          value: { ...sample, [name]: mutation.value },
        });
    }
  }
  if (types.includes('array')) {
    out.push({
      keyword: 'maxItems',
      value: Array.from({ length: schema.maxItems + 1 }, () =>
        sampleOf(schema.items),
      ),
    });
    if (schema.maxItems > 0)
      for (const mutation of mutationsOf(schema.items))
        out.push({ keyword: mutation.keyword, value: [mutation.value] });
  }
  if (types.includes('string')) {
    if (schema.enum != null)
      out.push({ keyword: 'enum', value: '~not-in-enum~' });
    if (schema.format != null)
      out.push({ keyword: 'format', value: 'NOT VALID/../' });
    if (schema.maxLength != null)
      out.push({
        keyword: 'maxLength',
        value: 'a'.repeat(schema.maxLength + 1),
      });
    if (schema.minLength != null && schema.minLength > 0)
      out.push({ keyword: 'minLength', value: '' });
  }
  if (types.includes('integer')) {
    if (schema.minimum != null)
      out.push({ keyword: 'minimum', value: schema.minimum - 1 });
    if (schema.maximum != null && schema.maximum < Number.MAX_SAFE_INTEGER)
      out.push({ keyword: 'maximum', value: schema.maximum + 1 });
    out.push({ keyword: 'type', value: 1.5 });
  }
  return out;
}

module.exports = {
  compiler,
  continuationOf,
  declares,
  definitionWith,
  follow,
  emptyMutation,
  hashTree,
  mutationsOf,
  observeRefusals,
  observedTriple,
  openAgentProject,
  readRecord,
  readReferenced,
  request,
  sampleOf,
  sha256,
};
