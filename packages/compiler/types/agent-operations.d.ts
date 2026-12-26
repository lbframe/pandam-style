// Generated from the AG-01.1 operation registry by
// packages/compiler/src/agent/codegen.js. Do not edit: regenerate with
// PMS_UPDATE_AGENT_TYPES=1 and the agent contract suite.

/** A list record: a v1 diagnostic, candidate, affected entry or description, never reshaped. */
export type AgentRecord = { readonly [key: string]: unknown };

/** `candidate.create` (implemented, AG-07.1). */
export type CandidateCreateInput = {
  readonly rev: {
    readonly projectId: string;
    readonly sessionId: string;
    readonly revisionId: number;
  };
  readonly changes: ReadonlyArray<
    | {
        readonly kind: 'create';
        readonly path: string;
        readonly text: string;
      }
    | {
        readonly kind: 'delete';
        readonly path: string;
        readonly expectedSha256: string;
      }
    | {
        readonly kind: 'edit';
        readonly path: string;
        readonly expectedSha256: string;
        readonly edits: ReadonlyArray<{
          readonly start: number;
          readonly end: number;
          readonly text: string;
        }>;
      }
  >;
};
export type CandidateCreateOutput = {
  readonly receipt: {
    readonly candidateId: string;
    readonly state: 'created' | 'checking' | 'checked' | 'failed' | 'stale';
    readonly base: {
      readonly revision: {
        readonly projectId: string;
        readonly sessionId: string;
        readonly revisionId: number;
      };
      readonly designSystem: {
        readonly systemId: string;
        readonly registryDigest: string | null;
      };
      readonly baseDigest: string | null;
    };
    readonly changeHash: string;
    readonly inputDigest: string | null;
    readonly compilerDigest: string;
    readonly evidenceDigest: string | null;
    readonly payloadDigest: string | null;
  };
  readonly limits: {
    readonly capacity: number;
    readonly concurrency: number;
    readonly timeoutMs: number;
    readonly heapMb: number;
    readonly snapshotBytes: number;
    readonly resultBytes: number;
    readonly idleMs: number;
  };
};

/** `candidate.check` (implemented, AG-07.1). */
export type CandidateCheckInput = {
  readonly candidateId: string;
  readonly changeHash: string;
};
export type CandidateCheckOutput = {
  readonly receipt: {
    readonly candidateId: string;
    readonly state: 'created' | 'checking' | 'checked' | 'failed' | 'stale';
    readonly base: {
      readonly revision: {
        readonly projectId: string;
        readonly sessionId: string;
        readonly revisionId: number;
      };
      readonly designSystem: {
        readonly systemId: string;
        readonly registryDigest: string | null;
      };
      readonly baseDigest: string | null;
    };
    readonly changeHash: string;
    readonly inputDigest: string | null;
    readonly compilerDigest: string;
    readonly evidenceDigest: string | null;
    readonly payloadDigest: string | null;
  };
  readonly failure: string | null;
  readonly verdict: {
    readonly ok: boolean;
    readonly complete: boolean;
  } | null;
  readonly counts: {
    readonly diagnostics: number;
    readonly modules: number;
    readonly artifacts: number;
    readonly unconsumedChanges: number;
    readonly undeclared: number;
    readonly outsideRoot: number;
  };
  readonly records?: readonly AgentRecord[];
};

/** `candidate.read` (implemented, AG-07.1). */
export type CandidateReadInput = {
  readonly candidateId: string;
  readonly part:
    | 'summary'
    | 'diagnostics'
    | 'modules'
    | 'artifact'
    | 'unconsumedChanges'
    | 'undeclared';
  readonly page?: {
    readonly offset: number;
    readonly limit: number;
  };
};
export type CandidateReadOutput = {
  readonly receipt: {
    readonly candidateId: string;
    readonly state: 'created' | 'checking' | 'checked' | 'failed' | 'stale';
    readonly base: {
      readonly revision: {
        readonly projectId: string;
        readonly sessionId: string;
        readonly revisionId: number;
      };
      readonly designSystem: {
        readonly systemId: string;
        readonly registryDigest: string | null;
      };
      readonly baseDigest: string | null;
    };
    readonly changeHash: string;
    readonly inputDigest: string | null;
    readonly compilerDigest: string;
    readonly evidenceDigest: string | null;
    readonly payloadDigest: string | null;
  };
  readonly failure: string | null;
  readonly verdict: {
    readonly ok: boolean;
    readonly complete: boolean;
  } | null;
  readonly counts: {
    readonly diagnostics: number;
    readonly modules: number;
    readonly artifacts: number;
    readonly unconsumedChanges: number;
    readonly undeclared: number;
    readonly outsideRoot: number;
  };
  readonly records?: readonly AgentRecord[];
};

/** `candidate.cancel` (implemented, AG-07.1). */
export type CandidateCancelInput = {
  readonly candidateId: string;
};
export type CandidateCancelOutput = {
  readonly state: 'created' | 'checking' | 'checked' | 'failed' | 'stale';
};

/** `candidate.discard` (implemented, AG-07.1). */
export type CandidateDiscardInput = {
  readonly candidateId: string;
};
export type CandidateDiscardOutput = {
  readonly discarded: true;
};

/** `protocol.operations` (implemented, AG-01.1). */
export type ProtocolOperationsInput = {
  readonly protocolVersions?: readonly number[];
  readonly names?: readonly string[];
  readonly page?: {
    readonly offset: number;
    readonly limit: number;
  };
};
export type ProtocolOperationsOutput = {
  readonly protocol: 'pandamstyle-agent';
  readonly protocolVersion: 1;
  readonly views: ReadonlyArray<'compact' | 'detail'>;
  readonly limits: {
    readonly stringLengthUnit: 'json-utf8-bytes';
    readonly request: {
      readonly maxRequestBytes: number;
      readonly maxDepth: number;
      readonly maxStringBytes: number;
      readonly maxArrayItems: number;
    };
    readonly compact: {
      readonly maxResponseBytes: number;
      readonly recordCeiling: number;
      readonly floor: number;
      readonly frameMax: number;
      readonly pageLimit: number;
      readonly candidatesPerDiagnostic: number;
      readonly affectedEntries: number;
    };
    readonly detail: {
      readonly maxResponseBytes: number;
      readonly recordCeiling: number;
      readonly floor: number;
      readonly frameMax: number;
      readonly pageLimit: number;
      readonly candidatesPerDiagnostic: number;
      readonly affectedEntries: number;
    };
  };
  readonly vocabularies: {
    readonly grants: ReadonlyArray<
      | 'consult'
      | 'publish'
      | 'mutate-sources'
      | 'extend-design-system'
      | 'materialize-audit'
      | 'load-config'
      | 'manage-session'
      | 'simulate'
      | 'run-checks'
    >;
    readonly effects: ReadonlyArray<
      | 'reads-registry'
      | 'reads-sources'
      | 'reads-generated'
      | 'computes'
      | 'session-state'
      | 'session-lifecycle'
      | 'schedules'
      | 'writes-generated'
      | 'writes-audit'
      | 'writes-sources'
      | 'executes-config'
      | 'reads-owner-descriptors'
      | 'candidate-state'
      | 'executes-check'
    >;
    readonly outcomes: ReadonlyArray<
      | 'success'
      | 'invalid-input'
      | 'constraint-violation'
      | 'unsupported-capability'
      | 'denied-access'
      | 'stale-revision'
      | 'cancelled'
      | 'internal-error'
      | 'owner-required'
      | 'limit-exceeded'
    >;
    readonly stages: ReadonlyArray<'request' | 'bootstrap' | 'execution'>;
    readonly retry: ReadonlyArray<'never' | 'after-refresh' | 'same-request'>;
  };
  readonly granted: ReadonlyArray<
    | 'consult'
    | 'publish'
    | 'mutate-sources'
    | 'extend-design-system'
    | 'materialize-audit'
    | 'load-config'
    | 'manage-session'
    | 'simulate'
    | 'run-checks'
  > | null;
  readonly page: {
    readonly kind: 'pandamstyle-agent-page';
    readonly list:
      | 'diagnostics'
      | 'diagnostic-comparison'
      | 'candidates'
      | 'affected'
      | 'bootstrap'
      | 'operations'
      | 'audit-entries'
      | 'entities'
      | 'matches'
      | 'usages'
      | 'context'
      | 'context-changes'
      | 'usage-sites'
      | 'shared-definition-impact'
      | 'css-capabilities'
      | 'repairs'
      | 'vocabulary-changes';
    readonly offset: number;
    readonly records: readonly AgentRecord[];
    readonly total: number;
    readonly withheld: ReadonlyArray<{
      readonly address:
        | {
            readonly kind: 'diagnostic';
            readonly index: number;
          }
        | {
            readonly kind: 'candidate';
            readonly domain:
              | {
                  readonly kind: 'category-index';
                  readonly index: number;
                }
              | {
                  readonly kind: 'category';
                  readonly category: string;
                }
              | {
                  readonly kind: 'from-diagnostic';
                  readonly index: number;
                  readonly list?: 'expected' | 'fix';
                  readonly fix?: 0;
                };
            readonly index: number;
          }
        | {
            readonly kind: 'affected';
            readonly index: number;
          }
        | {
            readonly kind: 'bootstrap';
            readonly index: number;
          }
        | {
            readonly kind: 'audit-entry';
            readonly index: number;
          }
        | {
            readonly kind: 'entity';
            readonly index: number;
          }
        | {
            readonly kind: 'usage';
            readonly entity: number;
            readonly index: number;
          }
        | {
            readonly kind: 'usage-site';
            readonly entityIndex: number;
            readonly index: number;
          }
        | {
            readonly kind: 'impact-record';
            readonly entityIndex: number;
            readonly index: number;
          }
        | {
            readonly kind: 'css-capability';
            readonly index: number;
          }
        | {
            readonly kind: 'match';
            readonly text?: string;
            readonly filter?: {
              readonly kinds?: ReadonlyArray<
                | 'token'
                | 'recipe'
                | 'slot'
                | 'variant'
                | 'value'
                | 'condition'
                | 'theme'
                | 'pattern'
              >;
              readonly category?:
                | {
                    readonly kind: 'category-index';
                    readonly index: number;
                  }
                | {
                    readonly kind: 'category';
                    readonly category: string;
                  };
              readonly property?: {
                readonly key: string;
                readonly show?: 'compatible' | 'all';
              };
              readonly role?: string;
              readonly relatedTo?:
                | {
                    readonly kind: 'index';
                    readonly index: number;
                  }
                | {
                    readonly kind: 'address';
                    readonly address:
                      | {
                          readonly system: true;
                        }
                      | {
                          readonly token: string;
                        }
                      | {
                          readonly recipe: string;
                        }
                      | {
                          readonly recipe: string;
                          readonly slot: string;
                        }
                      | {
                          readonly recipe: string;
                          readonly variant: string;
                        }
                      | {
                          readonly recipe: string;
                          readonly variant: string;
                          readonly value: string;
                        }
                      | {
                          readonly theme: string;
                        }
                      | {
                          readonly condition: string;
                        }
                      | {
                          readonly pattern: string;
                        }
                      | {
                          readonly property: string;
                        };
                  };
              readonly component?: {
                readonly module: string;
                readonly export?: string;
              };
              readonly deprecation?: 'include' | 'exclude' | 'only';
              readonly usage?: {
                readonly state: 'used' | 'unused';
                readonly file?: string;
              };
            };
            readonly index: number;
          }
        | {
            readonly kind: 'context-item';
            readonly section:
              | 'violation'
              | 'contract'
              | 'capability'
              | 'import'
              | 'verification'
              | 'guidance'
              | 'example'
              | 'convention';
            readonly subject:
              | {
                  readonly diagnostic: number;
                }
              | {
                  readonly entity: number;
                }
              | {
                  readonly step: number;
                }
              | {
                  readonly entity: number;
                  readonly example: number;
                }
              | {
                  readonly file: number;
                }
              | {
                  readonly file: number;
                  readonly entity: number;
                };
            readonly selection: {
              readonly class: 'essential' | 'supporting';
              readonly via:
                | 'diagnostic-input'
                | 'scope'
                | 'entity-input'
                | 'parent'
                | 'always'
                | 'file-input'
                | 'file-usage'
                | 'objective'
                | 'of-selected'
                | 'neighbours';
            };
          }
        | {
            readonly kind: 'context-change';
            readonly change: 'added' | 'updated' | 'invalidated';
            readonly effect: 'references' | 'metadata' | 'behaviour';
            readonly index: number;
            readonly base?: number;
            readonly section:
              | 'violation'
              | 'contract'
              | 'capability'
              | 'import'
              | 'verification'
              | 'guidance'
              | 'example'
              | 'convention';
            readonly subject:
              | {
                  readonly diagnostic: number;
                }
              | {
                  readonly entity: number;
                }
              | {
                  readonly step: number;
                }
              | {
                  readonly entity: number;
                  readonly example: number;
                }
              | {
                  readonly file: number;
                }
              | {
                  readonly file: number;
                  readonly entity: number;
                };
            readonly selection: {
              readonly class: 'essential' | 'supporting';
              readonly via:
                | 'diagnostic-input'
                | 'scope'
                | 'entity-input'
                | 'parent'
                | 'always'
                | 'file-input'
                | 'file-usage'
                | 'objective'
                | 'of-selected'
                | 'neighbours';
            };
          }
        | {
            readonly kind: 'candidate-record';
            readonly part:
              | 'diagnostics'
              | 'modules'
              | 'artifact'
              | 'unconsumedChanges'
              | 'undeclared';
            readonly index: number;
          };
      readonly code?: string;
      readonly severity?: 'error' | 'warning' | 'info';
      readonly bytes: number;
      readonly sha256: string;
    }>;
  };
};

/** `session.status` (implemented, AG-01.1). */
export type SessionStatusInput = Record<string, never>;
export type SessionStatusOutput = {
  readonly initialized: boolean;
  readonly owner: {
    readonly kind: 'attached' | 'standalone';
    readonly host:
      | 'vite'
      | 'rsbuild'
      | 'next-webpack'
      | 'next-turbopack'
      | 'test'
      | null;
  };
  readonly validity: 'valid' | 'invalid' | 'not-validated';
  readonly generationId: number | null;
  readonly publishedRevision: {
    readonly projectId: string;
    readonly sessionId: string;
    readonly revisionId: number;
  } | null;
  readonly candidate: {
    readonly candidateId: string | null;
    readonly revision: {
      readonly projectId: string;
      readonly sessionId: string;
      readonly revisionId: number;
    };
    readonly verdict: {
      readonly ok: boolean;
      readonly complete: boolean;
    };
  } | null;
};

/** `check` (implemented, AG-01.1). */
export type CheckInput = {
  readonly rev: {
    readonly projectId: string;
    readonly sessionId: string;
    readonly revisionId: number;
  };
  readonly page?: {
    readonly offset: number;
    readonly limit: number;
  };
};
export type CheckOutput = {
  readonly document?: {
    readonly documentKind: 'pandamstyle-diagnostics-result';
    readonly schemaVersion: 1;
    readonly revision: {
      readonly projectId: string;
      readonly sessionId: string;
      readonly revisionId: number;
    };
    readonly designSystem: {
      readonly systemId: string | null;
      readonly registryDigest: string | null;
    };
    readonly abiVersion: 1;
    readonly ok: boolean;
    readonly completeness: {
      readonly status: 'complete' | 'partial' | 'unknown';
      readonly scope: 'declared-project';
      readonly discovery: 'full-discovery' | 'watcher' | 'verified-explicit';
      readonly evidence:
        | 'filesystem-scan'
        | 'watcher-journal'
        | 'host-reported-set';
      readonly resyncRequired: boolean;
    };
    readonly diagnostics: readonly AgentRecord[];
    readonly diagnosticsTotal: number;
    readonly diagnosticsTruncated: boolean;
    readonly affected: {
      readonly entries: readonly AgentRecord[];
      readonly total: number;
      readonly truncated: boolean;
    };
    readonly generation: {
      readonly published: boolean;
      readonly generationId: number | null;
      readonly artifactRevision: {
        readonly projectId: string;
        readonly sessionId: string;
        readonly revisionId: number;
      } | null;
      readonly artifactDigest: string | null;
      readonly associationRevision: {
        readonly projectId: string;
        readonly sessionId: string;
        readonly revisionId: number;
      } | null;
    };
    readonly milestones: {
      readonly diagnosticsReady: boolean;
      readonly generationReady: boolean;
      readonly generationCommitted: boolean;
      readonly auditReportReady: boolean;
    };
    readonly audit: {
      readonly requested: boolean;
      readonly materialized: boolean;
      readonly document: string | null;
    };
    readonly incremental: {
      readonly fullFallback: boolean;
      readonly reason: string | null;
    };
  };
  readonly page?: {
    readonly kind: 'pandamstyle-agent-page';
    readonly list:
      | 'diagnostics'
      | 'diagnostic-comparison'
      | 'candidates'
      | 'affected'
      | 'bootstrap'
      | 'operations'
      | 'audit-entries'
      | 'entities'
      | 'matches'
      | 'usages'
      | 'context'
      | 'context-changes'
      | 'usage-sites'
      | 'shared-definition-impact'
      | 'css-capabilities'
      | 'repairs'
      | 'vocabulary-changes';
    readonly offset: number;
    readonly records: readonly AgentRecord[];
    readonly total: number;
    readonly withheld: ReadonlyArray<{
      readonly address:
        | {
            readonly kind: 'diagnostic';
            readonly index: number;
          }
        | {
            readonly kind: 'candidate';
            readonly domain:
              | {
                  readonly kind: 'category-index';
                  readonly index: number;
                }
              | {
                  readonly kind: 'category';
                  readonly category: string;
                }
              | {
                  readonly kind: 'from-diagnostic';
                  readonly index: number;
                  readonly list?: 'expected' | 'fix';
                  readonly fix?: 0;
                };
            readonly index: number;
          }
        | {
            readonly kind: 'affected';
            readonly index: number;
          }
        | {
            readonly kind: 'bootstrap';
            readonly index: number;
          }
        | {
            readonly kind: 'audit-entry';
            readonly index: number;
          }
        | {
            readonly kind: 'entity';
            readonly index: number;
          }
        | {
            readonly kind: 'usage';
            readonly entity: number;
            readonly index: number;
          }
        | {
            readonly kind: 'usage-site';
            readonly entityIndex: number;
            readonly index: number;
          }
        | {
            readonly kind: 'impact-record';
            readonly entityIndex: number;
            readonly index: number;
          }
        | {
            readonly kind: 'css-capability';
            readonly index: number;
          }
        | {
            readonly kind: 'match';
            readonly text?: string;
            readonly filter?: {
              readonly kinds?: ReadonlyArray<
                | 'token'
                | 'recipe'
                | 'slot'
                | 'variant'
                | 'value'
                | 'condition'
                | 'theme'
                | 'pattern'
              >;
              readonly category?:
                | {
                    readonly kind: 'category-index';
                    readonly index: number;
                  }
                | {
                    readonly kind: 'category';
                    readonly category: string;
                  };
              readonly property?: {
                readonly key: string;
                readonly show?: 'compatible' | 'all';
              };
              readonly role?: string;
              readonly relatedTo?:
                | {
                    readonly kind: 'index';
                    readonly index: number;
                  }
                | {
                    readonly kind: 'address';
                    readonly address:
                      | {
                          readonly system: true;
                        }
                      | {
                          readonly token: string;
                        }
                      | {
                          readonly recipe: string;
                        }
                      | {
                          readonly recipe: string;
                          readonly slot: string;
                        }
                      | {
                          readonly recipe: string;
                          readonly variant: string;
                        }
                      | {
                          readonly recipe: string;
                          readonly variant: string;
                          readonly value: string;
                        }
                      | {
                          readonly theme: string;
                        }
                      | {
                          readonly condition: string;
                        }
                      | {
                          readonly pattern: string;
                        }
                      | {
                          readonly property: string;
                        };
                  };
              readonly component?: {
                readonly module: string;
                readonly export?: string;
              };
              readonly deprecation?: 'include' | 'exclude' | 'only';
              readonly usage?: {
                readonly state: 'used' | 'unused';
                readonly file?: string;
              };
            };
            readonly index: number;
          }
        | {
            readonly kind: 'context-item';
            readonly section:
              | 'violation'
              | 'contract'
              | 'capability'
              | 'import'
              | 'verification'
              | 'guidance'
              | 'example'
              | 'convention';
            readonly subject:
              | {
                  readonly diagnostic: number;
                }
              | {
                  readonly entity: number;
                }
              | {
                  readonly step: number;
                }
              | {
                  readonly entity: number;
                  readonly example: number;
                }
              | {
                  readonly file: number;
                }
              | {
                  readonly file: number;
                  readonly entity: number;
                };
            readonly selection: {
              readonly class: 'essential' | 'supporting';
              readonly via:
                | 'diagnostic-input'
                | 'scope'
                | 'entity-input'
                | 'parent'
                | 'always'
                | 'file-input'
                | 'file-usage'
                | 'objective'
                | 'of-selected'
                | 'neighbours';
            };
          }
        | {
            readonly kind: 'context-change';
            readonly change: 'added' | 'updated' | 'invalidated';
            readonly effect: 'references' | 'metadata' | 'behaviour';
            readonly index: number;
            readonly base?: number;
            readonly section:
              | 'violation'
              | 'contract'
              | 'capability'
              | 'import'
              | 'verification'
              | 'guidance'
              | 'example'
              | 'convention';
            readonly subject:
              | {
                  readonly diagnostic: number;
                }
              | {
                  readonly entity: number;
                }
              | {
                  readonly step: number;
                }
              | {
                  readonly entity: number;
                  readonly example: number;
                }
              | {
                  readonly file: number;
                }
              | {
                  readonly file: number;
                  readonly entity: number;
                };
            readonly selection: {
              readonly class: 'essential' | 'supporting';
              readonly via:
                | 'diagnostic-input'
                | 'scope'
                | 'entity-input'
                | 'parent'
                | 'always'
                | 'file-input'
                | 'file-usage'
                | 'objective'
                | 'of-selected'
                | 'neighbours';
            };
          }
        | {
            readonly kind: 'candidate-record';
            readonly part:
              | 'diagnostics'
              | 'modules'
              | 'artifact'
              | 'unconsumedChanges'
              | 'undeclared';
            readonly index: number;
          };
      readonly code?: string;
      readonly severity?: 'error' | 'warning' | 'info';
      readonly bytes: number;
      readonly sha256: string;
    }>;
  };
};

/** `diagnostics.candidates` (implemented, AG-01.1). */
export type DiagnosticsCandidatesInput = {
  readonly rev: {
    readonly projectId: string;
    readonly sessionId: string;
    readonly revisionId: number;
  };
  readonly domain:
    | {
        readonly kind: 'category-index';
        readonly index: number;
      }
    | {
        readonly kind: 'category';
        readonly category: string;
      }
    | {
        readonly kind: 'from-diagnostic';
        readonly index: number;
        readonly list?: 'expected' | 'fix';
        readonly fix?: 0;
      };
  readonly page?: {
    readonly offset: number;
    readonly limit: number;
  };
};
export type DiagnosticsCandidatesOutput = {
  readonly page: {
    readonly kind: 'pandamstyle-agent-page';
    readonly list:
      | 'diagnostics'
      | 'diagnostic-comparison'
      | 'candidates'
      | 'affected'
      | 'bootstrap'
      | 'operations'
      | 'audit-entries'
      | 'entities'
      | 'matches'
      | 'usages'
      | 'context'
      | 'context-changes'
      | 'usage-sites'
      | 'shared-definition-impact'
      | 'css-capabilities'
      | 'repairs'
      | 'vocabulary-changes';
    readonly offset: number;
    readonly records: readonly AgentRecord[];
    readonly total: number;
    readonly withheld: ReadonlyArray<{
      readonly address:
        | {
            readonly kind: 'diagnostic';
            readonly index: number;
          }
        | {
            readonly kind: 'candidate';
            readonly domain:
              | {
                  readonly kind: 'category-index';
                  readonly index: number;
                }
              | {
                  readonly kind: 'category';
                  readonly category: string;
                }
              | {
                  readonly kind: 'from-diagnostic';
                  readonly index: number;
                  readonly list?: 'expected' | 'fix';
                  readonly fix?: 0;
                };
            readonly index: number;
          }
        | {
            readonly kind: 'affected';
            readonly index: number;
          }
        | {
            readonly kind: 'bootstrap';
            readonly index: number;
          }
        | {
            readonly kind: 'audit-entry';
            readonly index: number;
          }
        | {
            readonly kind: 'entity';
            readonly index: number;
          }
        | {
            readonly kind: 'usage';
            readonly entity: number;
            readonly index: number;
          }
        | {
            readonly kind: 'usage-site';
            readonly entityIndex: number;
            readonly index: number;
          }
        | {
            readonly kind: 'impact-record';
            readonly entityIndex: number;
            readonly index: number;
          }
        | {
            readonly kind: 'css-capability';
            readonly index: number;
          }
        | {
            readonly kind: 'match';
            readonly text?: string;
            readonly filter?: {
              readonly kinds?: ReadonlyArray<
                | 'token'
                | 'recipe'
                | 'slot'
                | 'variant'
                | 'value'
                | 'condition'
                | 'theme'
                | 'pattern'
              >;
              readonly category?:
                | {
                    readonly kind: 'category-index';
                    readonly index: number;
                  }
                | {
                    readonly kind: 'category';
                    readonly category: string;
                  };
              readonly property?: {
                readonly key: string;
                readonly show?: 'compatible' | 'all';
              };
              readonly role?: string;
              readonly relatedTo?:
                | {
                    readonly kind: 'index';
                    readonly index: number;
                  }
                | {
                    readonly kind: 'address';
                    readonly address:
                      | {
                          readonly system: true;
                        }
                      | {
                          readonly token: string;
                        }
                      | {
                          readonly recipe: string;
                        }
                      | {
                          readonly recipe: string;
                          readonly slot: string;
                        }
                      | {
                          readonly recipe: string;
                          readonly variant: string;
                        }
                      | {
                          readonly recipe: string;
                          readonly variant: string;
                          readonly value: string;
                        }
                      | {
                          readonly theme: string;
                        }
                      | {
                          readonly condition: string;
                        }
                      | {
                          readonly pattern: string;
                        }
                      | {
                          readonly property: string;
                        };
                  };
              readonly component?: {
                readonly module: string;
                readonly export?: string;
              };
              readonly deprecation?: 'include' | 'exclude' | 'only';
              readonly usage?: {
                readonly state: 'used' | 'unused';
                readonly file?: string;
              };
            };
            readonly index: number;
          }
        | {
            readonly kind: 'context-item';
            readonly section:
              | 'violation'
              | 'contract'
              | 'capability'
              | 'import'
              | 'verification'
              | 'guidance'
              | 'example'
              | 'convention';
            readonly subject:
              | {
                  readonly diagnostic: number;
                }
              | {
                  readonly entity: number;
                }
              | {
                  readonly step: number;
                }
              | {
                  readonly entity: number;
                  readonly example: number;
                }
              | {
                  readonly file: number;
                }
              | {
                  readonly file: number;
                  readonly entity: number;
                };
            readonly selection: {
              readonly class: 'essential' | 'supporting';
              readonly via:
                | 'diagnostic-input'
                | 'scope'
                | 'entity-input'
                | 'parent'
                | 'always'
                | 'file-input'
                | 'file-usage'
                | 'objective'
                | 'of-selected'
                | 'neighbours';
            };
          }
        | {
            readonly kind: 'context-change';
            readonly change: 'added' | 'updated' | 'invalidated';
            readonly effect: 'references' | 'metadata' | 'behaviour';
            readonly index: number;
            readonly base?: number;
            readonly section:
              | 'violation'
              | 'contract'
              | 'capability'
              | 'import'
              | 'verification'
              | 'guidance'
              | 'example'
              | 'convention';
            readonly subject:
              | {
                  readonly diagnostic: number;
                }
              | {
                  readonly entity: number;
                }
              | {
                  readonly step: number;
                }
              | {
                  readonly entity: number;
                  readonly example: number;
                }
              | {
                  readonly file: number;
                }
              | {
                  readonly file: number;
                  readonly entity: number;
                };
            readonly selection: {
              readonly class: 'essential' | 'supporting';
              readonly via:
                | 'diagnostic-input'
                | 'scope'
                | 'entity-input'
                | 'parent'
                | 'always'
                | 'file-input'
                | 'file-usage'
                | 'objective'
                | 'of-selected'
                | 'neighbours';
            };
          }
        | {
            readonly kind: 'candidate-record';
            readonly part:
              | 'diagnostics'
              | 'modules'
              | 'artifact'
              | 'unconsumedChanges'
              | 'undeclared';
            readonly index: number;
          };
      readonly code?: string;
      readonly severity?: 'error' | 'warning' | 'info';
      readonly bytes: number;
      readonly sha256: string;
    }>;
  };
  readonly categoriesTotal: number;
  readonly categoryIndex: number | null;
};

/** `diagnostics.compare` (implemented, AG-06.1). */
export type DiagnosticsCompareInput = {
  readonly rev: {
    readonly projectId: string;
    readonly sessionId: string;
    readonly revisionId: number;
  };
  readonly baseline: {
    readonly origin: {
      readonly projectId: string;
      readonly sessionId: string;
      readonly revisionId: number;
    };
    readonly entries: ReadonlyArray<{
      readonly id: string;
      readonly site: string;
      readonly code: string;
      readonly rule: string;
      readonly anchor: 'structural' | 'position' | 'entity' | 'private-entity';
      readonly scope:
        | {
            readonly kind: 'file';
            readonly file: string;
          }
        | {
            readonly kind: 'definition';
          }
        | {
            readonly kind: 'configuration';
          };
      readonly sourceDigest: string | null;
    }>;
  };
  readonly page?: {
    readonly offset: number;
    readonly limit: number;
  };
};
export type DiagnosticsCompareOutput = {
  readonly page: {
    readonly kind: 'pandamstyle-agent-page';
    readonly list:
      | 'diagnostics'
      | 'diagnostic-comparison'
      | 'candidates'
      | 'affected'
      | 'bootstrap'
      | 'operations'
      | 'audit-entries'
      | 'entities'
      | 'matches'
      | 'usages'
      | 'context'
      | 'context-changes'
      | 'usage-sites'
      | 'shared-definition-impact'
      | 'css-capabilities'
      | 'repairs'
      | 'vocabulary-changes';
    readonly offset: number;
    readonly records: readonly AgentRecord[];
    readonly total: number;
    readonly withheld: ReadonlyArray<{
      readonly address:
        | {
            readonly kind: 'diagnostic';
            readonly index: number;
          }
        | {
            readonly kind: 'candidate';
            readonly domain:
              | {
                  readonly kind: 'category-index';
                  readonly index: number;
                }
              | {
                  readonly kind: 'category';
                  readonly category: string;
                }
              | {
                  readonly kind: 'from-diagnostic';
                  readonly index: number;
                  readonly list?: 'expected' | 'fix';
                  readonly fix?: 0;
                };
            readonly index: number;
          }
        | {
            readonly kind: 'affected';
            readonly index: number;
          }
        | {
            readonly kind: 'bootstrap';
            readonly index: number;
          }
        | {
            readonly kind: 'audit-entry';
            readonly index: number;
          }
        | {
            readonly kind: 'entity';
            readonly index: number;
          }
        | {
            readonly kind: 'usage';
            readonly entity: number;
            readonly index: number;
          }
        | {
            readonly kind: 'usage-site';
            readonly entityIndex: number;
            readonly index: number;
          }
        | {
            readonly kind: 'impact-record';
            readonly entityIndex: number;
            readonly index: number;
          }
        | {
            readonly kind: 'css-capability';
            readonly index: number;
          }
        | {
            readonly kind: 'match';
            readonly text?: string;
            readonly filter?: {
              readonly kinds?: ReadonlyArray<
                | 'token'
                | 'recipe'
                | 'slot'
                | 'variant'
                | 'value'
                | 'condition'
                | 'theme'
                | 'pattern'
              >;
              readonly category?:
                | {
                    readonly kind: 'category-index';
                    readonly index: number;
                  }
                | {
                    readonly kind: 'category';
                    readonly category: string;
                  };
              readonly property?: {
                readonly key: string;
                readonly show?: 'compatible' | 'all';
              };
              readonly role?: string;
              readonly relatedTo?:
                | {
                    readonly kind: 'index';
                    readonly index: number;
                  }
                | {
                    readonly kind: 'address';
                    readonly address:
                      | {
                          readonly system: true;
                        }
                      | {
                          readonly token: string;
                        }
                      | {
                          readonly recipe: string;
                        }
                      | {
                          readonly recipe: string;
                          readonly slot: string;
                        }
                      | {
                          readonly recipe: string;
                          readonly variant: string;
                        }
                      | {
                          readonly recipe: string;
                          readonly variant: string;
                          readonly value: string;
                        }
                      | {
                          readonly theme: string;
                        }
                      | {
                          readonly condition: string;
                        }
                      | {
                          readonly pattern: string;
                        }
                      | {
                          readonly property: string;
                        };
                  };
              readonly component?: {
                readonly module: string;
                readonly export?: string;
              };
              readonly deprecation?: 'include' | 'exclude' | 'only';
              readonly usage?: {
                readonly state: 'used' | 'unused';
                readonly file?: string;
              };
            };
            readonly index: number;
          }
        | {
            readonly kind: 'context-item';
            readonly section:
              | 'violation'
              | 'contract'
              | 'capability'
              | 'import'
              | 'verification'
              | 'guidance'
              | 'example'
              | 'convention';
            readonly subject:
              | {
                  readonly diagnostic: number;
                }
              | {
                  readonly entity: number;
                }
              | {
                  readonly step: number;
                }
              | {
                  readonly entity: number;
                  readonly example: number;
                }
              | {
                  readonly file: number;
                }
              | {
                  readonly file: number;
                  readonly entity: number;
                };
            readonly selection: {
              readonly class: 'essential' | 'supporting';
              readonly via:
                | 'diagnostic-input'
                | 'scope'
                | 'entity-input'
                | 'parent'
                | 'always'
                | 'file-input'
                | 'file-usage'
                | 'objective'
                | 'of-selected'
                | 'neighbours';
            };
          }
        | {
            readonly kind: 'context-change';
            readonly change: 'added' | 'updated' | 'invalidated';
            readonly effect: 'references' | 'metadata' | 'behaviour';
            readonly index: number;
            readonly base?: number;
            readonly section:
              | 'violation'
              | 'contract'
              | 'capability'
              | 'import'
              | 'verification'
              | 'guidance'
              | 'example'
              | 'convention';
            readonly subject:
              | {
                  readonly diagnostic: number;
                }
              | {
                  readonly entity: number;
                }
              | {
                  readonly step: number;
                }
              | {
                  readonly entity: number;
                  readonly example: number;
                }
              | {
                  readonly file: number;
                }
              | {
                  readonly file: number;
                  readonly entity: number;
                };
            readonly selection: {
              readonly class: 'essential' | 'supporting';
              readonly via:
                | 'diagnostic-input'
                | 'scope'
                | 'entity-input'
                | 'parent'
                | 'always'
                | 'file-input'
                | 'file-usage'
                | 'objective'
                | 'of-selected'
                | 'neighbours';
            };
          }
        | {
            readonly kind: 'candidate-record';
            readonly part:
              | 'diagnostics'
              | 'modules'
              | 'artifact'
              | 'unconsumedChanges'
              | 'undeclared';
            readonly index: number;
          };
      readonly code?: string;
      readonly severity?: 'error' | 'warning' | 'info';
      readonly bytes: number;
      readonly sha256: string;
    }>;
  };
  readonly from: {
    readonly projectId: string;
    readonly sessionId: string;
    readonly revisionId: number;
  };
  readonly to: {
    readonly projectId: string;
    readonly sessionId: string;
    readonly revisionId: number;
  };
};

/** `diagnostics.affected` (implemented, AG-01.1). */
export type DiagnosticsAffectedInput = {
  readonly rev: {
    readonly projectId: string;
    readonly sessionId: string;
    readonly revisionId: number;
  };
  readonly page?: {
    readonly offset: number;
    readonly limit: number;
  };
};
export type DiagnosticsAffectedOutput = {
  readonly page: {
    readonly kind: 'pandamstyle-agent-page';
    readonly list:
      | 'diagnostics'
      | 'diagnostic-comparison'
      | 'candidates'
      | 'affected'
      | 'bootstrap'
      | 'operations'
      | 'audit-entries'
      | 'entities'
      | 'matches'
      | 'usages'
      | 'context'
      | 'context-changes'
      | 'usage-sites'
      | 'shared-definition-impact'
      | 'css-capabilities'
      | 'repairs'
      | 'vocabulary-changes';
    readonly offset: number;
    readonly records: readonly AgentRecord[];
    readonly total: number;
    readonly withheld: ReadonlyArray<{
      readonly address:
        | {
            readonly kind: 'diagnostic';
            readonly index: number;
          }
        | {
            readonly kind: 'candidate';
            readonly domain:
              | {
                  readonly kind: 'category-index';
                  readonly index: number;
                }
              | {
                  readonly kind: 'category';
                  readonly category: string;
                }
              | {
                  readonly kind: 'from-diagnostic';
                  readonly index: number;
                  readonly list?: 'expected' | 'fix';
                  readonly fix?: 0;
                };
            readonly index: number;
          }
        | {
            readonly kind: 'affected';
            readonly index: number;
          }
        | {
            readonly kind: 'bootstrap';
            readonly index: number;
          }
        | {
            readonly kind: 'audit-entry';
            readonly index: number;
          }
        | {
            readonly kind: 'entity';
            readonly index: number;
          }
        | {
            readonly kind: 'usage';
            readonly entity: number;
            readonly index: number;
          }
        | {
            readonly kind: 'usage-site';
            readonly entityIndex: number;
            readonly index: number;
          }
        | {
            readonly kind: 'impact-record';
            readonly entityIndex: number;
            readonly index: number;
          }
        | {
            readonly kind: 'css-capability';
            readonly index: number;
          }
        | {
            readonly kind: 'match';
            readonly text?: string;
            readonly filter?: {
              readonly kinds?: ReadonlyArray<
                | 'token'
                | 'recipe'
                | 'slot'
                | 'variant'
                | 'value'
                | 'condition'
                | 'theme'
                | 'pattern'
              >;
              readonly category?:
                | {
                    readonly kind: 'category-index';
                    readonly index: number;
                  }
                | {
                    readonly kind: 'category';
                    readonly category: string;
                  };
              readonly property?: {
                readonly key: string;
                readonly show?: 'compatible' | 'all';
              };
              readonly role?: string;
              readonly relatedTo?:
                | {
                    readonly kind: 'index';
                    readonly index: number;
                  }
                | {
                    readonly kind: 'address';
                    readonly address:
                      | {
                          readonly system: true;
                        }
                      | {
                          readonly token: string;
                        }
                      | {
                          readonly recipe: string;
                        }
                      | {
                          readonly recipe: string;
                          readonly slot: string;
                        }
                      | {
                          readonly recipe: string;
                          readonly variant: string;
                        }
                      | {
                          readonly recipe: string;
                          readonly variant: string;
                          readonly value: string;
                        }
                      | {
                          readonly theme: string;
                        }
                      | {
                          readonly condition: string;
                        }
                      | {
                          readonly pattern: string;
                        }
                      | {
                          readonly property: string;
                        };
                  };
              readonly component?: {
                readonly module: string;
                readonly export?: string;
              };
              readonly deprecation?: 'include' | 'exclude' | 'only';
              readonly usage?: {
                readonly state: 'used' | 'unused';
                readonly file?: string;
              };
            };
            readonly index: number;
          }
        | {
            readonly kind: 'context-item';
            readonly section:
              | 'violation'
              | 'contract'
              | 'capability'
              | 'import'
              | 'verification'
              | 'guidance'
              | 'example'
              | 'convention';
            readonly subject:
              | {
                  readonly diagnostic: number;
                }
              | {
                  readonly entity: number;
                }
              | {
                  readonly step: number;
                }
              | {
                  readonly entity: number;
                  readonly example: number;
                }
              | {
                  readonly file: number;
                }
              | {
                  readonly file: number;
                  readonly entity: number;
                };
            readonly selection: {
              readonly class: 'essential' | 'supporting';
              readonly via:
                | 'diagnostic-input'
                | 'scope'
                | 'entity-input'
                | 'parent'
                | 'always'
                | 'file-input'
                | 'file-usage'
                | 'objective'
                | 'of-selected'
                | 'neighbours';
            };
          }
        | {
            readonly kind: 'context-change';
            readonly change: 'added' | 'updated' | 'invalidated';
            readonly effect: 'references' | 'metadata' | 'behaviour';
            readonly index: number;
            readonly base?: number;
            readonly section:
              | 'violation'
              | 'contract'
              | 'capability'
              | 'import'
              | 'verification'
              | 'guidance'
              | 'example'
              | 'convention';
            readonly subject:
              | {
                  readonly diagnostic: number;
                }
              | {
                  readonly entity: number;
                }
              | {
                  readonly step: number;
                }
              | {
                  readonly entity: number;
                  readonly example: number;
                }
              | {
                  readonly file: number;
                }
              | {
                  readonly file: number;
                  readonly entity: number;
                };
            readonly selection: {
              readonly class: 'essential' | 'supporting';
              readonly via:
                | 'diagnostic-input'
                | 'scope'
                | 'entity-input'
                | 'parent'
                | 'always'
                | 'file-input'
                | 'file-usage'
                | 'objective'
                | 'of-selected'
                | 'neighbours';
            };
          }
        | {
            readonly kind: 'candidate-record';
            readonly part:
              | 'diagnostics'
              | 'modules'
              | 'artifact'
              | 'unconsumedChanges'
              | 'undeclared';
            readonly index: number;
          };
      readonly code?: string;
      readonly severity?: 'error' | 'warning' | 'info';
      readonly bytes: number;
      readonly sha256: string;
    }>;
  };
};

/** `records.read` (implemented, AG-01.1). */
export type RecordsReadInput = {
  readonly rev: {
    readonly projectId: string;
    readonly sessionId: string;
    readonly revisionId: number;
  } | null;
  readonly address:
    | {
        readonly kind: 'diagnostic';
        readonly index: number;
      }
    | {
        readonly kind: 'candidate';
        readonly domain:
          | {
              readonly kind: 'category-index';
              readonly index: number;
            }
          | {
              readonly kind: 'category';
              readonly category: string;
            }
          | {
              readonly kind: 'from-diagnostic';
              readonly index: number;
              readonly list?: 'expected' | 'fix';
              readonly fix?: 0;
            };
        readonly index: number;
      }
    | {
        readonly kind: 'affected';
        readonly index: number;
      }
    | {
        readonly kind: 'bootstrap';
        readonly index: number;
      }
    | {
        readonly kind: 'audit-entry';
        readonly index: number;
      }
    | {
        readonly kind: 'entity';
        readonly index: number;
      }
    | {
        readonly kind: 'usage';
        readonly entity: number;
        readonly index: number;
      }
    | {
        readonly kind: 'usage-site';
        readonly entityIndex: number;
        readonly index: number;
      }
    | {
        readonly kind: 'impact-record';
        readonly entityIndex: number;
        readonly index: number;
      }
    | {
        readonly kind: 'css-capability';
        readonly index: number;
      }
    | {
        readonly kind: 'match';
        readonly text?: string;
        readonly filter?: {
          readonly kinds?: ReadonlyArray<
            | 'token'
            | 'recipe'
            | 'slot'
            | 'variant'
            | 'value'
            | 'condition'
            | 'theme'
            | 'pattern'
          >;
          readonly category?:
            | {
                readonly kind: 'category-index';
                readonly index: number;
              }
            | {
                readonly kind: 'category';
                readonly category: string;
              };
          readonly property?: {
            readonly key: string;
            readonly show?: 'compatible' | 'all';
          };
          readonly role?: string;
          readonly relatedTo?:
            | {
                readonly kind: 'index';
                readonly index: number;
              }
            | {
                readonly kind: 'address';
                readonly address:
                  | {
                      readonly system: true;
                    }
                  | {
                      readonly token: string;
                    }
                  | {
                      readonly recipe: string;
                    }
                  | {
                      readonly recipe: string;
                      readonly slot: string;
                    }
                  | {
                      readonly recipe: string;
                      readonly variant: string;
                    }
                  | {
                      readonly recipe: string;
                      readonly variant: string;
                      readonly value: string;
                    }
                  | {
                      readonly theme: string;
                    }
                  | {
                      readonly condition: string;
                    }
                  | {
                      readonly pattern: string;
                    }
                  | {
                      readonly property: string;
                    };
              };
          readonly component?: {
            readonly module: string;
            readonly export?: string;
          };
          readonly deprecation?: 'include' | 'exclude' | 'only';
          readonly usage?: {
            readonly state: 'used' | 'unused';
            readonly file?: string;
          };
        };
        readonly index: number;
      }
    | {
        readonly kind: 'context-item';
        readonly section:
          | 'violation'
          | 'contract'
          | 'capability'
          | 'import'
          | 'verification'
          | 'guidance'
          | 'example'
          | 'convention';
        readonly subject:
          | {
              readonly diagnostic: number;
            }
          | {
              readonly entity: number;
            }
          | {
              readonly step: number;
            }
          | {
              readonly entity: number;
              readonly example: number;
            }
          | {
              readonly file: number;
            }
          | {
              readonly file: number;
              readonly entity: number;
            };
        readonly selection: {
          readonly class: 'essential' | 'supporting';
          readonly via:
            | 'diagnostic-input'
            | 'scope'
            | 'entity-input'
            | 'parent'
            | 'always'
            | 'file-input'
            | 'file-usage'
            | 'objective'
            | 'of-selected'
            | 'neighbours';
        };
      }
    | {
        readonly kind: 'context-change';
        readonly change: 'added' | 'updated' | 'invalidated';
        readonly effect: 'references' | 'metadata' | 'behaviour';
        readonly index: number;
        readonly base?: number;
        readonly section:
          | 'violation'
          | 'contract'
          | 'capability'
          | 'import'
          | 'verification'
          | 'guidance'
          | 'example'
          | 'convention';
        readonly subject:
          | {
              readonly diagnostic: number;
            }
          | {
              readonly entity: number;
            }
          | {
              readonly step: number;
            }
          | {
              readonly entity: number;
              readonly example: number;
            }
          | {
              readonly file: number;
            }
          | {
              readonly file: number;
              readonly entity: number;
            };
        readonly selection: {
          readonly class: 'essential' | 'supporting';
          readonly via:
            | 'diagnostic-input'
            | 'scope'
            | 'entity-input'
            | 'parent'
            | 'always'
            | 'file-input'
            | 'file-usage'
            | 'objective'
            | 'of-selected'
            | 'neighbours';
        };
      };
  readonly page: {
    readonly offset: number;
    readonly limit: number;
  };
};
export type RecordsReadOutput = {
  readonly chunk: string;
  readonly offset: number;
  readonly returned: number;
  readonly nextOffset: number | null;
  readonly bytes: number;
  readonly sha256: string;
};

/** `publish` (planned, AG-07.3 #25). */
export type PublishInput = {
  readonly rev: {
    readonly projectId: string;
    readonly sessionId: string;
    readonly revisionId: number;
  };
  readonly candidateDigest: string;
};
export type PublishOutput = {
  readonly generationId: number;
  readonly artifactDigest: string;
  readonly identities: {
    readonly revision: {
      readonly projectId: string;
      readonly sessionId: string;
      readonly revisionId: number;
    };
    readonly designSystem: {
      readonly systemId: string;
      readonly registryDigest: string | null;
    } | null;
  };
};

/** `discover` (implemented, AG-02.1 #11). */
export type DiscoverInput = {
  readonly include: ReadonlyArray<
    'versions' | 'hosts' | 'roots' | 'config-files' | 'artifacts' | 'owners'
  >;
};
export type DiscoverOutput = {
  readonly kind: 'pandamstyle-agent-discovery';
  readonly version: 1;
  readonly versions?: {
    readonly label: 'observed';
    readonly packages: ReadonlyArray<{
      readonly name:
        | '@pandamstyle/core'
        | '@pandamstyle/compiler'
        | '@pandamstyle/vite'
        | '@pandamstyle/next'
        | '@pandamstyle/rsbuild';
      readonly status: 'observed' | 'absent' | 'unreadable';
      readonly version: string | null;
      readonly ancestor: number | null;
    }>;
  };
  readonly hosts?: {
    readonly label: 'observed';
    readonly manifest: 'observed' | 'absent' | 'unreadable';
    readonly entries: ReadonlyArray<{
      readonly host: 'vite' | 'rsbuild' | 'next';
      readonly dependency: boolean | null;
      readonly adapter: boolean | null;
      readonly configFiles: number;
    }>;
  };
  readonly roots?: {
    readonly label: 'unknown';
    readonly reason: 'requires-config';
  };
  readonly 'config-files'?: {
    readonly label: 'observed';
    readonly interpreted: false;
    readonly files: ReadonlyArray<{
      readonly path: string;
      readonly role: 'pandamstyle' | 'vite' | 'rsbuild' | 'next';
      readonly status: 'observed' | 'not-regular' | 'too-large' | 'unreadable';
      readonly bytes: number | null;
      readonly sha256: string | null;
    }>;
  };
  readonly artifacts?: {
    readonly label: 'observed' | 'unknown';
    readonly reason: 'requires-config' | 'state-unreadable' | null;
    readonly outDir: '.pandamstyle';
    readonly directory: boolean;
    readonly generationId: number | null;
    readonly publishedBy: {
      readonly projectId: string;
      readonly sessionId: string;
      readonly revisionId: number;
    } | null;
    readonly freshness: {
      readonly status: 'unverified';
      readonly reason: 'owner-absent' | 'owner-attached' | 'owner-standalone';
      readonly ownerSessionId: string | null;
    } | null;
  };
  readonly owners?: {
    readonly label: 'advertised';
    readonly verified: false;
    readonly absenceProvesNoWriter: false;
    readonly runtimeDir: 'usable' | 'absent' | 'unusable' | 'unsupported';
    readonly entries: ReadonlyArray<{
      readonly rootDepth: number;
      readonly outDir: string;
      readonly host: string;
      readonly createdAt: string;
    }>;
    readonly total: number;
    readonly truncated: boolean;
    readonly invalid: number;
  };
};

/** `query` (implemented, AG-04.1 #19). */
export type QueryInput = {
  readonly rev: {
    readonly projectId: string;
    readonly sessionId: string;
    readonly revisionId: number;
  };
  readonly text?: string;
  readonly filter?: {
    readonly kinds?: ReadonlyArray<
      | 'token'
      | 'recipe'
      | 'slot'
      | 'variant'
      | 'value'
      | 'condition'
      | 'theme'
      | 'pattern'
    >;
    readonly category?:
      | {
          readonly kind: 'category-index';
          readonly index: number;
        }
      | {
          readonly kind: 'category';
          readonly category: string;
        };
    readonly property?: {
      readonly key: string;
      readonly show?: 'compatible' | 'all';
    };
    readonly role?: string;
    readonly relatedTo?:
      | {
          readonly kind: 'index';
          readonly index: number;
        }
      | {
          readonly kind: 'address';
          readonly address:
            | {
                readonly system: true;
              }
            | {
                readonly token: string;
              }
            | {
                readonly recipe: string;
              }
            | {
                readonly recipe: string;
                readonly slot: string;
              }
            | {
                readonly recipe: string;
                readonly variant: string;
              }
            | {
                readonly recipe: string;
                readonly variant: string;
                readonly value: string;
              }
            | {
                readonly theme: string;
              }
            | {
                readonly condition: string;
              }
            | {
                readonly pattern: string;
              }
            | {
                readonly property: string;
              };
        };
    readonly component?: {
      readonly module: string;
      readonly export?: string;
    };
    readonly deprecation?: 'include' | 'exclude' | 'only';
    readonly usage?: {
      readonly state: 'used' | 'unused';
      readonly file?: string;
    };
  };
  readonly page?: {
    readonly offset: number;
    readonly limit: number;
  };
};
export type QueryOutput = {
  readonly page: {
    readonly kind: 'pandamstyle-agent-page';
    readonly list:
      | 'diagnostics'
      | 'diagnostic-comparison'
      | 'candidates'
      | 'affected'
      | 'bootstrap'
      | 'operations'
      | 'audit-entries'
      | 'entities'
      | 'matches'
      | 'usages'
      | 'context'
      | 'context-changes'
      | 'usage-sites'
      | 'shared-definition-impact'
      | 'css-capabilities'
      | 'repairs'
      | 'vocabulary-changes';
    readonly offset: number;
    readonly records: readonly AgentRecord[];
    readonly total: number;
    readonly withheld: ReadonlyArray<{
      readonly address:
        | {
            readonly kind: 'diagnostic';
            readonly index: number;
          }
        | {
            readonly kind: 'candidate';
            readonly domain:
              | {
                  readonly kind: 'category-index';
                  readonly index: number;
                }
              | {
                  readonly kind: 'category';
                  readonly category: string;
                }
              | {
                  readonly kind: 'from-diagnostic';
                  readonly index: number;
                  readonly list?: 'expected' | 'fix';
                  readonly fix?: 0;
                };
            readonly index: number;
          }
        | {
            readonly kind: 'affected';
            readonly index: number;
          }
        | {
            readonly kind: 'bootstrap';
            readonly index: number;
          }
        | {
            readonly kind: 'audit-entry';
            readonly index: number;
          }
        | {
            readonly kind: 'entity';
            readonly index: number;
          }
        | {
            readonly kind: 'usage';
            readonly entity: number;
            readonly index: number;
          }
        | {
            readonly kind: 'usage-site';
            readonly entityIndex: number;
            readonly index: number;
          }
        | {
            readonly kind: 'impact-record';
            readonly entityIndex: number;
            readonly index: number;
          }
        | {
            readonly kind: 'css-capability';
            readonly index: number;
          }
        | {
            readonly kind: 'match';
            readonly text?: string;
            readonly filter?: {
              readonly kinds?: ReadonlyArray<
                | 'token'
                | 'recipe'
                | 'slot'
                | 'variant'
                | 'value'
                | 'condition'
                | 'theme'
                | 'pattern'
              >;
              readonly category?:
                | {
                    readonly kind: 'category-index';
                    readonly index: number;
                  }
                | {
                    readonly kind: 'category';
                    readonly category: string;
                  };
              readonly property?: {
                readonly key: string;
                readonly show?: 'compatible' | 'all';
              };
              readonly role?: string;
              readonly relatedTo?:
                | {
                    readonly kind: 'index';
                    readonly index: number;
                  }
                | {
                    readonly kind: 'address';
                    readonly address:
                      | {
                          readonly system: true;
                        }
                      | {
                          readonly token: string;
                        }
                      | {
                          readonly recipe: string;
                        }
                      | {
                          readonly recipe: string;
                          readonly slot: string;
                        }
                      | {
                          readonly recipe: string;
                          readonly variant: string;
                        }
                      | {
                          readonly recipe: string;
                          readonly variant: string;
                          readonly value: string;
                        }
                      | {
                          readonly theme: string;
                        }
                      | {
                          readonly condition: string;
                        }
                      | {
                          readonly pattern: string;
                        }
                      | {
                          readonly property: string;
                        };
                  };
              readonly component?: {
                readonly module: string;
                readonly export?: string;
              };
              readonly deprecation?: 'include' | 'exclude' | 'only';
              readonly usage?: {
                readonly state: 'used' | 'unused';
                readonly file?: string;
              };
            };
            readonly index: number;
          }
        | {
            readonly kind: 'context-item';
            readonly section:
              | 'violation'
              | 'contract'
              | 'capability'
              | 'import'
              | 'verification'
              | 'guidance'
              | 'example'
              | 'convention';
            readonly subject:
              | {
                  readonly diagnostic: number;
                }
              | {
                  readonly entity: number;
                }
              | {
                  readonly step: number;
                }
              | {
                  readonly entity: number;
                  readonly example: number;
                }
              | {
                  readonly file: number;
                }
              | {
                  readonly file: number;
                  readonly entity: number;
                };
            readonly selection: {
              readonly class: 'essential' | 'supporting';
              readonly via:
                | 'diagnostic-input'
                | 'scope'
                | 'entity-input'
                | 'parent'
                | 'always'
                | 'file-input'
                | 'file-usage'
                | 'objective'
                | 'of-selected'
                | 'neighbours';
            };
          }
        | {
            readonly kind: 'context-change';
            readonly change: 'added' | 'updated' | 'invalidated';
            readonly effect: 'references' | 'metadata' | 'behaviour';
            readonly index: number;
            readonly base?: number;
            readonly section:
              | 'violation'
              | 'contract'
              | 'capability'
              | 'import'
              | 'verification'
              | 'guidance'
              | 'example'
              | 'convention';
            readonly subject:
              | {
                  readonly diagnostic: number;
                }
              | {
                  readonly entity: number;
                }
              | {
                  readonly step: number;
                }
              | {
                  readonly entity: number;
                  readonly example: number;
                }
              | {
                  readonly file: number;
                }
              | {
                  readonly file: number;
                  readonly entity: number;
                };
            readonly selection: {
              readonly class: 'essential' | 'supporting';
              readonly via:
                | 'diagnostic-input'
                | 'scope'
                | 'entity-input'
                | 'parent'
                | 'always'
                | 'file-input'
                | 'file-usage'
                | 'objective'
                | 'of-selected'
                | 'neighbours';
            };
          }
        | {
            readonly kind: 'candidate-record';
            readonly part:
              | 'diagnostics'
              | 'modules'
              | 'artifact'
              | 'unconsumedChanges'
              | 'undeclared';
            readonly index: number;
          };
      readonly code?: string;
      readonly severity?: 'error' | 'warning' | 'info';
      readonly bytes: number;
      readonly sha256: string;
    }>;
  };
  readonly summary: {
    readonly lexicalVersion: number;
    readonly terms: readonly string[];
    readonly unmatchedTerms: readonly number[];
    readonly counts: {
      readonly matches: number;
      readonly suggestions: number;
    };
    readonly excluded: {
      readonly kind: number;
      readonly category: number;
      readonly incompatible: number;
      readonly notApplicable: number;
      readonly role: number;
      readonly relation: number;
      readonly component: number;
      readonly deprecated: number;
      readonly usage: number;
      readonly usageUnknown: number;
    };
    readonly resolution: {
      readonly category?: 'known' | 'unknown';
      readonly property?: 'known' | 'unknown';
      readonly role?: 'known' | 'unknown';
      readonly relatedTo?: 'known' | 'unknown';
      readonly component?: 'known' | 'unknown';
    };
    readonly usage:
      | {
          readonly state: 'not-requested';
        }
      | {
          readonly state: 'observed';
          readonly coverage: {
            readonly files: number;
            readonly observed: number;
          };
          readonly file?: 'observed' | 'not-observed' | 'unknown';
        };
  };
};

/** `query.usages` (implemented, AG-04.1 #19). */
export type QueryUsagesInput = {
  readonly rev: {
    readonly projectId: string;
    readonly sessionId: string;
    readonly revisionId: number;
  };
  readonly entity:
    | {
        readonly kind: 'index';
        readonly index: number;
      }
    | {
        readonly kind: 'address';
        readonly address:
          | {
              readonly system: true;
            }
          | {
              readonly token: string;
            }
          | {
              readonly recipe: string;
            }
          | {
              readonly recipe: string;
              readonly slot: string;
            }
          | {
              readonly recipe: string;
              readonly variant: string;
            }
          | {
              readonly recipe: string;
              readonly variant: string;
              readonly value: string;
            }
          | {
              readonly theme: string;
            }
          | {
              readonly condition: string;
            }
          | {
              readonly pattern: string;
            }
          | {
              readonly property: string;
            };
      };
  readonly page?: {
    readonly offset: number;
    readonly limit: number;
  };
};
export type QueryUsagesOutput = {
  readonly page: {
    readonly kind: 'pandamstyle-agent-page';
    readonly list:
      | 'diagnostics'
      | 'diagnostic-comparison'
      | 'candidates'
      | 'affected'
      | 'bootstrap'
      | 'operations'
      | 'audit-entries'
      | 'entities'
      | 'matches'
      | 'usages'
      | 'context'
      | 'context-changes'
      | 'usage-sites'
      | 'shared-definition-impact'
      | 'css-capabilities'
      | 'repairs'
      | 'vocabulary-changes';
    readonly offset: number;
    readonly records: readonly AgentRecord[];
    readonly total: number;
    readonly withheld: ReadonlyArray<{
      readonly address:
        | {
            readonly kind: 'diagnostic';
            readonly index: number;
          }
        | {
            readonly kind: 'candidate';
            readonly domain:
              | {
                  readonly kind: 'category-index';
                  readonly index: number;
                }
              | {
                  readonly kind: 'category';
                  readonly category: string;
                }
              | {
                  readonly kind: 'from-diagnostic';
                  readonly index: number;
                  readonly list?: 'expected' | 'fix';
                  readonly fix?: 0;
                };
            readonly index: number;
          }
        | {
            readonly kind: 'affected';
            readonly index: number;
          }
        | {
            readonly kind: 'bootstrap';
            readonly index: number;
          }
        | {
            readonly kind: 'audit-entry';
            readonly index: number;
          }
        | {
            readonly kind: 'entity';
            readonly index: number;
          }
        | {
            readonly kind: 'usage';
            readonly entity: number;
            readonly index: number;
          }
        | {
            readonly kind: 'usage-site';
            readonly entityIndex: number;
            readonly index: number;
          }
        | {
            readonly kind: 'impact-record';
            readonly entityIndex: number;
            readonly index: number;
          }
        | {
            readonly kind: 'css-capability';
            readonly index: number;
          }
        | {
            readonly kind: 'match';
            readonly text?: string;
            readonly filter?: {
              readonly kinds?: ReadonlyArray<
                | 'token'
                | 'recipe'
                | 'slot'
                | 'variant'
                | 'value'
                | 'condition'
                | 'theme'
                | 'pattern'
              >;
              readonly category?:
                | {
                    readonly kind: 'category-index';
                    readonly index: number;
                  }
                | {
                    readonly kind: 'category';
                    readonly category: string;
                  };
              readonly property?: {
                readonly key: string;
                readonly show?: 'compatible' | 'all';
              };
              readonly role?: string;
              readonly relatedTo?:
                | {
                    readonly kind: 'index';
                    readonly index: number;
                  }
                | {
                    readonly kind: 'address';
                    readonly address:
                      | {
                          readonly system: true;
                        }
                      | {
                          readonly token: string;
                        }
                      | {
                          readonly recipe: string;
                        }
                      | {
                          readonly recipe: string;
                          readonly slot: string;
                        }
                      | {
                          readonly recipe: string;
                          readonly variant: string;
                        }
                      | {
                          readonly recipe: string;
                          readonly variant: string;
                          readonly value: string;
                        }
                      | {
                          readonly theme: string;
                        }
                      | {
                          readonly condition: string;
                        }
                      | {
                          readonly pattern: string;
                        }
                      | {
                          readonly property: string;
                        };
                  };
              readonly component?: {
                readonly module: string;
                readonly export?: string;
              };
              readonly deprecation?: 'include' | 'exclude' | 'only';
              readonly usage?: {
                readonly state: 'used' | 'unused';
                readonly file?: string;
              };
            };
            readonly index: number;
          }
        | {
            readonly kind: 'context-item';
            readonly section:
              | 'violation'
              | 'contract'
              | 'capability'
              | 'import'
              | 'verification'
              | 'guidance'
              | 'example'
              | 'convention';
            readonly subject:
              | {
                  readonly diagnostic: number;
                }
              | {
                  readonly entity: number;
                }
              | {
                  readonly step: number;
                }
              | {
                  readonly entity: number;
                  readonly example: number;
                }
              | {
                  readonly file: number;
                }
              | {
                  readonly file: number;
                  readonly entity: number;
                };
            readonly selection: {
              readonly class: 'essential' | 'supporting';
              readonly via:
                | 'diagnostic-input'
                | 'scope'
                | 'entity-input'
                | 'parent'
                | 'always'
                | 'file-input'
                | 'file-usage'
                | 'objective'
                | 'of-selected'
                | 'neighbours';
            };
          }
        | {
            readonly kind: 'context-change';
            readonly change: 'added' | 'updated' | 'invalidated';
            readonly effect: 'references' | 'metadata' | 'behaviour';
            readonly index: number;
            readonly base?: number;
            readonly section:
              | 'violation'
              | 'contract'
              | 'capability'
              | 'import'
              | 'verification'
              | 'guidance'
              | 'example'
              | 'convention';
            readonly subject:
              | {
                  readonly diagnostic: number;
                }
              | {
                  readonly entity: number;
                }
              | {
                  readonly step: number;
                }
              | {
                  readonly entity: number;
                  readonly example: number;
                }
              | {
                  readonly file: number;
                }
              | {
                  readonly file: number;
                  readonly entity: number;
                };
            readonly selection: {
              readonly class: 'essential' | 'supporting';
              readonly via:
                | 'diagnostic-input'
                | 'scope'
                | 'entity-input'
                | 'parent'
                | 'always'
                | 'file-input'
                | 'file-usage'
                | 'objective'
                | 'of-selected'
                | 'neighbours';
            };
          }
        | {
            readonly kind: 'candidate-record';
            readonly part:
              | 'diagnostics'
              | 'modules'
              | 'artifact'
              | 'unconsumedChanges'
              | 'undeclared';
            readonly index: number;
          };
      readonly code?: string;
      readonly severity?: 'error' | 'warning' | 'info';
      readonly bytes: number;
      readonly sha256: string;
    }>;
  };
  readonly entityIndex: number;
  readonly support: 'file' | 'unsupported';
  readonly state: 'used' | 'unused' | 'unknown';
  readonly coverage: {
    readonly files: number;
    readonly observed: number;
  };
};

/** `describe` (implemented, AG-03.2 #13). */
export type DescribeInput = {
  readonly rev: {
    readonly projectId: string;
    readonly sessionId: string;
    readonly revisionId: number;
  };
  readonly entity:
    | {
        readonly kind: 'index';
        readonly index: number;
      }
    | {
        readonly kind: 'address';
        readonly address:
          | {
              readonly system: true;
            }
          | {
              readonly token: string;
            }
          | {
              readonly recipe: string;
            }
          | {
              readonly recipe: string;
              readonly slot: string;
            }
          | {
              readonly recipe: string;
              readonly variant: string;
            }
          | {
              readonly recipe: string;
              readonly variant: string;
              readonly value: string;
            }
          | {
              readonly theme: string;
            }
          | {
              readonly condition: string;
            }
          | {
              readonly pattern: string;
            }
          | {
              readonly property: string;
            };
      };
  readonly page?: {
    readonly offset: number;
    readonly limit: number;
  };
};
export type DescribeOutput = {
  readonly page: {
    readonly kind: 'pandamstyle-agent-page';
    readonly list:
      | 'diagnostics'
      | 'diagnostic-comparison'
      | 'candidates'
      | 'affected'
      | 'bootstrap'
      | 'operations'
      | 'audit-entries'
      | 'entities'
      | 'matches'
      | 'usages'
      | 'context'
      | 'context-changes'
      | 'usage-sites'
      | 'shared-definition-impact'
      | 'css-capabilities'
      | 'repairs'
      | 'vocabulary-changes';
    readonly offset: number;
    readonly records: readonly AgentRecord[];
    readonly total: number;
    readonly withheld: ReadonlyArray<{
      readonly address:
        | {
            readonly kind: 'diagnostic';
            readonly index: number;
          }
        | {
            readonly kind: 'candidate';
            readonly domain:
              | {
                  readonly kind: 'category-index';
                  readonly index: number;
                }
              | {
                  readonly kind: 'category';
                  readonly category: string;
                }
              | {
                  readonly kind: 'from-diagnostic';
                  readonly index: number;
                  readonly list?: 'expected' | 'fix';
                  readonly fix?: 0;
                };
            readonly index: number;
          }
        | {
            readonly kind: 'affected';
            readonly index: number;
          }
        | {
            readonly kind: 'bootstrap';
            readonly index: number;
          }
        | {
            readonly kind: 'audit-entry';
            readonly index: number;
          }
        | {
            readonly kind: 'entity';
            readonly index: number;
          }
        | {
            readonly kind: 'usage';
            readonly entity: number;
            readonly index: number;
          }
        | {
            readonly kind: 'usage-site';
            readonly entityIndex: number;
            readonly index: number;
          }
        | {
            readonly kind: 'impact-record';
            readonly entityIndex: number;
            readonly index: number;
          }
        | {
            readonly kind: 'css-capability';
            readonly index: number;
          }
        | {
            readonly kind: 'match';
            readonly text?: string;
            readonly filter?: {
              readonly kinds?: ReadonlyArray<
                | 'token'
                | 'recipe'
                | 'slot'
                | 'variant'
                | 'value'
                | 'condition'
                | 'theme'
                | 'pattern'
              >;
              readonly category?:
                | {
                    readonly kind: 'category-index';
                    readonly index: number;
                  }
                | {
                    readonly kind: 'category';
                    readonly category: string;
                  };
              readonly property?: {
                readonly key: string;
                readonly show?: 'compatible' | 'all';
              };
              readonly role?: string;
              readonly relatedTo?:
                | {
                    readonly kind: 'index';
                    readonly index: number;
                  }
                | {
                    readonly kind: 'address';
                    readonly address:
                      | {
                          readonly system: true;
                        }
                      | {
                          readonly token: string;
                        }
                      | {
                          readonly recipe: string;
                        }
                      | {
                          readonly recipe: string;
                          readonly slot: string;
                        }
                      | {
                          readonly recipe: string;
                          readonly variant: string;
                        }
                      | {
                          readonly recipe: string;
                          readonly variant: string;
                          readonly value: string;
                        }
                      | {
                          readonly theme: string;
                        }
                      | {
                          readonly condition: string;
                        }
                      | {
                          readonly pattern: string;
                        }
                      | {
                          readonly property: string;
                        };
                  };
              readonly component?: {
                readonly module: string;
                readonly export?: string;
              };
              readonly deprecation?: 'include' | 'exclude' | 'only';
              readonly usage?: {
                readonly state: 'used' | 'unused';
                readonly file?: string;
              };
            };
            readonly index: number;
          }
        | {
            readonly kind: 'context-item';
            readonly section:
              | 'violation'
              | 'contract'
              | 'capability'
              | 'import'
              | 'verification'
              | 'guidance'
              | 'example'
              | 'convention';
            readonly subject:
              | {
                  readonly diagnostic: number;
                }
              | {
                  readonly entity: number;
                }
              | {
                  readonly step: number;
                }
              | {
                  readonly entity: number;
                  readonly example: number;
                }
              | {
                  readonly file: number;
                }
              | {
                  readonly file: number;
                  readonly entity: number;
                };
            readonly selection: {
              readonly class: 'essential' | 'supporting';
              readonly via:
                | 'diagnostic-input'
                | 'scope'
                | 'entity-input'
                | 'parent'
                | 'always'
                | 'file-input'
                | 'file-usage'
                | 'objective'
                | 'of-selected'
                | 'neighbours';
            };
          }
        | {
            readonly kind: 'context-change';
            readonly change: 'added' | 'updated' | 'invalidated';
            readonly effect: 'references' | 'metadata' | 'behaviour';
            readonly index: number;
            readonly base?: number;
            readonly section:
              | 'violation'
              | 'contract'
              | 'capability'
              | 'import'
              | 'verification'
              | 'guidance'
              | 'example'
              | 'convention';
            readonly subject:
              | {
                  readonly diagnostic: number;
                }
              | {
                  readonly entity: number;
                }
              | {
                  readonly step: number;
                }
              | {
                  readonly entity: number;
                  readonly example: number;
                }
              | {
                  readonly file: number;
                }
              | {
                  readonly file: number;
                  readonly entity: number;
                };
            readonly selection: {
              readonly class: 'essential' | 'supporting';
              readonly via:
                | 'diagnostic-input'
                | 'scope'
                | 'entity-input'
                | 'parent'
                | 'always'
                | 'file-input'
                | 'file-usage'
                | 'objective'
                | 'of-selected'
                | 'neighbours';
            };
          }
        | {
            readonly kind: 'candidate-record';
            readonly part:
              | 'diagnostics'
              | 'modules'
              | 'artifact'
              | 'unconsumedChanges'
              | 'undeclared';
            readonly index: number;
          };
      readonly code?: string;
      readonly severity?: 'error' | 'warning' | 'info';
      readonly bytes: number;
      readonly sha256: string;
    }>;
  };
  readonly entityIndex: number;
  readonly entitiesTotal: number;
};

/** `context` (implemented, AG-05.1 #20). */
export type ContextInput = {
  readonly rev: {
    readonly projectId: string;
    readonly sessionId: string;
    readonly revisionId: number;
  };
  readonly task: {
    readonly files?: ReadonlyArray<
      | {
          readonly kind: 'file';
          readonly file: string;
        }
      | {
          readonly kind: 'file-index';
          readonly index: number;
        }
      | {
          readonly kind: 'none';
        }
    >;
    readonly regions?: ReadonlyArray<{
      readonly file:
        | {
            readonly kind: 'file';
            readonly file: string;
          }
        | {
            readonly kind: 'file-index';
            readonly index: number;
          }
        | {
            readonly kind: 'none';
          };
      readonly start: {
        readonly line: number;
      };
      readonly end: {
        readonly line: number;
      };
    }>;
    readonly diagnostics?: ReadonlyArray<{
      readonly kind: 'index';
      readonly index: number;
    }>;
    readonly entities?: ReadonlyArray<
      | {
          readonly kind: 'index';
          readonly index: number;
        }
      | {
          readonly kind: 'address';
          readonly address:
            | {
                readonly system: true;
              }
            | {
                readonly token: string;
              }
            | {
                readonly recipe: string;
              }
            | {
                readonly recipe: string;
                readonly slot: string;
              }
            | {
                readonly recipe: string;
                readonly variant: string;
              }
            | {
                readonly recipe: string;
                readonly variant: string;
                readonly value: string;
              }
            | {
                readonly theme: string;
              }
            | {
                readonly condition: string;
              }
            | {
                readonly pattern: string;
              }
            | {
                readonly property: string;
              };
        }
      | {
          readonly kind: 'none';
        }
    >;
    readonly objective?: {
      readonly intent?: 'compose' | 'repair' | 'extend' | 'audit' | 'migrate';
      readonly text?: string;
    };
  };
  readonly level?: 'summary' | 'contract' | 'examples';
  readonly since?: string;
  readonly budget: {
    readonly bytes: number;
    readonly items?: number;
  };
  readonly page?: {
    readonly offset: number;
    readonly limit: number;
  };
};
export type ContextOutput = {
  readonly page: {
    readonly kind: 'pandamstyle-agent-page';
    readonly list:
      | 'diagnostics'
      | 'diagnostic-comparison'
      | 'candidates'
      | 'affected'
      | 'bootstrap'
      | 'operations'
      | 'audit-entries'
      | 'entities'
      | 'matches'
      | 'usages'
      | 'context'
      | 'context-changes'
      | 'usage-sites'
      | 'shared-definition-impact'
      | 'css-capabilities'
      | 'repairs'
      | 'vocabulary-changes';
    readonly offset: number;
    readonly records: readonly AgentRecord[];
    readonly total: number;
    readonly withheld: ReadonlyArray<{
      readonly address:
        | {
            readonly kind: 'diagnostic';
            readonly index: number;
          }
        | {
            readonly kind: 'candidate';
            readonly domain:
              | {
                  readonly kind: 'category-index';
                  readonly index: number;
                }
              | {
                  readonly kind: 'category';
                  readonly category: string;
                }
              | {
                  readonly kind: 'from-diagnostic';
                  readonly index: number;
                  readonly list?: 'expected' | 'fix';
                  readonly fix?: 0;
                };
            readonly index: number;
          }
        | {
            readonly kind: 'affected';
            readonly index: number;
          }
        | {
            readonly kind: 'bootstrap';
            readonly index: number;
          }
        | {
            readonly kind: 'audit-entry';
            readonly index: number;
          }
        | {
            readonly kind: 'entity';
            readonly index: number;
          }
        | {
            readonly kind: 'usage';
            readonly entity: number;
            readonly index: number;
          }
        | {
            readonly kind: 'usage-site';
            readonly entityIndex: number;
            readonly index: number;
          }
        | {
            readonly kind: 'impact-record';
            readonly entityIndex: number;
            readonly index: number;
          }
        | {
            readonly kind: 'css-capability';
            readonly index: number;
          }
        | {
            readonly kind: 'match';
            readonly text?: string;
            readonly filter?: {
              readonly kinds?: ReadonlyArray<
                | 'token'
                | 'recipe'
                | 'slot'
                | 'variant'
                | 'value'
                | 'condition'
                | 'theme'
                | 'pattern'
              >;
              readonly category?:
                | {
                    readonly kind: 'category-index';
                    readonly index: number;
                  }
                | {
                    readonly kind: 'category';
                    readonly category: string;
                  };
              readonly property?: {
                readonly key: string;
                readonly show?: 'compatible' | 'all';
              };
              readonly role?: string;
              readonly relatedTo?:
                | {
                    readonly kind: 'index';
                    readonly index: number;
                  }
                | {
                    readonly kind: 'address';
                    readonly address:
                      | {
                          readonly system: true;
                        }
                      | {
                          readonly token: string;
                        }
                      | {
                          readonly recipe: string;
                        }
                      | {
                          readonly recipe: string;
                          readonly slot: string;
                        }
                      | {
                          readonly recipe: string;
                          readonly variant: string;
                        }
                      | {
                          readonly recipe: string;
                          readonly variant: string;
                          readonly value: string;
                        }
                      | {
                          readonly theme: string;
                        }
                      | {
                          readonly condition: string;
                        }
                      | {
                          readonly pattern: string;
                        }
                      | {
                          readonly property: string;
                        };
                  };
              readonly component?: {
                readonly module: string;
                readonly export?: string;
              };
              readonly deprecation?: 'include' | 'exclude' | 'only';
              readonly usage?: {
                readonly state: 'used' | 'unused';
                readonly file?: string;
              };
            };
            readonly index: number;
          }
        | {
            readonly kind: 'context-item';
            readonly section:
              | 'violation'
              | 'contract'
              | 'capability'
              | 'import'
              | 'verification'
              | 'guidance'
              | 'example'
              | 'convention';
            readonly subject:
              | {
                  readonly diagnostic: number;
                }
              | {
                  readonly entity: number;
                }
              | {
                  readonly step: number;
                }
              | {
                  readonly entity: number;
                  readonly example: number;
                }
              | {
                  readonly file: number;
                }
              | {
                  readonly file: number;
                  readonly entity: number;
                };
            readonly selection: {
              readonly class: 'essential' | 'supporting';
              readonly via:
                | 'diagnostic-input'
                | 'scope'
                | 'entity-input'
                | 'parent'
                | 'always'
                | 'file-input'
                | 'file-usage'
                | 'objective'
                | 'of-selected'
                | 'neighbours';
            };
          }
        | {
            readonly kind: 'context-change';
            readonly change: 'added' | 'updated' | 'invalidated';
            readonly effect: 'references' | 'metadata' | 'behaviour';
            readonly index: number;
            readonly base?: number;
            readonly section:
              | 'violation'
              | 'contract'
              | 'capability'
              | 'import'
              | 'verification'
              | 'guidance'
              | 'example'
              | 'convention';
            readonly subject:
              | {
                  readonly diagnostic: number;
                }
              | {
                  readonly entity: number;
                }
              | {
                  readonly step: number;
                }
              | {
                  readonly entity: number;
                  readonly example: number;
                }
              | {
                  readonly file: number;
                }
              | {
                  readonly file: number;
                  readonly entity: number;
                };
            readonly selection: {
              readonly class: 'essential' | 'supporting';
              readonly via:
                | 'diagnostic-input'
                | 'scope'
                | 'entity-input'
                | 'parent'
                | 'always'
                | 'file-input'
                | 'file-usage'
                | 'objective'
                | 'of-selected'
                | 'neighbours';
            };
          }
        | {
            readonly kind: 'candidate-record';
            readonly part:
              | 'diagnostics'
              | 'modules'
              | 'artifact'
              | 'unconsumedChanges'
              | 'undeclared';
            readonly index: number;
          };
      readonly code?: string;
      readonly severity?: 'error' | 'warning' | 'info';
      readonly bytes: number;
      readonly sha256: string;
    }>;
  };
  readonly summary: {
    readonly contextVersion: 5;
    readonly level: 'summary' | 'contract' | 'examples';
    readonly inputs: {
      readonly files: {
        readonly given: number;
        readonly resolved: number;
        readonly unresolved: readonly number[];
      };
      readonly regions: {
        readonly given: number;
        readonly resolved: number;
        readonly unresolved: readonly number[];
        readonly grain: 'file';
      };
      readonly diagnostics: {
        readonly given: number;
      };
      readonly entities: {
        readonly given: number;
        readonly resolved: number;
        readonly unresolved: readonly number[];
      };
      readonly objective: {
        readonly terms: number;
        readonly unmatchedTerms: readonly number[];
        readonly matches: number;
        readonly taken: number;
      };
    };
    readonly usage:
      | {
          readonly state: 'not-requested';
        }
      | {
          readonly state: 'unavailable';
          readonly reason: 'usage-unavailable';
        }
      | {
          readonly state: 'observed';
          readonly files: number;
          readonly observed: number;
        };
    readonly essential: {
      readonly state: 'complete' | 'split';
      readonly total: number;
      readonly bytes: number;
      readonly before: number;
      readonly returned: number;
      readonly withheld: number;
      readonly after: number;
      readonly largest: number;
    };
    readonly sections: {
      readonly violation:
        | {
            readonly state: 'listed';
            readonly total: number;
            readonly bytes: number;
            readonly before: number;
            readonly returned: number;
            readonly withheld: number;
            readonly after: number;
          }
        | {
            readonly state: 'not-requested';
          }
        | {
            readonly state: 'unavailable';
            readonly reason: 'not-validated';
          };
      readonly contract:
        | {
            readonly state: 'listed';
            readonly total: number;
            readonly bytes: number;
            readonly before: number;
            readonly returned: number;
            readonly withheld: number;
            readonly after: number;
          }
        | {
            readonly state: 'not-requested';
          };
      readonly capability:
        | {
            readonly state: 'listed';
            readonly total: number;
            readonly bytes: number;
            readonly before: number;
            readonly returned: number;
            readonly withheld: number;
            readonly after: number;
          }
        | {
            readonly state: 'not-requested';
          };
      readonly import:
        | {
            readonly state: 'listed';
            readonly total: number;
            readonly bytes: number;
            readonly before: number;
            readonly returned: number;
            readonly withheld: number;
            readonly after: number;
          }
        | {
            readonly state: 'not-requested';
          }
        | {
            readonly state: 'unavailable';
            readonly reason: 'usage-unavailable' | 'no-file-input';
          };
      readonly verification:
        | {
            readonly state: 'listed';
            readonly total: number;
            readonly bytes: number;
            readonly before: number;
            readonly returned: number;
            readonly withheld: number;
            readonly after: number;
          }
        | {
            readonly state: 'not-requested';
          };
      readonly guidance:
        | {
            readonly state: 'listed';
            readonly total: number;
            readonly bytes: number;
            readonly before: number;
            readonly returned: number;
            readonly withheld: number;
            readonly after: number;
          }
        | {
            readonly state: 'not-requested';
          };
      readonly example:
        | {
            readonly state: 'listed';
            readonly total: number;
            readonly bytes: number;
            readonly before: number;
            readonly returned: number;
            readonly withheld: number;
            readonly after: number;
          }
        | {
            readonly state: 'not-requested';
          };
      readonly convention:
        | {
            readonly state: 'listed';
            readonly total: number;
            readonly bytes: number;
            readonly before: number;
            readonly returned: number;
            readonly withheld: number;
            readonly after: number;
          }
        | {
            readonly state: 'not-requested';
          }
        | {
            readonly state: 'unavailable';
            readonly reason: 'usage-unavailable' | 'no-file-input';
          };
    };
    readonly violations:
      | {
          readonly state: 'not-validated';
        }
      | {
          readonly state: 'listed';
          readonly total: number;
          readonly errors: number;
          readonly inScope: number;
        };
    readonly cursor: string | null;
    readonly delta:
      | {
          readonly state: 'not-requested';
        }
      | {
          readonly state: 'fresh';
          readonly reason: 'base-unavailable';
        }
      | {
          readonly state: 'delta';
          readonly base: string;
          readonly effect: 'none' | 'references' | 'metadata' | 'behaviour';
          readonly held: number;
          readonly total: number;
          readonly kept: number;
          readonly added: number;
          readonly updated: number;
          readonly invalidated: number;
          readonly removed: number;
        };
    readonly budget: {
      readonly unit: 'record-bytes';
      readonly bytes: {
        readonly requested: number;
        readonly limit: number;
        readonly used: number;
      };
      readonly items: {
        readonly requested: number;
        readonly limit: number;
        readonly used: number;
      };
      readonly ceiling: number;
    };
    readonly next: 'none' | 'continue' | 'read-withheld';
  };
};

/** `impact` (implemented, AG-09.1 #27). */
export type ImpactInput = {
  readonly rev: {
    readonly projectId: string;
    readonly sessionId: string;
    readonly revisionId: number;
  };
  readonly entity:
    | {
        readonly kind: 'index';
        readonly index: number;
      }
    | {
        readonly kind: 'address';
        readonly address:
          | {
              readonly system: true;
            }
          | {
              readonly token: string;
            }
          | {
              readonly recipe: string;
            }
          | {
              readonly recipe: string;
              readonly slot: string;
            }
          | {
              readonly recipe: string;
              readonly variant: string;
            }
          | {
              readonly recipe: string;
              readonly variant: string;
              readonly value: string;
            }
          | {
              readonly theme: string;
            }
          | {
              readonly condition: string;
            }
          | {
              readonly pattern: string;
            }
          | {
              readonly property: string;
            };
      };
  readonly scope?: 'direct-compiler-sites' | 'shared-definition';
  readonly page?: {
    readonly offset: number;
    readonly limit: number;
  };
};
export type ImpactOutput = {
  readonly page: {
    readonly kind: 'pandamstyle-agent-page';
    readonly list:
      | 'diagnostics'
      | 'diagnostic-comparison'
      | 'candidates'
      | 'affected'
      | 'bootstrap'
      | 'operations'
      | 'audit-entries'
      | 'entities'
      | 'matches'
      | 'usages'
      | 'context'
      | 'context-changes'
      | 'usage-sites'
      | 'shared-definition-impact'
      | 'css-capabilities'
      | 'repairs'
      | 'vocabulary-changes';
    readonly offset: number;
    readonly records: readonly AgentRecord[];
    readonly total: number;
    readonly withheld: ReadonlyArray<{
      readonly address:
        | {
            readonly kind: 'diagnostic';
            readonly index: number;
          }
        | {
            readonly kind: 'candidate';
            readonly domain:
              | {
                  readonly kind: 'category-index';
                  readonly index: number;
                }
              | {
                  readonly kind: 'category';
                  readonly category: string;
                }
              | {
                  readonly kind: 'from-diagnostic';
                  readonly index: number;
                  readonly list?: 'expected' | 'fix';
                  readonly fix?: 0;
                };
            readonly index: number;
          }
        | {
            readonly kind: 'affected';
            readonly index: number;
          }
        | {
            readonly kind: 'bootstrap';
            readonly index: number;
          }
        | {
            readonly kind: 'audit-entry';
            readonly index: number;
          }
        | {
            readonly kind: 'entity';
            readonly index: number;
          }
        | {
            readonly kind: 'usage';
            readonly entity: number;
            readonly index: number;
          }
        | {
            readonly kind: 'usage-site';
            readonly entityIndex: number;
            readonly index: number;
          }
        | {
            readonly kind: 'impact-record';
            readonly entityIndex: number;
            readonly index: number;
          }
        | {
            readonly kind: 'css-capability';
            readonly index: number;
          }
        | {
            readonly kind: 'match';
            readonly text?: string;
            readonly filter?: {
              readonly kinds?: ReadonlyArray<
                | 'token'
                | 'recipe'
                | 'slot'
                | 'variant'
                | 'value'
                | 'condition'
                | 'theme'
                | 'pattern'
              >;
              readonly category?:
                | {
                    readonly kind: 'category-index';
                    readonly index: number;
                  }
                | {
                    readonly kind: 'category';
                    readonly category: string;
                  };
              readonly property?: {
                readonly key: string;
                readonly show?: 'compatible' | 'all';
              };
              readonly role?: string;
              readonly relatedTo?:
                | {
                    readonly kind: 'index';
                    readonly index: number;
                  }
                | {
                    readonly kind: 'address';
                    readonly address:
                      | {
                          readonly system: true;
                        }
                      | {
                          readonly token: string;
                        }
                      | {
                          readonly recipe: string;
                        }
                      | {
                          readonly recipe: string;
                          readonly slot: string;
                        }
                      | {
                          readonly recipe: string;
                          readonly variant: string;
                        }
                      | {
                          readonly recipe: string;
                          readonly variant: string;
                          readonly value: string;
                        }
                      | {
                          readonly theme: string;
                        }
                      | {
                          readonly condition: string;
                        }
                      | {
                          readonly pattern: string;
                        }
                      | {
                          readonly property: string;
                        };
                  };
              readonly component?: {
                readonly module: string;
                readonly export?: string;
              };
              readonly deprecation?: 'include' | 'exclude' | 'only';
              readonly usage?: {
                readonly state: 'used' | 'unused';
                readonly file?: string;
              };
            };
            readonly index: number;
          }
        | {
            readonly kind: 'context-item';
            readonly section:
              | 'violation'
              | 'contract'
              | 'capability'
              | 'import'
              | 'verification'
              | 'guidance'
              | 'example'
              | 'convention';
            readonly subject:
              | {
                  readonly diagnostic: number;
                }
              | {
                  readonly entity: number;
                }
              | {
                  readonly step: number;
                }
              | {
                  readonly entity: number;
                  readonly example: number;
                }
              | {
                  readonly file: number;
                }
              | {
                  readonly file: number;
                  readonly entity: number;
                };
            readonly selection: {
              readonly class: 'essential' | 'supporting';
              readonly via:
                | 'diagnostic-input'
                | 'scope'
                | 'entity-input'
                | 'parent'
                | 'always'
                | 'file-input'
                | 'file-usage'
                | 'objective'
                | 'of-selected'
                | 'neighbours';
            };
          }
        | {
            readonly kind: 'context-change';
            readonly change: 'added' | 'updated' | 'invalidated';
            readonly effect: 'references' | 'metadata' | 'behaviour';
            readonly index: number;
            readonly base?: number;
            readonly section:
              | 'violation'
              | 'contract'
              | 'capability'
              | 'import'
              | 'verification'
              | 'guidance'
              | 'example'
              | 'convention';
            readonly subject:
              | {
                  readonly diagnostic: number;
                }
              | {
                  readonly entity: number;
                }
              | {
                  readonly step: number;
                }
              | {
                  readonly entity: number;
                  readonly example: number;
                }
              | {
                  readonly file: number;
                }
              | {
                  readonly file: number;
                  readonly entity: number;
                };
            readonly selection: {
              readonly class: 'essential' | 'supporting';
              readonly via:
                | 'diagnostic-input'
                | 'scope'
                | 'entity-input'
                | 'parent'
                | 'always'
                | 'file-input'
                | 'file-usage'
                | 'objective'
                | 'of-selected'
                | 'neighbours';
            };
          }
        | {
            readonly kind: 'candidate-record';
            readonly part:
              | 'diagnostics'
              | 'modules'
              | 'artifact'
              | 'unconsumedChanges'
              | 'undeclared';
            readonly index: number;
          };
      readonly code?: string;
      readonly severity?: 'error' | 'warning' | 'info';
      readonly bytes: number;
      readonly sha256: string;
    }>;
  };
  readonly entityIndex: number;
  readonly entityDigest: string;
  readonly origin: 'definition' | 'compiler';
  readonly scope: 'direct-compiler-sites' | 'shared-definition';
  readonly completeness: 'complete' | 'partial' | 'unknown';
  readonly limitations: ReadonlyArray<
    | 'untracked-entity-kind'
    | 'analysis-not-run'
    | 'closure-incomplete'
    | 'files-not-analysed'
    | 'failed-files'
    | 'unmapped-sites'
    | 'unresolved-references'
    | 'conditions-not-followed'
    | 'property-domains-not-followed'
    | 'css-cascade-not-followed'
    | 'local-composition-not-followed'
    | 'bundler-not-followed'
    | 'runtime-selection-not-followed'
    | 'non-consumer-definitions-not-followed'
  >;
};

/** `css.capabilities` (implemented, AG-09.1 #27). */
export type CssCapabilitiesInput = {
  readonly rev: {
    readonly projectId: string;
    readonly sessionId: string;
    readonly revisionId: number;
  };
  readonly feature?: string;
  readonly page?: {
    readonly offset: number;
    readonly limit: number;
  };
};
export type CssCapabilitiesOutput = {
  readonly page: {
    readonly kind: 'pandamstyle-agent-page';
    readonly list:
      | 'diagnostics'
      | 'diagnostic-comparison'
      | 'candidates'
      | 'affected'
      | 'bootstrap'
      | 'operations'
      | 'audit-entries'
      | 'entities'
      | 'matches'
      | 'usages'
      | 'context'
      | 'context-changes'
      | 'usage-sites'
      | 'shared-definition-impact'
      | 'css-capabilities'
      | 'repairs'
      | 'vocabulary-changes';
    readonly offset: number;
    readonly records: readonly AgentRecord[];
    readonly total: number;
    readonly withheld: ReadonlyArray<{
      readonly address:
        | {
            readonly kind: 'diagnostic';
            readonly index: number;
          }
        | {
            readonly kind: 'candidate';
            readonly domain:
              | {
                  readonly kind: 'category-index';
                  readonly index: number;
                }
              | {
                  readonly kind: 'category';
                  readonly category: string;
                }
              | {
                  readonly kind: 'from-diagnostic';
                  readonly index: number;
                  readonly list?: 'expected' | 'fix';
                  readonly fix?: 0;
                };
            readonly index: number;
          }
        | {
            readonly kind: 'affected';
            readonly index: number;
          }
        | {
            readonly kind: 'bootstrap';
            readonly index: number;
          }
        | {
            readonly kind: 'audit-entry';
            readonly index: number;
          }
        | {
            readonly kind: 'entity';
            readonly index: number;
          }
        | {
            readonly kind: 'usage';
            readonly entity: number;
            readonly index: number;
          }
        | {
            readonly kind: 'usage-site';
            readonly entityIndex: number;
            readonly index: number;
          }
        | {
            readonly kind: 'impact-record';
            readonly entityIndex: number;
            readonly index: number;
          }
        | {
            readonly kind: 'css-capability';
            readonly index: number;
          }
        | {
            readonly kind: 'match';
            readonly text?: string;
            readonly filter?: {
              readonly kinds?: ReadonlyArray<
                | 'token'
                | 'recipe'
                | 'slot'
                | 'variant'
                | 'value'
                | 'condition'
                | 'theme'
                | 'pattern'
              >;
              readonly category?:
                | {
                    readonly kind: 'category-index';
                    readonly index: number;
                  }
                | {
                    readonly kind: 'category';
                    readonly category: string;
                  };
              readonly property?: {
                readonly key: string;
                readonly show?: 'compatible' | 'all';
              };
              readonly role?: string;
              readonly relatedTo?:
                | {
                    readonly kind: 'index';
                    readonly index: number;
                  }
                | {
                    readonly kind: 'address';
                    readonly address:
                      | {
                          readonly system: true;
                        }
                      | {
                          readonly token: string;
                        }
                      | {
                          readonly recipe: string;
                        }
                      | {
                          readonly recipe: string;
                          readonly slot: string;
                        }
                      | {
                          readonly recipe: string;
                          readonly variant: string;
                        }
                      | {
                          readonly recipe: string;
                          readonly variant: string;
                          readonly value: string;
                        }
                      | {
                          readonly theme: string;
                        }
                      | {
                          readonly condition: string;
                        }
                      | {
                          readonly pattern: string;
                        }
                      | {
                          readonly property: string;
                        };
                  };
              readonly component?: {
                readonly module: string;
                readonly export?: string;
              };
              readonly deprecation?: 'include' | 'exclude' | 'only';
              readonly usage?: {
                readonly state: 'used' | 'unused';
                readonly file?: string;
              };
            };
            readonly index: number;
          }
        | {
            readonly kind: 'context-item';
            readonly section:
              | 'violation'
              | 'contract'
              | 'capability'
              | 'import'
              | 'verification'
              | 'guidance'
              | 'example'
              | 'convention';
            readonly subject:
              | {
                  readonly diagnostic: number;
                }
              | {
                  readonly entity: number;
                }
              | {
                  readonly step: number;
                }
              | {
                  readonly entity: number;
                  readonly example: number;
                }
              | {
                  readonly file: number;
                }
              | {
                  readonly file: number;
                  readonly entity: number;
                };
            readonly selection: {
              readonly class: 'essential' | 'supporting';
              readonly via:
                | 'diagnostic-input'
                | 'scope'
                | 'entity-input'
                | 'parent'
                | 'always'
                | 'file-input'
                | 'file-usage'
                | 'objective'
                | 'of-selected'
                | 'neighbours';
            };
          }
        | {
            readonly kind: 'context-change';
            readonly change: 'added' | 'updated' | 'invalidated';
            readonly effect: 'references' | 'metadata' | 'behaviour';
            readonly index: number;
            readonly base?: number;
            readonly section:
              | 'violation'
              | 'contract'
              | 'capability'
              | 'import'
              | 'verification'
              | 'guidance'
              | 'example'
              | 'convention';
            readonly subject:
              | {
                  readonly diagnostic: number;
                }
              | {
                  readonly entity: number;
                }
              | {
                  readonly step: number;
                }
              | {
                  readonly entity: number;
                  readonly example: number;
                }
              | {
                  readonly file: number;
                }
              | {
                  readonly file: number;
                  readonly entity: number;
                };
            readonly selection: {
              readonly class: 'essential' | 'supporting';
              readonly via:
                | 'diagnostic-input'
                | 'scope'
                | 'entity-input'
                | 'parent'
                | 'always'
                | 'file-input'
                | 'file-usage'
                | 'objective'
                | 'of-selected'
                | 'neighbours';
            };
          }
        | {
            readonly kind: 'candidate-record';
            readonly part:
              | 'diagnostics'
              | 'modules'
              | 'artifact'
              | 'unconsumedChanges'
              | 'undeclared';
            readonly index: number;
          };
      readonly code?: string;
      readonly severity?: 'error' | 'warning' | 'info';
      readonly bytes: number;
      readonly sha256: string;
    }>;
  };
  readonly evaluation: 'evaluated' | 'not-evaluated' | 'not-observed';
  readonly limitations: readonly 'definition-origin-not-reported'[];
  readonly factsDigest: string | null;
  readonly resolutionDigest: string;
  readonly enforcement: 'advisory' | 'enforced';
  readonly compatDataVersion: string;
};

/** `repair.propose` (implemented, AG-07.2 #24). */
export type RepairProposeInput = {
  readonly rev: {
    readonly projectId: string;
    readonly sessionId: string;
    readonly revisionId: number;
  };
  readonly diagnostics: readonly number[];
  readonly scope?: readonly string[];
  readonly page?: {
    readonly offset: number;
    readonly limit: number;
  };
};
export type RepairProposeOutput = {
  readonly totals: {
    readonly proposed: number;
    readonly ambiguous: number;
    readonly unsupported: number;
    readonly consequence: number;
  };
  readonly page: {
    readonly kind: 'pandamstyle-agent-page';
    readonly list:
      | 'diagnostics'
      | 'diagnostic-comparison'
      | 'candidates'
      | 'affected'
      | 'bootstrap'
      | 'operations'
      | 'audit-entries'
      | 'entities'
      | 'matches'
      | 'usages'
      | 'context'
      | 'context-changes'
      | 'usage-sites'
      | 'shared-definition-impact'
      | 'css-capabilities'
      | 'repairs'
      | 'vocabulary-changes';
    readonly offset: number;
    readonly records: readonly AgentRecord[];
    readonly total: number;
    readonly withheld: ReadonlyArray<{
      readonly address:
        | {
            readonly kind: 'diagnostic';
            readonly index: number;
          }
        | {
            readonly kind: 'candidate';
            readonly domain:
              | {
                  readonly kind: 'category-index';
                  readonly index: number;
                }
              | {
                  readonly kind: 'category';
                  readonly category: string;
                }
              | {
                  readonly kind: 'from-diagnostic';
                  readonly index: number;
                  readonly list?: 'expected' | 'fix';
                  readonly fix?: 0;
                };
            readonly index: number;
          }
        | {
            readonly kind: 'affected';
            readonly index: number;
          }
        | {
            readonly kind: 'bootstrap';
            readonly index: number;
          }
        | {
            readonly kind: 'audit-entry';
            readonly index: number;
          }
        | {
            readonly kind: 'entity';
            readonly index: number;
          }
        | {
            readonly kind: 'usage';
            readonly entity: number;
            readonly index: number;
          }
        | {
            readonly kind: 'usage-site';
            readonly entityIndex: number;
            readonly index: number;
          }
        | {
            readonly kind: 'impact-record';
            readonly entityIndex: number;
            readonly index: number;
          }
        | {
            readonly kind: 'css-capability';
            readonly index: number;
          }
        | {
            readonly kind: 'match';
            readonly text?: string;
            readonly filter?: {
              readonly kinds?: ReadonlyArray<
                | 'token'
                | 'recipe'
                | 'slot'
                | 'variant'
                | 'value'
                | 'condition'
                | 'theme'
                | 'pattern'
              >;
              readonly category?:
                | {
                    readonly kind: 'category-index';
                    readonly index: number;
                  }
                | {
                    readonly kind: 'category';
                    readonly category: string;
                  };
              readonly property?: {
                readonly key: string;
                readonly show?: 'compatible' | 'all';
              };
              readonly role?: string;
              readonly relatedTo?:
                | {
                    readonly kind: 'index';
                    readonly index: number;
                  }
                | {
                    readonly kind: 'address';
                    readonly address:
                      | {
                          readonly system: true;
                        }
                      | {
                          readonly token: string;
                        }
                      | {
                          readonly recipe: string;
                        }
                      | {
                          readonly recipe: string;
                          readonly slot: string;
                        }
                      | {
                          readonly recipe: string;
                          readonly variant: string;
                        }
                      | {
                          readonly recipe: string;
                          readonly variant: string;
                          readonly value: string;
                        }
                      | {
                          readonly theme: string;
                        }
                      | {
                          readonly condition: string;
                        }
                      | {
                          readonly pattern: string;
                        }
                      | {
                          readonly property: string;
                        };
                  };
              readonly component?: {
                readonly module: string;
                readonly export?: string;
              };
              readonly deprecation?: 'include' | 'exclude' | 'only';
              readonly usage?: {
                readonly state: 'used' | 'unused';
                readonly file?: string;
              };
            };
            readonly index: number;
          }
        | {
            readonly kind: 'context-item';
            readonly section:
              | 'violation'
              | 'contract'
              | 'capability'
              | 'import'
              | 'verification'
              | 'guidance'
              | 'example'
              | 'convention';
            readonly subject:
              | {
                  readonly diagnostic: number;
                }
              | {
                  readonly entity: number;
                }
              | {
                  readonly step: number;
                }
              | {
                  readonly entity: number;
                  readonly example: number;
                }
              | {
                  readonly file: number;
                }
              | {
                  readonly file: number;
                  readonly entity: number;
                };
            readonly selection: {
              readonly class: 'essential' | 'supporting';
              readonly via:
                | 'diagnostic-input'
                | 'scope'
                | 'entity-input'
                | 'parent'
                | 'always'
                | 'file-input'
                | 'file-usage'
                | 'objective'
                | 'of-selected'
                | 'neighbours';
            };
          }
        | {
            readonly kind: 'context-change';
            readonly change: 'added' | 'updated' | 'invalidated';
            readonly effect: 'references' | 'metadata' | 'behaviour';
            readonly index: number;
            readonly base?: number;
            readonly section:
              | 'violation'
              | 'contract'
              | 'capability'
              | 'import'
              | 'verification'
              | 'guidance'
              | 'example'
              | 'convention';
            readonly subject:
              | {
                  readonly diagnostic: number;
                }
              | {
                  readonly entity: number;
                }
              | {
                  readonly step: number;
                }
              | {
                  readonly entity: number;
                  readonly example: number;
                }
              | {
                  readonly file: number;
                }
              | {
                  readonly file: number;
                  readonly entity: number;
                };
            readonly selection: {
              readonly class: 'essential' | 'supporting';
              readonly via:
                | 'diagnostic-input'
                | 'scope'
                | 'entity-input'
                | 'parent'
                | 'always'
                | 'file-input'
                | 'file-usage'
                | 'objective'
                | 'of-selected'
                | 'neighbours';
            };
          }
        | {
            readonly kind: 'candidate-record';
            readonly part:
              | 'diagnostics'
              | 'modules'
              | 'artifact'
              | 'unconsumedChanges'
              | 'undeclared';
            readonly index: number;
          };
      readonly code?: string;
      readonly severity?: 'error' | 'warning' | 'info';
      readonly bytes: number;
      readonly sha256: string;
    }>;
  };
};

/** `repair.simulate` (implemented, AG-07.2 #24). */
export type RepairSimulateInput = {
  readonly rev: {
    readonly projectId: string;
    readonly sessionId: string;
    readonly revisionId: number;
  };
  readonly selection: {
    readonly diagnostic: number;
    readonly alternativeId: string;
  };
  readonly changeHash: string;
  readonly scope?: readonly string[];
};
export type RepairSimulateOutput = {
  readonly proposalId: string | null;
  readonly selection: {
    readonly diagnostic: number;
    readonly alternativeId: string;
  };
  readonly changeHash: string;
  readonly target: {
    readonly id: string;
    readonly site: string;
  } | null;
  readonly verdict: {
    readonly ok: boolean;
    readonly complete: boolean;
  } | null;
  readonly effects: {
    readonly target: {
      readonly state: 'resolved' | 'unknown' | 'persisting' | 'superseded';
      readonly evidence: string;
    };
    readonly other: {
      readonly resolved: number;
      readonly unknown: number;
      readonly persisting: number;
      readonly superseded: number;
    } | null;
    readonly revealedOrIntroduced: {
      readonly total: number;
      readonly entries: ReadonlyArray<{
        readonly code: string;
        readonly continuity: 'unknown' | 'unmatched';
        readonly cause: {
          readonly class: string | null;
          readonly confidence: string;
          readonly alternatives: readonly string[];
        };
      }>;
    } | null;
  } | null;
  readonly attempt: {
    readonly continuity: string;
    readonly recorded: boolean;
  } | null;
  readonly decision: 'caller';
  readonly equivalence: 'none';
  readonly notEstablished: readonly string[];
  readonly unreleasedCandidate: string | null;
  readonly next: ReadonlyArray<{
    readonly step: string;
  }>;
};

/** `repair.apply` (implemented, AG-07.3 #25). */
export type RepairApplyInput = {
  readonly rev: {
    readonly projectId: string;
    readonly sessionId: string;
    readonly revisionId: number;
  };
  readonly proposalId: string;
  readonly scope?: readonly string[];
};
export type RepairApplyOutput = {
  readonly proposalId: string;
  readonly state: 'applied' | 'not-applied' | 'interrupted';
  readonly files: ReadonlyArray<{
    readonly path: string;
    readonly state: 'written' | 'not-written' | 'changed' | 'missing';
  }>;
  readonly revision: {
    readonly projectId: string;
    readonly sessionId: string;
    readonly revisionId: number;
  } | null;
  readonly verdict: {
    readonly ok: boolean;
  } | null;
  readonly publication: {
    readonly status: 'published' | 'not-published' | 'not-observed';
    readonly generationId: number | null;
  };
  readonly previous: {
    readonly state: 'applied' | 'not-applied' | 'interrupted';
    readonly files: ReadonlyArray<{
      readonly path: string;
      readonly state: 'written' | 'not-written' | 'changed' | 'missing';
    }>;
  } | null;
  readonly next: ReadonlyArray<{
    readonly step: string;
  }>;
};

/** `checks.list` (implemented, AG-09.2 #28). */
export type ChecksListInput = {
  readonly kind?:
    | 'compilation'
    | 'typecheck'
    | 'dom'
    | 'accessibility'
    | 'screenshot'
    | 'visual-comparison'
    | 'behavior';
};
export type ChecksListOutput = {
  readonly checks: ReadonlyArray<{
    readonly id: string;
    readonly kind:
      | 'compilation'
      | 'typecheck'
      | 'dom'
      | 'accessibility'
      | 'screenshot'
      | 'visual-comparison'
      | 'behavior';
  }>;
};

/** `checks.run` (implemented, AG-09.2 #28). */
export type ChecksRunInput = {
  readonly rev: {
    readonly projectId: string;
    readonly sessionId: string;
    readonly revisionId: number;
  };
  readonly checkId: string;
};
export type ChecksRunOutput = {
  readonly checkId: string;
  readonly kind:
    | 'compilation'
    | 'typecheck'
    | 'dom'
    | 'accessibility'
    | 'screenshot'
    | 'visual-comparison'
    | 'behavior'
    | null;
  readonly status:
    | 'completed'
    | 'failed'
    | 'incomplete'
    | 'unavailable'
    | 'denied';
  readonly reason:
    | 'check-not-declared'
    | 'checks-not-configured'
    | 'check-busy'
    | 'stale-revision'
    | 'accepted-snapshot-unavailable'
    | 'check-inputs-unverified'
    | 'check-deadline'
    | 'cancelled'
    | 'revoked'
    | 'tool-missing'
    | 'tool-start-failed'
    | 'tool-terminated'
    | 'report-missing'
    | 'report-invalid'
    | 'artifact-missing'
    | 'report-not-completed'
    | 'contradictory-report'
    | 'no-verdict'
    | 'stale-generation'
    | 'stale-inputs'
    | 'stale-environment'
    | 'evidence-unverified'
    | 'check-failed'
    | null;
  readonly verdict: 'pass' | 'fail' | null;
  readonly freshness: 'matching' | 'stale' | 'unverified';
  readonly exitCode: number | null;
  readonly identities: {
    readonly revision: {
      readonly projectId: string;
      readonly sessionId: string;
      readonly revisionId: number;
    };
    readonly generationId: number;
    readonly inputDigest: string | null;
    readonly environmentDigest: string | null;
    readonly browser: 'used' | 'none' | null;
  } | null;
  readonly outputs: {
    readonly stdout: {
      readonly bytes: number;
      readonly truncated: boolean;
    } | null;
    readonly stderr: {
      readonly bytes: number;
      readonly truncated: boolean;
    } | null;
    readonly artifact: {
      readonly bytes: number;
      readonly truncated: boolean;
    } | null;
  };
  readonly next: ReadonlyArray<{
    readonly step: string;
  }>;
};

/** `extend.request` (implemented, AG-08.1 #26). */
export type ExtendRequestInput = {
  readonly rev: {
    readonly projectId: string;
    readonly sessionId: string;
    readonly revisionId: number;
  };
  readonly request: {
    readonly intent: string;
    readonly missingConcept: string;
    readonly affectedUsages: readonly string[];
    readonly alternatives: readonly string[];
    readonly gapType: 'missing-vocabulary' | 'ambiguous' | 'incompatible';
    readonly proposal: {
      readonly target:
        | {
            readonly token: string;
          }
        | {
            readonly recipe: string;
          }
        | {
            readonly recipe: string;
            readonly slot: string;
          }
        | {
            readonly recipe: string;
            readonly variant: string;
          }
        | {
            readonly recipe: string;
            readonly variant: string;
            readonly value: string;
          }
        | {
            readonly theme: string;
          }
        | {
            readonly condition: string;
          }
        | {
            readonly pattern: string;
          };
      readonly summary: string;
    } | null;
    readonly expectedVerification: readonly string[];
  };
};
export type ExtendRequestOutput = {
  readonly requestDigest: string;
  readonly decision:
    | {
        readonly status: 'ready';
      }
    | {
        readonly status: 'unresolved';
        readonly reason:
          | 'ambiguous'
          | 'incompatible'
          | 'incomplete-evidence'
          | 'target-already-declared'
          | 'parent-unavailable'
          | 'compiler-owned-pattern'
          | 'review-unresolved';
        readonly reviewReason: string | null;
      };
};

/** `extend.propose` (implemented, AG-08.1 #26). */
export type ExtendProposeInput = {
  readonly rev: {
    readonly projectId: string;
    readonly sessionId: string;
    readonly revisionId: number;
  };
  readonly request: {
    readonly intent: string;
    readonly missingConcept: string;
    readonly affectedUsages: readonly string[];
    readonly alternatives: readonly string[];
    readonly gapType: 'missing-vocabulary' | 'ambiguous' | 'incompatible';
    readonly proposal: {
      readonly target:
        | {
            readonly token: string;
          }
        | {
            readonly recipe: string;
          }
        | {
            readonly recipe: string;
            readonly slot: string;
          }
        | {
            readonly recipe: string;
            readonly variant: string;
          }
        | {
            readonly recipe: string;
            readonly variant: string;
            readonly value: string;
          }
        | {
            readonly theme: string;
          }
        | {
            readonly condition: string;
          }
        | {
            readonly pattern: string;
          };
      readonly summary: string;
    } | null;
    readonly expectedVerification: readonly string[];
  };
  readonly requestDigest: string;
  readonly unresolvedReason: string | null;
};
export type ExtendProposeOutput = {
  readonly requestDigest: string;
  readonly decision:
    | {
        readonly status: 'proposed';
        readonly proposalDigest: string;
        readonly verification: 'pending';
      }
    | {
        readonly status: 'unresolved';
        readonly reason:
          | 'ambiguous'
          | 'incompatible'
          | 'incomplete-evidence'
          | 'target-already-declared'
          | 'parent-unavailable'
          | 'compiler-owned-pattern'
          | 'review-unresolved';
        readonly reviewReason: string | null;
      };
};

/** `extend.check` (implemented, AG-08.1 #26). */
export type ExtendCheckInput = {
  readonly rev: {
    readonly projectId: string;
    readonly sessionId: string;
    readonly revisionId: number;
  };
  readonly request: {
    readonly intent: string;
    readonly missingConcept: string;
    readonly affectedUsages: readonly string[];
    readonly alternatives: readonly string[];
    readonly gapType: 'missing-vocabulary' | 'ambiguous' | 'incompatible';
    readonly proposal: {
      readonly target:
        | {
            readonly token: string;
          }
        | {
            readonly recipe: string;
          }
        | {
            readonly recipe: string;
            readonly slot: string;
          }
        | {
            readonly recipe: string;
            readonly variant: string;
          }
        | {
            readonly recipe: string;
            readonly variant: string;
            readonly value: string;
          }
        | {
            readonly theme: string;
          }
        | {
            readonly condition: string;
          }
        | {
            readonly pattern: string;
          };
      readonly summary: string;
    } | null;
    readonly expectedVerification: readonly string[];
  };
  readonly requestDigest: string;
  readonly proposalDigest: string;
  readonly edit: {
    readonly path: string;
    readonly expectedSha256: string;
    readonly edits: ReadonlyArray<{
      readonly start: number;
      readonly end: number;
      readonly text: string;
    }>;
  };
};
export type ExtendCheckOutput = {
  readonly checkId: string | null;
  readonly requestDigest: string;
  readonly proposalDigest: string;
  readonly baseRevision: {
    readonly projectId: string;
    readonly sessionId: string;
    readonly revisionId: number;
  };
  readonly definition: {
    readonly path: string;
    readonly before: string;
    readonly after: string;
  };
  readonly verdict: {
    readonly ok: boolean;
  };
  readonly diagnostics: {
    readonly total: number;
    readonly entries: readonly AgentRecord[];
  };
  readonly vocabulary: {
    readonly status: 'same' | 'changed';
    readonly added: number;
    readonly changed: number;
    readonly removed: number;
  } | null;
  readonly page: {
    readonly kind: 'pandamstyle-agent-page';
    readonly list:
      | 'diagnostics'
      | 'diagnostic-comparison'
      | 'candidates'
      | 'affected'
      | 'bootstrap'
      | 'operations'
      | 'audit-entries'
      | 'entities'
      | 'matches'
      | 'usages'
      | 'context'
      | 'context-changes'
      | 'usage-sites'
      | 'shared-definition-impact'
      | 'css-capabilities'
      | 'repairs'
      | 'vocabulary-changes';
    readonly offset: number;
    readonly records: readonly AgentRecord[];
    readonly total: number;
    readonly withheld: ReadonlyArray<{
      readonly address:
        | {
            readonly kind: 'diagnostic';
            readonly index: number;
          }
        | {
            readonly kind: 'candidate';
            readonly domain:
              | {
                  readonly kind: 'category-index';
                  readonly index: number;
                }
              | {
                  readonly kind: 'category';
                  readonly category: string;
                }
              | {
                  readonly kind: 'from-diagnostic';
                  readonly index: number;
                  readonly list?: 'expected' | 'fix';
                  readonly fix?: 0;
                };
            readonly index: number;
          }
        | {
            readonly kind: 'affected';
            readonly index: number;
          }
        | {
            readonly kind: 'bootstrap';
            readonly index: number;
          }
        | {
            readonly kind: 'audit-entry';
            readonly index: number;
          }
        | {
            readonly kind: 'entity';
            readonly index: number;
          }
        | {
            readonly kind: 'usage';
            readonly entity: number;
            readonly index: number;
          }
        | {
            readonly kind: 'usage-site';
            readonly entityIndex: number;
            readonly index: number;
          }
        | {
            readonly kind: 'impact-record';
            readonly entityIndex: number;
            readonly index: number;
          }
        | {
            readonly kind: 'css-capability';
            readonly index: number;
          }
        | {
            readonly kind: 'match';
            readonly text?: string;
            readonly filter?: {
              readonly kinds?: ReadonlyArray<
                | 'token'
                | 'recipe'
                | 'slot'
                | 'variant'
                | 'value'
                | 'condition'
                | 'theme'
                | 'pattern'
              >;
              readonly category?:
                | {
                    readonly kind: 'category-index';
                    readonly index: number;
                  }
                | {
                    readonly kind: 'category';
                    readonly category: string;
                  };
              readonly property?: {
                readonly key: string;
                readonly show?: 'compatible' | 'all';
              };
              readonly role?: string;
              readonly relatedTo?:
                | {
                    readonly kind: 'index';
                    readonly index: number;
                  }
                | {
                    readonly kind: 'address';
                    readonly address:
                      | {
                          readonly system: true;
                        }
                      | {
                          readonly token: string;
                        }
                      | {
                          readonly recipe: string;
                        }
                      | {
                          readonly recipe: string;
                          readonly slot: string;
                        }
                      | {
                          readonly recipe: string;
                          readonly variant: string;
                        }
                      | {
                          readonly recipe: string;
                          readonly variant: string;
                          readonly value: string;
                        }
                      | {
                          readonly theme: string;
                        }
                      | {
                          readonly condition: string;
                        }
                      | {
                          readonly pattern: string;
                        }
                      | {
                          readonly property: string;
                        };
                  };
              readonly component?: {
                readonly module: string;
                readonly export?: string;
              };
              readonly deprecation?: 'include' | 'exclude' | 'only';
              readonly usage?: {
                readonly state: 'used' | 'unused';
                readonly file?: string;
              };
            };
            readonly index: number;
          }
        | {
            readonly kind: 'context-item';
            readonly section:
              | 'violation'
              | 'contract'
              | 'capability'
              | 'import'
              | 'verification'
              | 'guidance'
              | 'example'
              | 'convention';
            readonly subject:
              | {
                  readonly diagnostic: number;
                }
              | {
                  readonly entity: number;
                }
              | {
                  readonly step: number;
                }
              | {
                  readonly entity: number;
                  readonly example: number;
                }
              | {
                  readonly file: number;
                }
              | {
                  readonly file: number;
                  readonly entity: number;
                };
            readonly selection: {
              readonly class: 'essential' | 'supporting';
              readonly via:
                | 'diagnostic-input'
                | 'scope'
                | 'entity-input'
                | 'parent'
                | 'always'
                | 'file-input'
                | 'file-usage'
                | 'objective'
                | 'of-selected'
                | 'neighbours';
            };
          }
        | {
            readonly kind: 'context-change';
            readonly change: 'added' | 'updated' | 'invalidated';
            readonly effect: 'references' | 'metadata' | 'behaviour';
            readonly index: number;
            readonly base?: number;
            readonly section:
              | 'violation'
              | 'contract'
              | 'capability'
              | 'import'
              | 'verification'
              | 'guidance'
              | 'example'
              | 'convention';
            readonly subject:
              | {
                  readonly diagnostic: number;
                }
              | {
                  readonly entity: number;
                }
              | {
                  readonly step: number;
                }
              | {
                  readonly entity: number;
                  readonly example: number;
                }
              | {
                  readonly file: number;
                }
              | {
                  readonly file: number;
                  readonly entity: number;
                };
            readonly selection: {
              readonly class: 'essential' | 'supporting';
              readonly via:
                | 'diagnostic-input'
                | 'scope'
                | 'entity-input'
                | 'parent'
                | 'always'
                | 'file-input'
                | 'file-usage'
                | 'objective'
                | 'of-selected'
                | 'neighbours';
            };
          }
        | {
            readonly kind: 'candidate-record';
            readonly part:
              | 'diagnostics'
              | 'modules'
              | 'artifact'
              | 'unconsumedChanges'
              | 'undeclared';
            readonly index: number;
          };
      readonly code?: string;
      readonly severity?: 'error' | 'warning' | 'info';
      readonly bytes: number;
      readonly sha256: string;
    }>;
  };
  readonly next: ReadonlyArray<{
    readonly step: string;
  }>;
};

/** `extend.apply` (implemented, AG-08.1 #26). */
export type ExtendApplyInput = {
  readonly rev: {
    readonly projectId: string;
    readonly sessionId: string;
    readonly revisionId: number;
  };
  readonly checkId: string;
};
export type ExtendApplyOutput = {
  readonly checkId: string;
  readonly requestDigest: string | null;
  readonly proposalDigest: string | null;
  readonly baseRevision: {
    readonly projectId: string;
    readonly sessionId: string;
    readonly revisionId: number;
  } | null;
  readonly definition: {
    readonly path: string;
    readonly before: string;
    readonly after: string;
  } | null;
  readonly vocabulary: {
    readonly status: 'same' | 'changed';
    readonly added: number;
    readonly changed: number;
    readonly removed: number;
  } | null;
  readonly state: 'applied' | 'not-applied' | 'interrupted';
  readonly files: ReadonlyArray<{
    readonly path: string;
    readonly state: 'written' | 'not-written' | 'changed' | 'missing';
  }>;
  readonly revision: {
    readonly projectId: string;
    readonly sessionId: string;
    readonly revisionId: number;
  } | null;
  readonly verdict: {
    readonly ok: boolean;
  } | null;
  readonly publication: {
    readonly status: 'published' | 'not-published' | 'not-observed';
    readonly generationId: number | null;
  };
  readonly previous: {
    readonly state: 'applied' | 'not-applied' | 'interrupted';
    readonly files: ReadonlyArray<{
      readonly path: string;
      readonly state: 'written' | 'not-written' | 'changed' | 'missing';
    }>;
  } | null;
  readonly next: ReadonlyArray<{
    readonly step: string;
  }>;
};

/** `extend.result` (implemented, AG-08.1 #26). */
export type ExtendResultInput = {
  readonly requestDigest: string;
  readonly page?: {
    readonly offset: number;
    readonly limit: number;
  };
};
export type ExtendResultOutput = {
  readonly requestDigest: string;
  readonly proposalDigest: string | null;
  readonly status:
    | 'unresolved'
    | 'proposed'
    | 'check-refused'
    | 'checked'
    | 'applied'
    | 'not-applied'
    | 'interrupted'
    | 'stale';
  readonly reason: string | null;
  readonly reviewReason: string | null;
  readonly alternatives: readonly AgentRecord[];
  readonly baseRevision: {
    readonly projectId: string;
    readonly sessionId: string;
    readonly revisionId: number;
  };
  readonly revision: {
    readonly projectId: string;
    readonly sessionId: string;
    readonly revisionId: number;
  } | null;
  readonly verdict: {
    readonly ok: boolean;
  } | null;
  readonly publication: {
    readonly status: 'published' | 'not-published' | 'not-observed';
    readonly generationId: number | null;
  } | null;
  readonly vocabulary: {
    readonly status: 'same' | 'changed';
    readonly added: number;
    readonly changed: number;
    readonly removed: number;
  } | null;
  readonly page: {
    readonly kind: 'pandamstyle-agent-page';
    readonly list:
      | 'diagnostics'
      | 'diagnostic-comparison'
      | 'candidates'
      | 'affected'
      | 'bootstrap'
      | 'operations'
      | 'audit-entries'
      | 'entities'
      | 'matches'
      | 'usages'
      | 'context'
      | 'context-changes'
      | 'usage-sites'
      | 'shared-definition-impact'
      | 'css-capabilities'
      | 'repairs'
      | 'vocabulary-changes';
    readonly offset: number;
    readonly records: readonly AgentRecord[];
    readonly total: number;
    readonly withheld: ReadonlyArray<{
      readonly address:
        | {
            readonly kind: 'diagnostic';
            readonly index: number;
          }
        | {
            readonly kind: 'candidate';
            readonly domain:
              | {
                  readonly kind: 'category-index';
                  readonly index: number;
                }
              | {
                  readonly kind: 'category';
                  readonly category: string;
                }
              | {
                  readonly kind: 'from-diagnostic';
                  readonly index: number;
                  readonly list?: 'expected' | 'fix';
                  readonly fix?: 0;
                };
            readonly index: number;
          }
        | {
            readonly kind: 'affected';
            readonly index: number;
          }
        | {
            readonly kind: 'bootstrap';
            readonly index: number;
          }
        | {
            readonly kind: 'audit-entry';
            readonly index: number;
          }
        | {
            readonly kind: 'entity';
            readonly index: number;
          }
        | {
            readonly kind: 'usage';
            readonly entity: number;
            readonly index: number;
          }
        | {
            readonly kind: 'usage-site';
            readonly entityIndex: number;
            readonly index: number;
          }
        | {
            readonly kind: 'impact-record';
            readonly entityIndex: number;
            readonly index: number;
          }
        | {
            readonly kind: 'css-capability';
            readonly index: number;
          }
        | {
            readonly kind: 'match';
            readonly text?: string;
            readonly filter?: {
              readonly kinds?: ReadonlyArray<
                | 'token'
                | 'recipe'
                | 'slot'
                | 'variant'
                | 'value'
                | 'condition'
                | 'theme'
                | 'pattern'
              >;
              readonly category?:
                | {
                    readonly kind: 'category-index';
                    readonly index: number;
                  }
                | {
                    readonly kind: 'category';
                    readonly category: string;
                  };
              readonly property?: {
                readonly key: string;
                readonly show?: 'compatible' | 'all';
              };
              readonly role?: string;
              readonly relatedTo?:
                | {
                    readonly kind: 'index';
                    readonly index: number;
                  }
                | {
                    readonly kind: 'address';
                    readonly address:
                      | {
                          readonly system: true;
                        }
                      | {
                          readonly token: string;
                        }
                      | {
                          readonly recipe: string;
                        }
                      | {
                          readonly recipe: string;
                          readonly slot: string;
                        }
                      | {
                          readonly recipe: string;
                          readonly variant: string;
                        }
                      | {
                          readonly recipe: string;
                          readonly variant: string;
                          readonly value: string;
                        }
                      | {
                          readonly theme: string;
                        }
                      | {
                          readonly condition: string;
                        }
                      | {
                          readonly pattern: string;
                        }
                      | {
                          readonly property: string;
                        };
                  };
              readonly component?: {
                readonly module: string;
                readonly export?: string;
              };
              readonly deprecation?: 'include' | 'exclude' | 'only';
              readonly usage?: {
                readonly state: 'used' | 'unused';
                readonly file?: string;
              };
            };
            readonly index: number;
          }
        | {
            readonly kind: 'context-item';
            readonly section:
              | 'violation'
              | 'contract'
              | 'capability'
              | 'import'
              | 'verification'
              | 'guidance'
              | 'example'
              | 'convention';
            readonly subject:
              | {
                  readonly diagnostic: number;
                }
              | {
                  readonly entity: number;
                }
              | {
                  readonly step: number;
                }
              | {
                  readonly entity: number;
                  readonly example: number;
                }
              | {
                  readonly file: number;
                }
              | {
                  readonly file: number;
                  readonly entity: number;
                };
            readonly selection: {
              readonly class: 'essential' | 'supporting';
              readonly via:
                | 'diagnostic-input'
                | 'scope'
                | 'entity-input'
                | 'parent'
                | 'always'
                | 'file-input'
                | 'file-usage'
                | 'objective'
                | 'of-selected'
                | 'neighbours';
            };
          }
        | {
            readonly kind: 'context-change';
            readonly change: 'added' | 'updated' | 'invalidated';
            readonly effect: 'references' | 'metadata' | 'behaviour';
            readonly index: number;
            readonly base?: number;
            readonly section:
              | 'violation'
              | 'contract'
              | 'capability'
              | 'import'
              | 'verification'
              | 'guidance'
              | 'example'
              | 'convention';
            readonly subject:
              | {
                  readonly diagnostic: number;
                }
              | {
                  readonly entity: number;
                }
              | {
                  readonly step: number;
                }
              | {
                  readonly entity: number;
                  readonly example: number;
                }
              | {
                  readonly file: number;
                }
              | {
                  readonly file: number;
                  readonly entity: number;
                };
            readonly selection: {
              readonly class: 'essential' | 'supporting';
              readonly via:
                | 'diagnostic-input'
                | 'scope'
                | 'entity-input'
                | 'parent'
                | 'always'
                | 'file-input'
                | 'file-usage'
                | 'objective'
                | 'of-selected'
                | 'neighbours';
            };
          }
        | {
            readonly kind: 'candidate-record';
            readonly part:
              | 'diagnostics'
              | 'modules'
              | 'artifact'
              | 'unconsumedChanges'
              | 'undeclared';
            readonly index: number;
          };
      readonly code?: string;
      readonly severity?: 'error' | 'warning' | 'info';
      readonly bytes: number;
      readonly sha256: string;
    }>;
  };
  readonly next: ReadonlyArray<{
    readonly step: string;
  }>;
};

/** `session.open` (implemented, AG-02.1 #11). */
export type SessionOpenInput = {
  readonly config: string;
  readonly mode: 'standalone';
};
export type SessionOpenOutput = {
  readonly identities: {
    readonly revision: {
      readonly projectId: string;
      readonly sessionId: string;
      readonly revisionId: number;
    };
    readonly designSystem: {
      readonly systemId: string;
      readonly registryDigest: string | null;
    } | null;
  };
};

/** `session.attach` (implemented, AG-02.1 #11). */
export type SessionAttachInput = {
  readonly projectId?: string;
  readonly outDir?: string;
  readonly protocolVersions: readonly number[];
};
export type SessionAttachOutput = {
  readonly identities: {
    readonly projectId?: string;
    readonly sessionId?: string;
    readonly revision?: {
      readonly projectId: string;
      readonly sessionId: string;
      readonly revisionId: number;
    };
    readonly designSystem?: {
      readonly systemId: string;
      readonly registryDigest: string | null;
    };
    readonly discovery?: {
      readonly schemaVersion: 1;
      readonly digest: string;
    };
    readonly lastValidDesignSystem?: {
      readonly systemId: string;
      readonly registryDigest: string | null;
      readonly derivedFromRevision: {
        readonly projectId: string;
        readonly sessionId: string;
        readonly revisionId: number;
      };
    };
  };
  readonly granted: ReadonlyArray<
    | 'consult'
    | 'publish'
    | 'mutate-sources'
    | 'extend-design-system'
    | 'materialize-audit'
    | 'load-config'
    | 'manage-session'
    | 'simulate'
    | 'run-checks'
  >;
  readonly previousSessionId: string | null;
};

/** `session.close` (implemented, AG-10.1 #29). */
export type SessionCloseInput = {
  readonly sessionId: string;
};
export type SessionCloseOutput = {
  readonly sessionId: string;
  readonly closed: true;
};

/** `session.apply-changes` (planned, AG-10.1 #29). */
export type SessionApplyChangesInput = {
  readonly baseRevision: {
    readonly projectId: string;
    readonly sessionId: string;
    readonly revisionId: number;
  };
  readonly mode: 'full-discovery' | 'verified-explicit';
  readonly changed: readonly string[];
  readonly added: readonly string[];
  readonly removed: readonly string[];
  readonly renamed: ReadonlyArray<{
    readonly from: string;
    readonly to: string;
  }>;
};
export type SessionApplyChangesOutput = {
  readonly revision: {
    readonly projectId: string;
    readonly sessionId: string;
    readonly revisionId: number;
  };
};

/** `audit.plan` (implemented, AG-11.1 #30). */
export type AuditPlanInput = {
  readonly steps?: readonly string[];
};
export type AuditPlanOutput = {
  readonly discovery: {
    readonly 'config-files': {
      readonly label: 'observed';
      readonly interpreted: false;
      readonly files: ReadonlyArray<{
        readonly path: string;
        readonly role: 'pandamstyle' | 'vite' | 'rsbuild' | 'next';
        readonly status:
          | 'observed'
          | 'not-regular'
          | 'too-large'
          | 'unreadable';
        readonly bytes: number | null;
        readonly sha256: string | null;
      }>;
      readonly absenceProvesNoConfig: false;
    };
    readonly owners: {
      readonly label: 'advertised';
      readonly verified: false;
      readonly absenceProvesNoWriter: false;
      readonly runtimeDir: 'usable' | 'absent' | 'unusable' | 'unsupported';
      readonly entries: ReadonlyArray<{
        readonly rootDepth: number;
        readonly outDir: string;
        readonly host: string;
        readonly createdAt: string;
      }>;
      readonly total: number;
      readonly truncated: boolean;
      readonly invalid: number;
    };
  };
  readonly steps: ReadonlyArray<{
    readonly operation:
      | 'audit.read'
      | 'audit.read.evidence'
      | 'audit.compute'
      | 'audit.materialize';
    readonly selection: 'selected' | 'unconfigured';
    readonly grant:
      | 'consult'
      | 'publish'
      | 'mutate-sources'
      | 'extend-design-system'
      | 'materialize-audit'
      | 'load-config'
      | 'manage-session'
      | 'simulate'
      | 'run-checks';
    readonly effects: ReadonlyArray<{
      readonly kind:
        | 'reads-registry'
        | 'reads-sources'
        | 'reads-generated'
        | 'computes'
        | 'session-state'
        | 'session-lifecycle'
        | 'schedules'
        | 'writes-generated'
        | 'writes-audit'
        | 'writes-sources'
        | 'executes-config'
        | 'reads-owner-descriptors'
        | 'candidate-state'
        | 'executes-check';
      readonly detail?:
        | 'creates-candidate'
        | 'runs-candidate-worker'
        | 'records-candidate-result'
        | 'stops-candidate-worker'
        | 'discards-candidate'
        | 'stores-proposal'
        | 'records-validation-verdict'
        | 'binds-client'
        | 'revokes-publication-tickets'
        | 'advances-revision'
        | 'stages-audit'
        | 'opens-session'
        | 'acquires-output-lease'
        | 'closes-session'
        | 'releases-output-lease';
      readonly grant?:
        | 'consult'
        | 'publish'
        | 'mutate-sources'
        | 'extend-design-system'
        | 'materialize-audit'
        | 'load-config'
        | 'manage-session'
        | 'simulate'
        | 'run-checks';
    }>;
    readonly preconditions: ReadonlyArray<
      | 'session-initialized'
      | 'revision-validated'
      | 'design-system-current'
      | 'revision-valid'
      | 'output-lease-held'
    >;
  }>;
  readonly unsupportedSteps: readonly string[];
};

/** `audit.read` (implemented, AG-01.2 #9). */
export type AuditReadInput = {
  readonly rev: {
    readonly projectId: string;
    readonly sessionId: string;
    readonly revisionId: number;
  };
};
export type AuditReadOutput = {
  readonly canonical: {
    readonly documentKind: 'pandamstyle-coverage-report';
    readonly schemaVersion: 1;
    readonly generationId: number | null;
    readonly bytes: number | null;
    readonly sha256: string | null;
  } | null;
  readonly artifacts: ReadonlyArray<{
    readonly location: 'generation' | 'audit-directory';
    readonly path: string;
    readonly status: 'fresh' | 'stale' | 'missing' | 'unreadable';
    readonly reason:
      | 'revision-invalid'
      | 'size-differs'
      | 'content-differs'
      | 'not-regular-file'
      | 'directory-not-directory'
      | 'read-failed'
      | 'anchoring-unavailable'
      | null;
    readonly bytes: number | null;
    readonly sha256: string | null;
  }>;
};

/** `audit.read.evidence` (implemented, AG-06.1 #22). */
export type AuditReadEvidenceInput = {
  readonly rev: {
    readonly projectId: string;
    readonly sessionId: string;
    readonly revisionId: number;
  };
};
export type AuditReadEvidenceOutput = {
  readonly canonical: {
    readonly documentKind: 'pandamstyle-coverage-report';
    readonly schemaVersion: 1;
    readonly generationId: number | null;
    readonly bytes: null;
    readonly sha256: null;
  } | null;
  readonly artifacts: ReadonlyArray<
    | {
        readonly location: 'generation' | 'audit-directory';
        readonly path: string;
        readonly status: 'indeterminate';
        readonly reason: 'private-evidence';
        readonly bytes: null;
        readonly sha256: null;
      }
    | {
        readonly location: 'generation' | 'audit-directory';
        readonly path: string;
        readonly status: 'missing';
        readonly reason: null;
        readonly bytes: null;
        readonly sha256: null;
      }
    | {
        readonly location: 'generation' | 'audit-directory';
        readonly path: string;
        readonly status: 'stale';
        readonly reason: 'revision-invalid';
        readonly bytes: null;
        readonly sha256: null;
      }
    | {
        readonly location: 'generation' | 'audit-directory';
        readonly path: string;
        readonly status: 'unreadable';
        readonly reason:
          | 'not-regular-file'
          | 'directory-not-directory'
          | 'read-failed'
          | 'anchoring-unavailable';
        readonly bytes: null;
        readonly sha256: null;
      }
  >;
};

/** `audit.compute` (implemented, AG-01.2 #9). */
export type AuditComputeInput = {
  readonly rev: {
    readonly projectId: string;
    readonly sessionId: string;
    readonly revisionId: number;
  };
  readonly page?: {
    readonly offset: number;
    readonly limit: number;
  };
};
export type AuditComputeOutput = {
  readonly audit?: {
    readonly kind: 'pandamstyle-agent-audit';
    readonly version: 1;
    readonly validation: {
      readonly ok: boolean;
    };
    readonly coverage: {
      readonly stage: 'none' | 'closure-partial' | 'closure' | 'analysed';
      readonly completeness: 'complete' | 'partial' | 'unknown';
      readonly coveredFiles: number | null;
      readonly knownEntries: number;
      readonly unknownEntries: number;
      readonly summary: {
        readonly entries: number;
        readonly pages: number;
        readonly designSystem: number;
        readonly failed: number;
        readonly withDiagnostics: number;
        readonly usedDesignSystem: number;
        readonly usedPmsHelpers: number;
        readonly ruleTotal: number;
        readonly relayChainEntries: number;
        readonly maxRelayChain: number;
      };
    };
    readonly limitations: ReadonlyArray<
      | 'validation-failed'
      | 'design-system-unavailable'
      | 'scan-failed'
      | 'closure-not-computed'
      | 'closure-incomplete'
      | 'analysis-not-run'
      | 'files-not-analysed'
      | 'failed-files-without-rules'
    >;
    readonly canonical: {
      readonly documentKind: 'pandamstyle-coverage-report';
      readonly schemaVersion: 1;
      readonly generationId: number | null;
      readonly bytes: number | null;
      readonly sha256: string | null;
    } | null;
  };
  readonly page: {
    readonly kind: 'pandamstyle-agent-page';
    readonly list:
      | 'diagnostics'
      | 'diagnostic-comparison'
      | 'candidates'
      | 'affected'
      | 'bootstrap'
      | 'operations'
      | 'audit-entries'
      | 'entities'
      | 'matches'
      | 'usages'
      | 'context'
      | 'context-changes'
      | 'usage-sites'
      | 'shared-definition-impact'
      | 'css-capabilities'
      | 'repairs'
      | 'vocabulary-changes';
    readonly offset: number;
    readonly records: readonly AgentRecord[];
    readonly total: number;
    readonly withheld: ReadonlyArray<{
      readonly address:
        | {
            readonly kind: 'diagnostic';
            readonly index: number;
          }
        | {
            readonly kind: 'candidate';
            readonly domain:
              | {
                  readonly kind: 'category-index';
                  readonly index: number;
                }
              | {
                  readonly kind: 'category';
                  readonly category: string;
                }
              | {
                  readonly kind: 'from-diagnostic';
                  readonly index: number;
                  readonly list?: 'expected' | 'fix';
                  readonly fix?: 0;
                };
            readonly index: number;
          }
        | {
            readonly kind: 'affected';
            readonly index: number;
          }
        | {
            readonly kind: 'bootstrap';
            readonly index: number;
          }
        | {
            readonly kind: 'audit-entry';
            readonly index: number;
          }
        | {
            readonly kind: 'entity';
            readonly index: number;
          }
        | {
            readonly kind: 'usage';
            readonly entity: number;
            readonly index: number;
          }
        | {
            readonly kind: 'usage-site';
            readonly entityIndex: number;
            readonly index: number;
          }
        | {
            readonly kind: 'impact-record';
            readonly entityIndex: number;
            readonly index: number;
          }
        | {
            readonly kind: 'css-capability';
            readonly index: number;
          }
        | {
            readonly kind: 'match';
            readonly text?: string;
            readonly filter?: {
              readonly kinds?: ReadonlyArray<
                | 'token'
                | 'recipe'
                | 'slot'
                | 'variant'
                | 'value'
                | 'condition'
                | 'theme'
                | 'pattern'
              >;
              readonly category?:
                | {
                    readonly kind: 'category-index';
                    readonly index: number;
                  }
                | {
                    readonly kind: 'category';
                    readonly category: string;
                  };
              readonly property?: {
                readonly key: string;
                readonly show?: 'compatible' | 'all';
              };
              readonly role?: string;
              readonly relatedTo?:
                | {
                    readonly kind: 'index';
                    readonly index: number;
                  }
                | {
                    readonly kind: 'address';
                    readonly address:
                      | {
                          readonly system: true;
                        }
                      | {
                          readonly token: string;
                        }
                      | {
                          readonly recipe: string;
                        }
                      | {
                          readonly recipe: string;
                          readonly slot: string;
                        }
                      | {
                          readonly recipe: string;
                          readonly variant: string;
                        }
                      | {
                          readonly recipe: string;
                          readonly variant: string;
                          readonly value: string;
                        }
                      | {
                          readonly theme: string;
                        }
                      | {
                          readonly condition: string;
                        }
                      | {
                          readonly pattern: string;
                        }
                      | {
                          readonly property: string;
                        };
                  };
              readonly component?: {
                readonly module: string;
                readonly export?: string;
              };
              readonly deprecation?: 'include' | 'exclude' | 'only';
              readonly usage?: {
                readonly state: 'used' | 'unused';
                readonly file?: string;
              };
            };
            readonly index: number;
          }
        | {
            readonly kind: 'context-item';
            readonly section:
              | 'violation'
              | 'contract'
              | 'capability'
              | 'import'
              | 'verification'
              | 'guidance'
              | 'example'
              | 'convention';
            readonly subject:
              | {
                  readonly diagnostic: number;
                }
              | {
                  readonly entity: number;
                }
              | {
                  readonly step: number;
                }
              | {
                  readonly entity: number;
                  readonly example: number;
                }
              | {
                  readonly file: number;
                }
              | {
                  readonly file: number;
                  readonly entity: number;
                };
            readonly selection: {
              readonly class: 'essential' | 'supporting';
              readonly via:
                | 'diagnostic-input'
                | 'scope'
                | 'entity-input'
                | 'parent'
                | 'always'
                | 'file-input'
                | 'file-usage'
                | 'objective'
                | 'of-selected'
                | 'neighbours';
            };
          }
        | {
            readonly kind: 'context-change';
            readonly change: 'added' | 'updated' | 'invalidated';
            readonly effect: 'references' | 'metadata' | 'behaviour';
            readonly index: number;
            readonly base?: number;
            readonly section:
              | 'violation'
              | 'contract'
              | 'capability'
              | 'import'
              | 'verification'
              | 'guidance'
              | 'example'
              | 'convention';
            readonly subject:
              | {
                  readonly diagnostic: number;
                }
              | {
                  readonly entity: number;
                }
              | {
                  readonly step: number;
                }
              | {
                  readonly entity: number;
                  readonly example: number;
                }
              | {
                  readonly file: number;
                }
              | {
                  readonly file: number;
                  readonly entity: number;
                };
            readonly selection: {
              readonly class: 'essential' | 'supporting';
              readonly via:
                | 'diagnostic-input'
                | 'scope'
                | 'entity-input'
                | 'parent'
                | 'always'
                | 'file-input'
                | 'file-usage'
                | 'objective'
                | 'of-selected'
                | 'neighbours';
            };
          }
        | {
            readonly kind: 'candidate-record';
            readonly part:
              | 'diagnostics'
              | 'modules'
              | 'artifact'
              | 'unconsumedChanges'
              | 'undeclared';
            readonly index: number;
          };
      readonly code?: string;
      readonly severity?: 'error' | 'warning' | 'info';
      readonly bytes: number;
      readonly sha256: string;
    }>;
  };
};

/** `audit.materialize` (implemented, AG-01.2 #9). */
export type AuditMaterializeInput = {
  readonly rev: {
    readonly projectId: string;
    readonly sessionId: string;
    readonly revisionId: number;
  };
  readonly expectedGenerationId: number | null;
};
export type AuditMaterializeOutput = {
  readonly receiptKind: 'pandamstyle-audit-receipt';
  readonly receiptVersion: 1;
  readonly operation: 'audit.materialize';
  readonly requestId: string | null;
  readonly revision: {
    readonly projectId: string;
    readonly sessionId: string;
    readonly revisionId: number;
  };
  readonly designSystem: {
    readonly systemId: string;
    readonly registryDigest: string | null;
  };
  readonly generationId: number | null;
  readonly location: 'audit-directory';
  readonly path: string;
  readonly documentKind: 'pandamstyle-coverage-report';
  readonly schemaVersion: 1;
  readonly bytes: number;
  readonly sha256: string;
  readonly entryCount: number;
};

/** `install.plan` (implemented, AG-11.1 #30). */
export type InstallPlanInput = {
  readonly host: 'vite' | 'rsbuild' | 'next-webpack' | 'next-turbopack';
  readonly mode: 'dev' | 'build';
};
export type InstallPlanOutput = {
  readonly plan:
    | {
        readonly state: 'ready';
        readonly planId: string;
        readonly planDigest: string;
        readonly plannedWrites: readonly 'vite.config.mjs'[];
        readonly stagingFile: string;
        readonly buildScript: 'build';
      }
    | {
        readonly state: 'integrated';
        readonly planId: string;
        readonly planDigest: string;
        readonly plannedWrites: readonly 'vite.config.mjs'[];
        readonly stagingFile: null;
        readonly buildScript: 'build';
      }
    | {
        readonly state: 'unconfigured';
        readonly reason:
          | 'build-script-unconfigured'
          | 'lockfile-unconfigured'
          | 'dependencies-unconfigured'
          | 'definition-unconfigured'
          | 'source-root-unconfigured';
      };
};

/** `install.apply` (implemented, AG-11.1 #30). */
export type InstallApplyInput = {
  readonly planId: string;
  readonly planDigest: string;
  readonly scope: readonly string[];
};
export type InstallApplyOutput = {
  readonly state: 'applied' | 'already-integrated';
  readonly receipt: {
    readonly written: readonly 'vite.config.mjs'[];
    readonly sha256: string;
    readonly planDigest: string;
  };
};

/** `migration.plan` (planned, AG-11.1 #30). */
export type MigrationPlanInput = {
  readonly fromVersion: string;
  readonly toVersion: string;
  readonly scope: readonly string[];
};
export type MigrationPlanOutput = {
  readonly planId: string;
  readonly planDigest: string;
  readonly page: {
    readonly kind: 'pandamstyle-agent-page';
    readonly list:
      | 'diagnostics'
      | 'diagnostic-comparison'
      | 'candidates'
      | 'affected'
      | 'bootstrap'
      | 'operations'
      | 'audit-entries'
      | 'entities'
      | 'matches'
      | 'usages'
      | 'context'
      | 'context-changes'
      | 'usage-sites'
      | 'shared-definition-impact'
      | 'css-capabilities'
      | 'repairs'
      | 'vocabulary-changes';
    readonly offset: number;
    readonly records: readonly AgentRecord[];
    readonly total: number;
    readonly withheld: ReadonlyArray<{
      readonly address:
        | {
            readonly kind: 'diagnostic';
            readonly index: number;
          }
        | {
            readonly kind: 'candidate';
            readonly domain:
              | {
                  readonly kind: 'category-index';
                  readonly index: number;
                }
              | {
                  readonly kind: 'category';
                  readonly category: string;
                }
              | {
                  readonly kind: 'from-diagnostic';
                  readonly index: number;
                  readonly list?: 'expected' | 'fix';
                  readonly fix?: 0;
                };
            readonly index: number;
          }
        | {
            readonly kind: 'affected';
            readonly index: number;
          }
        | {
            readonly kind: 'bootstrap';
            readonly index: number;
          }
        | {
            readonly kind: 'audit-entry';
            readonly index: number;
          }
        | {
            readonly kind: 'entity';
            readonly index: number;
          }
        | {
            readonly kind: 'usage';
            readonly entity: number;
            readonly index: number;
          }
        | {
            readonly kind: 'usage-site';
            readonly entityIndex: number;
            readonly index: number;
          }
        | {
            readonly kind: 'impact-record';
            readonly entityIndex: number;
            readonly index: number;
          }
        | {
            readonly kind: 'css-capability';
            readonly index: number;
          }
        | {
            readonly kind: 'match';
            readonly text?: string;
            readonly filter?: {
              readonly kinds?: ReadonlyArray<
                | 'token'
                | 'recipe'
                | 'slot'
                | 'variant'
                | 'value'
                | 'condition'
                | 'theme'
                | 'pattern'
              >;
              readonly category?:
                | {
                    readonly kind: 'category-index';
                    readonly index: number;
                  }
                | {
                    readonly kind: 'category';
                    readonly category: string;
                  };
              readonly property?: {
                readonly key: string;
                readonly show?: 'compatible' | 'all';
              };
              readonly role?: string;
              readonly relatedTo?:
                | {
                    readonly kind: 'index';
                    readonly index: number;
                  }
                | {
                    readonly kind: 'address';
                    readonly address:
                      | {
                          readonly system: true;
                        }
                      | {
                          readonly token: string;
                        }
                      | {
                          readonly recipe: string;
                        }
                      | {
                          readonly recipe: string;
                          readonly slot: string;
                        }
                      | {
                          readonly recipe: string;
                          readonly variant: string;
                        }
                      | {
                          readonly recipe: string;
                          readonly variant: string;
                          readonly value: string;
                        }
                      | {
                          readonly theme: string;
                        }
                      | {
                          readonly condition: string;
                        }
                      | {
                          readonly pattern: string;
                        }
                      | {
                          readonly property: string;
                        };
                  };
              readonly component?: {
                readonly module: string;
                readonly export?: string;
              };
              readonly deprecation?: 'include' | 'exclude' | 'only';
              readonly usage?: {
                readonly state: 'used' | 'unused';
                readonly file?: string;
              };
            };
            readonly index: number;
          }
        | {
            readonly kind: 'context-item';
            readonly section:
              | 'violation'
              | 'contract'
              | 'capability'
              | 'import'
              | 'verification'
              | 'guidance'
              | 'example'
              | 'convention';
            readonly subject:
              | {
                  readonly diagnostic: number;
                }
              | {
                  readonly entity: number;
                }
              | {
                  readonly step: number;
                }
              | {
                  readonly entity: number;
                  readonly example: number;
                }
              | {
                  readonly file: number;
                }
              | {
                  readonly file: number;
                  readonly entity: number;
                };
            readonly selection: {
              readonly class: 'essential' | 'supporting';
              readonly via:
                | 'diagnostic-input'
                | 'scope'
                | 'entity-input'
                | 'parent'
                | 'always'
                | 'file-input'
                | 'file-usage'
                | 'objective'
                | 'of-selected'
                | 'neighbours';
            };
          }
        | {
            readonly kind: 'context-change';
            readonly change: 'added' | 'updated' | 'invalidated';
            readonly effect: 'references' | 'metadata' | 'behaviour';
            readonly index: number;
            readonly base?: number;
            readonly section:
              | 'violation'
              | 'contract'
              | 'capability'
              | 'import'
              | 'verification'
              | 'guidance'
              | 'example'
              | 'convention';
            readonly subject:
              | {
                  readonly diagnostic: number;
                }
              | {
                  readonly entity: number;
                }
              | {
                  readonly step: number;
                }
              | {
                  readonly entity: number;
                  readonly example: number;
                }
              | {
                  readonly file: number;
                }
              | {
                  readonly file: number;
                  readonly entity: number;
                };
            readonly selection: {
              readonly class: 'essential' | 'supporting';
              readonly via:
                | 'diagnostic-input'
                | 'scope'
                | 'entity-input'
                | 'parent'
                | 'always'
                | 'file-input'
                | 'file-usage'
                | 'objective'
                | 'of-selected'
                | 'neighbours';
            };
          }
        | {
            readonly kind: 'candidate-record';
            readonly part:
              | 'diagnostics'
              | 'modules'
              | 'artifact'
              | 'unconsumedChanges'
              | 'undeclared';
            readonly index: number;
          };
      readonly code?: string;
      readonly severity?: 'error' | 'warning' | 'info';
      readonly bytes: number;
      readonly sha256: string;
    }>;
  };
};

/** `migration.apply` (planned, AG-11.1 #30). */
export type MigrationApplyInput = {
  readonly planId: string;
  readonly planDigest: string;
  readonly scope: readonly string[];
};
export type MigrationApplyOutput = {
  readonly revision: {
    readonly projectId: string;
    readonly sessionId: string;
    readonly revisionId: number;
  };
  readonly receipt: {
    readonly written: readonly string[];
    readonly digest: string;
  };
};

/** `measurement.collect` (planned, AG-11.1 #30). */
export type MeasurementCollectInput = {
  readonly rev: {
    readonly projectId: string;
    readonly sessionId: string;
    readonly revisionId: number;
  };
  readonly metrics: ReadonlyArray<
    'compiler-cost' | 'artifact-size' | 'diagnostics' | 'gaps'
  >;
};
export type MeasurementCollectOutput = {
  readonly page: {
    readonly kind: 'pandamstyle-agent-page';
    readonly list:
      | 'diagnostics'
      | 'diagnostic-comparison'
      | 'candidates'
      | 'affected'
      | 'bootstrap'
      | 'operations'
      | 'audit-entries'
      | 'entities'
      | 'matches'
      | 'usages'
      | 'context'
      | 'context-changes'
      | 'usage-sites'
      | 'shared-definition-impact'
      | 'css-capabilities'
      | 'repairs'
      | 'vocabulary-changes';
    readonly offset: number;
    readonly records: readonly AgentRecord[];
    readonly total: number;
    readonly withheld: ReadonlyArray<{
      readonly address:
        | {
            readonly kind: 'diagnostic';
            readonly index: number;
          }
        | {
            readonly kind: 'candidate';
            readonly domain:
              | {
                  readonly kind: 'category-index';
                  readonly index: number;
                }
              | {
                  readonly kind: 'category';
                  readonly category: string;
                }
              | {
                  readonly kind: 'from-diagnostic';
                  readonly index: number;
                  readonly list?: 'expected' | 'fix';
                  readonly fix?: 0;
                };
            readonly index: number;
          }
        | {
            readonly kind: 'affected';
            readonly index: number;
          }
        | {
            readonly kind: 'bootstrap';
            readonly index: number;
          }
        | {
            readonly kind: 'audit-entry';
            readonly index: number;
          }
        | {
            readonly kind: 'entity';
            readonly index: number;
          }
        | {
            readonly kind: 'usage';
            readonly entity: number;
            readonly index: number;
          }
        | {
            readonly kind: 'usage-site';
            readonly entityIndex: number;
            readonly index: number;
          }
        | {
            readonly kind: 'impact-record';
            readonly entityIndex: number;
            readonly index: number;
          }
        | {
            readonly kind: 'css-capability';
            readonly index: number;
          }
        | {
            readonly kind: 'match';
            readonly text?: string;
            readonly filter?: {
              readonly kinds?: ReadonlyArray<
                | 'token'
                | 'recipe'
                | 'slot'
                | 'variant'
                | 'value'
                | 'condition'
                | 'theme'
                | 'pattern'
              >;
              readonly category?:
                | {
                    readonly kind: 'category-index';
                    readonly index: number;
                  }
                | {
                    readonly kind: 'category';
                    readonly category: string;
                  };
              readonly property?: {
                readonly key: string;
                readonly show?: 'compatible' | 'all';
              };
              readonly role?: string;
              readonly relatedTo?:
                | {
                    readonly kind: 'index';
                    readonly index: number;
                  }
                | {
                    readonly kind: 'address';
                    readonly address:
                      | {
                          readonly system: true;
                        }
                      | {
                          readonly token: string;
                        }
                      | {
                          readonly recipe: string;
                        }
                      | {
                          readonly recipe: string;
                          readonly slot: string;
                        }
                      | {
                          readonly recipe: string;
                          readonly variant: string;
                        }
                      | {
                          readonly recipe: string;
                          readonly variant: string;
                          readonly value: string;
                        }
                      | {
                          readonly theme: string;
                        }
                      | {
                          readonly condition: string;
                        }
                      | {
                          readonly pattern: string;
                        }
                      | {
                          readonly property: string;
                        };
                  };
              readonly component?: {
                readonly module: string;
                readonly export?: string;
              };
              readonly deprecation?: 'include' | 'exclude' | 'only';
              readonly usage?: {
                readonly state: 'used' | 'unused';
                readonly file?: string;
              };
            };
            readonly index: number;
          }
        | {
            readonly kind: 'context-item';
            readonly section:
              | 'violation'
              | 'contract'
              | 'capability'
              | 'import'
              | 'verification'
              | 'guidance'
              | 'example'
              | 'convention';
            readonly subject:
              | {
                  readonly diagnostic: number;
                }
              | {
                  readonly entity: number;
                }
              | {
                  readonly step: number;
                }
              | {
                  readonly entity: number;
                  readonly example: number;
                }
              | {
                  readonly file: number;
                }
              | {
                  readonly file: number;
                  readonly entity: number;
                };
            readonly selection: {
              readonly class: 'essential' | 'supporting';
              readonly via:
                | 'diagnostic-input'
                | 'scope'
                | 'entity-input'
                | 'parent'
                | 'always'
                | 'file-input'
                | 'file-usage'
                | 'objective'
                | 'of-selected'
                | 'neighbours';
            };
          }
        | {
            readonly kind: 'context-change';
            readonly change: 'added' | 'updated' | 'invalidated';
            readonly effect: 'references' | 'metadata' | 'behaviour';
            readonly index: number;
            readonly base?: number;
            readonly section:
              | 'violation'
              | 'contract'
              | 'capability'
              | 'import'
              | 'verification'
              | 'guidance'
              | 'example'
              | 'convention';
            readonly subject:
              | {
                  readonly diagnostic: number;
                }
              | {
                  readonly entity: number;
                }
              | {
                  readonly step: number;
                }
              | {
                  readonly entity: number;
                  readonly example: number;
                }
              | {
                  readonly file: number;
                }
              | {
                  readonly file: number;
                  readonly entity: number;
                };
            readonly selection: {
              readonly class: 'essential' | 'supporting';
              readonly via:
                | 'diagnostic-input'
                | 'scope'
                | 'entity-input'
                | 'parent'
                | 'always'
                | 'file-input'
                | 'file-usage'
                | 'objective'
                | 'of-selected'
                | 'neighbours';
            };
          }
        | {
            readonly kind: 'candidate-record';
            readonly part:
              | 'diagnostics'
              | 'modules'
              | 'artifact'
              | 'unconsumedChanges'
              | 'undeclared';
            readonly index: number;
          };
      readonly code?: string;
      readonly severity?: 'error' | 'warning' | 'info';
      readonly bytes: number;
      readonly sha256: string;
    }>;
  };
};

/** The input type of every operation, by name. */
export interface OperationInputs {
  readonly 'candidate.create': CandidateCreateInput;
  readonly 'candidate.check': CandidateCheckInput;
  readonly 'candidate.read': CandidateReadInput;
  readonly 'candidate.cancel': CandidateCancelInput;
  readonly 'candidate.discard': CandidateDiscardInput;
  readonly 'protocol.operations': ProtocolOperationsInput;
  readonly 'session.status': SessionStatusInput;
  readonly check: CheckInput;
  readonly 'diagnostics.candidates': DiagnosticsCandidatesInput;
  readonly 'diagnostics.compare': DiagnosticsCompareInput;
  readonly 'diagnostics.affected': DiagnosticsAffectedInput;
  readonly 'records.read': RecordsReadInput;
  readonly publish: PublishInput;
  readonly discover: DiscoverInput;
  readonly query: QueryInput;
  readonly 'query.usages': QueryUsagesInput;
  readonly describe: DescribeInput;
  readonly context: ContextInput;
  readonly impact: ImpactInput;
  readonly 'css.capabilities': CssCapabilitiesInput;
  readonly 'repair.propose': RepairProposeInput;
  readonly 'repair.simulate': RepairSimulateInput;
  readonly 'repair.apply': RepairApplyInput;
  readonly 'checks.list': ChecksListInput;
  readonly 'checks.run': ChecksRunInput;
  readonly 'extend.request': ExtendRequestInput;
  readonly 'extend.propose': ExtendProposeInput;
  readonly 'extend.check': ExtendCheckInput;
  readonly 'extend.apply': ExtendApplyInput;
  readonly 'extend.result': ExtendResultInput;
  readonly 'session.open': SessionOpenInput;
  readonly 'session.attach': SessionAttachInput;
  readonly 'session.close': SessionCloseInput;
  readonly 'session.apply-changes': SessionApplyChangesInput;
  readonly 'audit.plan': AuditPlanInput;
  readonly 'audit.read': AuditReadInput;
  readonly 'audit.read.evidence': AuditReadEvidenceInput;
  readonly 'audit.compute': AuditComputeInput;
  readonly 'audit.materialize': AuditMaterializeInput;
  readonly 'install.plan': InstallPlanInput;
  readonly 'install.apply': InstallApplyInput;
  readonly 'migration.plan': MigrationPlanInput;
  readonly 'migration.apply': MigrationApplyInput;
  readonly 'measurement.collect': MeasurementCollectInput;
}

/** The result type of every implemented operation, by name. */
export interface OperationResults {
  readonly 'candidate.create': CandidateCreateOutput;
  readonly 'candidate.check': CandidateCheckOutput;
  readonly 'candidate.read': CandidateReadOutput;
  readonly 'candidate.cancel': CandidateCancelOutput;
  readonly 'candidate.discard': CandidateDiscardOutput;
  readonly 'protocol.operations': ProtocolOperationsOutput;
  readonly 'session.status': SessionStatusOutput;
  readonly check: CheckOutput;
  readonly 'diagnostics.candidates': DiagnosticsCandidatesOutput;
  readonly 'diagnostics.compare': DiagnosticsCompareOutput;
  readonly 'diagnostics.affected': DiagnosticsAffectedOutput;
  readonly 'records.read': RecordsReadOutput;
  readonly discover: DiscoverOutput;
  readonly query: QueryOutput;
  readonly 'query.usages': QueryUsagesOutput;
  readonly describe: DescribeOutput;
  readonly context: ContextOutput;
  readonly impact: ImpactOutput;
  readonly 'css.capabilities': CssCapabilitiesOutput;
  readonly 'repair.propose': RepairProposeOutput;
  readonly 'repair.simulate': RepairSimulateOutput;
  readonly 'repair.apply': RepairApplyOutput;
  readonly 'checks.list': ChecksListOutput;
  readonly 'checks.run': ChecksRunOutput;
  readonly 'extend.request': ExtendRequestOutput;
  readonly 'extend.propose': ExtendProposeOutput;
  readonly 'extend.check': ExtendCheckOutput;
  readonly 'extend.apply': ExtendApplyOutput;
  readonly 'extend.result': ExtendResultOutput;
  readonly 'session.open': SessionOpenOutput;
  readonly 'session.attach': SessionAttachOutput;
  readonly 'session.close': SessionCloseOutput;
  readonly 'audit.plan': AuditPlanOutput;
  readonly 'audit.read': AuditReadOutput;
  readonly 'audit.read.evidence': AuditReadEvidenceOutput;
  readonly 'audit.compute': AuditComputeOutput;
  readonly 'audit.materialize': AuditMaterializeOutput;
  readonly 'install.plan': InstallPlanOutput;
  readonly 'install.apply': InstallApplyOutput;
}

/** A request. `input` is checked by the compiler, whatever its static type. */
export type AgentRequest = {
  [N in keyof OperationInputs]: {
    readonly protocol?: 'pandamstyle-agent';
    readonly protocolVersion: 1;
    readonly operation: N;
    readonly requestId?: string;
    readonly view?: 'compact' | 'detail';
    readonly maxResponseBytes?: number;
    readonly input?: OperationInputs[N];
  };
}[keyof OperationInputs];

/** The response frame shared by every operation. */
export type AgentEnvelopeFrame = {
  readonly protocol: 'pandamstyle-agent';
  readonly protocolVersion: 1;
  readonly operation?:
    | 'candidate.create'
    | 'candidate.check'
    | 'candidate.read'
    | 'candidate.cancel'
    | 'candidate.discard'
    | 'protocol.operations'
    | 'session.status'
    | 'check'
    | 'diagnostics.candidates'
    | 'diagnostics.compare'
    | 'diagnostics.affected'
    | 'records.read'
    | 'publish'
    | 'discover'
    | 'query'
    | 'query.usages'
    | 'describe'
    | 'context'
    | 'impact'
    | 'css.capabilities'
    | 'repair.propose'
    | 'repair.simulate'
    | 'repair.apply'
    | 'checks.list'
    | 'checks.run'
    | 'extend.request'
    | 'extend.propose'
    | 'extend.check'
    | 'extend.apply'
    | 'extend.result'
    | 'session.open'
    | 'session.attach'
    | 'session.close'
    | 'session.apply-changes'
    | 'audit.plan'
    | 'audit.read'
    | 'audit.read.evidence'
    | 'audit.compute'
    | 'audit.materialize'
    | 'install.plan'
    | 'install.apply'
    | 'migration.plan'
    | 'migration.apply'
    | 'measurement.collect';
  readonly requestId?: string;
  readonly outcome:
    | 'success'
    | 'invalid-input'
    | 'constraint-violation'
    | 'unsupported-capability'
    | 'denied-access'
    | 'stale-revision'
    | 'cancelled'
    | 'internal-error'
    | 'owner-required'
    | 'limit-exceeded';
  readonly identities: {
    readonly projectId?: string;
    readonly sessionId?: string;
    readonly revision?: {
      readonly projectId: string;
      readonly sessionId: string;
      readonly revisionId: number;
    };
    readonly designSystem?: {
      readonly systemId: string;
      readonly registryDigest: string | null;
    };
    readonly discovery?: {
      readonly schemaVersion: 1;
      readonly digest: string;
    };
    readonly lastValidDesignSystem?: {
      readonly systemId: string;
      readonly registryDigest: string | null;
      readonly derivedFromRevision: {
        readonly projectId: string;
        readonly sessionId: string;
        readonly revisionId: number;
      };
    };
  };
  readonly diagnostics: readonly AgentRecord[];
  readonly diagnosticsTotal: number;
  readonly diagnosticsTruncated: boolean;
  readonly failure: {
    readonly stage: 'request' | 'bootstrap' | 'execution';
    readonly reason: string;
    readonly precondition:
      | 'session-initialized'
      | 'revision-validated'
      | 'design-system-current'
      | 'revision-valid'
      | 'output-lease-held'
      | null;
    readonly capability: string | null;
    readonly retry: 'never' | 'after-refresh' | 'same-request';
  } | null;
  readonly references: ReadonlyArray<
    | {
        readonly operation: 'candidate.read';
        readonly view: 'compact' | 'detail';
        readonly input: {
          readonly candidateId: string;
          readonly part:
            | 'summary'
            | 'diagnostics'
            | 'modules'
            | 'artifact'
            | 'unconsumedChanges'
            | 'undeclared';
          readonly page?: {
            readonly offset: number;
            readonly limit: number;
          };
        };
      }
    | {
        readonly operation: 'check';
        readonly view: 'compact' | 'detail';
        readonly input: {
          readonly rev: {
            readonly projectId: string;
            readonly sessionId: string;
            readonly revisionId: number;
          };
          readonly page?: {
            readonly offset: number;
            readonly limit: number;
          };
        };
      }
    | {
        readonly operation: 'describe';
        readonly view: 'compact' | 'detail';
        readonly input: {
          readonly rev: {
            readonly projectId: string;
            readonly sessionId: string;
            readonly revisionId: number;
          };
          readonly entity:
            | {
                readonly kind: 'index';
                readonly index: number;
              }
            | {
                readonly kind: 'address';
                readonly address:
                  | {
                      readonly system: true;
                    }
                  | {
                      readonly token: string;
                    }
                  | {
                      readonly recipe: string;
                    }
                  | {
                      readonly recipe: string;
                      readonly slot: string;
                    }
                  | {
                      readonly recipe: string;
                      readonly variant: string;
                    }
                  | {
                      readonly recipe: string;
                      readonly variant: string;
                      readonly value: string;
                    }
                  | {
                      readonly theme: string;
                    }
                  | {
                      readonly condition: string;
                    }
                  | {
                      readonly pattern: string;
                    }
                  | {
                      readonly property: string;
                    };
              };
          readonly page?: {
            readonly offset: number;
            readonly limit: number;
          };
        };
      }
    | {
        readonly operation: 'query';
        readonly view: 'compact' | 'detail';
        readonly input: {
          readonly rev: {
            readonly projectId: string;
            readonly sessionId: string;
            readonly revisionId: number;
          };
          readonly text?: string;
          readonly filter?: {
            readonly kinds?: ReadonlyArray<
              | 'token'
              | 'recipe'
              | 'slot'
              | 'variant'
              | 'value'
              | 'condition'
              | 'theme'
              | 'pattern'
            >;
            readonly category?:
              | {
                  readonly kind: 'category-index';
                  readonly index: number;
                }
              | {
                  readonly kind: 'category';
                  readonly category: string;
                };
            readonly property?: {
              readonly key: string;
              readonly show?: 'compatible' | 'all';
            };
            readonly role?: string;
            readonly relatedTo?:
              | {
                  readonly kind: 'index';
                  readonly index: number;
                }
              | {
                  readonly kind: 'address';
                  readonly address:
                    | {
                        readonly system: true;
                      }
                    | {
                        readonly token: string;
                      }
                    | {
                        readonly recipe: string;
                      }
                    | {
                        readonly recipe: string;
                        readonly slot: string;
                      }
                    | {
                        readonly recipe: string;
                        readonly variant: string;
                      }
                    | {
                        readonly recipe: string;
                        readonly variant: string;
                        readonly value: string;
                      }
                    | {
                        readonly theme: string;
                      }
                    | {
                        readonly condition: string;
                      }
                    | {
                        readonly pattern: string;
                      }
                    | {
                        readonly property: string;
                      };
                };
            readonly component?: {
              readonly module: string;
              readonly export?: string;
            };
            readonly deprecation?: 'include' | 'exclude' | 'only';
            readonly usage?: {
              readonly state: 'used' | 'unused';
              readonly file?: string;
            };
          };
          readonly page?: {
            readonly offset: number;
            readonly limit: number;
          };
        };
      }
    | {
        readonly operation: 'query.usages';
        readonly view: 'compact' | 'detail';
        readonly input: {
          readonly rev: {
            readonly projectId: string;
            readonly sessionId: string;
            readonly revisionId: number;
          };
          readonly entity:
            | {
                readonly kind: 'index';
                readonly index: number;
              }
            | {
                readonly kind: 'address';
                readonly address:
                  | {
                      readonly system: true;
                    }
                  | {
                      readonly token: string;
                    }
                  | {
                      readonly recipe: string;
                    }
                  | {
                      readonly recipe: string;
                      readonly slot: string;
                    }
                  | {
                      readonly recipe: string;
                      readonly variant: string;
                    }
                  | {
                      readonly recipe: string;
                      readonly variant: string;
                      readonly value: string;
                    }
                  | {
                      readonly theme: string;
                    }
                  | {
                      readonly condition: string;
                    }
                  | {
                      readonly pattern: string;
                    }
                  | {
                      readonly property: string;
                    };
              };
          readonly page?: {
            readonly offset: number;
            readonly limit: number;
          };
        };
      }
    | {
        readonly operation: 'context';
        readonly view: 'compact' | 'detail';
        readonly input: {
          readonly rev: {
            readonly projectId: string;
            readonly sessionId: string;
            readonly revisionId: number;
          };
          readonly task: {
            readonly files?: ReadonlyArray<
              | {
                  readonly kind: 'file-index';
                  readonly index: number;
                }
              | {
                  readonly kind: 'none';
                }
            >;
            readonly regions?: ReadonlyArray<{
              readonly file:
                | {
                    readonly kind: 'file-index';
                    readonly index: number;
                  }
                | {
                    readonly kind: 'none';
                  };
              readonly start: {
                readonly line: number;
              };
              readonly end: {
                readonly line: number;
              };
            }>;
            readonly diagnostics?: ReadonlyArray<{
              readonly kind: 'index';
              readonly index: number;
            }>;
            readonly entities?: ReadonlyArray<
              | {
                  readonly kind: 'index';
                  readonly index: number;
                }
              | {
                  readonly kind: 'none';
                }
            >;
            readonly objective?: {
              readonly intent?:
                | 'compose'
                | 'repair'
                | 'extend'
                | 'audit'
                | 'migrate';
              readonly text?: string;
            };
          };
          readonly level?: 'summary' | 'contract' | 'examples';
          readonly since?: string;
          readonly budget: {
            readonly bytes: number;
            readonly items?: number;
          };
          readonly page?: {
            readonly offset: number;
            readonly limit: number;
          };
        };
      }
    | {
        readonly operation: 'impact';
        readonly view: 'compact' | 'detail';
        readonly input: {
          readonly rev: {
            readonly projectId: string;
            readonly sessionId: string;
            readonly revisionId: number;
          };
          readonly entity:
            | {
                readonly kind: 'index';
                readonly index: number;
              }
            | {
                readonly kind: 'address';
                readonly address:
                  | {
                      readonly system: true;
                    }
                  | {
                      readonly token: string;
                    }
                  | {
                      readonly recipe: string;
                    }
                  | {
                      readonly recipe: string;
                      readonly slot: string;
                    }
                  | {
                      readonly recipe: string;
                      readonly variant: string;
                    }
                  | {
                      readonly recipe: string;
                      readonly variant: string;
                      readonly value: string;
                    }
                  | {
                      readonly theme: string;
                    }
                  | {
                      readonly condition: string;
                    }
                  | {
                      readonly pattern: string;
                    }
                  | {
                      readonly property: string;
                    };
              };
          readonly scope?: 'direct-compiler-sites' | 'shared-definition';
          readonly page?: {
            readonly offset: number;
            readonly limit: number;
          };
        };
      }
    | {
        readonly operation: 'css.capabilities';
        readonly view: 'compact' | 'detail';
        readonly input: {
          readonly rev: {
            readonly projectId: string;
            readonly sessionId: string;
            readonly revisionId: number;
          };
          readonly feature?: string;
          readonly page?: {
            readonly offset: number;
            readonly limit: number;
          };
        };
      }
    | {
        readonly operation: 'audit.compute';
        readonly view: 'compact' | 'detail';
        readonly input: {
          readonly rev: {
            readonly projectId: string;
            readonly sessionId: string;
            readonly revisionId: number;
          };
          readonly page?: {
            readonly offset: number;
            readonly limit: number;
          };
        };
      }
    | {
        readonly operation: 'diagnostics.candidates';
        readonly view: 'compact' | 'detail';
        readonly input: {
          readonly rev: {
            readonly projectId: string;
            readonly sessionId: string;
            readonly revisionId: number;
          };
          readonly domain:
            | {
                readonly kind: 'category-index';
                readonly index: number;
              }
            | {
                readonly kind: 'category';
                readonly category: string;
              }
            | {
                readonly kind: 'from-diagnostic';
                readonly index: number;
                readonly list?: 'expected' | 'fix';
                readonly fix?: 0;
              };
          readonly page?: {
            readonly offset: number;
            readonly limit: number;
          };
        };
      }
    | {
        readonly operation: 'diagnostics.affected';
        readonly view: 'compact' | 'detail';
        readonly input: {
          readonly rev: {
            readonly projectId: string;
            readonly sessionId: string;
            readonly revisionId: number;
          };
          readonly page?: {
            readonly offset: number;
            readonly limit: number;
          };
        };
      }
    | {
        readonly operation: 'records.read';
        readonly view: 'compact' | 'detail';
        readonly input: {
          readonly rev: {
            readonly projectId: string;
            readonly sessionId: string;
            readonly revisionId: number;
          } | null;
          readonly address:
            | {
                readonly kind: 'diagnostic';
                readonly index: number;
              }
            | {
                readonly kind: 'candidate';
                readonly domain:
                  | {
                      readonly kind: 'category-index';
                      readonly index: number;
                    }
                  | {
                      readonly kind: 'category';
                      readonly category: string;
                    }
                  | {
                      readonly kind: 'from-diagnostic';
                      readonly index: number;
                      readonly list?: 'expected' | 'fix';
                      readonly fix?: 0;
                    };
                readonly index: number;
              }
            | {
                readonly kind: 'affected';
                readonly index: number;
              }
            | {
                readonly kind: 'bootstrap';
                readonly index: number;
              }
            | {
                readonly kind: 'audit-entry';
                readonly index: number;
              }
            | {
                readonly kind: 'entity';
                readonly index: number;
              }
            | {
                readonly kind: 'usage';
                readonly entity: number;
                readonly index: number;
              }
            | {
                readonly kind: 'usage-site';
                readonly entityIndex: number;
                readonly index: number;
              }
            | {
                readonly kind: 'impact-record';
                readonly entityIndex: number;
                readonly index: number;
              }
            | {
                readonly kind: 'css-capability';
                readonly index: number;
              }
            | {
                readonly kind: 'match';
                readonly text?: string;
                readonly filter?: {
                  readonly kinds?: ReadonlyArray<
                    | 'token'
                    | 'recipe'
                    | 'slot'
                    | 'variant'
                    | 'value'
                    | 'condition'
                    | 'theme'
                    | 'pattern'
                  >;
                  readonly category?:
                    | {
                        readonly kind: 'category-index';
                        readonly index: number;
                      }
                    | {
                        readonly kind: 'category';
                        readonly category: string;
                      };
                  readonly property?: {
                    readonly key: string;
                    readonly show?: 'compatible' | 'all';
                  };
                  readonly role?: string;
                  readonly relatedTo?:
                    | {
                        readonly kind: 'index';
                        readonly index: number;
                      }
                    | {
                        readonly kind: 'address';
                        readonly address:
                          | {
                              readonly system: true;
                            }
                          | {
                              readonly token: string;
                            }
                          | {
                              readonly recipe: string;
                            }
                          | {
                              readonly recipe: string;
                              readonly slot: string;
                            }
                          | {
                              readonly recipe: string;
                              readonly variant: string;
                            }
                          | {
                              readonly recipe: string;
                              readonly variant: string;
                              readonly value: string;
                            }
                          | {
                              readonly theme: string;
                            }
                          | {
                              readonly condition: string;
                            }
                          | {
                              readonly pattern: string;
                            }
                          | {
                              readonly property: string;
                            };
                      };
                  readonly component?: {
                    readonly module: string;
                    readonly export?: string;
                  };
                  readonly deprecation?: 'include' | 'exclude' | 'only';
                  readonly usage?: {
                    readonly state: 'used' | 'unused';
                    readonly file?: string;
                  };
                };
                readonly index: number;
              }
            | {
                readonly kind: 'context-item';
                readonly section:
                  | 'violation'
                  | 'contract'
                  | 'capability'
                  | 'import'
                  | 'verification'
                  | 'guidance'
                  | 'example'
                  | 'convention';
                readonly subject:
                  | {
                      readonly diagnostic: number;
                    }
                  | {
                      readonly entity: number;
                    }
                  | {
                      readonly step: number;
                    }
                  | {
                      readonly entity: number;
                      readonly example: number;
                    }
                  | {
                      readonly file: number;
                    }
                  | {
                      readonly file: number;
                      readonly entity: number;
                    };
                readonly selection: {
                  readonly class: 'essential' | 'supporting';
                  readonly via:
                    | 'diagnostic-input'
                    | 'scope'
                    | 'entity-input'
                    | 'parent'
                    | 'always'
                    | 'file-input'
                    | 'file-usage'
                    | 'objective'
                    | 'of-selected'
                    | 'neighbours';
                };
              }
            | {
                readonly kind: 'context-change';
                readonly change: 'added' | 'updated' | 'invalidated';
                readonly effect: 'references' | 'metadata' | 'behaviour';
                readonly index: number;
                readonly base?: number;
                readonly section:
                  | 'violation'
                  | 'contract'
                  | 'capability'
                  | 'import'
                  | 'verification'
                  | 'guidance'
                  | 'example'
                  | 'convention';
                readonly subject:
                  | {
                      readonly diagnostic: number;
                    }
                  | {
                      readonly entity: number;
                    }
                  | {
                      readonly step: number;
                    }
                  | {
                      readonly entity: number;
                      readonly example: number;
                    }
                  | {
                      readonly file: number;
                    }
                  | {
                      readonly file: number;
                      readonly entity: number;
                    };
                readonly selection: {
                  readonly class: 'essential' | 'supporting';
                  readonly via:
                    | 'diagnostic-input'
                    | 'scope'
                    | 'entity-input'
                    | 'parent'
                    | 'always'
                    | 'file-input'
                    | 'file-usage'
                    | 'objective'
                    | 'of-selected'
                    | 'neighbours';
                };
              };
          readonly page: {
            readonly offset: number;
            readonly limit: number;
          };
        };
      }
    | {
        readonly operation: 'repair.propose';
        readonly view: 'compact' | 'detail';
        readonly input: {
          readonly rev: {
            readonly projectId: string;
            readonly sessionId: string;
            readonly revisionId: number;
          };
          readonly diagnostics: readonly number[];
          readonly scope?: readonly string[];
          readonly page?: {
            readonly offset: number;
            readonly limit: number;
          };
        };
      }
    | {
        readonly operation: 'extend.result';
        readonly view: 'compact' | 'detail';
        readonly input: {
          readonly requestDigest: string;
          readonly page?: {
            readonly offset: number;
            readonly limit: number;
          };
        };
      }
    | {
        readonly operation: 'protocol.operations';
        readonly view: 'compact' | 'detail';
        readonly input: {
          readonly protocolVersions?: readonly number[];
          readonly names?: readonly string[];
          readonly page?: {
            readonly offset: number;
            readonly limit: number;
          };
        };
      }
    | {
        readonly operation: 'session.attach';
        readonly view: 'compact' | 'detail';
        readonly input: {
          readonly projectId?: string;
          readonly outDir?: string;
          readonly protocolVersions: readonly number[];
        };
      }
  >;
  readonly view: 'compact' | 'detail';
  readonly page: {
    readonly offset: number;
    readonly limit: number;
    readonly returned: number;
    readonly nextOffset: number | null;
    readonly total: number;
    readonly truncated: boolean;
  } | null;
  readonly withheld: ReadonlyArray<{
    readonly address:
      | {
          readonly kind: 'diagnostic';
          readonly index: number;
        }
      | {
          readonly kind: 'candidate';
          readonly domain:
            | {
                readonly kind: 'category-index';
                readonly index: number;
              }
            | {
                readonly kind: 'category';
                readonly category: string;
              }
            | {
                readonly kind: 'from-diagnostic';
                readonly index: number;
                readonly list?: 'expected' | 'fix';
                readonly fix?: 0;
              };
          readonly index: number;
        }
      | {
          readonly kind: 'affected';
          readonly index: number;
        }
      | {
          readonly kind: 'bootstrap';
          readonly index: number;
        }
      | {
          readonly kind: 'audit-entry';
          readonly index: number;
        }
      | {
          readonly kind: 'entity';
          readonly index: number;
        }
      | {
          readonly kind: 'usage';
          readonly entity: number;
          readonly index: number;
        }
      | {
          readonly kind: 'usage-site';
          readonly entityIndex: number;
          readonly index: number;
        }
      | {
          readonly kind: 'impact-record';
          readonly entityIndex: number;
          readonly index: number;
        }
      | {
          readonly kind: 'css-capability';
          readonly index: number;
        }
      | {
          readonly kind: 'match';
          readonly text?: string;
          readonly filter?: {
            readonly kinds?: ReadonlyArray<
              | 'token'
              | 'recipe'
              | 'slot'
              | 'variant'
              | 'value'
              | 'condition'
              | 'theme'
              | 'pattern'
            >;
            readonly category?:
              | {
                  readonly kind: 'category-index';
                  readonly index: number;
                }
              | {
                  readonly kind: 'category';
                  readonly category: string;
                };
            readonly property?: {
              readonly key: string;
              readonly show?: 'compatible' | 'all';
            };
            readonly role?: string;
            readonly relatedTo?:
              | {
                  readonly kind: 'index';
                  readonly index: number;
                }
              | {
                  readonly kind: 'address';
                  readonly address:
                    | {
                        readonly system: true;
                      }
                    | {
                        readonly token: string;
                      }
                    | {
                        readonly recipe: string;
                      }
                    | {
                        readonly recipe: string;
                        readonly slot: string;
                      }
                    | {
                        readonly recipe: string;
                        readonly variant: string;
                      }
                    | {
                        readonly recipe: string;
                        readonly variant: string;
                        readonly value: string;
                      }
                    | {
                        readonly theme: string;
                      }
                    | {
                        readonly condition: string;
                      }
                    | {
                        readonly pattern: string;
                      }
                    | {
                        readonly property: string;
                      };
                };
            readonly component?: {
              readonly module: string;
              readonly export?: string;
            };
            readonly deprecation?: 'include' | 'exclude' | 'only';
            readonly usage?: {
              readonly state: 'used' | 'unused';
              readonly file?: string;
            };
          };
          readonly index: number;
        }
      | {
          readonly kind: 'context-item';
          readonly section:
            | 'violation'
            | 'contract'
            | 'capability'
            | 'import'
            | 'verification'
            | 'guidance'
            | 'example'
            | 'convention';
          readonly subject:
            | {
                readonly diagnostic: number;
              }
            | {
                readonly entity: number;
              }
            | {
                readonly step: number;
              }
            | {
                readonly entity: number;
                readonly example: number;
              }
            | {
                readonly file: number;
              }
            | {
                readonly file: number;
                readonly entity: number;
              };
          readonly selection: {
            readonly class: 'essential' | 'supporting';
            readonly via:
              | 'diagnostic-input'
              | 'scope'
              | 'entity-input'
              | 'parent'
              | 'always'
              | 'file-input'
              | 'file-usage'
              | 'objective'
              | 'of-selected'
              | 'neighbours';
          };
        }
      | {
          readonly kind: 'context-change';
          readonly change: 'added' | 'updated' | 'invalidated';
          readonly effect: 'references' | 'metadata' | 'behaviour';
          readonly index: number;
          readonly base?: number;
          readonly section:
            | 'violation'
            | 'contract'
            | 'capability'
            | 'import'
            | 'verification'
            | 'guidance'
            | 'example'
            | 'convention';
          readonly subject:
            | {
                readonly diagnostic: number;
              }
            | {
                readonly entity: number;
              }
            | {
                readonly step: number;
              }
            | {
                readonly entity: number;
                readonly example: number;
              }
            | {
                readonly file: number;
              }
            | {
                readonly file: number;
                readonly entity: number;
              };
          readonly selection: {
            readonly class: 'essential' | 'supporting';
            readonly via:
              | 'diagnostic-input'
              | 'scope'
              | 'entity-input'
              | 'parent'
              | 'always'
              | 'file-input'
              | 'file-usage'
              | 'objective'
              | 'of-selected'
              | 'neighbours';
          };
        }
      | {
          readonly kind: 'candidate-record';
          readonly part:
            | 'diagnostics'
            | 'modules'
            | 'artifact'
            | 'unconsumedChanges'
            | 'undeclared';
          readonly index: number;
        };
    readonly code?: string;
    readonly severity?: 'error' | 'warning' | 'info';
    readonly bytes: number;
    readonly sha256: string;
  }>;
  readonly limits: {
    readonly maxResponseBytes: number;
    readonly responseBytes: number;
    readonly floor: number;
    readonly frameMax: number;
  };
};

/** A response; `result` is null whenever the operation produced none. */
export type AgentEnvelope<R> = AgentEnvelopeFrame & {
  readonly result: R | null;
};

export type AgentResponse<N extends keyof OperationResults> = AgentEnvelope<
  OperationResults[N]
>;
