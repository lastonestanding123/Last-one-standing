// Last One Standing - live chat connector
// Serves the game at http://localhost:8787 and sends YouTube live chat messages into it.
//
//   node server.js https://www.youtube.com/watch?v=XXXXXXXXXXX   (your live stream link)
//   node server.js @YourChannelHandle                            (finds your channel's current live)
//   node server.js fake                                          (fake chat, for testing without YouTube)

const http = require("http");
const fs = require("fs");
const path = require("path");
const { WebSocketServer } = require("ws");
const { LiveChat } = require("youtube-chat");

const PORT = 8787;
const arg = (process.argv[2] || "").trim();
const GAME = path.join(__dirname, "game.html");

// ---------- web pages + websocket ----------
const os = require("os");
const CONTROL = path.join(__dirname, "control.html");
const SCORES = path.join(__dirname, "scores.json");
const server = http.createServer((req, res) => {
  if (req.url.startsWith("/favicon")) { res.writeHead(204); return res.end(); }
  // Voice clips: put audio files in the "voice" folder next to this file.
  if (req.url.startsWith("/voice")) {
    const VDIR = path.join(__dirname, "voice"), TYPES = { ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".aac": "audio/aac", ".wav": "audio/wav", ".ogg": "audio/ogg", ".webm": "audio/webm", ".mp4": "video/mp4" };
    try { fs.mkdirSync(VDIR, { recursive: true }); } catch (e) {}
    if (req.url.split("?")[0] === "/voice/list") {
      let list = []; try { list = fs.readdirSync(VDIR).filter((f) => TYPES[path.extname(f).toLowerCase()]); } catch (e) {}
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" }); return res.end(JSON.stringify(list));
    }
    const name = path.basename(decodeURIComponent(req.url.split("?")[0].slice(7))), type = TYPES[path.extname(name).toLowerCase()];
    if (!type) { res.writeHead(404); return res.end(); }
    return fs.readFile(path.join(VDIR, name), (err, data) => { if (err) { res.writeHead(404); return res.end(); } res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" }); res.end(data); });
  }
  const file = req.url.startsWith("/control") ? CONTROL : GAME;
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(500); return res.end(path.basename(file) + " is missing"); }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    res.end(data);
  });
});
const wss = new WebSocketServer({ server });
const sendTo = (role, obj) => { const s = JSON.stringify(obj); for (const c of wss.clients) if (c.readyState === 1 && (role === "all" || c.role === role)) c.send(s); };
const send = (obj) => sendTo("game", obj);
let lastStatus = "Starting...";
const loadScores = () => { try { return JSON.parse(fs.readFileSync(SCORES, "utf8")); } catch (e) { return {}; } };
wss.on("connection", (ws) => {
  ws.role = "game";
  ws.on("message", (raw) => {
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    if (m.type === "hello") {
      ws.role = m.role === "control" ? "control" : "game";
      if (ws.role === "game") { ws.send(JSON.stringify({ type: "status", text: lastStatus })); ws.send(JSON.stringify({ type: "restore", data: loadScores() })); }
      else if (![...wss.clients].some((c) => c.role === "game")) ws.send(JSON.stringify({ type: "nogame" }));
    } else if (m.type === "cmd" && ws.role === "control") { console.log("[host] " + m.cmd + (m.name ? " " + m.name : "")); sendTo("game", m); }
    else if (m.type === "state" && ws.role === "game") sendTo("control", m);
    else if (m.type === "save" && ws.role === "game") { fs.writeFile(SCORES, JSON.stringify(m.data), () => {}); }
  });
});
const status = (text) => { lastStatus = text; console.log("[status] " + text); send({ type: "status", text }); };
const lanIPs = () => Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === "IPv4" && !i.internal).map((i) => i.address);

// ---------- auto-update: grab the newest game from GitHub at startup ----------
const UPDATE_BASE = "https://raw.githubusercontent.com/lastonestanding123/Last-one-standing/main/";
const { execFileSync } = require("child_process");
async function download(url) {
  let why = "";
  if (typeof fetch === "function") {
    try { const r = await fetch(url, { cache: "no-store" }); if (r.ok) return await r.text(); why = "HTTP " + r.status; }
    catch (e) { why = (e.cause && (e.cause.code || e.cause.message)) || e.message; }
  }
  // Fallback: Windows' built-in curl uses the system certificates, which works when antivirus scans secure connections.
  for (const bin of ["curl.exe", "curl"]) {
    try { return execFileSync(bin, ["-fsSL", url], { encoding: "utf8", maxBuffer: 20e6, windowsHide: true, timeout: 20000 }); } catch (e) {}
  }
  throw new Error(why || "no connection");
}
async function downloadBin(url) {
  if (typeof fetch === "function") {
    try { const r = await fetch(url, { cache: "no-store" }); if (r.ok) return Buffer.from(await r.arrayBuffer()); } catch (e) {}
  }
  for (const bin of ["curl.exe", "curl"]) {
    try { return execFileSync(bin, ["-fsSL", url], { maxBuffer: 50e6, windowsHide: true, timeout: 30000 }); } catch (e) {}
  }
  throw new Error("no connection");
}
// Voice clips: keeps the "voice" folder matching the list on GitHub (voice/list.txt).
async function syncVoice() {
  const dir = path.join(__dirname, "voice"), seen = path.join(dir, ".synced");
  try {
    fs.mkdirSync(dir, { recursive: true });
    const list = (await download(UPDATE_BASE + "voice/list.txt?t=" + Date.now())).split(/\r?\n/).map((l) => l.trim().split(/\s+/)).filter((x) => x[0] && /^[\w.-]+\.(mp3|m4a|wav|ogg|aac|mp4)$/i.test(x[0]));
    let got = 0;
    for (const [name, size] of list) {
      const f = path.join(dir, name);
      let have = -1; try { have = fs.statSync(f).size; } catch (e) {}
      if (have === +size) continue;
      fs.writeFileSync(f, await downloadBin(UPDATE_BASE + "voice/" + encodeURIComponent(name) + "?t=" + Date.now())); got++;
    }
    let old = []; try { old = fs.readFileSync(seen, "utf8").split("\n").filter(Boolean); } catch (e) {}
    const now = list.map((x) => x[0]);
    for (const n of old) if (!now.includes(n)) { try { fs.unlinkSync(path.join(dir, path.basename(n))); } catch (e) {} }
    fs.writeFileSync(seen, now.join("\n"));
    console.log("[update] voice clips are up to date (" + now.length + " clips" + (got ? ", " + got + " new" : "") + ")");
  } catch (e) { console.log("[update] Couldn't check voice clips (" + e.message + "). Using the ones on this laptop."); }
}
async function autoUpdate() {
  await syncVoice();
  for (const f of ["game.html", "control.html"]) {
    try {
      const txt = await download(UPDATE_BASE + f + "?t=" + Date.now());
      if (txt.length < 500 || !txt.includes("<html")) throw new Error("file looks wrong");
      fs.writeFileSync(path.join(__dirname, f), txt);
      console.log("[update] " + f + " is up to date");
    } catch (e) { console.log("[update] Couldn't get the newest " + f + " (" + e.message + "). Using the copy on this laptop."); }
  }
}

autoUpdate().then(() => server.listen(PORT, () => {
  console.log("");
  console.log("  OBS Browser source URL:  http://localhost:" + PORT + "/?stream=1");
  console.log("  Test page on this laptop: http://localhost:" + PORT);
  for (const ip of lanIPs()) console.log("  HOST CONTROLS on your phone (same Wi-Fi):  http://" + ip + ":" + PORT + "/control");
  console.log("");
  start();
}));

// ---------- which chat to read ----------
function parseId(a) {
  if (!a) return null;
  if (a.startsWith("@")) return { handle: a };
  const m = a.match(/(?:v=|youtu\.be\/|\/live\/|\/shorts\/)([A-Za-z0-9_-]{11})/);
  if (m) return { liveId: m[1] };
  if (/^UC[A-Za-z0-9_-]{22}$/.test(a)) return { channelId: a };
  if (/^[A-Za-z0-9_-]{11}$/.test(a)) return { liveId: a };
  return null;
}

function start() {
  if (arg.toLowerCase() === "fake") return fakeChat();
  const id = parseId(arg);
  if (!id) {
    console.log("  Paste your live stream link after the command, for example:");
    console.log("  node server.js https://www.youtube.com/watch?v=XXXXXXXXXXX");
    console.log("  Or run:  node server.js fake   to test without YouTube.");
    status("No YouTube link given. Restart the connector with your live link.");
    return;
  }
  connectYouTube(id);
}

// ---------- YouTube live chat ----------
let seen = 0;
function connectYouTube(id) {
  const chat = new LiveChat(id, 1000);
  chat.on("start", (liveId) => status("Connected to YouTube chat for video " + liveId + ". Type in chat to join!"));
  chat.on("chat", (item) => {
    const name = (item.author && item.author.name ? item.author.name : "viewer").replace(/^@/, "");
    const text = (item.message || []).map((m) => m.text || m.emojiText || "").join("").trim() || "hi";
    seen++;
    console.log(`[chat #${seen}] ${name}: ${text}`);
    send({ type: "chat", name, text, superchat: item.superchat ? item.superchat.amount : null, member: !!item.isMembership });
  });
  chat.on("error", (err) => console.log("[error] " + (err && err.message ? err.message : err)));
  chat.on("end", (reason) => {
    status("YouTube chat ended" + (reason ? " (" + reason + ")" : "") + ". Retrying in 10 seconds...");
    setTimeout(() => connectYouTube(id), 10000);
  });
  chat.start().then((ok) => {
    if (!ok) {
      status("Could not find a live chat yet. Is the stream live and set to Public or Unlisted? Retrying in 10 seconds...");
      setTimeout(() => connectYouTube(id), 10000);
    }
  });
}

// ---------- fake chat for testing ----------
// 6 pretend viewers join one by one, then each "types again" now and then
// so they keep playing every round, like real regulars would.
function fakeChat() {
  status("FAKE CHAT MODE: 6 pretend viewers will join and keep playing.");
  const names = ["mr_pickle", "just_mia", "real_jax", "lil_nugget", "big_panda", "its_sushi"];
  let joined = 0;
  const tick = () => {
    const name = joined < names.length ? names[joined++] : names[Math.random() * names.length | 0];
    console.log("[fake chat] " + name + ": hi");
    send({ type: "chat", name, text: "hi" });
    setTimeout(tick, joined < names.length ? 3000 + Math.random() * 2000 : 8000 + Math.random() * 6000);
  };
  setTimeout(tick, 2000);
}
