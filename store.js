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
    return state;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return { version: 1, projects: [] };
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

async function consistentRead() {
  await transactionQueue;
  return readState();
}

function encryptionKey() {
  const raw = process.env.APP_ENCRYPTION_KEY || "";
  let key;
  if (/^[a-f0-9]{64}$/i.test(raw)) key = Buffer.from(raw, "hex");
  else {
    try { key = Buffer.from(raw, "base64"); } catch { key = Buffer.alloc(0); }
  }
  if (key.length !== 32) throw new Error("APP_ENCRYPTION_KEY must be a 32-byte base64 or 64-character hex key.");
  return key;
}

function encryptSecret(value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(String(value), "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), encrypted.toString("base64url")].join(":");
}

function publicProject(project) {
  return {
    id: project.id, name: project.name, runtime: project.runtime,
    repositoryUrl: project.repositoryUrl, branch: project.branch,
    createdAt: project.createdAt, variableNames: Object.keys(project.variables || {}).sort(),
    deploymentStatus: "not_configured"
  };
}

async function listProjects() {
  const state = await consistentRead();
  return state.projects.map(publicProject);
}

async function createProject(input) {
  return transaction(state => {
    const project = {
      id: crypto.randomUUID(), name: input.name, runtime: input.runtime,
      repositoryUrl: input.repositoryUrl || null, branch: input.branch || "main",
      createdAt: new Date().toISOString(), variables: {}
    };
    state.projects.unshift(project);
    return publicProject(project);
  });
}

async function deleteProject(id) {
  return transaction(state => {
    const index = state.projects.findIndex(project => project.id === id);
    if (index < 0) return false;
    state.projects.splice(index, 1);
    return true;
  });
}

async function setProjectVariable(projectId, name, value) {
  return transaction(state => {
    const project = state.projects.find(item => item.id === projectId);
    if (!project) return false;
    project.variables ||= {};
    project.variables[name] = encryptSecret(value);
    return true;
  });
}

async function deleteProjectVariable(projectId, name) {
  return transaction(state => {
    const project = state.projects.find(item => item.id === projectId);
    if (!project || !project.variables || !Object.hasOwn(project.variables, name)) return false;
    delete project.variables[name];
    return true;
  });
}

module.exports = { listProjects, createProject, deleteProject, setProjectVariable, deleteProjectVariable };
