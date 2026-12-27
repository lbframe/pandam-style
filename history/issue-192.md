# Issue #192: [Next webpack] Mesurer la fréquence du retrait de l’owner dev devancé par SIGKILL

State: OPEN. Labels: -. Opened 2026-12-06T00:46:13Z, closed -.

Suivi de Q13/W10, #15, #175 §9 et #191 (`4396a30c`). Estimation fréquence × gravité : 4 × 4 = 16. Quand le processus serveur traite le signal, le retrait synchrone supprime les trois entrées. Quand le minuteur de la CLI Next termine le serveur avant ce traitement, les entrées restent en état SX, l’attachement répond `owner-unreachable`, puis le démarrage suivant remplace l’annonce et rejette l’ancienne révision. La PR a exécuté les deux cas et une mutation discriminante. La fréquence en conditions représentatives reste non vérifiée.

Exécuter T3.8(b) sur la version Next épinglée, avec connexion ouverte et niveaux de charge consignés. Compter séparément signaux traités et arrêts forcés, et vérifier disparition ou remplacement de l’annonce et refus des anciens identifiants. Mesurer la proportion avant de décider s’il faut changer le comportement. Suivi hors jalon Agents.
