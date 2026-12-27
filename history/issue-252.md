# Issue #252: AG-07.1 · Prouver les refus et les bornes du rejeu compilateur

State: OPEN. Labels: -. Opened 2026-12-06T08:46:55Z, closed -.

Suivi non bloquant de la revue Opus PASS de #205 à `ff85b062`, hors jalon.

- 4 × 6 = 24. Exécuter le témoin de refus sur une version Node non qualifiée. Le job qui épingle 22.22.0 ne l’exerce pas.
- 4 × 5 = 20. Ajouter des témoins pour les limites de 16 Mio et 20 000 entrées, la vérification d’empreinte et le format non pris en charge.
- 3 × 6 = 18. Rendre l’absence d’exécution des tests de graphe visible si la version qualifiée change. Un passage avec tous les tests ignorés doit échouer sur la ligne de qualification.
- 2 × 3 = 6. Vérifier si l’identité privée du graphe a besoin des chemins absolus des messages d’erreur avant toute évolution de sa portée.

Les tests cités n’ont pas été exécutés localement en revue. Les conditions de livraison déjà rattachées à #23 restent dans ce ticket.
