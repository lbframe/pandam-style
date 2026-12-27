# Issue #259: AG-09.2 · Qualifier les limites du collecteur hôte

State: CLOSED. Labels: -. Opened 2026-12-06T10:44:43Z, closed 2026-12-26T01:01:31Z.

Suivi hors jalon de la revue R1 de #233 à `90397b898fda6b6e05d72606a8ebb0d4309cb2e8`.

- **3 × 4 = 12.** Clarifier la provenance admise des observations `dom`, `accessibility` et `behavior`. Leur contrat autorise une source non navigateur.
- **2 × 5 = 10.** Observer et documenter la récupération quand un exécuteur ne se règle jamais et maintient son créneau occupé.
- **2 × 3 = 6.** Le rapport `collected/incomplete` peut précéder tout appel à l’exécuteur si la première observation expire. Suivre la demande d’un motif explicite, sans modification dans #233.
- **2 × 2 = 4.** Le résultat portant sur un identifiant inconnu précède l’autorisation. Suivre la différence observable sur l’API hôte en processus, sans modification dans #233.
