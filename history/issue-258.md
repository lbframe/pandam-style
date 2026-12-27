# Issue #258: AG-09.2 · Projeter les rapports de contrôle destinés à l’agent

State: CLOSED. Labels: -. Opened 2026-12-06T10:44:42Z, closed 2026-12-26T07:32:43Z.

Suivi hors jalon de la revue R1 de #233 à `90397b898fda6b6e05d72606a8ebb0d4309cb2e8`.

- **4 × 7 = 28.** L’API actuelle retourne à l’hôte les sorties et limitations libres. Avant leur exposition via le bridge ou la CLI, définir et vérifier une projection agent qui écarte les données réservées à l’hôte, y compris dans les déclarations TypeScript.
- **4 × 6 = 24.** Les rapports contradictoires restent archivés, mais ne produisent aucune mesure. Définir la sémantique du verdict exploitable par un consommateur et vérifier qu’un code de sortie non nul ou un état `denied` ne peut pas donner un succès dans la projection.
