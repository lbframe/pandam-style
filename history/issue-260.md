# Issue #260: AG-09.1 · Préciser le contrat de lecture de l’impact transitif

State: OPEN. Labels: -. Opened 2026-12-06T10:51:32Z, closed -.

Suivi hors jalon du PASS de #229 sur `45cac1d92eeff098ecf524b4a3c6a39af16c01d3`. Scores PO fréquence × gravité sur 10.

- **3 × 2 = 6.** Rendre observables les limites de `complete` dans la portée `shared-definition` pour les dimensions que le graphe ne couvre pas.
- **2 × 1 = 2.** Conserver dans la suite la preuve de déduplication sur un vrai losange, exécutée avec succès en revue.
- **2 × 1 = 2.** Préciser que la relation d’un thème vers un token surchargé est une approximation des effets potentiels.
- **1 × 2 = 2.** Mesurer la reconstruction de l’index public et la traversée répétée lors de `records.read`.
- **1 × 1 = 1.** Documenter l’ordre déterministe des unités d’un même fichier.
- **1 × 1 = 1.** Vérifier l’immutabilité de la table partagée lors du rafraîchissement.

Aucune modification dans #229. La fusion reste soumise à #225 et aux vérifications de l’arbre intégré.
