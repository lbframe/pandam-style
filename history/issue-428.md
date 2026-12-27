# Issue #428: Vite: a definition saved with a missing import is never taken again, and the server no longer closes

State: OPEN. Labels: -. Opened 2026-12-27T00:30:44Z, closed -.

Found by the independent review of #423. It is also on `main` (cf5815ed), so it is not a fault of that change.

With the Vite development server running:

1. save the definition (`design.pandamstyle.config.js`) with an import of a file that does not exist yet: the definition fails, as it should;
2. create that file, then save the definition again.

The new definition is never taken, and `server.close()` then hangs.

Score of the reviewer: frequency 2 x severity 5 = 10.

Expected: the definition is loaded again once its import exists, and the server always closes. A test for each of the two, and a look at the same sequence with Rsbuild and Next.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

