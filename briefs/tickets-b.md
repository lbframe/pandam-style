
# #20 [AG-05.1] Build task-scoped context with enforceable payload budgets

## Objective

Give an LLM the constraints and references needed for a task without serializing the whole project.

## Plan traceability

- Initiative: agentic-optimizations; source lot: **AG-05**; execution task: **AG-05.1**.
- Parent: https://github.com/lbframe/pandam-style/issues/4
- Reviewed implementation plan: `docs/architecture/agentic-optimizations-plan.md`, SHA-256 `25128f625a68b42d94371ab434aa67f97fa19e82992beeb41e9f667bfca8a41d`; inspected base `f3e880394d4352b133ff505dff7aef90bc6cdcca`. This issue is self-contained; the source plan need not be available remotely.

## Blocking prerequisites

- https://github.com/lbframe/pandam-style/issues/19 — AG-04.1

These are finish-to-start implementation gates. Planning can proceed earlier; product behavior changes require the frozen AG-00 reference. Additional independent work may run in parallel once its contracts are available.

## Owned scope and starting points

packages/compiler/src/agent/ context operations; import/source region lookup and canonical contract projections

## Implementation deliverables

1. Accept file, region, diagnostic, entity references and task objective as context inputs.
2. Return resolved imports, relevant contracts, compilable examples, observed neighboring conventions, composition rules, capabilities, limits and verification steps.
3. Provide progressive summary, targeted contract, examples and detail retrieval; distinguish inferred conventions from enforced rules.
4. Enforce exact byte/item budgets; identify tokenizer/version for token estimates.
5. When essential constraints do not fit, return an explicit split/continuation outcome rather than a misleading complete response.

## Acceptance criteria

- [ ] Context preserves all essential constraints and references its project/revision/design-system identities.
- [ ] Budget behavior is deterministic and never hides a violated constraint behind truncation.
- [ ] Untrusted descriptions remain data; private information and unavailable semantics are not fabricated.
- [ ] Context cost falls under the AG-00 comparison without a task-success regression.

## Targeted verification

Exercise tiny/boundary budgets, unresolved imports, ambiguous tasks and private entities; measure payload/context cost and success with frozen development tasks.


### Comment by leonaaardob, 2026-12-05T22:23:21Z

## Conditions de livraison issues de la revue finale de #173

- N4 — 4 × 2 = 8. Sur chaque page des deux parcours de `context`, vérifier `budget.items.used` directement à partir du contenu de la page, en plus de la liste complète reconstruite et des totaux. La mutation `used: 0` sur une page remplie doit échouer.

Les scores sont des estimations fréquence × gravité. Exécuter les contrôles sur l’implémentation avant de clore #20. [PS · Review #173 micro-correction finale (Codex)](t3-thread://v2/e3fe4b0c-7384-4dc4-b0cc-cf058216ee18/mcp:launch:6458a86071d8539c365c7dc4058240f989f02b0d29865fad7881abd65928f871)

# #21 [AG-05.2] Add revision-bound context caches, deltas and stale-context rejection

## Objective

Support efficient long-running agent context updates without silently reusing invalid information.

## Plan traceability

- Initiative: agentic-optimizations; source lot: **AG-05**; execution task: **AG-05.2**.
- Parent: https://github.com/lbframe/pandam-style/issues/4
- Reviewed implementation plan: `docs/architecture/agentic-optimizations-plan.md`, SHA-256 `25128f625a68b42d94371ab434aa67f97fa19e82992beeb41e9f667bfca8a41d`; inspected base `f3e880394d4352b133ff505dff7aef90bc6cdcca`. This issue is self-contained; the source plan need not be available remotely.

## Blocking prerequisites

- https://github.com/lbframe/pandam-style/issues/20 — AG-05.1

These are finish-to-start implementation gates. Planning can proceed earlier; product behavior changes require the frozen AG-00 reference. Additional independent work may run in parallel once its contracts are available.

## Owned scope and starting points

packages/compiler/src/agent/ context cache and delta schemas; metadata/compilation hash invalidation

## Implementation deliverables

1. Key context results by revision and relevant discovery/compilation hashes.
2. Return explicit added/updated/removed entities and invalidated references in deltas.
3. Reject or explicitly refresh stale context after source, definition, visibility or owner changes.
4. Bound cache/history size and define continuation expiry and recovery; preserve the same essential-constraint budget rules as full context.

## Acceptance criteria

- [ ] Applying a valid delta yields the same relevant context as a fresh request.
- [ ] Removed/private entities cannot persist through cache or delta responses.
- [ ] Stale cursors, changed owners and metadata-only versus behavioral changes have explicit outcomes.
- [ ] Long sessions remain bounded and compact responses do not grow with project history.

## Targeted verification

Compare fresh and delta results across source, metadata, value, visibility, removal and session-restart changes; exercise cache eviction and stale continuations.



# #22 [AG-06.1] Make every public diagnostic actionable and track causes conservatively

## Objective

Provide precise bounded next steps without suggesting policy violations or concealing incomplete validation.

## Plan traceability

- Initiative: agentic-optimizations; source lot: **AG-06**; execution task: **AG-06.1**.
- Parent: https://github.com/lbframe/pandam-style/issues/4
- Reviewed implementation plan: `docs/architecture/agentic-optimizations-plan.md`, SHA-256 `25128f625a68b42d94371ab434aa67f97fa19e82992beeb41e9f667bfca8a41d`; inspected base `f3e880394d4352b133ff505dff7aef90bc6cdcca`. This issue is self-contained; the source plan need not be available remotely.

## Blocking prerequisites

- https://github.com/lbframe/pandam-style/issues/8 — AG-01.1
- https://github.com/lbframe/pandam-style/issues/13 — AG-03.2

These are finish-to-start implementation gates. Planning can proceed earlier; product behavior changes require the frozen AG-00 reference. Additional independent work may run in parallel once its contracts are available.

## Owned scope and starting points

packages/compiler/src/protocol/diagnostics-result-v1.js; diagnostic producers; agent diagnostic queries

## Implementation deliverables

1. Inventory public diagnostic codes and add precise cause, expected domain, compatible alternatives, prerequisites, ambiguity and next operation.
2. Distinguish composition mistakes, missing project vocabulary, missing compiler capability, browser-target incompatibility and stale state.
3. Replace generic replace-with-token advice when a structural keyword or another correction is required.
4. Add stable diagnostic identities and cause/consequence relations; match across revisions conservatively when source changes.
5. Expose all diagnostics through paginated detail queries; keep verdict/completeness independent of compact presentation.

## Acceptance criteria

- [ ] Each public code has a machine contract and appropriate examples of actionable and ambiguous outcomes.
- [ ] Suggestions respect property/category/role constraints and cannot create implicit permissions.
- [ ] Truncating a result cannot change the validation verdict or hide diagnostic availability.
- [ ] Changed source does not falsely merge unrelated causes or trigger repeated incorrect repairs.

## Targeted verification

Use per-code contract fixtures, enum-versus-token cases, cause cascades, changed-source matching and large diagnostic sets; compare compact/detail verdict parity.


### Comment by leonaaardob, 2026-12-05T23:23:52Z

Conditions de livraison AG-06.1 issues du contrôle final de #168 (SHA `68bd2361`). Les cotes fréquence × gravité sont des estimations PO.

- **B2 · 3 × 5 = 15.** Pour un changement d’axe, tester l’ancre attendue selon le contrat. Conserver un cas distinct de changement de requête à liaison constante.
- **N2 · 4 × 5 = 20.** Spécifier les types d’ancre et les preuves de chaque cas. Tester la priorité U2/U3/U4 quand plusieurs causes coexistent.
- **N4 · 3 × 8 = 24.** Exiger un différentiel de confidentialité sur deux révisions valides et acceptées et une décision explicite pour les champs publics d’audit. Prouver la frontière de publication avant livraison.
- **Identité de secours · 3 × 7 = 21.** Couvrir `lastValidDesignSystem` dans le contrat de schéma et vérifier le document public `check` après échec de bootstrap suivant une révision valide. La revue a reproduit la régression sur bundle (12/12 de base, 5/12 avec la mutation).
- **Artefacts générés et rapport CLI · 3 × 8 = 24.** Trancher et documenter leur frontière de publication et vérifier les champs exposés aux lecteurs de ces fichiers.
- **Preuve d’acceptation au site · 6 × 3 = 18.** Démontrer l’acceptation au site lorsqu’un autre diagnostic subsiste dans le même fichier, ou expliciter la portée et le lot qui fournira cette preuve avant de considérer le cas couvert.

Les futurs contrôles d’implémentation restent à exécuter. [PS · Review #168 contrôle final (Codex)](t3-thread://v2/e3fe4b0c-7384-4dc4-b0cc-cf058216ee18/mcp:2e081f50-6add-40c8-940b-01ceffd8e82e)

# #23 [AG-07.1] Implement isolated candidates from immutable compiler-owned inputs

## Objective

Provide the new side-effect-free candidate primitive required before implementing repair simulation.

## Plan traceability

- Initiative: agentic-optimizations; source lot: **AG-07**; execution task: **AG-07.1**.
- Parent: https://github.com/lbframe/pandam-style/issues/4
- Reviewed implementation plan: `docs/architecture/agentic-optimizations-plan.md`, SHA-256 `25128f625a68b42d94371ab434aa67f97fa19e82992beeb41e9f667bfca8a41d`; inspected base `f3e880394d4352b133ff505dff7aef90bc6cdcca`. This issue is self-contained; the source plan need not be available remotely.

## Blocking prerequisites

- https://github.com/lbframe/pandam-style/issues/8 — AG-01.1
- https://github.com/lbframe/pandam-style/issues/13 — AG-03.2

These are finish-to-start implementation gates. Planning can proceed earlier; product behavior changes require the frozen AG-00 reference. Additional independent work may run in parallel once its contracts are available.

## Owned scope and starting points

packages/compiler/src/api/project.js; packages/compiler/src/project/ candidate worker/source provider; canonical compiler rules

## Implementation deliverables

1. Do not use active sourceOverlays/applyChanges as candidates: they change revisions and revoke tickets. Accepted artifact snapshots are not editable candidates either.
2. Capture immutable sources and dependency read-set hashes, normalized configuration, validated definition and compiler identity from the owner.
3. Apply changes in an isolated worker using the same compiler rules, immutable source provider and memory-only outputs; reconstruct compiler references from authorized normalized serializable data without reexecuting configuration.
4. Do not acquire the application output lease or open a second publishing session. Preserve logical source/import identities; uncaptured reads make results incomplete rather than reading floating files.
5. Expose create/check/read/cancel/destroy with candidate identity, base revision and change hash; changed base/definition/dependencies require conflict plus recheck.

## Acceptance criteria

- [ ] Successful, failed and cancelled simulation preserve active revision, validation, tickets, artifacts, audit state and watcher notifications.
- [ ] Candidates cannot publish or mutate active state and cannot read uncaptured changing dependencies.
- [ ] Definition/dependency changes and stale candidates are detected before application.
- [ ] Resource cleanup and deterministic diagnostics retain original logical paths.

## Targeted verification

Capture full observable active-session state before/after pass/fail/cancel scenarios; include definition changes, dependency races and uncaptured reads. Independent review is required before downstream patch verification starts.


### Comment by leonaaardob, 2026-12-05T22:53:53Z

Conditions de livraison de l’implémentation AG-07.1 après le contrôle final de la [note #162](https://github.com/lbframe/pandam-style/pull/162) sur `f02fcbb0`.

- R2-1 (3 × 6 = 18). Vérifier que les entrées de listing ont le type requis par les chemins de base. PR 1 doit rejeter le remplacement d’un répertoire par un fichier de même nom quand ce remplacement rend inaccessibles des sources de base. Garder un témoin valide et la suppression du nom comme cas distinct. La revue a observé la perte de couverture (10 puis 9 fichiers), la réponse de l’opération candidate reste à vérifier.
- R2-6a (3 × 5 = 15). Prouver la libération des ressources quand le propriétaire est fermé, le processus terminé ou le registre d’identité déjà conservé. Un successeur qui démarre ne suffit pas comme preuve.
- R2-6b (2 × 6 = 12). Définir et vérifier le résultat reçu par l’appelant quand la phase 2 ou la phase 4 conclut à `base-diverged`.


### Comment by leonaaardob, 2026-12-25T17:19:50Z

#326 is merged (`abbe870`): the candidate operations, their refusals and the proofs of cleanup, base divergence and determinism are on `main`. The independent review approved it; its follow-ups are in #331. The stacked pull requests #222, #255, #265, #271 and #275 are closed: `main` contains them.

This issue stays open for two reasons:

- The promotion at verdict and the proposal record (§3.11 and §7, "PR 2") are not on `main`. The proposal record starts in #232 and its lifecycle is in #245 and #254, all still open. Whether together they satisfy §3.11 has not been checked: check it when they are merged.
- Two disclosures of private declarations (#331: `codeSha256` and the `snapshot-limit` refusal) must be settled with #318, before #24 or #25 rely on these receipts.

🤖 Generated with [Claude Code](https://claude.com/claude-code)


# #27 [AG-09.1] Expose usage provenance, change impact and emitted-CSS capability facts

## Objective

Explain composition and change consequences from compiler facts, including the limits of browser support.

## Plan traceability

- Initiative: agentic-optimizations; source lot: **AG-09**; execution task: **AG-09.1**.
- Parent: https://github.com/lbframe/pandam-style/issues/4
- Reviewed implementation plan: `docs/architecture/agentic-optimizations-plan.md`, SHA-256 `25128f625a68b42d94371ab434aa67f97fa19e82992beeb41e9f667bfca8a41d`; inspected base `f3e880394d4352b133ff505dff7aef90bc6cdcca`. This issue is self-contained; the source plan need not be available remotely.

## Blocking prerequisites

- https://github.com/lbframe/pandam-style/issues/13 — AG-03.2
- https://github.com/lbframe/pandam-style/issues/22 — AG-06.1

These are finish-to-start implementation gates. Planning can proceed earlier; product behavior changes require the frozen AG-00 reference. Additional independent work may run in parallel once its contracts are available.

## Owned scope and starting points

packages/compiler/src/agent/ impact operations; compiler graph/provenance; canonical property/policy/browser capability projections

## Implementation deliverables

1. Expose usages, dependencies, source regions, declaration/composition provenance and shared-definition impact from existing compiler facts.
2. Mark unknown/incomplete impact explicitly rather than implying full coverage.
3. Connect agent discovery/diagnostics to the shared property/policy/browser capability contract.
4. Tie native, transformed, fallback and unqualified support to actual emitted CSS and declared targets, with unknowns preserved.
5. When relying on upstream behavior, inspect the latest published versions at qualification and pin versions plus primary evidence; an upstream option alone does not prove Pandam Style support.

## Acceptance criteria

- [ ] Impact results identify the exact source/definition/revision and explain their completeness limits.
- [ ] Shared-definition changes report their affected scope and provenance.
- [ ] Capability gaps remain distinct from agent mistakes and project vocabulary gaps.
- [ ] Browser claims match generated output and qualification evidence; missing capability diagnosis is not counted as a delivered application interface.

## Targeted verification

Trace known and partially analyzable graphs, source mappings and shared changes; verify capability statuses against emitted-CSS fixtures and pinned primary sources, without expanding policy through discovery.


