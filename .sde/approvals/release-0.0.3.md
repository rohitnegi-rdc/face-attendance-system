Decision: approved
Version: 0.0.3
Date: 2026-12-05
User words: "Push and migrate this change to see the New pump code" (Sat, 5 Dec 2026, after naming the vendor: "It's PR ENTERPRISES is the Vendor Name")
Scope: data migration 061, new Kerala pump KOPR1PUMP at KER-Kochi 1 Edyar, vendor PR ENTERPRISES (created if missing). Test update in kerala-launch.spec.ts. No schema change. Push develop and production, then git pull and deploy.sh on the server through the deploy MCP (deploy.sh backs up the database first; the migration runs when the app starts). Main is not pushed by agents.
Checks: npm run test:regression -- kerala-launch, 4 of 4 passed on Sat, 5 Dec 2026, 10:09 am IST (svelte-check and build passed in the same run).
