"use strict";
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { handleAuth, configured } = require("./auth");
const { handleProjects } = require("./projects");
const worker = require("./worker");

const PORT = Number(process.env.PORT || 8080);
const PUBLIC_DIR = path.join(__dirname, "public");

function sendJson(res, status, payload) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "referrer-policy": "same-origin",
    "x-frame-options": "DENY",
    "content-security-policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'self'; frame-ancestors 'none'",
    "permissions-policy": "camera=(), microphone=(), geolocation=()"
  });
  res.end(JSON.stringify(payload));
}

const server = http.createServer(async (req, res) => {
  let url;
  try { url = new URL(req.url, "http://" + (req.headers.host || "localhost")); }
  catch { return sendJson(res, 400, { error: "Invalid URL." }); }

  if (url.pathname.startsWith("/api/auth/")) {
    try { return await handleAuth(req, res, url); }
    catch (error) {
      console.error("Auth route failed:", error.message);
      return sendJson(res, 500, { error: "Authentication request failed." });
    }
  }

  if (url.pathname === "/api/projects" || url.pathname.startsWith("/api/projects/") || url.pathname === "/api/deployments" || url.pathname.startsWith("/api/deployments/")) {
    try { return await handleProjects(req, res, url); }
    catch (error) {
      console.error("Project route failed:", error.message);
      return sendJson(res, 500, { error: "Project request failed." });
    }
  }

  if (req.method === "GET" && url.pathname === "/api/health") {
    return sendJson(res, 200, { ok: true, service: "bot-cloud-control-plane" });
  }

  if (req.method === "GET" && url.pathname === "/api/status") {
    return sendJson(res, 200, {
      name: "BOT-CLOUD",
      version: "0.4.0",
      controlPlane: "online",
      ownerLogin: configured() ? "configured" : "needs_configuration",
      publicSignup: false,
      projectStore: "local_file",
      workerPool: worker.isWorkerConfigured() ? "configured" : "not_configured",
      deploymentsEnabled: worker.isWorkerConfigured(),
      logsEnabled: worker.isWorkerConfigured(),
      environmentSecretEncryption: process.env.APP_ENCRYPTION_KEY ? "configured_check_required" : "not_configured",
      warning: "Project data uses the service filesystem and may be lost on redeploy until persistent storage is configured. Customer code execution is disabled until a separate isolated worker is connected."
    });
  }

  if (req.method !== "GET" && req.method !== "HEAD") {
    return sendJson(res, 405, { error: "Method not allowed." });
  }

  const requested = url.pathname === "/" ? "index.html" : url.pathname.replace(/^\/+/, "");
  const filePath = path.resolve(PUBLIC_DIR, requested);
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + path.sep)) {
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
      ".js": "text/javascript; charset=utf-8",
      ".svg": "image/svg+xml"
    };
    res.writeHead(200, {
      "content-type": types[ext] || "application/octet-stream",
      "x-content-type-options": "nosniff",
      "cache-control": ext === ".html" ? "no-cache" : "public, max-age=300"
    });
    res.end(req.method === "HEAD" ? undefined : data);
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log("BOT-CLOUD control plane listening on port " + PORT);
});
