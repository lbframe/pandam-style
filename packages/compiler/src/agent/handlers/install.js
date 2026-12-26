/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import compilerManifest from '../../../package.json' with { type: 'json' };
import { Codes } from '../../protocol/diagnostics.js';
import { AgentCodes, AgentError } from '../../protocol/envelope.js';
import { anchoringAvailable, canonicalPath } from '../bridge/runtime-dir.js';
import { configFiles, observePackageVersion, readRegular } from './discover.js';

const C = fs.constants;
const TARGET = 'vite.config.mjs';
const DEFINITION = 'design.pandamstyle.config.mjs';
const SOURCE_ROOT = 'src/pandamstyle';
const CONFIG = `import { pandamstyle } from '@pandamstyle/vite';

export default {
  plugins: [
    pandamstyle({
      definition: './${DEFINITION}',
      roots: ['./${SOURCE_ROOT}'],
      outDir: './.pandamstyle',
    }),
  ],
};
`;
const BUILD_SCRIPT = 'build';
const PACKAGES = {
  vite: '8.3.1',
  '@pandamstyle/core': compilerManifest.version,
  '@pandamstyle/compiler': compilerManifest.version,
  '@pandamstyle/vite': compilerManifest.version,
};
const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');
const configDigest = sha256(CONFIG);
const stagingPath = (planId) => `.pms-install-${planId}.tmp`;
const noFollow = { follow: false };
const blocked = (reason) => ({ state: 'unconfigured', reason });
const unsupported = (reason) => ({ state: 'unsupported', reason });

function failure(outcome, code, reason) {
  return new AgentError({ outcome, code, reason, stage: 'execution' });
}

function notSupported(reason) {
  return failure(
    'unsupported-capability',
    AgentCodes.OPERATION_UNSUPPORTED,
    reason,
  );
}

function stale() {
  return failure('stale-revision', Codes.STALE_REVISION, 'plan-stale');
}

function statIfPresent(file) {
  try {
    return fs.lstatSync(file, { bigint: true });
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
}

const identity = (stat) => [String(stat.dev), String(stat.ino)];

function jsonFile(project, name, limit) {
  const { status, data } = readRegular(
    path.join(project, name),
    limit,
    noFollow,
  );
  if (status !== 'observed') return {};
  try {
    return { value: JSON.parse(data.toString('utf8')), digest: sha256(data) };
  } catch {
    return {};
  }
}

function declaredVersion(manifest, name) {
  return manifest?.dependencies?.[name] ?? manifest?.devDependencies?.[name];
}

function qualifiedNode() {
  const [major, minor] = process.versions.node.split('.').map(Number);
  return (major === 22 && minor >= 12) || major === 24 || major === 26;
}

// Planning interprets only static declarations. The project still owns its
// definition module and the decision to launch a build that executes it.
function inspect(project, directory, projectIdentity) {
  const manifest = jsonFile(directory, 'package.json', 1048576);
  if (manifest.value?.scripts?.[BUILD_SCRIPT] !== 'vite build')
    return blocked('build-script-unconfigured');
  if (
    !qualifiedNode() ||
    declaredVersion(manifest.value, 'vite') !== PACKAGES.vite ||
    ['next', '@rsbuild/core', '@pandamstyle/next', '@pandamstyle/rsbuild'].some(
      (name) => declaredVersion(manifest.value, name) != null,
    )
  )
    return unsupported('host-unqualified');

  const manager = manifest.value.packageManager;
  const lock = jsonFile(directory, 'package-lock.json', 4194304);
  if (
    (manager != null &&
      (typeof manager !== 'string' || !manager.startsWith('npm@'))) ||
    ![2, 3].includes(lock.value?.lockfileVersion) ||
    [
      'npm-shrinkwrap.json',
      'yarn.lock',
      'pnpm-lock.yaml',
      'bun.lock',
      'bun.lockb',
    ].some((file) => statIfPresent(path.join(directory, file)) != null)
  )
    return blocked('lockfile-unconfigured');
  for (const [name, version] of Object.entries(PACKAGES)) {
    if (
      declaredVersion(manifest.value, name) !== version ||
      declaredVersion(lock.value.packages?.[''], name) !== version ||
      lock.value.packages?.[`node_modules/${name}`]?.version !== version ||
      observePackageVersion([directory], name).version !== version
    )
      return blocked('dependencies-unconfigured');
  }

  const definition = readRegular(
    path.join(directory, DEFINITION),
    1048576,
    noFollow,
  );
  if (definition.status !== 'observed')
    return blocked('definition-unconfigured');
  const source = statIfPresent(path.join(directory, 'src'))?.isDirectory()
    ? statIfPresent(path.join(directory, SOURCE_ROOT))
    : null;
  if (!source?.isDirectory()) return blocked('source-root-unconfigured');

  const configs = configFiles(directory).filter(({ role }) => role === 'vite');
  const existing = configs.find(({ path: file }) => file === TARGET);
  if (
    configs.some(({ path: file }) => file !== TARGET) ||
    (existing != null && existing.sha256 !== configDigest)
  )
    return unsupported('existing-host-config');

  // This is an identity of the installation inputs before a Project Service
  // revision exists. Exclude the target's presence so a lost receipt can be
  // reconciled if the intended bytes already exist.
  const fingerprint = sha256(
    JSON.stringify([
      project,
      projectIdentity,
      process.versions.node,
      manifest.digest,
      lock.digest,
      sha256(definition.data),
      identity(source),
      configDigest,
    ]),
  );
  return {
    state: existing == null ? 'ready' : 'integrated',
    fingerprint,
  };
}

// What an agent can act on. Any other cause stays `install-io-failed`.
function ioReason({ code, syscall }) {
  if (code === 'ENOSPC' || code === 'EDQUOT') return 'storage-full';
  if (code === 'EROFS') return 'project-read-only';
  const refused = code === 'EACCES' || code === 'EPERM';
  // The staging file exists already, so only the second name is refused.
  if (
    syscall === 'link' &&
    (refused || code === 'ENOTSUP' || code === 'EMLINK')
  )
    return 'hard-links-unavailable';
  if (!refused) return 'install-io-failed';
  return syscall === 'open' ? 'project-read-only' : 'project-unreadable';
}

function inProject(workspace, operation) {
  if (!anchoringAvailable()) throw notSupported('anchoring-unavailable');
  const project = canonicalPath(workspace.projectDir);
  let fd;
  try {
    fd = fs.openSync(project, C.O_RDONLY | C.O_DIRECTORY | C.O_NOFOLLOW);
    const directory = `/proc/self/fd/${fd}`;
    const holds = () => {
      try {
        return fs.readlinkSync(directory) === project;
      } catch {
        return false;
      }
    };
    if (!holds()) throw notSupported('anchoring-unavailable');
    const projectIdentity = identity(fs.fstatSync(fd, { bigint: true }));
    return operation({
      directory,
      holds,
      inspect: () => inspect(project, directory, projectIdentity),
    });
  } catch (error) {
    if (error instanceof AgentError) throw error;
    throw failure(
      'internal-error',
      AgentCodes.INTERNAL,
      fd == null ? 'project-unreadable' : ioReason(error),
    );
  } finally {
    if (fd != null) fs.closeSync(fd);
  }
}

export function installPlan({ input, workspace, beforeStart }) {
  beforeStart?.();
  if (input.host !== 'vite' || input.mode !== 'build')
    throw notSupported('host-unqualified');
  return inProject(workspace, (project) => {
    const plan = project.inspect();
    if (plan.state === 'unsupported') throw notSupported(plan.reason);
    if (plan.state === 'unconfigured')
      return { identities: null, result: { plan } };
    const planId = crypto.randomUUID();
    return {
      identities: null,
      result: {
        plan: {
          state: plan.state,
          planId,
          planDigest: planDigest(plan, planId),
          plannedWrites: plan.state === 'ready' ? [TARGET] : [],
          stagingFile: plan.state === 'ready' ? stagingPath(planId) : null,
          buildScript: BUILD_SCRIPT,
        },
      },
    };
  });
}

function planDigest(plan, planId) {
  return sha256(JSON.stringify([plan.fingerprint, planId]));
}

function matches(plan, input) {
  return (
    plan.fingerprint != null &&
    planDigest(plan, input.planId) === input.planDigest
  );
}

// Both names of the published file. A process that stopped after the link left
// them behind, and the target keeps every byte when the staging name goes.
function removePublishedStaging(target, temporary) {
  const published = statIfPresent(target);
  const left = statIfPresent(temporary);
  if (
    published != null &&
    left?.dev === published.dev &&
    left.ino === published.ino
  )
    fs.unlinkSync(temporary);
}

export function installApply({ input, workspace, beforeStart }) {
  const staging = stagingPath(input.planId);
  // The scope is the reviewed one: these two paths, without another path.
  if (
    input.scope.length !== 2 ||
    !input.scope.includes(TARGET) ||
    !input.scope.includes(staging)
  )
    throw failure(
      'constraint-violation',
      AgentCodes.ACCESS_DENIED,
      'out-of-scope',
    );
  return inProject(
    workspace,
    ({ directory, holds, inspect: inspectCurrent }) => {
      const plan = inspectCurrent();
      if (!matches(plan, input)) throw stale();
      const receipt = (written) => ({
        identities: null,
        result: {
          state: written.length ? 'applied' : 'already-integrated',
          receipt: {
            written,
            sha256: configDigest,
            planDigest: input.planDigest,
          },
        },
      });
      const target = path.join(directory, TARGET);
      const temporary = path.join(directory, staging);
      beforeStart?.();
      if (!holds()) throw stale();
      if (plan.state === 'integrated') {
        removePublishedStaging(target, temporary);
        return receipt([]);
      }

      let fd;
      try {
        fd = fs.openSync(
          temporary,
          C.O_WRONLY | C.O_CREAT | C.O_EXCL | C.O_NOFOLLOW,
          0o644,
        );
      } catch (error) {
        if (error?.code === 'EEXIST')
          throw failure(
            'constraint-violation',
            AgentCodes.ACCESS_DENIED,
            'staging-occupied',
          );
        throw error;
      }
      let stat = null;
      let changed = false;
      const ownsTemporary = () => {
        const current = statIfPresent(temporary);
        return (
          stat != null && current?.dev === stat.dev && current.ino === stat.ino
        );
      };
      try {
        stat = fs.fstatSync(fd, { bigint: true });
        fs.writeFileSync(fd, CONFIG);
        fs.fsyncSync(fd);
        const current = inspectCurrent();
        if (!holds() || !ownsTemporary() || !matches(current, input))
          throw stale();
        if (current.state === 'integrated') return receipt([]);
        beforeStart?.();
        // The link publishes whatever the name leads to now, so look at it last.
        const { status, data } = readRegular(
          temporary,
          CONFIG.length,
          noFollow,
        );
        changed =
          !ownsTemporary() ||
          status !== 'observed' ||
          sha256(data) !== configDigest;
        if (changed)
          throw failure(
            'constraint-violation',
            AgentCodes.ACCESS_DENIED,
            'staging-changed',
          );
        try {
          // A no-replace link publishes the complete file, even if a different
          // process creates the destination after the last inspection.
          fs.linkSync(temporary, target);
        } catch (error) {
          if (error?.code === 'EEXIST') throw stale();
          throw error;
        }
        return receipt([TARGET]);
      } finally {
        try {
          // Without its identity, the exclusive open is what names the file.
          // Another program wrote what it holds after a change, so that stays.
          if (!changed && (stat == null || ownsTemporary()))
            fs.unlinkSync(temporary);
        } finally {
          fs.closeSync(fd);
        }
      }
    },
  );
}
