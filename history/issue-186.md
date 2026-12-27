# Issue #186: Donor-closure: vérifier le site d’un import calculé autorisé

State: OPEN. Labels: -. Opened 2026-12-05T22:24:57Z, closed -.

Suivi de #164 (hors jalon). Fréquence 1 × gravité 2 = 2, estimées sur 10.

La règle contrôle le chemin du fichier, le type et le nombre d’appels. Un remplacement de l’unique import calculé dans un des deux fichiers autorisés peut conserver ces propriétés. Le site livré et revu à `cae00f5a` confirme le chargement de configuration attendu. La limite du contrôle vient de la lecture du vérificateur.

Critère de livraison : conserver l’autorisation des sites attendus, et démontrer qu’un site de remplacement de même type et de même cardinalité est rejeté. [PS · Review #164 contrôle ciblé donor-closure (Codex)](t3-thread://v2/e3fe4b0c-7384-4dc4-b0cc-cf058216ee18/mcp:launch:5b5764636972b6b4494baecb07117cf4696ece76a7343fe280deecb9706954d4)
