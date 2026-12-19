# UI acceptance scripts (optional)

Drive the REAL Electron app through Chrome DevTools Protocol (no extra dependencies).

```bash
export ALBARAKA_DATA_DIR=/tmp/abdata        # throw-away data folder (seeded on first run)
npm run build:electron && npm run build:renderer
npx electron . --remote-debugging-port=9333 &   # on Linux CI use: xvfb-run -a npx electron . --no-sandbox ...
node scripts/e2e/part1-ui-flow.mjs   # steps 1-19  (login, product, stock, POS sale, receipt, roles)
node scripts/e2e/part2-ui-flow.mjs   # steps 23-29 (return, inventory log, audit, backup, settings)
```
Paths inside the scripts point at `/tmp/abdata2/database/albaraka.db`; edit the `DB` constant if you use another folder.
