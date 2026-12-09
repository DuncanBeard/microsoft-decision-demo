import http from "node:http";
import fs from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const TOKEN_FILE = process.env.TOKEN_FILE ?? path.join(
  process.env.XDG_CONFIG_HOME || path.join(process.env.HOME || homedir(), ".config"),
  "microsoft-decision-demo",
  "github-token",
);
const PORT = Number(process.env.PORT ?? 8787);
const HOST = process.env.HOST ?? "127.0.0.1";
const COPILOT_CLIENT_ID = "Iv1.b507a08c87ecfe98";
const HEADERS = {
  "User-Agent": "GitHubCopilotChat/0.35.0",
  "Editor-Version": "vscode/1.107.0",
  "Editor-Plugin-Version": "copilot-chat/0.35.0",
  "Copilot-Integration-Id": "vscode-chat",
};
const GITHUB_DEADLINE_MS = 10_000;
const DEVICE_LOGIN_RETRY_MS = 30_000;
const MAX_POLL_MS = 60_000;
const SLOW_DOWN_MS = 5_000;
const MODEL_DEADLINE_MS = 30_000;

const savedToken = process.env.COPILOT_GITHUB_TOKEN ?? (await fs.readFile(TOKEN_FILE, "utf8").catch(() => "")).trim();
const auth = {
  signIn: savedToken ? { token: savedToken } : null,
  copilot: null,
  exchange: null,
  deviceLogin: null,
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (status, code, message) => Object.assign(new Error(message), { status, errorCode: code });
const signedOut = (message) => fail(401, "signed_out", message);
const parseJson = (text) => { try { return JSON.parse(text); } catch { return null; } };
const nonEmptyString = (v) => typeof v === "string" && v !== "";
const secondsOr = (value, fallback) => (Number.isFinite(value) && value >= 1 ? value : fallback);

async function callGitHub(url, init = {}, deadlineMs = GITHUB_DEADLINE_MS) {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(deadlineMs) });
  if (res.status === 401) {
    res.body?.cancel().catch(() => {});
    return { status: res.status, ok: false, text: "" };
  }
  return { status: res.status, ok: res.ok, text: await res.text() };
}

const postToGitHub = (url, body, deadlineMs) => callGitHub(url, {
  method: "POST",
  headers: { Accept: "application/json", "Content-Type": "application/json", ...HEADERS },
  body: JSON.stringify(body),
}, deadlineMs);

async function requestDeviceCode() {
  let res;
  try {
    res = await postToGitHub("https://github.com/login/device/code", { client_id: COPILOT_CLIENT_ID, scope: "read:user" });
  } catch (err) {
    throw fail(502, "device_login_failed", `GitHub device login failed: ${err.message}`);
  }
  const code = res.ok ? parseJson(res.text) : null;
  if (!nonEmptyString(code?.device_code) || !nonEmptyString(code.user_code) || !nonEmptyString(code.verification_uri)) {
    throw fail(502, "device_login_failed", `GitHub device login failed: ${res.ok ? "incomplete response" : `HTTP ${res.status}`}`);
  }
  return code;
}

async function adoptSignIn(token) {
  auth.signIn = { token };
  auth.copilot = null;
  await fs.mkdir(path.dirname(TOKEN_FILE), { recursive: true })
    .then(() => fs.writeFile(TOKEN_FILE, token, { mode: 0o600 }))
    .catch((err) => console.error(`Could not save the GitHub token: ${err.message}`));
}

async function pollDeviceLogin(flow, code) {
  const expiresAt = Date.now() + secondsOr(code.expires_in, 900) * 1000;
  let interval = Math.min(secondsOr(code.interval, 5) * 1000, MAX_POLL_MS);
  let wait = interval;
  flow.pending = code;
  for (;;) {
    await sleep(Math.min(wait, expiresAt - Date.now()));
    const remaining = Math.ceil(expiresAt - Date.now());
    if (remaining <= 0) return;
    let res;
    try {
      res = await postToGitHub("https://github.com/login/oauth/access_token", {
        client_id: COPILOT_CLIENT_ID,
        device_code: code.device_code,
        grant_type: "urn:ietf:params:oauth:grant-type:device_code",
      }, Math.min(GITHUB_DEADLINE_MS, remaining));
    } catch {
      if (Date.now() >= expiresAt) return;
      res = null;
    }
    const reply = res?.ok ? parseJson(res.text) : null;
    const approvedToken = reply?.access_token;
    if (!nonEmptyString(approvedToken) && !nonEmptyString(reply?.error)) {
      wait = Math.min(wait * 2, MAX_POLL_MS);
      continue;
    }
    wait = interval;
    if (nonEmptyString(approvedToken)) {
      flow.pending = null;
      await adoptSignIn(approvedToken);
      return;
    }
    if (reply.error === "slow_down") wait = interval = Math.min(interval + SLOW_DOWN_MS, MAX_POLL_MS);
    else if (reply.error !== "authorization_pending") return;
  }
}

function startDeviceLogin() {
  const flow = { pending: null, code: requestDeviceCode() };
  flow.code.then(
    (code) => pollDeviceLogin(flow, code),
    (failure) => { auth.deviceLogin = { failure, retryAt: Date.now() + DEVICE_LOGIN_RETRY_MS }; },
  ).finally(() => { if (auth.deviceLogin === flow) auth.deviceLogin = null; });
  auth.deviceLogin = flow;
  return flow.code;
}

async function deviceLoginCode() {
  const current = auth.deviceLogin;
  if (!current) return startDeviceLogin();
  if (current.failure) {
    if (Date.now() < current.retryAt) throw current.failure;
    return startDeviceLogin();
  }
  return current.code;
}

async function exchangeToken(signIn) {
  let res;
  try {
    res = await callGitHub("https://api.github.com/copilot_internal/v2/token", {
      headers: { Accept: "application/json", Authorization: `Bearer ${signIn.token}`, ...HEADERS },
    });
  } catch (err) {
    throw fail(502, "token_exchange_failed", `Copilot token exchange failed: ${err.message}`);
  }
  if (res.status === 401) {
    if (auth.signIn === signIn) {
      auth.signIn = null;
      auth.copilot = null;
    }
    throw signedOut("GitHub rejected the saved sign-in. Sign in again.");
  }
  if (!res.ok) throw fail(res.status, "token_exchange_failed", `Copilot token exchange failed: ${res.status} ${res.text}`);
  const body = parseJson(res.text);
  if (!nonEmptyString(body?.token)) throw fail(502, "token_exchange_failed", "Copilot token exchange failed: incomplete response");
  const proxyEp = /proxy-ep=([^;]+)/.exec(body.token)?.[1];
  const baseUrl = body.endpoints?.api ?? (proxyEp ? `https://${proxyEp.replace(/^proxy\./, "api.")}` : "https://api.individual.githubcopilot.com");
  const copilot = { token: body.token, expiresAt: body.expires_at * 1000, baseUrl };
  if (auth.signIn === signIn) auth.copilot = copilot;
  return copilot;
}

function sharedExchange(signIn) {
  if (auth.exchange?.signIn !== signIn) {
    const flight = { signIn };
    flight.promise = exchangeToken(signIn).finally(() => { if (auth.exchange === flight) auth.exchange = null; });
    auth.exchange = flight;
  }
  return auth.exchange.promise;
}

async function getCopilotToken() {
  for (;;) {
    const signIn = auth.signIn;
    if (!signIn) throw signedOut("Not signed in.");
    if (auth.copilot && auth.copilot.expiresAt - 60_000 > Date.now()) return auth.copilot;
    let copilot, error;
    try { copilot = await sharedExchange(signIn); } catch (err) { error = err; }
    if (auth.signIn !== signIn) {
      if (auth.signIn) continue;
      throw error?.errorCode === "signed_out" ? error : signedOut("Not signed in.");
    }
    if (error) throw error;
    return copilot;
  }
}

async function classify(payload) {
  for (let attempt = 0; ; attempt++) {
    const copilot = await getCopilotToken();
    const deadline = AbortSignal.timeout(MODEL_DEADLINE_MS);
    try {
      const res = await fetch(`${copilot.baseUrl.replace(/\/+$/, "")}/v1/systemone`, {
        method: "POST",
        headers: { Authorization: `Bearer ${copilot.token}`, "Content-Type": "application/json", ...HEADERS },
        body: JSON.stringify({ model: "microsoft-decision-1", ...payload }),
        signal: deadline,
      });
      if (res.status === 401 && attempt === 0) {
        if (auth.copilot === copilot) auth.copilot = null;
        continue;
      }
      return { status: res.status, body: await res.text() };
    } catch (err) {
      if (deadline.aborted) throw fail(504, "model_timeout", `The model did not answer within ${MODEL_DEADLINE_MS / 1000} s.`);
      throw err;
    }
  }
}

const readBody = async (req) => { let s = ""; for await (const c of req) s += c; return s; };
const json = (res, status, obj) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(obj)); };

// As PID 1, Node needs an explicit signal handler for Docker to stop it.
process.once("SIGTERM", () => process.exit(0));
process.once("SIGINT", () => process.exit(0));

http.createServer(async (req, res) => {
  try {
    if (req.method === "GET" && (req.url === "/" || req.url === "/index.html")) {
      res.writeHead(200, { "Content-Type": "text/html" });
      return res.end(await fs.readFile(path.join(DIR, "index.html")));
    }
    if (req.url === "/api/status") return json(res, 200, { loggedIn: !!auth.signIn, pending: auth.deviceLogin?.pending ? { user_code: auth.deviceLogin.pending.user_code, verification_uri: auth.deviceLogin.pending.verification_uri } : null });
    if (req.url === "/api/login" && req.method === "POST") {
      const code = await deviceLoginCode();
      return json(res, 200, { user_code: code.user_code, verification_uri: code.verification_uri });
    }
    if (req.url === "/api/classify" && req.method === "POST") {
      const { status, body } = await classify(JSON.parse(await readBody(req)));
      res.writeHead(status, { "Content-Type": "application/json" });
      return res.end(body);
    }
    json(res, 404, { error: "Not found" });
  } catch (err) {
    json(res, err.status ?? 500, { error: { message: String(err.message ?? err), code: err.errorCode ?? "server_error" } });
  }
}).listen(PORT, HOST, () => console.log(`Jev demo on http://localhost:${PORT}`));
