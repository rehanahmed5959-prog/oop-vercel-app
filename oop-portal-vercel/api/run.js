// Vercel serverless function: POST /api/run (submit) and GET /api/run?token=... (poll).
// Student code is never executed here; it is forwarded to Judge0, which runs it in an isolated sandbox.
const crypto = require("crypto");
const env = process.env;
const MAX_SRC = 64 * 1024, MAX_IN = 16 * 1024, MAX_OUT = 64 * 1024;
let waitBroken = false;               // set if the provider refuses wait=true
const hits = new Map(), recent = new Map();   // best-effort per-instance state

const b64 = s => Buffer.from(s, "utf8").toString("base64");
const unb64 = s => (s ? Buffer.from(s, "base64").toString("utf8").slice(0, MAX_OUT) : "");
function send(res, code, obj, extra) {
  res.statusCode = code;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  for (const k in extra || {}) res.setHeader(k, extra[k]);
  res.end(JSON.stringify(obj));
}
function limited(key, max, windowMs) {            // returns seconds to wait, or 0
  const now = Date.now(), a = (hits.get(key) || []).filter(t => now - t < windowMs);
  if (a.length >= max) { hits.set(key, a); return Math.ceil((windowMs - (now - a[0])) / 1000); }
  a.push(now); hits.set(key, a); if (hits.size > 5000) hits.clear(); return 0;
}
async function readBody(req) {
  if (req.body !== undefined && req.body !== null) return typeof req.body === "string" ? JSON.parse(req.body) : req.body;
  let size = 0, chunks = [];
  for await (const c of req) { size += c.length; if (size > MAX_SRC + MAX_IN + 4096) throw Object.assign(new Error("too large"), { code: 413 }); chunks.push(c); }
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}
async function judge(path, init) {                 // call Judge0 with a timeout; headers come from an env var
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 8000);
  try {
    const extra = env.JUDGE0_HEADERS ? JSON.parse(env.JUDGE0_HEADERS) : {};
    return await fetch(env.JUDGE0_URL.replace(/\/$/, "") + path, {
      ...init, signal: ctl.signal, headers: { "Content-Type": "application/json", ...extra }
    });
  } finally { clearTimeout(t); }
}
function providerError(res, r) {
  if (r.status === 429) return send(res, 429, { error: "quota", message: "The compiler service says its request limit is used up (free plans have a small daily quota). Try again later." }, { "Retry-After": "30" });
  if (r.status === 503) return send(res, 503, { error: "provider_busy", message: "The compiler service queue is full. Wait a few seconds and run again." }, { "Retry-After": "10" });
  if (r.status === 401 || r.status === 403) return send(res, 502, { error: "provider_auth", message: "The compiler service rejected this site's credentials. The site owner must check JUDGE0_URL and JUDGE0_HEADERS in Vercel." });
  if (r.status === 422) return send(res, 502, { error: "provider_limits", message: "The compiler service rejected the run limits. The site owner should lower CPU_LIMIT, WALL_LIMIT or MEM_LIMIT_KB." });
  return send(res, 502, { error: "provider_error", message: "The compiler service returned an error (" + r.status + "). Try again shortly." });
}
function normalise(j) {
  const s = j.status || {}, id = s.id;
  if (id === undefined || id <= 2) return { state: "pending", status: s.description || "Queued" };
  const kind = id === 3 ? "ok" : id === 6 ? "compile_error" : id === 5 ? "timeout" : id >= 7 && id <= 12 ? "runtime_error" : id === 4 ? "ok" : "internal";
  return { state: "done", kind, statusId: id, status: s.description, stdout: unb64(j.stdout), stderr: unb64(j.stderr),
    compile_output: unb64(j.compile_output), message: unb64(j.message), time: j.time === null ? null : Number(j.time), memory: j.memory, exit_code: j.exit_code };
}
module.exports = async function handler(req, res) {
  try {
    const url = new URL(req.url, "http://localhost");
    const ip = String(req.headers["x-forwarded-for"] || (req.socket && req.socket.remoteAddress) || "?").split(",")[0].trim();
    const origin = req.headers.origin;
    if (origin) { let o; try { o = new URL(origin).host; } catch (e) { o = ""; } if (o !== req.headers.host) return send(res, 403, { error: "forbidden_origin" }); }
    if (req.method === "GET" && url.searchParams.get("health")) return send(res, 200, { configured: !!env.JUDGE0_URL });
    if (!env.JUDGE0_URL) return send(res, 503, { error: "not_configured", message: "The compiler is not configured yet. The site owner must set JUDGE0_URL (and JUDGE0_HEADERS) in Vercel environment variables." });

    if (req.method === "GET") {
      const token = url.searchParams.get("token") || "";
      if (!/^[0-9a-f-]{36}$/i.test(token)) return send(res, 400, { error: "bad_token" });
      const w = limited("p" + ip, Number(env.POLL_RATE || 240), 60000);
      if (w) return send(res, 429, { error: "rate_limited", message: "Too many requests. Wait " + w + " s." }, { "Retry-After": String(w) });
      const r = await judge("/submissions/" + token + "?base64_encoded=true&fields=status,stdout,stderr,compile_output,message,time,memory,exit_code");
      if (!r.ok) return providerError(res, r);
      return send(res, 200, normalise(await r.json()));
    }
    if (req.method !== "POST") return send(res, 405, { error: "method_not_allowed" }, { Allow: "GET, POST" });
    if (!/application\/json/i.test(req.headers["content-type"] || "")) return send(res, 415, { error: "json_required" });
    let body; try { body = await readBody(req); } catch (e) { return send(res, e.code === 413 ? 413 : 400, { error: e.code === 413 ? "too_large" : "bad_json" }); }
    const source = body && body.source, stdin = (body && body.stdin) || "";
    if (typeof source !== "string" || !source.trim()) return send(res, 400, { error: "empty_source", message: "There is no code to run." });
    if (typeof stdin !== "string") return send(res, 400, { error: "bad_stdin" });
    if (Buffer.byteLength(source) > MAX_SRC) return send(res, 413, { error: "source_too_large", message: "Code is larger than 64 KB." });
    if (Buffer.byteLength(stdin) > MAX_IN) return send(res, 413, { error: "stdin_too_large", message: "Input is larger than 16 KB." });
    const key = crypto.createHash("sha256").update(source + "\0" + stdin).digest("hex"), prev = recent.get(key);
    if (prev && Date.now() - prev.t < 20000) return prev.result ? send(res, 200, { ...prev.result, cached: true }) : send(res, 200, { token: prev.token, cached: true });
    const w = limited("s" + ip, Number(env.RUN_RATE || 12), 60000);
    if (w) return send(res, 429, { error: "rate_limited", message: "Too many runs. Wait " + w + " s and try again." }, { "Retry-After": String(w) });
    const payload = JSON.stringify({
      language_id: Number(env.JUDGE0_LANGUAGE_ID || 54), source_code: b64(source), stdin: b64(stdin),
      cpu_time_limit: Number(env.CPU_LIMIT || 3), wall_time_limit: Number(env.WALL_LIMIT || 8), memory_limit: Number(env.MEM_LIMIT_KB || 128000) });
    const F = "token,status,stdout,stderr,compile_output,message,time,memory,exit_code";
    // JUDGE0_WAIT=true: one request per run (saves quota on plans that count every call). Judge0 itself does not recommend wait=true, so it is opt-in.
    let useWait = env.JUDGE0_WAIT === "true" && !waitBroken;
    let r = await judge("/submissions?base64_encoded=true&wait=" + useWait + (useWait ? "&fields=" + F : ""), { method: "POST", body: payload });
    if (useWait && r.status === 400) { waitBroken = true; useWait = false; r = await judge("/submissions?base64_encoded=true&wait=false", { method: "POST", body: payload }); }
    if (!r.ok) return providerError(res, r);
    const j = await r.json();
    if (useWait && j.status) {
      const result = normalise(j);
      if (result.state === "done") { recent.set(key, { result, t: Date.now() }); return send(res, 200, result); }
    }
    if (!j.token) return send(res, 502, { error: "provider_error", message: "The compiler service gave no job id." });
    recent.set(key, { token: j.token, t: Date.now() }); if (recent.size > 500) recent.clear();
    return send(res, 202, { token: j.token });
  } catch (e) {
    if (e && e.name === "AbortError") return send(res, 504, { error: "provider_timeout", message: "The compiler service did not answer in time. Try again." });
    return send(res, 502, { error: "unavailable", message: "The compiler service is unavailable right now. Your code is safe in the editor; try again shortly." });
  }
};
