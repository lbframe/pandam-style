# Issue #209: Documenter les erreurs synchrones de withdraw()

State: OPEN. Labels: -. Opened 2026-12-06T02:42:54Z, closed -.

F2, fréquence 1 × gravité 3 = 3. La revue de #189 relève que `withdraw()` peut lever une exception alors que le type déclare `void`. Documenter les conditions de levée et les couvrir par une assertion de contrat.
