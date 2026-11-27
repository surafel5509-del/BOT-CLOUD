"use strict";
const crypto = require("node:crypto");

const SESSION_COOKIE = process.env.NODE_ENV === "production" ? "__Host-botcloud_session" : "botcloud_session";
const CSRF_COOKIE = "botcloud_csrf";
const attempts = new Map();

function json(res, status, body) {
  res.writeHead(status, { "content-type":"application/json; charset=utf-8", "cache-control":"no-store", "x-content-type-options":"nosniff" });
  res.end(JSON.stringify(body));
}
function parseCookies(header = "") {
  const result = {};
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index <= 0) continue;
    try { result[part.slice(0,index).trim()] = decodeURIComponent(part.slice(index+1).trim()); } catch {}
  }
  return result;
}
function setCookies(res, values) {
  const previous = res.getHeader("Set-Cookie");
  res.setHeader("Set-Cookie", [...(previous ? (Array.isArray(previous) ? previous : [previous]) : []), ...values]);
}
function cookie(name, value, maxAge, httpOnly = false) {
  const parts = [name + "=" + encodeURIComponent(value), "Path=/", "SameSite=Strict", "Max-Age=" + maxAge];
  if (httpOnly) parts.push("HttpOnly");
  if (process.env.NODE_ENV === "production") parts.push("Secure");
  return parts.join("; ");
}
function configured() {
  return typeof process.env.ADMIN_EMAIL === "string" &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(process.env.ADMIN_EMAIL) &&
    typeof process.env.ADMIN_PASSWORD === "string" &&
    process.env.ADMIN_PASSWORD.length >= 14 &&
    typeof process.env.SESSION_SECRET === "string" &&
    Buffer.byteLength(process.env.SESSION_SECRET) >= 32;
}
function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return false;
  try {
    const parsed = new URL(origin);
    return parsed.host === req.headers.host && (process.env.NODE_ENV !== "production" || parsed.protocol === "https:");
  } catch { return false; }
}
function sign(value) {
  return crypto.createHmac("sha256", process.env.SESSION_SECRET).update(value).digest("base64url");
}
function issueSession(res) {
  const payload = Buffer.from(JSON.stringify({ email: process.env.ADMIN_EMAIL.trim().toLowerCase(), exp: Date.now() + 8 * 60 * 60 * 1000 })).toString("base64url");
  const token = payload + "." + sign(payload);
  const csrf = crypto.randomBytes(24).toString("base64url");
  setCookies(res, [
    cookie(SESSION_COOKIE, token, 8 * 60 * 60, true),
    cookie(CSRF_COOKIE, csrf, 8 * 60 * 60, false)
  ]);
}
function clearSession(res) {
  setCookies(res, [cookie(SESSION_COOKIE, "", 0, true), cookie(CSRF_COOKIE, "", 0, false)]);
}
function verifySession(req) {
  if (!configured()) return null;
  const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
  if (!token || token.length > 2048) return null;
  const [payload, signature, extra] = token.split(".");
  if (!payload || !signature || extra) return null;
  const expected = Buffer.from(sign(payload));
  const supplied = Buffer.from(signature);
  if (expected.length !== supplied.length || !crypto.timingSafeEqual(expected, supplied)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (data.email !== process.env.ADMIN_EMAIL.trim().toLowerCase() || !Number.isFinite(data.exp) || data.exp <= Date.now()) return null;
    return { email: data.email };
  } catch { return null; }
}
function csrfValid(req) {
  const cookies = parseCookies(req.headers.cookie);
  const header = req.headers["x-csrf-token"];
  return !!(cookies[CSRF_COOKIE] && header && cookies[CSRF_COOKIE] === header);
}
function limited(key) {
  const now = Date.now();
  let item = attempts.get(key);
  if (!item || now - item.start > 10 * 60 * 1000) item = { start: now, count: 0 };
  item.count++;
  attempts.set(key, item);
  if (attempts.size > 3000) attempts.clear();
  return item.count > 8;
}
function safeEqual(a, b) {
  const left = crypto.createHash("sha256").update(String(a)).digest();
  const right = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(left, right);
}
async function readBody(req) {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 8192) throw new Error("BODY_TOO_LARGE");
  }
  try { return JSON.parse(raw || "{}"); } catch { throw new Error("INVALID_JSON"); }
}

async function handleAuth(req, res, url) {
  if (url.pathname === "/api/auth/signup") return json(res, 404, { error: "Public registration is disabled." });
  if (req.method === "GET" && url.pathname === "/api/auth/me") {
    const user = verifySession(req);
    return user ? json(res, 200, { user }) : json(res, 401, { error: "Sign in required." });
  }
  if (req.method === "POST" && url.pathname === "/api/auth/login") {
    if (!sameOrigin(req)) return json(res, 403, { error: "Origin validation failed." });
    if (!configured()) return json(res, 503, { error: "Owner login is not configured. Set ADMIN_EMAIL, ADMIN_PASSWORD and SESSION_SECRET in Railway variables." });
    const ip = String(req.socket.remoteAddress || "unknown");
    if (limited(ip)) return json(res, 429, { error: "Too many login attempts. Wait 10 minutes." });
    let body;
    try { body = await readBody(req); } catch (error) {
      return json(res, error.message === "BODY_TOO_LARGE" ? 413 : 400, { error: "Invalid request body." });
    }
    const email = String(body.email || "").trim().toLowerCase();
    const password = typeof body.password === "string" ? body.password : "";
    if (!safeEqual(email, process.env.ADMIN_EMAIL.trim().toLowerCase()) ||
        !safeEqual(password, process.env.ADMIN_PASSWORD)) {
      return json(res, 401, { error: "Email or password is incorrect." });
    }
    attempts.delete(ip);
    issueSession(res);
    return json(res, 200, { user: { email: process.env.ADMIN_EMAIL.trim().toLowerCase() } });
  }
  if (req.method === "POST" && url.pathname === "/api/auth/logout") {
    if (!sameOrigin(req)) return json(res, 403, { error: "Origin validation failed." });
    if (!verifySession(req)) { clearSession(res); return json(res, 200, { ok: true }); }
    if (!csrfValid(req)) return json(res, 403, { error: "CSRF validation failed." });
    clearSession(res);
    return json(res, 200, { ok: true });
  }
  return json(res, 404, { error: "Not found." });
}

module.exports = { handleAuth, verifySession, csrfValid, configured };
