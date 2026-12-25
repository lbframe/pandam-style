/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - one Next qualification from its independent parts.
 *
 * The strict webpack part and the Turbopack parts run on their own, in one
 * local run or in separate CI jobs. This script runs the checks that need more
 * than one of them: the parts belong to one run and tested the same packages,
 * every lane ran, the required Node lanes are all there with every row passed,
 * and each lane matches the strict webpack regression (row T39).
 *
 * Usage:
 *   PMS_NEXT_QUALIFICATION_RUN=<id> node tools/pms/join-next-qualification.mjs \
 *     OUTPUT WEBPACK_OWNER_PART WEBPACK_PART TURBOPACK_PART...
 *
 * It reads files only, with Node's own modules, so that the final CI job can
 * run it without an install. The parts may have been moved since they ran.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyAgentReport } from './next-agent-report.js';
import { writeSemanticDevPerformance } from './next-semantic-dev-performance.mjs';
import {
  JOINED_ROWS,
  LANES,
  QUALIFICATION_MATRIX,
  laneNotRun,
  readJSON,
  sha256,
} from './qualify-next-semantic-dev.mjs';

const REQUIRED_NODES = Object.keys(LANES).filter(
  (node) => LANES[node].required,
);

const digests = (packages) =>
  Object.fromEntries(
    Object.entries(packages).map(([name, { sha256: digest }]) => [
      name,
      digest,
    ]),
  );

/** T39: the lane and the strict webpack regression are one candidate. */
async function strictWebpackRow({ lanePackages, webpackDir, strictRunId }) {
  const proofFile = path.join(webpackDir, 'strict-regression-result.json');
  const proofBytes = await fs.readFile(proofFile);
  const proof = JSON.parse(proofBytes);
  assert.equal(proof.pass, true);
  assert.equal(proof.runId, strictRunId);
  assert.equal(proof.scope, 'pandamstyle-next-external-qualification');
  const bytes = await fs.readFile(
    path.join(webpackDir, path.basename(proof.sourceReport.path)),
  );
  assert.equal(sha256(bytes), proof.sourceReport.sha256);
  const result = JSON.parse(bytes);
  assert.equal(result.pass, true);
  assert(result.production.length >= 5 && result.dev.length >= 20);
  assert(proof.negativeCases >= 10);
  assert.equal(proof.nodeBoundary.minimum, '22.12.0');
  assert.equal(proof.nodeBoundary.production, 'passed');
  assert(/passed/.test(proof.nodeBoundary.dev));
  const packageComparison = Object.fromEntries(
    Object.entries(lanePackages).map(([name, metadata]) => [
      name,
      {
        current: metadata.sha256,
        strict: result.packages[name]?.sha256,
        identical: metadata.sha256 === result.packages[name]?.sha256,
      },
    ]),
  );
  assert(
    Object.values(packageComparison).every((value) => value.identical),
    'Strict webpack proof and semantic-dev lanes use different packed candidates',
  );
  return {
    proofFile,
    proofSha256: sha256(proofBytes),
    proof,
    packageComparison,
    exactCurrentRun: true,
  };
}

/** The lane's rows, with each joined row run and put at its matrix position. */
async function joinRows(lane, operations) {
  const rows = [];
  const recorded = [...lane.matrix.rows];
  for (const { id, scenario } of QUALIFICATION_MATRIX) {
    if (!JOINED_ROWS.includes(id)) {
      rows.push(recorded.shift());
      continue;
    }
    const row = { id, scenario, status: 'NOT RUN', startedAt: Date.now() };
    try {
      row.observations = await operations[id]();
      row.status = 'PASS';
    } catch (error) {
      row.status = 'FAIL';
      row.error = { message: error.message, stack: error.stack };
    }
    row.finishedAt = Date.now();
    rows.push(row);
  }
  assert.deepEqual(recorded, [], 'The lane has rows the matrix does not list');
  return rows;
}

export async function joinNextQualification({
  output,
  ownerDir,
  webpackDir,
  turbopackDirs,
  runId,
}) {
  assert(runId, 'PMS_NEXT_QUALIFICATION_RUN is required');
  const webpack = await readJSON(path.join(webpackDir, 'report.json'));
  assert.equal(webpack.scope, 'pandamstyle-next-external-qualification');
  assert.equal(webpack.pass, true);
  assert.equal(webpack.runId, runId, 'The webpack part is from another run');
  // Two empty lists compare equal, so an unrecorded candidate would pass.
  assert(
    Object.keys(webpack.packages ?? {}).length > 0,
    'The webpack part records no tested package',
  );
  const owner = await readJSON(path.join(ownerDir, 'report.json'));
  assert.equal(owner.scope, 'pandamstyle-next-webpack-owner');
  assert.equal(owner.pass, true);
  assert.equal(
    owner.runId,
    runId,
    'The webpack owner part is from another run',
  );
  assert.deepEqual(
    digests(owner.packages),
    digests(webpack.packages),
    'The webpack owner part tested other packages',
  );
  assert.deepEqual(owner.browser, webpack.browser);
  assert(
    owner.webpackOwner?.counts?.testsPassed > 0,
    'The webpack owner part records no passed test',
  );
  // CE-01.2 (AC3): the delivered CSS is declaration-equivalent to styles.css.
  assert(
    ['canonical', 'declaration-equivalent'].includes(
      webpack.cssIdentity?.status,
    ),
    JSON.stringify(webpack.cssIdentity),
  );
  const strictRunId = 'strict-webpack-' + runId;

  const semanticOutput = path.join(output, 'turbopack');
  const parts = [];
  for (const dir of turbopackDirs) {
    const part = await readJSON(path.join(dir, 'report.json'));
    assert.equal(part.scope, 'pandamstyle-packed-next-semantic-dev-part', dir);
    // Before the verdict of the part, because it says what went wrong.
    for (const lane of [
      ...part.lanes,
      ...(part.experimentalCompatibility?.lanes ?? []),
    ]) {
      const reason = laneNotRun(lane);
      assert(reason === null, `${dir}: ${reason}`);
    }
    assert.equal(part.pass, true, dir);
    assert.equal(part.runId, runId, `${dir}: this part is from another run`);
    assert.deepEqual(part.joinedRows, [...JOINED_ROWS], dir);
    assert.deepEqual(part.browser, webpack.browser, dir);
    assert.deepEqual(
      digests(part.packages),
      digests(webpack.packages),
      `${dir}: this part tested other packages`,
    );
    for (const key of ['toolchain', 'executedSourceSha256'])
      assert.deepEqual(part[key], (parts[0]?.part ?? part)[key], dir);
    // The lane is where its Node version says it counts.
    const { required } = LANES[part.node];
    assert.deepEqual(
      part.lanes.map(({ node }) => node),
      required ? [part.node] : [],
      dir,
    );
    assert.deepEqual(
      part.experimentalCompatibility.lanes.map(({ node }) => node),
      required ? [] : [part.node],
      dir,
    );
    parts.push({ dir, part });
  }
  assert.deepEqual(
    parts.map(({ part }) => part.node).sort(),
    Object.keys(LANES).sort(),
  );

  /** A lane with its joined rows, and its report's path from the joined one. */
  const joinLane = async (lane, { dir, part }) => {
    const rows = await joinRows(lane, {
      T39: () =>
        strictWebpackRow({
          lanePackages: part.packages,
          webpackDir,
          strictRunId,
        }),
    });
    const matrix = {
      pass: lane.matrix.pass && rows.every((row) => row?.status === 'PASS'),
      rows,
    };
    return {
      ...lane,
      reportFile: path.relative(
        semanticOutput,
        path.join(dir, lane.reportFile),
      ),
      matrix,
      pass: lane.pass && matrix.pass,
    };
  };
  const lanes = [];
  const experimentalLanes = [];
  for (const entry of parts) {
    for (const lane of entry.part.lanes)
      lanes.push(await joinLane(lane, entry));
    for (const lane of entry.part.experimentalCompatibility.lanes)
      experimentalLanes.push(await joinLane(lane, entry));
  }
  lanes.sort((a, b) => (a.node < b.node ? -1 : 1));
  const proofFile = path.join(webpackDir, 'strict-regression-result.json');
  const proofBytes = await fs.readFile(proofFile);
  const semanticReport = {
    scope: 'pandamstyle-packed-next-semantic-dev',
    runId,
    startedAt: parts.map(({ part }) => part.startedAt).sort()[0],
    finishedAt: new Date().toISOString(),
    pass: false,
    executedSourceSha256: parts[0].part.executedSourceSha256,
    toolchain: parts[0].part.toolchain,
    packages: parts[0].part.packages,
    lanes,
    matrix: {
      pass: lanes.every((lane) => lane.matrix.pass),
      totalRows: lanes.reduce(
        (count, lane) => count + lane.matrix.rows.length,
        0,
      ),
      laneCount: lanes.length,
    },
    strictProduction: {
      pass: lanes.every((lane) => lane.strictProduction.pass),
      lanes: lanes.map((lane) => ({
        node: lane.node,
        ...lane.strictProduction,
      })),
    },
    strictRegression: {
      runId: strictRunId,
      proofFile,
      proofSha256: sha256(proofBytes),
      sourceReport: JSON.parse(proofBytes).sourceReport,
      pass: true,
    },
    experimentalCompatibility: {
      required: false,
      support: 'experimental',
      lanes: experimentalLanes,
    },
  };
  semanticReport.pass =
    semanticReport.matrix.pass &&
    semanticReport.strictProduction.pass &&
    lanes.every((lane) => lane.pass);
  await fs.mkdir(semanticOutput, { recursive: true });
  const semanticReportFile = path.join(semanticOutput, 'report.json');
  const semanticBytes = JSON.stringify(semanticReport, null, 2) + '\n';
  await fs.writeFile(semanticReportFile, semanticBytes);

  assert.equal(semanticReport.matrix.pass, true, failedRows(lanes));
  assert.equal(semanticReport.matrix.totalRows, 80);
  assert.equal(semanticReport.matrix.laneCount, 2);
  assert.equal(semanticReport.strictProduction.pass, true);
  assert.equal(semanticReport.pass, true);
  assert.equal(semanticReport.toolchain.next, '16.3.8');
  assert.equal(semanticReport.toolchain.react, '19.2.8');
  assert.equal(semanticReport.toolchain.reactDom, '19.2.8');
  assert.deepEqual(
    lanes.map((lane) => lane.node),
    REQUIRED_NODES,
  );
  for (const lane of lanes) {
    assert.equal(lane.pass, true);
    assert.equal(lane.matrix.pass, true);
    assert.equal(lane.strictProduction.pass, true);
    assert(
      lane.strictProduction.cases?.length > 0,
      `The Node ${lane.node} lane records no strict production case`,
    );
    await verifyAgentReport(
      lane.turbopackAgent,
      path.join(
        path.dirname(path.resolve(semanticOutput, lane.reportFile)),
        'turbopack-agent',
      ),
      lane,
    );
    assert.deepEqual(
      lane.matrix.rows.map((row) => row.id),
      Array.from(
        { length: 40 },
        (_, index) => 'T' + String(index + 1).padStart(2, '0'),
      ),
    );
    for (const row of lane.matrix.rows) assert.equal(row.status, 'PASS');
  }
  const performanceFile = path.join(semanticOutput, 'performance.json');
  const performanceReport = await writeSemanticDevPerformance(
    semanticReportFile,
    performanceFile,
  );
  assert.equal(performanceReport.pass, true);
  return {
    ...webpack,
    parts: { owner: ownerDir, webpack: webpackDir, turbopack: turbopackDirs },
    webpackOwner: owner.webpackOwner,
    turbopack: {
      pass: true,
      status: 'qualified',
      semanticDev: semanticReport.matrix,
      strictProduction: semanticReport.strictProduction,
      reportFile: semanticReportFile,
      reportSha256: sha256(semanticBytes),
      toolchain: semanticReport.toolchain,
      performanceFile,
      experimental: experimentalLanes.map(laneSummary),
    },
    phase10Complete: true,
  };
}

/** What a reader of the verdict must know about a lane that decides nothing. */
function laneSummary({ node, pass, matrix, strictProduction, turbopackAgent }) {
  const ids = (status) =>
    matrix.rows.filter((row) => row?.status === status).map(({ id }) => id);
  return {
    node,
    pass,
    passedRows: ids('PASS').length,
    failedRows: ids('FAIL'),
    notRunRows: ids('NOT RUN'),
    strictProduction: strictProduction.pass,
    turbopackAgent: turbopackAgent.pass,
  };
}

function failedRows(lanes) {
  return lanes
    .flatMap((lane) =>
      lane.matrix.rows
        .filter((row) => row?.status !== 'PASS')
        .map((row) => `${lane.node} ${row?.id} ${row?.error?.message ?? ''}`),
    )
    .join('\n');
}

async function main([output, ownerDir, webpackDir, ...turbopackDirs]) {
  assert(
    output && ownerDir && webpackDir && turbopackDirs.length > 0,
    'Usage: join-next-qualification.mjs OUTPUT WEBPACK_OWNER_PART WEBPACK_PART TURBOPACK_PART...',
  );
  const target = path.resolve(output);
  await fs.mkdir(target, { recursive: true });
  // Never leave an earlier verdict in place.
  for (const stale of ['report.json', 'turbopack'])
    await fs.rm(path.join(target, stale), { recursive: true, force: true });
  let report;
  try {
    report = await joinNextQualification({
      output: target,
      ownerDir: path.resolve(ownerDir),
      webpackDir: path.resolve(webpackDir),
      turbopackDirs: turbopackDirs.map((dir) => path.resolve(dir)),
      runId: process.env.PMS_NEXT_QUALIFICATION_RUN,
    });
  } catch (error) {
    report = { pass: false, phase10Complete: false, error: error.stack };
    process.exitCode = 1;
  }
  await fs.writeFile(
    path.join(target, 'report.json'),
    JSON.stringify(report, null, 2) + '\n',
  );
  console.log(
    JSON.stringify({ pass: report.pass, error: report.error ?? null }),
  );
  // A GitHub annotation: the run stays green, and its page shows the failure.
  for (const { node, pass, ...result } of report.turbopack?.experimental ?? [])
    if (!pass)
      console.log(
        `::warning title=Experimental Node ${node} lane failed::` +
          JSON.stringify(result),
      );
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  main(process.argv.slice(2)).catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
