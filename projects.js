const crypto = require("node:crypto");
const { getPool } = require("./db");

function cookies(header = "") {
  const out = {};
  for (const item of header.split(";")) {
    const i = item.indexOf("=");
    if (i > 0) {
      try { out[item.slice(0,i).trim()] = decodeURIComponent(item.slice(i+1).trim()); } catch {}
    }
  }
  return out;
}
const digest = value => crypto.createHash("sha256").update(value).digest("hex");
function send(res,status,data) {
  res.writeHead(status,{"content-type":"application/json; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff"});
  res.end(JSON.stringify(data));
}
async function authenticate(req,pool) {
  const c=cookies(req.headers.cookie);
  const token=c[process.env.NODE_ENV==="production"?"__Host-botcloud_session":"botcloud_session"];
  if (!token) return null;
  const q=await pool.query("SELECT u.id,u.email,s.csrf_hash FROM auth_sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>now()",[digest(token)]);
  if (!q.rows[0]) return null;
  return {...q.rows[0],csrfCookie:c.botcloud_csrf};
}
function csrfValid(req,user) {
  const header=req.headers["x-csrf-token"];
  return !!(user.csrfCookie && header && header===user.csrfCookie && digest(header)===user.csrf_hash);
}
async function handleProjects(req,res,url) {
  const pool=getPool();
  if (!pool) return send(res,503,{error:"Database is not configured."});
  const user=await authenticate(req,pool);
  if (!user) return send(res,401,{error:"Sign in to manage projects."});
  if (req.method==="GET" && url.pathname==="/api/projects") {
    const q=await pool.query(
      "SELECT p.id,p.name,p.runtime,p.repository_url,p.repository_branch,p.created_at,p.updated_at,(SELECT d.status FROM deployments d WHERE d.project_id=p.id ORDER BY d.created_at DESC LIMIT 1) AS latest_status FROM projects p WHERE p.user_id=$1 ORDER BY p.created_at DESC",
      [user.id]);
    return send(res,200,{projects:q.rows});
  }
  if (req.method==="POST" && url.pathname==="/api/projects") {
    if (!csrfValid(req,user)) return send(res,403,{error:"CSRF validation failed."});
    let raw="";
    for await (const chunk of req) {
      raw+=chunk;
      if (raw.length>8192) return send(res,413,{error:"Request too large."});
    }
    let body;
    try { body=JSON.parse(raw||"{}"); } catch { return send(res,400,{error:"Invalid JSON."}); }
    const name=typeof body.name==="string"?body.name.trim():"";
    const runtime=body.runtime;
    const branch=typeof body.repositoryBranch==="string"?body.repositoryBranch.trim():"main";
    const repository=body.repositoryUrl==null||body.repositoryUrl===""?null:body.repositoryUrl;
    if (name.length<1||name.length>80||!["python","node"].includes(runtime)||!/^[A-Za-z0-9._/-]{1,100}$/.test(branch)) {
      return send(res,400,{error:"Provide a project name, python/node runtime, and valid branch name."});
    }
    if (repository!==null && (typeof repository!=="string"||repository.length>500||!/^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\.git)?$/.test(repository))) {
      return send(res,400,{error:"Repository must be a public GitHub HTTPS repository URL."});
    }
    const q=await pool.query(
      "INSERT INTO projects(user_id,name,runtime,repository_url,repository_branch) VALUES($1,$2,$3,$4,$5) RETURNING id,name,runtime,repository_url,repository_branch,created_at,updated_at",
      [user.id,name,runtime,repository,branch]);
    return send(res,201,{project:q.rows[0]});
  }
  return send(res,405,{error:"Method not allowed."});
}
module.exports={handleProjects};
