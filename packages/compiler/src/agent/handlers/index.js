/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { context } from '../context/handler.js';
import { query, queryUsages } from '../discovery/handler.js';
import {
  auditCompute,
  auditMaterialize,
  auditRead,
  auditReadEvidence,
} from './audit.js';
import { check } from './check.js';
import { checksList, checksRun } from './application-checks.js';
import { candidateOperation } from './candidate.js';
import { cssCapabilities } from './css-capabilities.js';
import { describe } from './describe.js';
import { auditPlan, discover } from './discover.js';
import {
  extensionApply,
  extensionCheck,
  extensionPropose,
  extensionRequest,
  extensionResult,
} from './extension.js';
import { impact } from './impact.js';
import { migrationApply, migrationPlan } from './migration.js';
import { measurementCollect } from './measurement.js';
import { installApply, installPlan } from './install.js';
import {
  diagnosticsAffected,
  diagnosticsCandidates,
  diagnosticsCompare,
} from './lists.js';
import { protocolOperations } from './operations.js';
import { publish } from './publish.js';
import { recordsRead } from './records.js';
import { repairApply, repairPropose, repairSimulate } from './repair.js';
import { sessionAttach } from './session-attach.js';
import { sessionClose } from './session-close.js';
import { sessionOpen } from './session-open.js';
import { sessionStatus } from './status.js';

/**
 * The handlers of the implemented operations. A registry entry is
 * `implemented` exactly when its name is a key here (§3.2.3 rule 2); a
 * planned entry has none, so it cannot run (I2).
 */
export const HANDLERS = Object.freeze({
  'protocol.operations': protocolOperations,
  'session.status': sessionStatus,
  'session.attach': sessionAttach,
  'session.open': sessionOpen,
  'session.close': sessionClose,
  discover,
  check,
  publish,
  'candidate.create': candidateOperation('create'),
  'candidate.check': candidateOperation('check'),
  'candidate.read': candidateOperation('read'),
  'candidate.cancel': candidateOperation('cancel'),
  'candidate.discard': candidateOperation('discard'),
  'repair.propose': repairPropose,
  'repair.simulate': repairSimulate,
  'repair.apply': repairApply,
  'checks.list': checksList,
  'checks.run': checksRun,
  'css.capabilities': cssCapabilities,
  describe,
  query,
  'query.usages': queryUsages,
  context,
  impact,
  'diagnostics.candidates': diagnosticsCandidates,
  'diagnostics.compare': diagnosticsCompare,
  'diagnostics.affected': diagnosticsAffected,
  'records.read': recordsRead,
  'audit.plan': auditPlan,
  'audit.read': auditRead,
  'audit.read.evidence': auditReadEvidence,
  'audit.compute': auditCompute,
  'audit.materialize': auditMaterialize,
  'extend.request': extensionRequest,
  'extend.propose': extensionPropose,
  'extend.check': extensionCheck,
  'extend.apply': extensionApply,
  'extend.result': extensionResult,
  'install.plan': installPlan,
  'install.apply': installApply,
  'migration.plan': migrationPlan,
  'migration.apply': migrationApply,
  'measurement.collect': measurementCollect,
});
