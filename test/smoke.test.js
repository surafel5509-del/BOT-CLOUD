"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "bot-cloud-test-"));
process.env.BOT_CLOUD_DATA_DIR = tempDir;
process.env.APP_ENCRYPTION_KEY = crypto.randomBytes(32).toString("base64");
process.env.ADMIN_EMAIL = "owner@example.com";
process.env.ADMIN_PASSWORD = "a-strong-test-password-123";
process.env.SESSION_SECRET = crypto.randomBytes(32).toString("base64");

const store = require("../store");
const { handleAuth, configured } = require("../auth");

test("owner login configuration validates required settings", () => {
  assert.equal(configured(), true);
});

test("project records can be created, listed, and deleted", async () => {
  const created = await store.createProject({
    name: "Test bot", runtime: "python",
    repositoryUrl: "https://github.com/example/test-bot", branch: "main"
  });
  assert.equal(created.name, "Test bot");
  assert.equal(created.runtime, "python");
  assert.ok((await store.listProjects()).some(project => project.id === created.id));
  assert.equal(await store.deleteProject(created.id), true);
  assert.equal((await store.listProjects()).some(project => project.id === created.id), false);
});

test("secret variables are encrypted and only their names are exposed", async () => {
  const project = await store.createProject({ name: "Secrets test", runtime: "node", branch: "main" });
  assert.equal(await store.setProjectVariable(project.id, "BOT_TOKEN", "do-not-return-this-value"), true);
  const publicProject = (await store.listProjects()).find(item => item.id === project.id);
  assert.deepEqual(publicProject.variableNames, ["BOT_TOKEN"]);
  assert.equal(JSON.stringify(publicProject).includes("do-not-return-this-value"), false);
  const rawState = fs.readFileSync(path.join(tempDir, "state.json"), "utf8");
  assert.equal(rawState.includes("do-not-return-this-value"), false);
  const workerProject = await store.getProjectForWorker(project.id);
  assert.equal(workerProject.variables.BOT_TOKEN, "do-not-return-this-value");
  const deployment = await store.recordDeployment({ projectId: project.id, status: "queued", message: "test deployment" });
  assert.equal((await store.getDeployment(deployment.id)).projectId, project.id);
  assert.ok((await store.listAllDeployments()).some(item => item.id === deployment.id));
  assert.equal(await store.deleteProjectVariable(project.id, "BOT_TOKEN"), true);
  await store.deleteProject(project.id);
  assert.equal(await store.getDeployment(deployment.id), null);
});

test("public signup endpoint is disabled", async () => {
  const res = {
    statusCode: 0, headers: {}, body: "",
    writeHead(status, headers) { this.statusCode = status; this.headers = headers; },
    end(body) { this.body = body || ""; }
  };
  await handleAuth({ method: "POST", headers: {} }, res, new URL("http://localhost/api/auth/signup"));
  assert.equal(res.statusCode, 404);
  assert.match(res.body, /disabled/i);
});
