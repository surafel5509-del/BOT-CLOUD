"use strict";
const { verifySession, csrfValid } = require("./auth");
const store = require("./store");
const worker = require("./worker");

function send(res, status, body) {
  res.writeHead(status, { "content-type":"application/json; charset=utf-8", "cache-control":"no-store", "x-content-type-options":"nosniff" });
  res.end(JSON.stringify(body));
}
function sameOrigin(req) {
  try {
    const origin = new URL(req.headers.origin || "");
    return origin.host === req.headers.host && (process.env.NODE_ENV !== "production" || origin.protocol === "https:");
  } catch { return false; }
}
async function readBody(req) {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 12000) throw new Error("BODY_TOO_LARGE");
  }
  try { return JSON.parse(raw || "{}"); } catch { throw new Error("INVALID_JSON"); }
}
function validBranch(value) {
  return typeof value === "string" && value.length <= 100 &&
    /^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/.test(value) &&
    !value.includes("..") && !value.includes("//") && !value.endsWith("/") && !value.endsWith(".lock");
}
function validRepository(value) {
  return typeof value === "string" && value.length <= 500 &&
    /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\.git)?$/.test(value);
}
function errorResponse(res, error) {
  const status = Number.isInteger(error.statusCode) && error.statusCode >= 400 && error.statusCode <= 599 ? error.statusCode : 502;
  return send(res, status, { error: error.message || "Worker request failed." });
}

async function handleProjects(req, res, url) {
  const user = verifySession(req);
  if (!user) return send(res, 401, { error: "Sign in required." });
  const parts = url.pathname.split("/").filter(Boolean);

  if (req.method === "GET" && url.pathname === "/api/deployments") {
    return send(res, 200, { deployments: await store.listAllDeployments() });
  }
  if (req.method === "GET" && url.pathname === "/api/projects") {
    return send(res, 200, { projects: await store.listProjects() });
  }
  if (req.method === "POST" && parts.length === 3 && parts[0] === "api" && parts[1] === "projects" && parts[2] === "deploy") {
    return send(res, 404, { error: "Project ID is required." });
  }
  if (req.method === "POST" && parts.length === 4 && parts[0] === "api" && parts[1] === "projects" && parts[3] === "deploy") {
    if (!sameOrigin(req) || !csrfValid(req)) return send(res, 403, { error: "Origin or CSRF validation failed." });
    try {
      const deployment = await worker.deploy(parts[2]);
      return send(res, 202, { deployment });
    } catch (error) { return errorResponse(res, error); }
  }
  if (req.method === "GET" && parts.length === 4 && parts[0] === "api" && parts[1] === "projects" && parts[3] === "deployments") {
    return send(res, 200, { deployments: await store.listDeployments(parts[2]) });
  }

  if (req.method === "POST" && parts.length === 4 && parts[0] === "api" && parts[1] === "deployments" && ["restart","stop"].includes(parts[3])) {
    if (!sameOrigin(req) || !csrfValid(req)) return send(res, 403, { error: "Origin or CSRF validation failed." });
    try {
      const deployment = await store.getDeployment(parts[2]);
      if (!deployment) return send(res, 404, { error: "Deployment not found." });
      return send(res, 200, { deployment: await worker.control(deployment, parts[3]) });
    } catch (error) { return errorResponse(res, error); }
  }
  if (req.method === "GET" && parts.length === 4 && parts[0] === "api" && parts[1] === "deployments" && parts[3] === "logs") {
    try {
      const deployment = await store.getDeployment(parts[2]);
      if (!deployment) return send(res, 404, { error: "Deployment not found." });
      return send(res, 200, await worker.logs(deployment));
    } catch (error) { return errorResponse(res, error); }
  }
  if (req.method === "GET" && parts.length === 3 && parts[0] === "api" && parts[1] === "deployments") {
    try {
      const deployment = await store.getDeployment(parts[2]);
      if (!deployment) return send(res, 404, { error: "Deployment not found." });
      return send(res, 200, { deployment: await worker.refresh(deployment) });
    } catch (error) { return errorResponse(res, error); }
  }

  if (req.method === "POST" && parts.length === 2 && parts[0] === "api" && parts[1] === "projects") {
    if (!sameOrigin(req) || !csrfValid(req)) return send(res, 403, { error: "Origin or CSRF validation failed." });
    let body;
    try { body = await readBody(req); } catch (error) {
      return send(res, error.message === "BODY_TOO_LARGE" ? 413 : 400, { error: "Invalid request body." });
    }
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const runtime = body.runtime;
    const repositoryUrl = body.repositoryUrl ? String(body.repositoryUrl).trim() : "";
    const branch = typeof body.branch === "string" ? body.branch.trim() : "main";
    if (name.length < 1 || name.length > 80 || !["python","node"].includes(runtime) ||
        !validBranch(branch) || (repositoryUrl && !validRepository(repositoryUrl))) {
      return send(res, 400, { error: "Enter a project name, Python/Node runtime, valid branch, and optional public GitHub repository URL." });
    }
    const project = await store.createProject({ name, runtime, repositoryUrl, branch });
    return send(res, 201, { project });
  }

  if (!["POST","DELETE"].includes(req.method)) return send(res, 405, { error: "Method not allowed." });
  if (!sameOrigin(req) || !csrfValid(req)) return send(res, 403, { error: "Origin or CSRF validation failed." });

  if (parts.length === 3 && parts[0] === "api" && parts[1] === "projects" && req.method === "DELETE") {
    const deployments = await store.listDeployments(parts[2]);
    if (deployments.length && !worker.isWorkerConfigured()) return send(res, 409, { error: "This project has deployment history. Connect the isolated worker before deleting it so running bots can be stopped safely." });
    if (worker.isWorkerConfigured()) {
      try {
        for (const deployment of deployments) {
          if (!["stopped","deleted"].includes(String(deployment.status).toLowerCase())) await worker.control(deployment, "stop");
        }
      } catch (error) { return errorResponse(res, error); }
    }
    const removed = await store.deleteProject(parts[2]);
    return send(res, removed ? 200 : 404, removed ? { ok: true } : { error: "Project not found." });
  }
  if (parts.length === 4 && parts[0] === "api" && parts[1] === "projects" && parts[3] === "variables" && req.method === "POST") {
    let body;
    try { body = await readBody(req); } catch { return send(res, 400, { error: "Invalid request body." }); }
    const name = typeof body.name === "string" ? body.name.trim().toUpperCase() : "";
    const value = typeof body.value === "string" ? body.value : "";
    if (!/^[A-Z_][A-Z0-9_]{0,63}$/.test(name) || !value || value.length > 4096) {
      return send(res, 400, { error: "Use a valid variable name and a value up to 4096 characters." });
    }
    try {
      const saved = await store.setProjectVariable(parts[2], name, value);
      return send(res, saved ? 200 : 404, saved ? { ok: true, name } : { error: "Project not found." });
    } catch {
      return send(res, 503, { error: "Secret storage is not configured. Set APP_ENCRYPTION_KEY to a 32-byte base64 or 64-character hex key." });
    }
  }
  if (parts.length === 5 && parts[0] === "api" && parts[1] === "projects" && parts[3] === "variables" && req.method === "DELETE") {
    let name;
    try { name = decodeURIComponent(parts[4]).toUpperCase(); } catch { return send(res, 400, { error: "Invalid variable name." }); }
    if (!/^[A-Z_][A-Z0-9_]{0,63}$/.test(name)) return send(res, 400, { error: "Invalid variable name." });
    const removed = await store.deleteProjectVariable(parts[2], name);
    return send(res, removed ? 200 : 404, removed ? { ok: true } : { error: "Project or variable not found." });
  }
  return send(res, 404, { error: "Route not found." });
}
module.exports = { handleProjects };
