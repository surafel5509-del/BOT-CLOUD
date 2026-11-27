"use strict";
const store = require("./store");

function workerConfig() {
  const base = String(process.env.WORKER_API_URL || "").replace(/\/$/, "");
  const token = process.env.WORKER_API_TOKEN || "";
  try {
    const parsed = new URL(base);
    if (parsed.protocol !== "https:" || !token || Buffer.byteLength(token) < 32) return null;
    return { base, token };
  } catch { return null; }
}
function isWorkerConfigured() { return !!workerConfig(); }

async function request(path, options = {}) {
  const config = workerConfig();
  if (!config) {
    const error = new Error("The isolated worker is not configured. Set WORKER_API_URL and WORKER_API_TOKEN.");
    error.statusCode = 503;
    throw error;
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(config.base + path, {
      method: options.method || "GET",
      headers: {
        "authorization": "Bearer " + config.token,
        "content-type": "application/json",
        "accept": "application/json"
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
      redirect: "error"
    });
    const text = await response.text();
    let data = {};
    try { data = text ? JSON.parse(text) : {}; } catch { throw new Error("Worker returned an invalid response."); }
    if (!response.ok) {
      const error = new Error(typeof data.error === "string" ? data.error.slice(0, 300) : "Worker request failed.");
      error.statusCode = response.status >= 500 ? 502 : response.status;
      throw error;
    }
    return data;
  } catch (error) {
    if (error.name === "AbortError") {
      const timeoutError = new Error("Worker request timed out.");
      timeoutError.statusCode = 504;
      throw timeoutError;
    }
    if (!error.statusCode) error.statusCode = 502;
    throw error;
  } finally { clearTimeout(timeout); }
}
async function deploy(projectId) {
  const project = await store.getProjectForWorker(projectId);
  if (!project) { const e = new Error("Project not found."); e.statusCode = 404; throw e; }
  if (!project.repositoryUrl) { const e = new Error("Connect a public GitHub repository before deploying."); e.statusCode = 400; throw e; }
  const result = await request("/v1/deployments", { method:"POST", body: project });
  if (!result || typeof result.deploymentId !== "string" || !result.deploymentId) throw new Error("Worker did not return a deploymentId.");
  const deployment = await store.recordDeployment({
    id: result.deploymentId, workerId: result.deploymentId, projectId,
    status: typeof result.status === "string" ? result.status : "queued",
    url: typeof result.url === "string" ? result.url : null,
    message: "Deployment accepted by isolated worker."
  });
  return deployment;
}
async function control(deployment, action) {
  if (!["restart","stop"].includes(action)) throw new Error("Unsupported worker action.");
  const result = await request("/v1/deployments/" + encodeURIComponent(deployment.workerId || deployment.id) + "/" + action, { method:"POST", body:{} });
  return store.updateDeployment(deployment.id, {
    status: typeof result.status === "string" ? result.status : (action === "stop" ? "stopped" : "restarting"),
    url: typeof result.url === "string" ? result.url : deployment.url,
    message: action === "stop" ? "Stop requested." : "Restart requested."
  });
}
async function refresh(deployment) {
  const result = await request("/v1/deployments/" + encodeURIComponent(deployment.workerId || deployment.id));
  return store.updateDeployment(deployment.id, {
    status: typeof result.status === "string" ? result.status : deployment.status,
    url: typeof result.url === "string" ? result.url : deployment.url,
    message: typeof result.message === "string" ? result.message.slice(0,300) : deployment.message
  });
}
async function logs(deployment) {
  const result = await request("/v1/deployments/" + encodeURIComponent(deployment.workerId || deployment.id) + "/logs");
  const lines = Array.isArray(result.lines) ? result.lines.slice(-500).map(line => ({
    timestamp: typeof line.timestamp === "string" ? line.timestamp : null,
    stream: line.stream === "stderr" ? "stderr" : "stdout",
    message: String(line.message || "").slice(0,2000)
  })) : [];
  return { lines };
}
module.exports = { isWorkerConfigured, deploy, control, refresh, logs };
