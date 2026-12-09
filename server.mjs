// Jev (System One) demo proxy for GitHub Copilot's Microsoft-Decision-1 classifier.
// Usage: node server.mjs  ->  open http://localhost:8787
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
const CLIENT_ID = "Iv1.b507a08c87ecfe98"; // GitHub Copilot editor client ID (same as pi)
const HEADERS = {
  "User-Agent": "GitHubCopilotChat/0.35.0",
  "Editor-Version": "vscode/1.107.0",
  "Editor-Plugin-Version": "copilot-chat/0.35.0",
  "Copilot-Integration-Id": "vscode-chat",
};

let githubToken = process.env.COPILOT_GITHUB_TOKEN ?? (await fs.readFile(TOKEN_FILE, "utf8").catch(() => "")).trim();
let copilot = null; // { token, expiresAt, baseUrl }
let pendingLogin = null; // { device_code, user_code, verification_uri, interval }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function startLogin() {
  const res = await fetch("https://github.com/login/device/code", {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json", ...HEADERS },
    body: JSON.stringify({ client_id: CLIENT_ID, scope: "read:user" }),
  });
  pendingLogin = await res.json();
  pollLogin(pendingLogin);
  return pendingLogin;
}

async function pollLogin(login) {
  let interval = (login.interval ?? 5) * 1000;
  while (pendingLogin === login) {
    await sleep(interval);
    const res = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json", ...HEADERS },
      body: JSON.stringify({ client_id: CLIENT_ID, device_code: login.device_code, grant_type: "urn:ietf:params:oauth:grant-type:device_code" }),
    });
    const body = await res.json();
    if (body.access_token) {
      githubToken = body.access_token;
      await fs.mkdir(path.dirname(TOKEN_FILE), { recursive: true });
      await fs.writeFile(TOKEN_FILE, githubToken, { mode: 0o600 });
      pendingLogin = null;
      return;
    }
    if (body.error === "slow_down") interval += 5000;
    else if (body.error !== "authorization_pending") { pendingLogin = null; return; }
  }
}

async function getCopilotToken() {
  if (copilot && copilot.expiresAt - 60_000 > Date.now()) return copilot;
  if (!githubToken) throw Object.assign(new Error("Not logged in"), { status: 401 });
  const res = await fetch("https://api.github.com/copilot_internal/v2/token", {
    headers: { Accept: "application/json", Authorization: `Bearer ${githubToken}`, ...HEADERS },
  });
  if (!res.ok) throw Object.assign(new Error(`Copilot token exchange failed: ${res.status} ${await res.text()}`), { status: res.status });
  const body = await res.json();
  const proxyEp = /proxy-ep=([^;]+)/.exec(body.token)?.[1];
  const baseUrl = body.endpoints?.api ?? (proxyEp ? `https://${proxyEp.replace(/^proxy\./, "api.")}` : "https://api.individual.githubcopilot.com");
  copilot = { token: body.token, expiresAt: body.expires_at * 1000, baseUrl };
  return copilot;
}

async function classify(payload) {
  const { token, baseUrl } = await getCopilotToken();
  const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/systemone`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...HEADERS },
    body: JSON.stringify({ model: "microsoft-decision-1", ...payload }),
  });
  return { status: res.status, body: await res.text() };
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
    if (req.url === "/api/status") return json(res, 200, { loggedIn: !!githubToken, pending: pendingLogin && { user_code: pendingLogin.user_code, verification_uri: pendingLogin.verification_uri } });
    if (req.url === "/api/login" && req.method === "POST") {
      const l = pendingLogin ?? (await startLogin());
      return json(res, 200, { user_code: l.user_code, verification_uri: l.verification_uri });
    }
    if (req.url === "/api/classify" && req.method === "POST") {
      const { status, body } = await classify(JSON.parse(await readBody(req)));
      res.writeHead(status, { "Content-Type": "application/json" });
      return res.end(body);
    }
    json(res, 404, { error: "Not found" });
  } catch (err) {
    json(res, err.status ?? 500, { error: String(err.message ?? err) });
  }
}).listen(PORT, HOST, () => console.log(`Jev demo on http://localhost:${PORT}`));
