# Issue #248: Étendre la qualification du propriétaire Rsbuild et de ses watchers

State: OPEN. Labels: -. Opened 2026-12-06T07:47:18Z, closed -.

Suivi de la [revue indépendante de #194](https://github.com/lbframe/pandam-style/pull/194#pullrequestreview-6209260611), hors jalon Agents. Les scénarios dev et build standard ont été vérifiés.

- F1 (2 × 3 = 6) : le contrôle de qualification des paquets installés reste vert quand la résolution de l’entrée agent est volontairement cassée et que le propriétaire signale `bridge-fault`. Ajouter une assertion `attach` explicite au contrôle de qualification propriétaire.
- F2 (1 × 4 = 4) : `build --watch` reste hors de la matrice. L’essai avec `roots: ["src"]` n’a observé aucune recompilation suite à l’audit. Qualifier la transition sur une vraie édition de contrôle et comparer à l’audit.
- F3 (1 × 3 = 3) : les racines protégées du runtime ne couvrent pas les dépendances résolues par Rspack hors du projet. Qualifier le placement d’un répertoire runtime sous une de ces racines avant toute modification.

