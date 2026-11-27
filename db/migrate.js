const fs = require("node:fs");
const path = require("node:path");
const { Pool } = require("pg");

async function main() {
  if (!process.env.DATABASE_URL) {
    console.error("DATABASE_URL is required to run migrations.");
    process.exitCode = 1;
    return;
  }
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const files = [
    path.join(__dirname, "schema.sql"),
    path.join(__dirname, "migrations", "002_auth_sessions.sql")
  ];
  try {
    for (const file of files) {
      const sql = fs.readFileSync(file, "utf8");
      await pool.query(sql);
      console.log(`Applied ${path.relative(process.cwd(), file)}`);
    }
    console.log("BOT-CLOUD database schema is ready.");
  } catch (error) {
    console.error("Migration failed. Check database availability and SQL error details.");
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
main();
