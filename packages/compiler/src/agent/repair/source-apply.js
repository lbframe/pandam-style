/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { CandidateInputError } from '../../project/candidate/identity.js';
import { classifyError } from '../../protocol/envelope.js';
import { applyRetainedRepair, repairRequestDigest } from './apply.js';
import { openSourceDisk } from './source-disk.js';
import { checkedRepairSource } from '../source-authority.js';
import { createSourceJournal } from './source-journal.js';
import { SourceStoreError } from './source-write-adapter.js';

const NOT_OBSERVED = Object.freeze({
  revision: null,
  ok: null,
  publication: 'not-observed',
  generationId: null,
});

const FILE_STATES = {
  before: 'not-written',
  after: 'written',
  different: 'changed',
  missing: 'missing',
};

/**
 * What a journal receipt says about the sources, file by file. It is about the
 * moment of the receipt: later edits do not change it.
 */
export function sourceState(receipt) {
  const { status, completed, conflictPath, inFlight, paths } = receipt;
  const files = paths.map((path) => ({
    path,
    state: completed.includes(path)
      ? 'written'
      : path === inFlight?.path
        ? FILE_STATES[inFlight.observed]
        : path === conflictPath
          ? 'changed'
          : 'not-written',
  }));
  const written = files.filter((file) => file.state === 'written').length;
  return {
    state:
      status === 'applied' || written === files.length
        ? 'applied'
        : written === 0
          ? 'not-applied'
          : 'interrupted',
    files,
  };
}

/**
 * Puts back the file that a crash left without its name. A host calls it when
 * its definition is missing: it cannot load it, so it has no binding yet. The
 * journal then holds what the next binding reports. Never throws: the host
 * reads the file again and has its own error for a file that is not there.
 */
export async function restoreInterruptedSource(paths) {
  try {
    const adapter = openSourceDisk(paths, { create: false });
    if (adapter != null) await createSourceJournal(adapter).recover();
  } catch {
    // Another owner holds the store, or the store cannot be read.
  }
}

/**
 * The compiler side of `repair.apply`, `extend.apply` and `migration.apply` for
 * one binding. `applySources` is the host's own step: it calls `write` in its queue, then takes the new revision,
 * validates it and publishes it as it does for a saved source. So the write and
 * the watcher events that it causes give one revision.
 */
export function createRepairApply({ session, hooks, bindingOf, applySources }) {
  const { rootDir, outDir } = hooks.paths();
  const openDisk = (create) => {
    try {
      return openSourceDisk({ rootDir, outDir }, { create });
    } catch {
      throw new SourceStoreError('source-store-failed');
    }
  };

  // One owner step for each file: does the current revision, valid or not, hold
  // the bytes on disk? The host then has nothing to do for a watcher event.
  const holds = (file) => hooks.sourceCurrent(file);

  // After a failure that could follow a write, only the journal knows.
  async function stateAfter(journal, requestDigest, error) {
    if (error?.began !== true) throw error;
    const receipt = await journal.recover().catch(() => {
      throw error;
    });
    if (receipt?.requestDigest === requestDigest) return receipt;
    // The intent never reached the journal, so no source was touched.
    error.began = false;
    throw error;
  }

  // The host has loaded the edited definition itself. Is it the checked one?
  // Null when a later revision is current already.
  async function definitionDiffers(expected, revision) {
    try {
      const { definitionVersion } = await hooks.candidateBase(revision);
      return definitionVersion !== expected;
    } catch {
      return null;
    }
  }

  async function run(
    { rev, proposalId, scope, planDigest },
    { capability, beforeStart },
    name = 'repair.apply',
  ) {
    const checked =
      name === 'extend.apply'
        ? checkedRepairSource(session, bindingOf(), name).resolveCandidate(
            proposalId,
          )
        : null;
    let receipt = null;
    let failure = null;
    let journal = null;
    async function write() {
      try {
        beforeStart?.();
        const adapter = openDisk(true);
        journal = createSourceJournal(adapter);
        receipt = await applyRetainedRepair(
          { session, binding: bindingOf(), adapter },
          { rev, candidateId: proposalId, scope, planDigest, capability },
          name,
        ).catch((error) =>
          stateAfter(
            journal,
            repairRequestDigest(proposalId, name, planDigest),
            error,
          ),
        );
      } catch (error) {
        failure = error;
      }
      // A repeated request has its outcome, or belongs to an earlier owner,
      // whose sources this owner has read since.
      const written =
        failure == null &&
        receipt.replayed !== true &&
        receipt.paths !== undefined
          ? sourceState(receipt)
              .files.filter((file) => file.state === 'written')
              .map((file) => file.path)
          : [];
      return { files: written, holds };
    }

    let observed = null;
    try {
      observed = await applySources(write);
    } catch {
      // The error of the host can quote a source, so nothing of it is kept.
    }
    if (failure != null) throw failure;
    if (receipt?.status === 'recovery-required')
      return { previous: sourceState(receipt.previous) };
    // The host ended, or is not ready, and never called `write`.
    if (receipt?.paths === undefined)
      throw new CandidateInputError('host-unavailable');
    if (receipt.replayed !== true && observed?.ok && checked != null)
      observed = {
        ...observed,
        definitionDiffers: await definitionDiffers(
          checked.definitionCheck.version,
          observed.revision,
        ),
      };
    if (receipt.replayed !== true)
      receipt =
        (await journal
          .settle(receipt, observed ?? NOT_OBSERVED)
          .catch(() => null)) ?? receipt;
    return {
      ...sourceState(receipt),
      outcome: receipt.outcome ?? NOT_OBSERVED,
    };
  }

  return Object.freeze({
    available: typeof applySources === 'function',
    run,
    /**
     * For the start of an owner: ends what a crash cut, and says so once. An
     * outcome that nobody recorded counts as cut too.
     */
    async recover() {
      try {
        const adapter = openDisk(false);
        if (adapter == null) return null;
        const journal = createSourceJournal(adapter);
        const receipt = await journal.recover();
        if (receipt?.paths === undefined || receipt.outcome !== undefined)
          return null;
        const report = sourceState(receipt);
        await journal.settle(receipt, NOT_OBSERVED);
        return report;
      } catch (error) {
        return {
          reason:
            error instanceof SourceStoreError
              ? error.reason
              : classifyError(error).reason,
        };
      }
    },
  });
}
