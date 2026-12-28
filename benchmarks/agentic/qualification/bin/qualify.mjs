#!/usr/bin/env node
/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// Qualification of a candidate against the interleaved Alpha 1 control
// (baseline/POLICY.v2.md). The operator guide is qualification/GUIDE.md.
//
//   qualify pack --archives <dir> --store <new dir>
//   qualify bind --setup <setup.json>
//   qualify closure --control <dir> --setup <setup.json> --dest <new dir>
//                   --cache <dir> [--grading-tree]
//   qualify images --control-store <dir> --claude <binary> --codex <dir>
//   qualify validate <qualification.json> [--setup <setup.json>]
//   qualify selftest <qualification.json> [--state-dir d]
//   qualify run <qualification.json> --run-id <id> [--setup <setup.json>]
//               [--runs-root d] [--state-dir d]      the same command resumes
//   qualify stop <run dir>      stops the run after its current pair
//   qualify status <run dir>
//   qualify check <run dir>     the report and the verdict, again
//
// Exit status: 0 done (`run` and `check`: the verdict is `pass`), 2 another
// verdict, 75 not finished (stopped, or a provider refused for quota: run the
// same command again), 1 refused or failed.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { effectiveConfigFromPromptInput } from '../../runner/src/adapters/codex.mjs';
import {
  DEFAULT_PROVIDER_RUNS_ROOT,
  DEFAULT_STATE_DIR,
  fixtureExecutorFor,
  parseArgs,
  resolveRunsRoot,
  writeReport,
} from '../../runner/bin/pms-agentic-runner.mjs';
import { heldoutRefusal } from '../../runner/src/capabilities.mjs';
import { buildReport, loadMatrix } from '../../runner/src/report.mjs';
import {
  CORPUS_ROOT,
  REPO_ROOT,
  readJson,
  writeFileAtomic,
} from '../../runner/src/util.mjs';
import {
  ARMS,
  POLICY,
  armDir,
  checkQualification,
  readFrozen,
} from '../../baseline/gates.v2.mjs';
import { serialize } from '../../baseline/gates.mjs';
import {
  armDifferences,
  bindArms,
  bindControl,
  fixtureArms,
  installedFixtures,
  productOf,
  providerArms,
  requireDocumentedCommands,
} from '../arms.mjs';
import { packCandidate } from '../candidate.mjs';
import { deriveClosure } from '../closure.mjs';
import { readJournal } from '../machine.mjs';
import {
  STOP_FILE,
  armConfig,
  configErrors,
  runQualification,
} from '../pairs.mjs';
import { renderVerdict } from '../report.mjs';
import { loadCorpus } from '../../src/corpus.mjs';

export const EXIT_NOT_FINISHED = 75;

function required(flags, name) {
  const v = flags[name];
  if (typeof v !== 'string' || v === '')
    throw new Error(`--${name} is required`);
  return path.resolve(v);
}

/** Writes the reports and the verdict of a finished run. */
function conclude(runDir) {
  const { runId } = readFrozen(runDir);
  for (const a of ARMS) {
    const dir = armDir(runDir, runId, a);
    writeReport(buildReport(loadMatrix(dir)), {
      json: path.join(dir, 'report.json'),
      markdown: path.join(dir, 'report.md'),
    });
  }
  const verdict = checkQualification(runDir);
  writeFileAtomic(path.join(runDir, 'verdict.json'), serialize(verdict));
  const report = path.join(runDir, 'report.md');
  writeFileAtomic(
    report,
    renderVerdict(verdict, readJournal(path.join(runDir, 'journal.jsonl'))),
  );
  return {
    verdict: verdict.verdict,
    reason: verdict.verdictReason,
    synthetic: verdict.synthetic,
    report,
    exitStatus: verdict.verdict === 'pass' ? 0 : 2,
  };
}

async function run(file, flags) {
  const config = readJson(file);
  const errors = configErrors(config);
  if (errors.length > 0)
    throw new Error(`the qualification is refused:\n- ${errors.join('\n- ')}`);
  const runId = flags['run-id'];
  if (typeof runId !== 'string') throw new Error('--run-id is required');
  const provider = config.matrix.kind === 'provider-backed';
  const runsRoot = resolveRunsRoot(config.matrix, flags['runs-root']);
  const stateDir = path.resolve(flags['state-dir'] ?? DEFAULT_STATE_DIR);
  const codex = config.matrix.adapterEffectiveConfig?.codex;
  const prepared = provider
    ? await providerArms({
        config,
        setup: readJson(required(flags, 'setup')),
        stateDir,
      })
    : fixtureArms({
        config,
        executorFor: (own) => fixtureExecutorFor(own, file),
        effectiveConfigFor: (m) =>
          m.cli === 'codex' && codex != null
            ? effectiveConfigFromPromptInput(codex)
            : null,
      });
  // `qualify stop` writes a file; SIGTERM asks for the same clean stop.
  const stop = new AbortController();
  const onTerm = () => stop.abort();
  process.on('SIGTERM', onTerm);
  let out;
  try {
    out = await runQualification({
      config,
      runsRoot,
      runId,
      stateDir,
      sweepLabels: provider,
      signal: stop.signal,
      ...prepared,
    });
  } finally {
    process.off('SIGTERM', onTerm);
  }
  const { runDir, stopped, pending, unequal, halted, rateLimited } = out;
  // Two arms that are not comparable: no resume changes that.
  if (unequal != null)
    return {
      runDir,
      finished: false,
      refused: `${unequal}; start a new run`,
      exitStatus: 1,
    };
  if (pending === 0) return { runDir, finished: true, ...conclude(runDir) };
  const quota = Object.keys(rateLimited).length > 0;
  if (stopped || quota)
    return {
      runDir,
      finished: false,
      stopped,
      pending,
      rateLimited,
      resume: 'run the same command again',
      exitStatus: EXIT_NOT_FINISHED,
    };
  return {
    runDir,
    finished: false,
    pending,
    halted,
    resume: 'once the cause is known and removed, run the same command again',
    exitStatus: 1,
  };
}

/** Counts of a run, from its files: safe while it runs. */
function status(runDir) {
  const frozen = readFrozen(runDir);
  const journal = readJournal(path.join(runDir, 'journal.jsonl'));
  const attempts = {};
  for (const a of ARMS) {
    const cells = path.join(armDir(runDir, frozen.runId, a), 'cells');
    attempts[a] = frozen.pairs.filter((p) => {
      const rep = path.join(cells, p.taskId, p.modelKey, `rep-${p.repetition}`);
      return (
        fs.existsSync(rep) &&
        fs
          .readdirSync(rep)
          .some((d) => fs.existsSync(path.join(rep, d, 'record.json')))
      );
    }).length;
  }
  const waits = journal.filter((e) => e.type === 'wait');
  return {
    runId: frozen.runId,
    pairs: frozen.pairs.length,
    withARecord: attempts,
    waits: waits.length,
    waitedSeconds: waits.reduce((a, w) => a + w.seconds, 0),
    stopRequested: fs.existsSync(path.join(runDir, STOP_FILE)),
    last: journal.at(-1) ?? null,
  };
}

export async function main(argv) {
  // Before anything reads a task: held-out tasks stay refused.
  const refusal = heldoutRefusal({ taskId: null, argv });
  if (refusal) throw new Error(refusal);
  const [command, ...rest] = argv;
  const tree = rest.includes('--grading-tree');
  const { positional, flags } = parseArgs(
    rest.filter((a) => a !== '--grading-tree'),
  );
  const target = () => {
    if (positional.length !== 1) throw new Error(`${command}: one path`);
    return path.resolve(positional[0]);
  };
  switch (command) {
    case 'pack': {
      const store = required(flags, 'store');
      const manifest = packCandidate({
        archivesDir: required(flags, 'archives'),
        dest: store,
        repo: REPO_ROOT,
        epoch: POLICY.epoch,
      });
      return { store, commit: manifest.source.commit };
    }
    case 'bind': {
      const setup = readJson(required(flags, 'setup'));
      const bound = bindArms({ setup });
      try {
        requireDocumentedCommands({ setup, candidate: bound.candidate });
      } finally {
        for (const a of ARMS)
          fs.rmSync(bound[a].agentDocsDir, { recursive: true, force: true });
      }
      return {
        products: Object.fromEntries(
          ARMS.map((a) => [a, productOf(bound[a].binding)]),
        ),
      };
    }
    case 'closure': {
      const setup = readJson(required(flags, 'setup'));
      const { candidate } = bindArms({ setup });
      const out = deriveClosure({
        controlDir: required(flags, 'control'),
        binding: candidate.binding,
        storeDir: path.resolve(setup.arms.candidate.store),
        dest: required(flags, 'dest'),
        cacheDir: required(flags, 'cache'),
        everyPackage: tree,
      });
      return { ...out, exitStatus: out.differences.length === 0 ? 0 : 1 };
    }
    case 'images': {
      const { buildAgentImage, buildHarnessImage, BASE_IMAGE } = await import(
        '../../runner/src/images.mjs'
      );
      const store = required(flags, 'control-store');
      const { binding } = bindControl({ storeCopy: store });
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-node-'));
      try {
        const r = spawnSync(
          'tar',
          [
            '-xJf',
            path.join(store, binding.node.file),
            '-C',
            dir,
            '--strip-components=1',
          ],
          { encoding: 'utf8' },
        );
        if (r.status !== 0) throw new Error(`tar failed: ${r.stderr}`);
        const tag = 'pms-agentic-qualification';
        const harness = buildHarnessImage({
          tag: `${tag}:harness`,
          nodeDir: dir,
        });
        const agent = buildAgentImage({
          tag: `${tag}:agent`,
          harnessTag: `${tag}:harness`,
          claudeBinary: required(flags, 'claude'),
          codexDir: required(flags, 'codex'),
        });
        return {
          images: {
            agent,
            grader: harness,
            proxy: harness,
            baseDigest: BASE_IMAGE.split('@')[1],
          },
        };
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
    case 'validate': {
      const config = readJson(target());
      const errors = configErrors(config);
      if (errors.length === 0 && flags.setup)
        errors.push(
          ...armDifferences({
            setup: readJson(required(flags, 'setup')),
            fixtures: installedFixtures(config, loadCorpus(CORPUS_ROOT)),
          }),
        );
      return {
        ok: errors.length === 0,
        errors,
        exitStatus: errors.length ? 1 : 0,
      };
    }
    case 'selftest': {
      const { runSelfTest } = await import('../../runner/src/selftest.mjs');
      return runSelfTest({
        stateDir: path.resolve(flags['state-dir'] ?? DEFAULT_STATE_DIR),
        config: armConfig(readJson(target()), 'control'),
      });
    }
    case 'run':
      return run(target(), flags);
    case 'stop': {
      const dir = target();
      readFrozen(dir);
      fs.writeFileSync(path.join(dir, STOP_FILE), '');
      return { stopRequested: dir };
    }
    case 'status':
      return status(target());
    case 'check':
      return conclude(target());
    default:
      throw new Error(
        `unknown command ${command ?? ''} (pack, bind, closure, images, validate, selftest, run, stop, status, check; default runs root ${DEFAULT_PROVIDER_RUNS_ROOT})`,
      );
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).then(
    ({ exitStatus, ...out }) => {
      process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
      process.exitCode = exitStatus ?? 0;
    },
    (error) => {
      process.stderr.write(`qualify: ${error.message}\n`);
      process.exitCode = 1;
    },
  );
}
