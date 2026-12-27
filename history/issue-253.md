# Issue #253: AG-06.1 · Préciser les limites des diagnostics et de la fraîcheur d’audit

State: OPEN. Labels: -. Opened 2026-12-06T08:46:56Z, closed -.

Suivi non bloquant de la revue Opus PASS de #206 à `abfab60c`, hors jalon.

- 3 × 6 = 18. Mesurer ce qu’une consultation peut déduire du passage d’un audit matérialisé à l’état périmé après une modification privée. Tester ce cas distinct du différentiel déjà couvert avant de décider du contrat.
- 3 × 4 = 12. Définir un témoin de continuité au niveau du site quand un autre diagnostic demeure dans le même fichier. Le verdict actuel inconnu est conservateur.
- 2 × 4 = 8. Vérifier le traitement d’un token privé déclaré par un auteur via `ds.create`. Le constat reste non vérifié.
- 2 × 3 = 6. Inventorier les références restantes à `PMS_TOKEN_NOT_PUBLIC` avant d’ajuster documentation et branches inaccessibles.
- 2 × 2 = 4. Vérifier la portée réelle du filtre de rôle dans `_consumerSourceDigest`.
- 1 × 2 = 2. Aligner la référence de base annoncée avec `1b369e81` dans les preuves du lot.

Les témoins n’ont pas été exécutés localement en revue. Les critères déjà rattachés à #22 et #212 restent dans leurs lots.
