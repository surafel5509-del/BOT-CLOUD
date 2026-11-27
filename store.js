"use strict";
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");

const dataDir = process.env.BOT_CLOUD_DATA_DIR || path.join(__dirname, "data");
const dataFile = path.join(dataDir, "state.json");
let writeQueue = Promise.resolve();

async function readState() {
  await fs.mkdir(dataDir, { recursive: true, mode: 0o700 });
  try {
    const raw = await fs.readFile(dataFile, "utf8");
    const state = JSON.parse(raw);
    if (!state || !Array.isArray(state.projects)) throw new Error("Invalid state file");
    return state;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return { version: 1, projects: [] };
  }
}

async function writeState(state) {
  const operation = async () => {
    await fs.mkdir(dataDir, { recursive: true, mode: 0o700 });
    const temp = dataFile + "." + crypto.randomUUID() + ".tmp";
    await fs.writeFile(temp, JSON.stringify(state, null, 2), { mode: 0o600 });
    await fs.rename(temp, dataFile);
  };
  writeQueue = writeQueue.then(operation, operation);
  return writeQueue;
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

async function listProjects() {
  const state = await readState();
  return state.projects.map(({ id, name, runtime, repositoryUrl, branch, createdAt, variables }) => ({
    id, name, runtime, repositoryUrl, branch, createdAt,
    variableNames: Object.keys(variables || {}).sort(),
    deploymentStatus: "not_configured"
  }));
}

async function createProject(input) {
  const state = await readState();
  const project = {
    id: crypto.randomUUID(),
    name: input.name,
    runtime: input.runtime,
    repositoryUrl: input.repositoryUrl || null,
    branch: input.branch || "main",
    createdAt: new Date().toISOString(),
    variables: {}
  };
  state.projects.unshift(project);
  await writeState(state);
  return (await listProjects()).find(item => item.id === project.id);
}

async function deleteProject(id) {
  const state = await readState();
  const next = state.projects.filter(project => project.id !== id);
  if (next.length === state.projects.length) return false;
  state.projects = next;
  await writeState(state);
  return true;
}

async function setProjectVariable(projectId, name, value) {
  const state = await readState();
  const project = state.projects.find(item => item.id === projectId);
  if (!project) return false;
  project.variables ||= {};
  project.variables[name] = encryptSecret(value);
  await writeState(state);
  return true;
}

async function deleteProjectVariable(projectId, name) {
  const state = await readState();
  const project = state.projects.find(item => item.id === projectId);
  if (!project || !project.variables || !Object.hasOwn(project.variables, name)) return false;
  delete project.variables[name];
  await writeState(state);
  return true;
}

module.exports = { listProjects, createProject, deleteProject, setProjectVariable, deleteProjectVariable };
