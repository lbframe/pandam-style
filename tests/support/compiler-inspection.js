/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// Private oracle/test access. This module is bundled to a CJS file by the
// compiler build, outside the published package and its export map.
export { resourceKinds } from '../../packages/compiler/src/design-system/policy/composite-forms.js';
export { compareRepair } from '../../packages/compiler/src/project/candidate/target-data-entry.js';
export { prepareDiagnosticRepairProposals } from '../../packages/compiler/src/agent/repair/diagnostic-proposals.js';
export {
  checkedRepairSource,
  retainCheckedRepair,
} from '../../packages/compiler/src/agent/binding.js';
export {
  prepareRepairProposal,
  simulateRepairProposal,
} from '../../packages/compiler/src/agent/repair/simulation.js';
export {
  assertCoverageConsistency,
  buildProject,
  collectCoveredFiles,
  createCompilerSession,
  coverageGapDiagnostics,
  relativeToCwd,
  walkFiles,
} from '../../packages/compiler/src/project/session/fresh.js';
export { compileFile } from '../../packages/compiler/src/frontend/babel/compile-file.js';
export {
  captureTargetDataPackages,
  dataPackages,
  verifyTargetProjection,
} from '../../packages/compiler/src/targets/resolve.js';
export {
  createPatternIR,
  patternEmissions,
  patternStyles,
  PATTERN_IDS,
  PATTERN_CATALOG,
} from '../../packages/compiler/src/design-system/patterns/compile.js';
export { OPTIONAL_PATTERN_IDS } from '../../packages/compiler/src/design-system/patterns/optional.js';
export {
  beginGeneration,
  digestOfTree,
  readPublishedGenerationMembers,
  withGeneration,
} from '../../packages/compiler/src/artifacts/publication/transaction.js';
export { generateDesignSystemModule } from '../../packages/compiler/src/artifacts/javascript/design-module.js';
export { generateDesignSystemDeclarations } from '../../packages/compiler/src/artifacts/types/design-declarations.js';
export {
  createArtifactSet,
  designDeclarationFile,
  validateArtifactSet,
  withDesignSystemCssIdentity,
} from '../../packages/compiler/src/artifacts/metadata/artifact-set.js';
export { buildDesignSystem } from '../../packages/compiler/src/design-system/registry/build-system.js';
export { toRuntimeRefs } from '../../packages/compiler/src/artifacts/javascript/refs.js';
export { composeDefinition } from '../../packages/compiler/src/design-system/registry/packages.js';
export { conditionForm } from '../../packages/compiler/src/design-system/policy/conditions.js';
export { markerRef } from '../../packages/compiler/src/design-system/policy/markers.js';
export { readDefinitionModule } from '../../packages/compiler/src/project/candidate/definition-module.js';
export { publicVocabularyDelta } from '../../packages/compiler/src/design-system/semantics/vocabulary-delta.js';
export { definitionFingerprints } from '../../packages/compiler/src/design-system/semantics/fingerprints.js';
export {
  candidateDomainOf,
  createCanonicalDesignSystemSnapshot,
  repairDomainOf,
  runtimeProjectionOf,
} from '../../packages/compiler/src/design-system/registry/snapshot.js';
export {
  buildRegistry,
  registryDigest,
} from '../../packages/compiler/src/design-system/registry/index.js';
export {
  descriptorKeys,
  descriptorOf,
  ENFORCED_FIELDS,
  grammarOf,
  platformExtensions,
} from '../../packages/compiler/src/design-system/policy/descriptors.js';
export {
  domainOfCssFor,
  effectiveDomain,
  effectivePropertiesOf,
  normalizePropertyDomains,
  propertyRow,
  refusalReason,
  CSS_WIDE_KEYWORDS,
} from '../../packages/compiler/src/design-system/policy/domains.js';
export { recognizedProperty } from '../../packages/compiler/src/design-system/policy/recognized.js';
// CE-02.2: the grammar subset, numeric literals and token numeric facts.
export {
  compileGrammar,
  numericConstraint,
} from '../../packages/compiler/src/design-system/policy/grammar.js';
export {
  checkNumericLiteral,
  isCanonicalSpelling,
  FRACTION_DIGITS,
  MAGNITUDE,
} from '../../packages/compiler/src/design-system/policy/literals.js';
export {
  numericFactsOfValue,
  numericFactsOf,
  tokenUseVerdicts,
  useContextsOf,
  tokenValueRefusal,
  NON_FINITE,
} from '../../packages/compiler/src/design-system/policy/numeric-facts.js';
export { unitsOfType } from '../../packages/compiler/src/targets/units.js';
export {
  unsafeValueClass,
  authorTextInspector,
  APPROVED_FUNCTIONS,
} from '../../packages/compiler/src/design-system/policy/value-safety.js';
// Engine tables the descriptor parity tests compare against (CE-02.3 owns
// rewiring the engine to the descriptors).
export { default as flatMapExpandedShorthands } from '../../packages/compiler/src/engine/atomic/preprocess-rules/index.js';
export { default as generateLTR } from '../../packages/compiler/src/engine/atomic/direction/generate-ltr.js';
export {
  defineRecipe,
  isStyleRef,
} from '../../packages/compiler/src/design-system/recipes/compile.js';
export {
  compileStyles,
  compileTokens,
  renderCss,
} from '../../packages/compiler/src/engine/lowering/styles.js';
export { pandamstyleBabelPlugin } from '../../packages/compiler/src/frontend/babel/plugin.js';
export {
  createUsageContext,
  readModuleFacts,
  resolvePmsAccess,
  REQUIRED_HELPERS,
} from '../../packages/compiler/src/frontend/babel/evaluate.js';
export {
  createFilesystemWatcher,
  createChangeJournal,
  generationScratchPaths,
} from '../../packages/compiler/src/hosts/watcher/index.js';
export {
  Codes,
  PmsError,
  diagnostic,
} from '../../packages/compiler/src/protocol/diagnostics.js';
export {
  buildAgentResult,
  buildCoverageReport,
  coverageSummary,
  machineDiagnostic,
  AGENT_RESULT_KIND,
  AGENT_RESULT_SCHEMA_VERSION,
  BUILD_REPORT_KIND,
  BUILD_REPORT_SCHEMA_VERSION,
  COVERAGE_REPORT_FILE,
  COVERAGE_REPORT_KIND,
  COVERAGE_REPORT_SCHEMA_VERSION,
  DEFAULT_AFFECTED_ENTRY_LIMIT,
  DEFAULT_CANDIDATE_LIMIT,
} from '../../packages/compiler/src/protocol/diagnostics-result.js';
export {
  clearModuleCache,
  clearModuleOverlay,
  moduleEdgesOf,
  moduleGraphCacheStats,
  moduleSummaryOfCode,
  moduleSummaryOfFile,
  resolveDesignSystemModule,
  resolveRelativeFile,
  DESIGN_SYSTEM_MARKER,
} from '../../packages/compiler/src/project/graph/resolution.js';
export {
  createCoverageGraph,
  coverageGraphStats,
  refreshCoverageClosure,
  verifyCoverageGraph,
} from '../../packages/compiler/src/project/graph/coverage.js';
export { createCssState } from '../../packages/compiler/src/project/css-state/index.js';
export {
  DIRTY_INPUT_MODES,
  explicitAgentProvider,
  fullScanProvider,
  normalizeMutationTransaction,
  resolveProvider,
} from '../../packages/compiler/src/project/mutations/transaction.js';
export { createProjectSession } from '../../packages/compiler/src/project/session/index.js';
export { createProjectSession as createPublicProjectSession } from '../../packages/compiler/src/api/project.js';
export { projectServiceResourceStats } from '../../packages/compiler/src/api/project.js';
export { createHostBridge } from '../../packages/compiler/src/api/host.js';
export {
  preflightMigrationApply,
  prepareMigrationBatch,
} from '../../packages/compiler/src/agent/migration/batch.js';
export { mintCapability } from '../../packages/compiler/src/agent/capabilities.js';
export {
  Provenance,
  isAdmitted,
  provenanceOf,
} from '../../packages/compiler/src/semantics/provenance/index.js';
export {
  token,
  mintTokenRef,
  tokenPathOf,
} from '../../packages/compiler/src/design-system/tokens/ref.js';
export {
  count,
  installPerfCollector,
  perfCollector,
  perfMetricNames,
  perfNow,
  perfSnapshot,
  phase,
  setPerfEngineName,
  workEliminated,
} from '../../packages/compiler/src/observability/metrics.js';
export { defaultOptions as engineDefaultOptions } from '../../packages/compiler/src/engine/ordering/defaults.js';
export {
  addAncestorSelector,
  addSpecificityLevel,
  createRuleComparator,
  layerHeader,
  logicalFloatVars,
  lowerAtomicStyles,
  liveVariables,
  liveVariablesOf,
  lowerTokenVariables,
  normalizeEngineOptions,
  processStylexRules,
  projectTheme,
  splitConstantRules,
  transformRuleEntry,
  variableNames,
  variablesReadBy,
} from '../../packages/compiler/src/engine/index.js';
export { evaluateStaticExpression } from '../../packages/compiler/src/frontend/babel/static-evaluator.js';
export { createPassState } from '../../packages/compiler/src/frontend/babel/pass-state.js';
export { conformanceDefinition } from '../fixtures/design-systems/conformance.js';
// CE-01.1 targets: pure resolution, catalog, outcome and evaluation functions.
export * as targets from '../../packages/compiler/src/targets/index.js';
// AG-01.1 agent layer: reachable from this private bundle only, never from a
// published entry (design note §3.1, §5.3).
export { createAgentBinding } from '../../packages/compiler/src/agent/binding.js';
export { candidateScopeOf } from '../../packages/compiler/src/agent/binding.js';
export {
  applyCheckedCandidate,
  applyRetainedRepair,
} from '../../packages/compiler/src/agent/repair/apply.js';
export { createSourceWriteAdapter } from '../../packages/compiler/src/agent/repair/source-write-adapter.js';
export {
  LEXICAL_VERSION,
  tableOf,
} from '../../packages/compiler/src/agent/discovery/index.js';
export {
  compareMatches,
  queryVocabulary,
} from '../../packages/compiler/src/agent/discovery/query.js';
export {
  createRegistry,
  envelopeSchema,
  universalErrors,
  schemaFailureReason,
  EFFECT_KINDS,
  EFFECT_DETAILS,
  GRANT_EFFECTS,
  PRECONDITIONS,
  REGISTRY,
  REGISTRY_ENTRIES,
  REQUEST_FAILURE_REASONS,
} from '../../packages/compiler/src/agent/registry.js';
export {
  compileSchema,
  maxJsonBytes,
  validateSchema,
  SCHEMA_KEYWORDS,
  FORMATS,
} from '../../packages/compiler/src/agent/schema.js';
export {
  snapshotRequest,
  DEFAULT_REQUEST_LIMITS,
} from '../../packages/compiler/src/agent/snapshot.js';
export {
  GRANTS,
  DENIAL_REASONS,
} from '../../packages/compiler/src/agent/capabilities.js';
export { HANDLERS as AGENT_HANDLERS } from '../../packages/compiler/src/agent/handlers/index.js';
export { describeOperations } from '../../packages/compiler/src/agent/handlers/operations.js';
export { generateOperationTypes } from '../../packages/compiler/src/agent/codegen.js';
// AG-02.1 owner bridge and workspace binding: private bundle only (§3.1).
export {
  startOwnerBridge,
  BRIDGE_GRANTS,
  START_REFUSALS,
} from '../../packages/compiler/src/agent/bridge/server.js';
export {
  advertisedOwners,
  attachableOwner,
  connectOwner,
} from '../../packages/compiler/src/agent/bridge/client.js';
// AG-02.1 standalone ownership. `workspace.js` reaches this module through a
// dynamic `import()` only; exporting it here keeps this bundle one chunk.
export * as standalone from '../../packages/compiler/src/agent/standalone.js';
export { createWorkspaceBinding } from '../../packages/compiler/src/agent/workspace.js';
export * as agentClientSdk from '../../packages/compiler/src/agent/client-sdk.js';
export * as bridgeFrames from '../../packages/compiler/src/agent/bridge/frames.js';
export * as bridgeDescriptor from '../../packages/compiler/src/agent/bridge/descriptor.js';
export * as bridgeRuntimeDir from '../../packages/compiler/src/agent/bridge/runtime-dir.js';
export * as bridgeHandshake from '../../packages/compiler/src/agent/bridge/handshake.js';
export { WORKSPACE_OPERATIONS } from '../../packages/compiler/src/agent/registry.js';
// AG-06.1: the contract table and the projection of one diagnostic.
export { diagnosticContractKeys } from '../../packages/compiler/src/protocol/diagnostic-contracts.js';
export { protocolDiagnostic } from '../../packages/compiler/src/protocol/diagnostics-result-v1.js';
export {
  AgentCodes,
  canonicalJson,
  classifyError,
  classifyVerdict,
  recordInfo,
  INVALID_REVISION_OUTCOMES,
  OUTCOMES,
} from '../../packages/compiler/src/protocol/envelope.js';
export {
  AGENT_SESSION_HOOKS,
  discoveryInputOf,
} from '../../packages/compiler/src/api/project.js';
export { contextIdentityOf } from '../../packages/compiler/src/agent/context/identity.js';
export { createContextStore } from '../../packages/compiler/src/agent/context/store.js';
export {
  createApplicationCheckCollector,
  declareApplicationChecks,
  restoreInterruptedSource,
} from '../../packages/compiler/src/api/agent.js';
export { assessCheckEvidence } from '../../packages/compiler/src/agent/evidence.js';
export { runProgram } from '../../packages/compiler/src/agent/application-checks/process.js';
export { projectCheckResult } from '../../packages/compiler/src/agent/application-checks/projection.js';
// AG-01.2 §5.2: the anchored audit step hook, for the injection matrix only.
export { setAuditStepHook } from '../../packages/compiler/src/project/session/index.js';
// AG-03.1 semantic vocabulary metadata.
export {
  ownDefinitionOf,
  snapshotDefinition,
} from '../../packages/compiler/src/design-system/registry/ingress.js';
export {
  META_CAPS,
  canonicalSize,
  collectMetaInputs,
  plainJson,
  readPlainData,
  snapshotMetadata,
} from '../../packages/compiler/src/design-system/semantics/snapshot.js';
export {
  FIELDS,
  stringClassOf,
  textReason,
} from '../../packages/compiler/src/design-system/semantics/schema.js';
export {
  normalizeForNames,
  replacementCycles,
} from '../../packages/compiler/src/design-system/semantics/references.js';
export {
  privateEntityOrder,
  resolvePrivateEntity,
} from '../../packages/compiler/src/design-system/semantics/diagnostics.js';
export {
  declaresExamples,
  isEmptySemantics,
  semanticEntities,
  ownFields,
} from '../../packages/compiler/src/design-system/semantics/build.js';
export { semanticsViewOf } from '../../packages/compiler/src/design-system/semantics/views.js';
export {
  addressKey,
  canonicalAddress,
} from '../../packages/compiler/src/design-system/semantics/schema.js';
