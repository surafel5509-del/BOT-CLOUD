"use strict";
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");

const dataDir = process.env.BOT_CLOUD_DATA_DIR || path.join(__dirname, "data");
const dataFile = path.join(dataDir, "state.json");
let transactionQueue = Promise.resolve();

async function readState() {
  await fs.mkdir(dataDir, { recursive: true, mode: 0o700 });
  try {
    const state = JSON.parse(await fs.readFile(dataFile, "utf8"));
    if (!state || !Array.isArray(state.projects)) throw new Error("Invalid state file");
    state.deployments ||= [];
    return state;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return { version: 2, projects: [], deployments: [] };
  }
}
async function persistState(state) {
  await fs.mkdir(dataDir, { recursive: true, mode: 0o700 });
  const temp = dataFile + "." + crypto.randomUUID() + ".tmp";
  await fs.writeFile(temp, JSON.stringify(state, null, 2), { mode: 0o600 });
  await fs.rename(temp, dataFile);
}
function transaction(mutator) {
  const task = transactionQueue.then(async () => {
    const state = await readState();
    const result = await mutator(state);
    await persistState(state);
    return result;
  });
  transactionQueue = task.catch(() => {});
  return task;
}
async function consistentRead() { await transactionQueue; return readState(); }

function encryptionKey() {
  const raw = process.env.APP_ENCRYPTION_KEY || "";
  let key;
  if (/^[a-f0-9]{64}$/i.test(raw)) key = Buffer.from(raw, "hex");
  else { try { key = Buffer.from(raw, "base64"); } catch { key = Buffer.alloc(0); } }
  if (key.length !== 32) throw new Error("APP_ENCRYPTION_KEY must be a 32-byte base64 or 64-character hex key.");
  return key;
}
function encryptSecret(value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(String(value), "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), encrypted.toString("base64url")].join(":");
}
function decryptSecret(value) {
  const [version, iv, tag, ciphertext] = String(value).split(":");
  if (version !== "v1" || !iv || !tag || ciphertext === undefined) throw new Error("Unknown encrypted secret format");
  const decipher = crypto.createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(ciphertext, "base64url")), decipher.final()]).toString("utf8");
}
function publicProject(project, deployments = []) {
  const latest = deployments.find(d => d.projectId === project.id);
  return {
    id: project.id, name: project.name, runtime: project.runtime,
    repositoryUrl: project.repositoryUrl, branch: project.branch,
    createdAt: project.createdAt, variableNames: Object.keys(project.variables || {}).sort(),
    deploymentStatus: latest?.status || "not_deployed",
    latestDeploymentId: latest?.id || null,
    updatedAt: latest?.updatedAt || project.createdAt
  };
}
async function listProjects() {
  const state = await consistentRead();
  const deployments = state.deployments.sort((a,b) => Date.parse(b.createdAt)-Date.parse(a.createdAt));
  return state.projects.map(p => publicProject(p, deployments));
}
async function createProject(input) {
  return transaction(state => {
    const project = { id: crypto.randomUUID(), name: input.name, runtime: input.runtime,
      repositoryUrl: input.repositoryUrl || null, branch: input.branch || "main",
      createdAt: new Date().toISOString(), variables: {} };
    state.projects.unshift(project);
    return publicProject(project, state.deployments);
  });
}
async function deleteProject(id) {
  return transaction(state => {
    const index = state.projects.findIndex(p => p.id === id);
    if (index < 0) return false;
    state.projects.splice(index, 1);
    state.deployments = state.deployments.filter(d => d.projectId !== id);
    return true;
  });
}
async function setProjectVariable(projectId, name, value) {
  return transaction(state => {
    const project = state.projects.find(p => p.id === projectId);
    if (!project) return false;
    project.variables ||= {};
    project.variables[name] = encryptSecret(value);
    return true;
  });
}
async function deleteProjectVariable(projectId, name) {
  return transaction(state => {
    const project = state.projects.find(p => p.id === projectId);
    if (!project || !project.variables || !Object.hasOwn(project.variables, name)) return false;
    delete project.variables[name];
    return true;
  });
}
async function getProjectForWorker(projectId) {
  const state = await consistentRead();
  const p = state.projects.find(item => item.id === projectId);
  if (!p) return null;
  const variables = {};
  for (const [name, encrypted] of Object.entries(p.variables || {})) variables[name] = decryptSecret(encrypted);
  return { id:p.id, name:p.name, runtime:p.runtime, repositoryUrl:p.repositoryUrl, branch:p.branch, variables };
}
async function recordDeployment(input) {
  return transaction(state => {
    const deployment = { id: input.id || crypto.randomUUID(), projectId: input.projectId,
      workerId: input.workerId || input.id, status: input.status || "queued",
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      url: input.url || null, message: input.message || "Deployment submitted to worker." };
    state.deployments.unshift(deployment);
    return deployment;
  });
}
async function updateDeployment(id, input) {
  return transaction(state => {
    const d = state.deployments.find(item => item.id === id);
    if (!d) return null;
    if (input.status) d.status = input.status;
    if (Object.hasOwn(input, "url")) d.url = input.url;
    if (input.message) d.message = input.message;
    d.updatedAt = new Date().toISOString();
    return d;
  });
}
async function getDeployment(id) {
  const state = await consistentRead();
  return state.deployments.find(d => d.id === id) || null;
}
async function listAllDeployments() {
  const state = await consistentRead();
  const names = new Map(state.projects.map(p => [p.id, p.name]));
  return state.deployments.map(d => ({ ...d, projectName: names.get(d.projectId) || "Deleted project" }))
    .sort((a,b) => Date.parse(b.createdAt)-Date.parse(a.createdAt)).slice(0,200);
}
async function listDeployments(projectId) {
  const state = await consistentRead();
  return state.deployments.filter(d => d.projectId === projectId)
    .sort((a,b) => Date.parse(b.createdAt)-Date.parse(a.createdAt));
}
module.exports = { listProjects, createProject, deleteProject, setProjectVariable,
  deleteProjectVariable, getProjectForWorker, recordDeployment, updateDeployment,
  getDeployment, listDeployments, listAllDeployments };
