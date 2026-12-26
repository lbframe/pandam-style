
# #14 [AG-02.2] Attach the Vite and Rsbuild plugin owners to agent operations

## Objective

Expose private plugin-owned sessions through the common bridge in both development and production.

## Plan traceability

- Initiative: agentic-optimizations; source lot: **AG-02**; execution task: **AG-02.2**.
- Parent: https://github.com/lbframe/pandam-style/issues/4
- Reviewed implementation plan: `docs/architecture/agentic-optimizations-plan.md`, SHA-256 `25128f625a68b42d94371ab434aa67f97fa19e82992beeb41e9f667bfca8a41d`; inspected base `f3e880394d4352b133ff505dff7aef90bc6cdcca`. This issue is self-contained; the source plan need not be available remotely.

## Blocking prerequisites

- https://github.com/lbframe/pandam-style/issues/11 — AG-02.1

These are finish-to-start implementation gates. Planning can proceed earlier; product behavior changes require the frozen AG-00 reference. Additional independent work may run in parallel once its contracts are available.

## Owned scope and starting points

packages/vite/src/; packages/rsbuild/src/; host lifecycle fixtures

## Implementation deliverables

1. Register each plugin session with the bridge at the correct lifecycle boundary and unregister/close it with the host.
2. Preserve the same revision/validation/publication authority during build and agent requests.
3. Qualify Vite dev, Vite production, Rsbuild dev and Rsbuild production as separate cells.
4. Handle host restart, build completion, build concurrency, denied access, missing owner, stale descriptors and reconnect without silently rebuilding.

## Acceptance criteria

- [ ] All four cells attach to the host session rather than opening an independent compiler.
- [ ] Concurrent host and agent requests remain coordinated and capability checked.
- [ ] A normally completed build exposes expected owner absence and artifact reads distinctly from unexpected endpoint loss.
- [ ] Descriptors and handles are cleaned up, and stale context cannot survive a new session identity.

## Targeted verification

Run each host/mode lifecycle fixture separately, including shutdown/restart and overlapping requests. Confirm descriptor writes do not trigger host watchers.


### Comment by leonaaardob, 2026-12-05T22:23:20Z

## Conditions de livraison issues de la revue finale de #169

- T4.13(a) — 5 × 5 = 25. Déclencher explicitement une seconde compilation sur le même compilateur Rspack après l’échec `watchRun` et vérifier la reprise. Une édition seule peut rester sans observateur.
- N5 — 4 × 5 = 20. Attendre `ready` côté watcher Rsbuild et la connexion HMR pour `full-reload` avant de libérer l’écriture du fixture T6.3(e).
- Q6 — 3 × 6 = 18. Attribuer au plugin les gestionnaires ajoutés et rejeter par mutation l’ajout commun d’un gestionnaire `SIGTERM` ou `SIGHUP` qui modifie l’arrêt de l’hôte.

Les scores sont des estimations fréquence × gravité. Exécuter les contrôles sur l’implémentation avant de clore #14. [PS · Review #169 final (Codex)](t3-thread://v2/e3fe4b0c-7384-4dc4-b0cc-cf058216ee18/mcp:launch:8d0f11ae95dbae4df1dd8f3d277112bb328f7e70e5964b1d2ef9812c43d875f8)

### Comment by leonaaardob, 2026-12-06T02:48:11Z

Lot A livré par #189, commit de fusion `fa2dbc4433c6d44b189769092a2bf10816297eee`, head revu `85f175f4a554ed706a984fb085840c2d51ad81ac`. Entrée publique `packages/compiler/agent.mjs` et `agent.d.ts`, bridge propriétaire sous `packages/compiler/src/agent/`, qualification de paquet/atteignabilité et contrats AgentDoc. Les quatre jobs agentdoc, static, pandamstyle et agentic-corpus ont réussi sur le head. La revue a exécuté 15 assertions tarball, les sondes NodeNext et Bundler, huit refus TypeScript et trois mutations restaurées. [Rapport R1 et limites](https://github.com/lbframe/pandam-style/pull/189#issuecomment-7450193320). Le correctif #170 reste suivi hors de ce lot. #14 reste En cours dans le projet 6 jusqu’à la livraison et la vérification d’intégration de Vite #193 et Rsbuild #194.

### Comment by leonaaardob, 2026-12-06T07:45:56Z

Livraison Rsbuild partielle : #194 fusionnée à `60b7947526a5de1774fde8b7b09ea262dc2d8eb7`, tête `544f4ef79454e54d5608fb8835cc352d3ff3fc70` et quatre jobs verts. `packages/rsbuild/src/index.js`, les types, les fixtures `owner-dev` et `owner-build`, et la qualification des paquets portent la preuve de session unique, de fermeture et des capacités.

La [revue Opus PASS](https://github.com/lbframe/pandam-style/pull/194#pullrequestreview-6209260611) a rejoué les suites Node `owner-dev` 10/10, `owner-build` 6/6, `dx-runtime` 3/3 et un attachement dev/prod par tarballs installés. `build --watch`, macOS et le gate de performance restent hors de cette qualification. Le ticket reste en cours jusqu’à la livraison Vite #193, en revue.


# #15 [AG-02.3] Expose the direct Next webpack owner through the common bridge

## Objective

Support agent attachment for direct Next webpack invocation and its shared client/server owner.

## Plan traceability

- Initiative: agentic-optimizations; source lot: **AG-02**; execution task: **AG-02.3**.
- Parent: https://github.com/lbframe/pandam-style/issues/4
- Reviewed implementation plan: `docs/architecture/agentic-optimizations-plan.md`, SHA-256 `25128f625a68b42d94371ab434aa67f97fa19e82992beeb41e9f667bfca8a41d`; inspected base `f3e880394d4352b133ff505dff7aef90bc6cdcca`. This issue is self-contained; the source plan need not be available remotely.

## Blocking prerequisites

- https://github.com/lbframe/pandam-style/issues/11 — AG-02.1

These are finish-to-start implementation gates. Planning can proceed earlier; product behavior changes require the frozen AG-00 reference. Additional independent work may run in parallel once its contracts are available.

## Owned scope and starting points

packages/next/src/index.js; packages/next/src/state.js; direct webpack dev/build fixtures

## Implementation deliverables

1. Register the owner created in index.js and lazily initialized in state.js with the common bridge.
2. Specify bridge startup after initialization, sharing across client/server compilations and shutdown with the owner.
3. Support direct next dev --webpack and next build --webpack without routing through the Turbopack supervisor or CLI.
4. Cover concurrent compilations, agent requests, capability checks, no owner, stale descriptor, reconnect and completed-build behavior.

## Acceptance criteria

- [ ] Webpack development and production have separate passing attachment evidence.
- [ ] Client/server compilation shares the correct owner and does not publish competing generations.
- [ ] Lazy initialization and close/restart cannot leave a stale usable endpoint.
- [ ] No Turbopack-only supervisor assumption is introduced into the webpack path.

## Targeted verification

Use direct webpack invocations in both modes, including lazy startup and client/server overlap. Verify identity/revision consistency and absence of a fallback owner.


### Comment by leonaaardob, 2026-12-05T22:47:40Z

## Conditions de livraison issues du contrôle final de #175

- **Arrêt forcé à K4, 2 × 4 = 8.** Distinguer une inscription partielle de K4, où les trois entrées sont écrites et le record est encore `SC`. En T3.3(g), forcer l’arrêt avant traitement du signal, vérifier `SC → SX` puis `owner-unreachable`. Prouver que la mutation `owner-absent` échoue. Aligner la table sur M9.
- **W10, 4 × 4 = 16.** J’accepte pour la note le risque d’entrées périmées après un arrêt forcé avant traitement du signal. Avant livraison, exécuter le scénario sur une connexion ouverte, vérifier `S2 → SX`, le comportement de l’attachement et la récupération documentée. Consigner ce qui a été observé pour trancher Q13 sur l’implémentation.

Scores estimés fréquence × gravité. [PS · Review #175 contrôle final (Codex)](t3-thread://v2/e3fe4b0c-7384-4dc4-b0cc-cf058216ee18/mcp:launch:e8ed75c2f067936d4e4035e91a98f9d4822543ba8f31dab30c011a6adfc82cef)

# #16 [AG-02.4] Extend the Next Turbopack supervisor with authenticated agent operations

## Objective

Expose agent operations through the existing authenticated Turbopack ownership path.

## Plan traceability

- Initiative: agentic-optimizations; source lot: **AG-02**; execution task: **AG-02.4**.
- Parent: https://github.com/lbframe/pandam-style/issues/4
- Reviewed implementation plan: `docs/architecture/agentic-optimizations-plan.md`, SHA-256 `25128f625a68b42d94371ab434aa67f97fa19e82992beeb41e9f667bfca8a41d`; inspected base `f3e880394d4352b133ff505dff7aef90bc6cdcca`. This issue is self-contained; the source plan need not be available remotely.

## Blocking prerequisites

- https://github.com/lbframe/pandam-style/issues/11 — AG-02.1

These are finish-to-start implementation gates. Planning can proceed earlier; product behavior changes require the frozen AG-00 reference. Additional independent work may run in parallel once its contracts are available.

## Owned scope and starting points

packages/next/src/ supervisor protocol, owner integration and Turbopack CLI; mode fixtures

## Implementation deliverables

1. Extend the supervisor protocol and operation allowlist through the canonical operation dispatcher.
2. Retain existing authentication and enforce host-issued capabilities for all new operations.
3. Specify revision access, publication and reconnect semantics separately for semantic-dev and strict production.
4. Keep Turbopack ownership/lifecycle separate from the direct webpack integration; clean up descriptors and attaches with the owner.

## Acceptance criteria

- [ ] Turbopack semantic-dev and strict-production cells each have explicit passing evidence.
- [ ] Agent operations cannot bypass strict production validation or promote an invalid revision.
- [ ] Concurrent build/agent requests use the same authenticated owner.
- [ ] Denied access, absent owner, stale descriptor, restart/reconnect and normal completed-build absence are structured and qualified.

## Targeted verification

Exercise both mode-specific owner paths, protocol rejection, capability denial and publication boundaries; check that semantic-dev behavior is not misreported as strict production support.


### Comment by leonaaardob, 2026-12-05T22:53:53Z

Condition de livraison issue de la revue R2 de [#177](https://github.com/lbframe/pandam-style/pull/177) à `60630d89` — F2 (2 × 3 = 6). Couvrir dans la matrice la sortie 0 de `next-server` et vérifier la fermeture de session et l’état résiduel. Le gestionnaire de référence appelle `handleSessionStop` pour ce cas d’après la lecture de source. L’exécution de ce cas reste à faire.


### Comment by leonaaardob, 2026-12-06T03:29:44Z

Code de #190 mergé sur main au SHA revu `33e97aee` (revue indépendante PASS, CI verte). Le ticket reste ouvert : la revue relève que le gate de PR 2 n'est rempli qu'en partie. Il manque la mesure A/B, la matrice de mutations, les cellules T1.x dans l'outillage de qualification Next (les preuves Next réelles avec attach restent locales à l'auteur) et le test T2.1 complet. Critère d'acceptation 1 (preuve explicite semantic-dev et strict-production) non démontré dans l'outillage tant que ces éléments manquent. Fermeture à décider quand ils sont livrés ou explicitement acceptés par le propriétaire.

### Comment by leonaaardob, 2026-12-06T03:32:51Z

Livraison Turbopack intégrée dans #190 à `b26b14e254236c863ecfc2cdefb0216fb697c44a`, head `33e97aee5e794a842890463eb89428e492f5640d`. Les changements couvrent le superviseur, le coordinateur, les options et tests de `packages/next` ainsi que le contrôle des archives dans `tools/pms/package-qualification.js`. [Diff](https://github.com/lbframe/pandam-style/pull/190/files)

Les quatre contrôles CI ont réussi. L’artefact de `verify-pms.sh` donne 12 étapes sur 12 et 3 706 tests réussis, avec 85/85 tests hôtes sur chaque version Node. Les traces strictes Next relues montrent le bridge actif pendant la publication puis fermé avant la session. Sous macOS, la revue a exécuté les suites protocol et coordinator et les mutations restaurées. Sept sur huit ont été détectées. Les véritables attaches Linux reposent sur la CI et les preuves de l’auteur. [CI](https://github.com/lbframe/pandam-style/actions/runs/47593247148) · [Revue indépendante PASS](https://github.com/lbframe/pandam-style/pull/190#issuecomment-7450731670)

Le ticket reste ouvert pour T1.1–T1.3, la couverture complète T2.1, la matrice de mutations et l’A/B de qualification. La couverture du bail sur macOS et la limite Linux documentée restent aussi dans le lot de qualification. Les suivis de score inférieur à 8 sont #218, #219, #220 et #221.

# #17 [AG-02.5] Ship the compiler agent SDK and machine-only CLI package

## Objective

Let an agent discover, query and check projects through supported SDK and CLI entry points without custom integration.

## Plan traceability

- Initiative: agentic-optimizations; source lot: **AG-02**; execution task: **AG-02.5**.
- Parent: https://github.com/lbframe/pandam-style/issues/4
- Reviewed implementation plan: `docs/architecture/agentic-optimizations-plan.md`, SHA-256 `25128f625a68b42d94371ab434aa67f97fa19e82992beeb41e9f667bfca8a41d`; inspected base `f3e880394d4352b133ff505dff7aef90bc6cdcca`. This issue is self-contained; the source plan need not be available remotely.

## Blocking prerequisites

- https://github.com/lbframe/pandam-style/issues/11 — AG-02.1
- https://github.com/lbframe/pandam-style/issues/10 — AG-13.1

These are finish-to-start implementation gates. Planning can proceed earlier; product behavior changes require the frozen AG-00 reference. Additional independent work may run in parallel once its contracts are available.

## Owned scope and starting points

packages/compiler agent subpath/types/exports; packages/agent/ (new); package manifests and executable entry points

## Implementation deliverables

1. Expose the SDK via a compiler subpath and add @pandamstyle/agent for CLI/MCP tooling, keeping tooling dependencies outside core.
2. Implement CLI calls over AG-01 operations and owner attachment/explicit standalone semantics; pin transport/schema dependencies exactly.
3. Use one machine envelope for success, expected errors and bootstrap failures, with bounded redacted technical logs on a separate channel.
4. Support operation/schema/capability discovery, compact/detail selection, cancellation and declared mutation effects.
5. Replace mixed pretty/plain/PMS_JSON: paths when the equivalent machine contracts are available; do not add a human mode.

## Acceptance criteria

- [ ] SDK and CLI return semantically equivalent validated results for the same revision/capabilities.
- [ ] Every expected failure, including pre-session errors, is parseable without interpreting prose or stack traces.
- [ ] Discovery is read-only and failed attachment cannot spawn an implicit owner/build.
- [ ] Application core runtime receives no compiler transport, evaluation or search dependency.

## Targeted verification

Run SDK/CLI parity and process-level stdout/stderr/exit-code checks on malformed input, bootstrap failure, denial, stale state, cancellation and success; inspect exports and dependency graphs.


### Comment by leonaaardob, 2026-12-06T03:11:34Z

Livraison intermédiaire SDK interne. #188 a été fusionnée dans `main` à `4e44726c79e859b01d7963f98d995639e3a7f955` sur le head `a4df4dcc9b28892692fb7fc6f9286b3d2f016893`, avec les quatre jobs CI réussis ([AgentDoc](https://github.com/lbframe/pandam-style/actions/runs/47590611155), [autres contrôles](https://github.com/lbframe/pandam-style/actions/runs/47590611191)) et [revue indépendante PASS](t3-thread://v2/a506f8e9-4748-4bf1-a685-7442f3954f12/mcp:launch:bc9edec056b44eeb54e2309188957f30a52aa698ddda0e5117710219ad857b36).

Le lot livre le client et ses contrôles de version, d’attachement et d’annulation. Le correctif CI a ajouté la suite SDK à l’inventaire Jest exact. La qualification Linux couvre l’attachement et le standalone, dont les cas macOS non qualifiés. Les bundles publics historiques ont été comparés octet pour octet par la revue. Les types et exports du SDK public, le binaire et la parité SDK/CLI relèvent de #195, désormais ciblée sur `main`. #17 reste ouvert.

# #18 [AG-02.6] Implement the MCP adapter from the canonical operation registry

## Objective

Expose discoverable LLM tools with identical authority and semantics to the SDK and CLI.

## Plan traceability

- Initiative: agentic-optimizations; source lot: **AG-02**; execution task: **AG-02.6**.
- Parent: https://github.com/lbframe/pandam-style/issues/4
- Reviewed implementation plan: `docs/architecture/agentic-optimizations-plan.md`, SHA-256 `25128f625a68b42d94371ab434aa67f97fa19e82992beeb41e9f667bfca8a41d`; inspected base `f3e880394d4352b133ff505dff7aef90bc6cdcca`. This issue is self-contained; the source plan need not be available remotely.

## Blocking prerequisites

- https://github.com/lbframe/pandam-style/issues/17 — AG-02.5

These are finish-to-start implementation gates. Planning can proceed earlier; product behavior changes require the frozen AG-00 reference. Additional independent work may run in parallel once its contracts are available.

## Owned scope and starting points

packages/agent/ MCP adapter, schemas, pinned transport dependencies and integration fixtures

## Implementation deliverables

1. Generate tool names/descriptions/input schemas and effect declarations from AG-01 rather than hand-maintaining parallel contracts.
2. Use the same attachment, request identity, revision/capability checks and cancellation behavior as the SDK/CLI.
3. Pin the actual MCP protocol/SDK versions and document the supported transport modes.
4. Handle negotiation, invalid arguments, denied mutations, payload limits, internal errors and redacted logs without response-channel contamination.

## Acceptance criteria

- [ ] SDK, CLI and MCP pass one shared conformance suite for equivalent requests.
- [ ] Tool discovery describes real implemented operations, prerequisites and effects.
- [ ] Untrusted metadata/tool arguments cannot widen capabilities or trigger arbitrary configuration loading.
- [ ] Disconnect/cancellation cleans up request resources without unintended publication.

## Targeted verification

Qualify each shipped MCP transport using pinned implementations and malformed/denied/stale/cancelled requests; compare normalized results with SDK/CLI.


