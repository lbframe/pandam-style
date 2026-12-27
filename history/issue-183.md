# Issue #183: CI · Rendre déterministes les contrôles d’I/O non bloquantes dans agent-audit

State: OPEN. Labels: -. Opened 2026-12-05T21:54:16Z, closed -.

Score estimé 1 × 3 = 3. La revue de #180 a signalé les bornes de deux secondes dans `packages/compiler/__tests__/pandamstyle/agent-audit-test.js` (vers la ligne 801). Aucun échec intermittent reproduit. Étudier une synchronisation explicite permettant de prouver l’ordre des opérations.
