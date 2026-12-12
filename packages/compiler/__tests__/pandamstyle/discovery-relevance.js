/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

const fs = require('node:fs');
const path = require('node:path');
const { compiler, follow, readReferenced, sha256 } = require('./agent-helpers');
const { openDiscoveryFixture } = require('./discovery-fixture');

/** Verify the precommitment before any fixture or judgment is used. */
function loadEvaluation(manifestPath, digest) {
  const manifestFile = fs.realpathSync(manifestPath);
  const root = path.dirname(manifestFile);
  const bytes = fs.readFileSync(manifestFile);
  if (sha256(bytes) !== digest)
    throw new Error('Discovery manifest digest mismatch');
  const manifest = JSON.parse(bytes);
  const { lexicalVersion, usesUsage, queries: queryPath, files } = manifest;
  if (
    manifest.kind !== 'pandamstyle-discovery-relevance-v1' ||
    !Number.isSafeInteger(lexicalVersion) ||
    lexicalVersion < 1 ||
    typeof usesUsage !== 'boolean'
  )
    throw new Error('Invalid discovery evaluation manifest');
  const pinned = new Map();
  for (const [file, hash] of Object.entries(files)) {
    if (
      !/^[\w./-]+$/.test(file) ||
      file.split('/').some((part) => !part || part === '.' || part === '..')
    )
      throw new Error('Discovery input path must be relative to the manifest');
    const target = fs.realpathSync(path.join(root, file));
    if (!target.startsWith(root + path.sep))
      throw new Error('Discovery input escaped the manifest directory');
    const content = fs.readFileSync(target);
    if (sha256(content) !== hash)
      throw new Error('Discovery input digest mismatch');
    pinned.set(file, content);
  }
  const load = (file) => {
    if (!pinned.has(file)) throw new Error('Discovery input is not pinned');
    return JSON.parse(pinned.get(file));
  };
  const queries = load(queryPath);
  if (!Array.isArray(queries) || queries.length === 0)
    throw new Error('Expected non-empty discovery judgments');
  if (queries.some(({ filter }) => filter?.usage !== undefined) !== usesUsage)
    throw new Error('Discovery manifest usage flag does not match the queries');
  const cases = queries.map((query) => ({
    query,
    fixture: load(query.fixture),
  }));
  return { lexicalVersion, cases };
}

function keyOf(entity) {
  return JSON.stringify(
    Object.fromEntries(
      Object.keys(entity)
        .sort()
        .map((key) => [key, entity[key]]),
    ),
  );
}

/** Grades 1 and 2 are both relevant for these ungraded metrics. */
function score(cases) {
  let relevantQueries = 0;
  let emptyQueries = 0;
  let hits = 0;
  let recall = 0;
  let reciprocalRank = 0;
  let correctEmpty = 0;
  for (const { query, ranked } of cases) {
    const ranking = ranked.map(keyOf);
    if (new Set(ranking).size !== ranking.length)
      throw new Error('Duplicate ranked entity');
    const judgments = query.judgments ?? [];
    if (query.expectNone === true) {
      if (judgments.length !== 0)
        throw new Error('An empty query has judgments');
      emptyQueries++;
      correctEmpty += Number(ranking.length === 0);
      continue;
    }
    if (
      judgments.length === 0 ||
      judgments.some(({ grade }) => grade !== 1 && grade !== 2)
    )
      throw new Error('Expected positive discovery judgments');
    const grading = new Set(judgments.map(({ entity }) => keyOf(entity)));
    if (grading.size !== judgments.length)
      throw new Error('Duplicate judged entity');
    relevantQueries++;
    hits += Number(grading.has(ranking[0]));
    recall +=
      ranking.slice(0, 8).filter((key) => grading.has(key)).length /
      grading.size;
    const first = ranking.findIndex((key) => grading.has(key));
    reciprocalRank += first < 0 ? 0 : 1 / (first + 1);
  }
  return {
    relevantQueries,
    emptyQueries,
    hits,
    correctEmpty,
    hitAt1: relevantQueries === 0 ? null : hits / relevantQueries,
    recallAt8: relevantQueries === 0 ? null : recall / relevantQueries,
    mrr: relevantQueries === 0 ? null : reciprocalRank / relevantQueries,
    correctEmptyRate: emptyQueries === 0 ? null : correctEmpty / emptyQueries,
  };
}

async function rank(project, rev, { text, filter }, lexicalVersion) {
  let response = await project.dispatch('query', {
    rev,
    ...(text !== undefined && { text }),
    ...(filter !== undefined && { filter }),
  });
  const ranked = [];
  const total = response.result?.page.total;
  while (true) {
    if (response.outcome !== 'success')
      throw new Error('Discovery evaluation query failed');
    if (response.result.summary.lexicalVersion !== lexicalVersion)
      throw new Error('Discovery lexical version mismatch');
    const { page } = response.result;
    if (
      page.total !== total ||
      response.identities.revision?.revisionId !== rev.revisionId ||
      response.identities.revision?.sessionId !== rev.sessionId ||
      response.identities.revision?.projectId !== rev.projectId
    )
      throw new Error(
        'Discovery evaluation pagination changed identity or total',
      );
    if (page.offset !== ranked.length)
      throw new Error('Discovery evaluation page did not advance');
    ranked.push(...page.records.map(({ entity }) => entity));
    if (page.withheld.length !== 0) {
      const read = response.references.find(
        ({ operation }) => operation === 'records.read',
      );
      const { text, sha256: digest } = await readReferenced(
        project.dispatch,
        read,
      );
      if (
        sha256(text) !== page.withheld[0].sha256 ||
        digest !== page.withheld[0].sha256
      )
        throw new Error('Discovery evaluation record digest mismatch');
      ranked.push(JSON.parse(text).entity);
    }
    if (ranked.length === page.total) return ranked;
    const next = response.references.find(
      ({ operation }) => operation === 'query',
    );
    if (
      next?.input.page.offset !== ranked.length ||
      ranked.length <= page.offset ||
      ranked.length > page.total
    )
      throw new Error('Discovery evaluation continuation did not advance');
    response = await follow(project.dispatch, next);
  }
}

async function evaluateDiscovery(manifestPath, digest) {
  const { lexicalVersion, cases } = loadEvaluation(manifestPath, digest);
  if (lexicalVersion !== compiler.LEXICAL_VERSION)
    throw new Error('Discovery lexical version mismatch');
  const rankings = [];
  for (const { query, fixture } of cases) {
    const project = await openDiscoveryFixture(
      fixture.definition,
      fixture.sources,
    );
    try {
      const rev = await project.revision();
      if (query.filter?.usage !== undefined)
        await project.session.validate(rev);
      rankings.push({
        query,
        ranked: await rank(project, rev, query, lexicalVersion),
      });
    } finally {
      await project.close();
    }
  }
  return { digest, lexicalVersion, ...score(rankings) };
}

module.exports = { evaluateDiscovery, loadEvaluation, score };
