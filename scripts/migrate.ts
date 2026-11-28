/** Apply database migrations from ./drizzle (Postgres or PGlite). */
import { closeDb, dbDriver, ensureMigrated } from "@/server/db";

ensureMigrated()
  .then(async () => {
    console.log(`[migrate] done (${dbDriver()})`);
    await closeDb();
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
