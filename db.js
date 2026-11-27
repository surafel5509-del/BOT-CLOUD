const { Pool } = require("pg");

let pool;

function getPool() {
  if (!process.env.DATABASE_URL) return null;
  if (!pool) {
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: 5,
      connectionTimeoutMillis: 5000,
      idleTimeoutMillis: 10000,
      ...(process.env.NODE_ENV === "production" ? { ssl: { rejectUnauthorized: true } } : {})
    });
    pool.on("error", () => {
      // Do not log connection details or credentials.
      console.error("BOT-CLOUD database pool reported an unexpected idle-client error.");
    });
  }
  return pool;
}

async function getDatabaseStatus() {
  const dbPool = getPool();
  if (!dbPool) {
    return { available: false, database: "not_configured", message: "DATABASE_URL is not configured." };
  }
  try {
    await dbPool.query("SELECT 1");
    return { available: true, database: "connected" };
  } catch {
    return { available: false, database: "unavailable", message: "Database connection failed. Check Railway variables and database availability." };
  }
}

module.exports = { getPool, getDatabaseStatus };
