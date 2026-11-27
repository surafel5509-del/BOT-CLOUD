const crypto = require("node:crypto");
const { promisify } = require("node:util");
const { getPool } = require("./db");

const scrypt = promisify(crypto.scrypt);
const SESSION_DAYS = 7;
const COOKIE_SECURE = process.env.NODE_ENV === "production";
const COOKIE_NAME = COOKIE_SECURE ? "__Host-botcloud_session" : "botcloud_session";
const CSRF_NAME = "botcloud_csrf";

function parseCookies(header = "") {
  return Object.fromEntries(header.split(";").map(part => {
    const i = part.indexOf("=");
    if (i < 0) return ["", ""];
    try { return [part.slice(0, i).trim(), decodeURIComponent(part.slice(i + 1).trim())]; }
    catch { return ["", ""]; }
  }).filter(([k]) => k));
}
function cookie(name, value, options = {}) {
  const bits = [`${name}=${encodeURIComponent(value)}`, "Path=/", "SameSite=Strict"];
  if (options.httpOnly) bits.push("HttpOnly");
  if (options.maxAge !== undefined) bits.push(`Max-Age=${options.maxAge}`);
  if (COOKIE_SECURE) bits.push("Secure");
  return bits.join("; ");
}
function appendCookies(res, values) {
  const old = res.getHeader("Set-Cookie");
  res.setHeader("Set-Cookie", [...(old ? (Array.isArray(old) ? old : [old]) : []), ...values]);
}
function json(res, status, data) {
  res.writeHead(status, { "content-type":"application/json; charset=utf-8", "cache-control":"no-store", "x-content-type-options":"nosniff" });
  res.end(JSON.stringify(data));
}
function hashToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}
async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const derived = await scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt:${salt.toString("hex")}:${Buffer.from(derived).toString("hex")}`;
}
async function verifyPassword(password, stored) {
  const [scheme, saltHex, hashHex] = String(stored || "").split(":");
  if (scheme !== "scrypt" || !saltHex || !hashHex) return false;
  const actual = Buffer.from(await scrypt(password, Buffer.from(saltHex, "hex"), 64, { N:16384, r:8, p:1 }));
  const expected = Buffer.from(hashHex, "hex");
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}
function issueSession(res, userId) {
  const token = crypto.randomBytes(32).toString("base64url");
  const csrf = crypto.randomBytes(24).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86400000);
  appendCookies(res, [
    cookie(COOKIE_NAME, token, { httpOnly:true, maxAge:SESSION_DAYS*86400 }),
    cookie(CSRF_NAME, csrf, { maxAge:SESSION_DAYS*86400 })
  ]);
  return { tokenHash:hashToken(token), csrfHash:hashToken(csrf), expiresAt };
}
function clearSession(res) {
  appendCookies(res, [
    cookie(COOKIE_NAME, "", { httpOnly:true, maxAge:0 }),
    cookie(CSRF_NAME, "", { maxAge:0 })
  ]);
}
async function readBody(req, limit = 8192) {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > limit) throw new Error("BODY_TOO_LARGE");
  }
  try { return JSON.parse(raw || "{}"); } catch { throw new Error("INVALID_JSON"); }
}
const attempts = new Map();
function rateLimited(key) {
  const now = Date.now();
  const entry = attempts.get(key) || { count:0, start:now };
  if (now - entry.start > 10*60*1000) { entry.count=0; entry.start=now; }
  entry.count++;
  attempts.set(key, entry);
  if (attempts.size > 5000) attempts.clear();
  return entry.count > 10;
}
function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return false;
  try {
    const parsed = new URL(origin);
    return parsed.host === req.headers.host && (process.env.NODE_ENV !== "production" || parsed.protocol === "https:");
  } catch { return false; }
}
function validEmail(email) {
  return typeof email === "string" && email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}
async function currentUser(req) {
  const pool = getPool();
  if (!pool) return null;
  const token = parseCookies(req.headers.cookie)[COOKIE_NAME];
  if (!token) return null;
  const result = await pool.query(
    "SELECT u.id, u.email FROM auth_sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at > now()",
    [hashToken(token)]
  );
  return result.rows[0] || null;
}
async function handleAuth(req, res, url) {
  const pool = getPool();
  if (!pool) return json(res, 503, { error:"Database is not configured. Add DATABASE_URL before using accounts." });

  if (req.method === "POST" && ["/api/auth/signup","/api/auth/login"].includes(url.pathname)) {
    if (!sameOrigin(req)) return json(res,403,{error:"Request origin check failed."});
    const ip = String(req.socket.remoteAddress || "unknown");
    if (rateLimited(ip)) return json(res, 429, { error:"Too many attempts. Try again later." });
    let body;
    try { body = await readBody(req); } catch (e) {
      return json(res, e.message === "BODY_TOO_LARGE" ? 413 : 400, { error:"Invalid request body." });
    }
    const email = String(body.email || "").trim().toLowerCase();
    const password = body.password;
    if (!validEmail(email) || typeof password !== "string" || password.length < 12 || password.length > 128) {
      return json(res, 400, { error:"Enter a valid email and a password between 12 and 128 characters." });
    }
    try {
      let user;
      if (url.pathname.endsWith("signup")) {
        const passwordHash = await hashPassword(password);
        const created = await pool.query(
          "INSERT INTO users(email,password_hash) VALUES($1,$2) ON CONFLICT(email) DO NOTHING RETURNING id,email",
          [email,passwordHash]
        );
        user = created.rows[0];
        if (!user) return json(res, 409, { error:"An account with that email already exists." });
      } else {
        const found = await pool.query("SELECT id,email,password_hash FROM users WHERE email=$1", [email]);
        if (!found.rows[0] || !(await verifyPassword(password, found.rows[0].password_hash))) {
          return json(res, 401, { error:"Email or password is incorrect." });
        }
        user = { id:found.rows[0].id, email:found.rows[0].email };
      }
      const session = issueSession(res, user.id);
      await pool.query("INSERT INTO auth_sessions(user_id,token_hash,csrf_hash,expires_at) VALUES($1,$2,$3,$4)",
        [user.id,session.tokenHash,session.csrfHash,session.expiresAt]);
      return json(res, 200, { user });
    } catch {
      return json(res, 500, { error:"Account request failed. Check database migrations and try again." });
    }
  }

  const user = await currentUser(req);
  if (req.method === "GET" && url.pathname === "/api/auth/me") {
    return user ? json(res,200,{user}) : json(res,401,{error:"Not signed in."});
  }
  if (req.method === "POST" && url.pathname === "/api/auth/logout") {
    if (!sameOrigin(req)) return json(res,403,{error:"Request origin check failed."});
    if (!user) { clearSession(res); return json(res,200,{ok:true}); }
    const cookies = parseCookies(req.headers.cookie);
    const csrf = cookies[CSRF_NAME];
    const header = req.headers["x-csrf-token"];
    if (!csrf || !header || csrf !== header) return json(res,403,{error:"CSRF validation failed."});
    const token = cookies[COOKIE_NAME];
    const sessionCheck = await pool.query("SELECT csrf_hash FROM auth_sessions WHERE token_hash=$1 AND expires_at > now()", [hashToken(token)]);
    if (!sessionCheck.rows[0] || sessionCheck.rows[0].csrf_hash !== hashToken(csrf)) return json(res,403,{error:"CSRF validation failed."});
    await pool.query("DELETE FROM auth_sessions WHERE token_hash=$1", [hashToken(token)]);
    clearSession(res);
    return json(res,200,{ok:true});
  }
  return json(res,404,{error:"Not found."});
}
module.exports = { handleAuth };
