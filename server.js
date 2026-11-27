const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { getDatabaseStatus } = require("./db");
const { handleAuth } = require("./auth");
const { handleProjects } = require("./projects");

const PORT = Number(process.env.PORT || 3000);
const PUBLIC_DIR = path.join(__dirname, "public");

function sendJson(res, status, payload) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff"
  });
  res.end(JSON.stringify(payload));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);

  if (url.pathname === "/api/projects") {
    try { return await handleProjects(req, res, url); }
    catch { return sendJson(res, 500, { error: "Project service error." }); }
  }

  if (url.pathname.startsWith("/api/auth/")) {
    try { return await handleAuth(req, res, url); }
    catch { return sendJson(res, 500, { error: "Authentication service error." }); }
  }

  if (req.method === "GET" && url.pathname === "/api/health") {
    return sendJson(res, 200, { ok: true, service: "bot-cloud-control-plane" });
  }

  if (req.method === "GET" && url.pathname === "/api/status") {
    return sendJson(res, 200, {
      name: "BOT-CLOUD",
      version: "0.2.0",
      controlPlane: "online",
      database: process.env.DATABASE_URL ? "configured_check_required" : "not_configured",
      workerPool: "not_configured",
      deploymentsEnabled: false,
      message: "Secure isolated workers must be configured before running customer code."
    });
  }

  if (req.method === "GET" && url.pathname === "/api/db-status") {
    const status = await getDatabaseStatus();
    return sendJson(res, status.available ? 200 : 503, status);
  }

  if (req.method !== "GET" && req.method !== "HEAD") {
    return sendJson(res, 405, { error: "Method not allowed" });
  }

  const requested = url.pathname === "/" ? "index.html" : url.pathname.replace(/^\/+/, "");
  const filePath = path.resolve(PUBLIC_DIR, requested);

  if (!filePath.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
    return res.end("Forbidden");
  }

  fs.readFile(filePath, (error, data) => {
    if (error) {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      return res.end("Not found");
    }
    const ext = path.extname(filePath);
    const types = {
      ".html": "text/html; charset=utf-8",
      ".css": "text/css; charset=utf-8",
      ".js": "text/javascript; charset=utf-8"
    };
    res.writeHead(200, {
      "content-type": types[ext] || "application/octet-stream",
      "x-content-type-options": "nosniff"
    });
    res.end(req.method === "HEAD" ? undefined : data);
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`BOT-CLOUD control plane listening on port ${PORT}`);
});
