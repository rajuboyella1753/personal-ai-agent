// Voice control for registry.js using Chrome's speech recognition.
// Run:  node voice-web.js
// Say "Jarvis" + a command, e.g. "Jarvis open notepad". Ctrl+C to quit.
import { spawn } from "node:child_process";
import path from "node:path";
import http from "node:http";
import { randomUUID } from "node:crypto";
import { commands } from "./registry.js";

// These need a file or folder name, which fixed phrases cannot give
const needsName = ["create folder", "create file", "read file", "show file", "last 20 lines", "get member"];
// Hard to pronounce (each has a spoken alternative)
const unspoken = ["ls", "pwd", "cls", "lhr"];
const aliases = { "health check": "lhr" };
// These ask for "Jarvis confirm" first
const risky = ["shutdown", "restart", "sleep", "hibernate", "empty recycle bin", "kill node",
  "kill chrome", "git add", "git pull", "git push", "set execution policy", "npm install"];
// These open in their own window and stay open
const newWindow = ["npm start", "npm run dev", "open powershell", "open command prompt"];

const ps = (command) => ["powershell.exe", ["-NoProfile", "-Command", command]];
const system = {
  "clear": () => console.clear(),
  "clear screen": () => console.clear(),
  "shutdown": ["shutdown.exe", ["/s", "/t", "30"]],
  "restart": ["shutdown.exe", ["/r", "/t", "30"]],
  "cancel shutdown": ["shutdown.exe", ["/a"]],
  "hibernate": ["shutdown.exe", ["/h"]],
  "lock": ["rundll32.exe", ["user32.dll,LockWorkStation"]],
  "sleep": ps("Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Application]::SetSuspendState('Suspend',$false,$false)"),
};

function start(executable, args, options = {}) {
  const child = spawn(executable, args, { stdio: ["ignore", "inherit", "inherit"], ...options });
  child.on("error", (error) => console.log("Could not run:", error.message));
}

function run(name) {
  const command = commands[name];
  console.log(`\n> ${name} - ${command.description}`);
  if (command.type === "system") {
    const action = system[name];
    if (typeof action === "function") return action();
    return start(...action);
  }
  if (newWindow.includes(name)) {
    const args = command.executable === "powershell.exe" ? ["-NoExit", ...command.args] : command.args;
    return start(command.executable, args, { detached: true, stdio: "ignore" });
  }
  // "cursor" is a .cmd file on Windows, so it has to go through cmd.exe
  if (command.executable === "cursor") return start("cmd.exe", ["/c", "cursor", ...command.args]);
  start(command.executable, command.args);
}

let pending = null;
let pendingAt = 0;

// Returns a message for the page, or null if this was not a command
function handle(heard) {
  const text = heard.toLowerCase().replace(/[.,!?]/g, "").replace(/\s+/g, " ").trim();
  const match = text.match(/^(?:hey )?(?:jarvis|javis|jarvish|service) (.+)$/);
  if (!match) return null;
  const name = aliases[match[1]] ?? match[1];

  if (name === "stop listening") {
    setTimeout(() => process.exit(0), 300);
    return "Stopped.";
  }
  if (name === "confirm" || name === "cancel") {
    const waiting = pending && Date.now() - pendingAt < 20000 ? pending : null;
    pending = null;
    if (!waiting) return "Nothing to confirm.";
    if (name === "cancel") return "Cancelled.";
    run(waiting);
    return `Running: ${waiting}`;
  }
  if (!Object.hasOwn(commands, name) || needsName.includes(name)) return null;
  if (risky.includes(name)) {
    pending = name;
    pendingAt = Date.now();
    return `"${name}": say "Jarvis confirm" or "Jarvis cancel".`;
  }
  pending = null;
  run(name);
  return `Running: ${name}`;
}

const PORT = 4747;
const token = randomUUID(); // stops other websites from sending commands

const page = `<!doctype html><meta charset="utf-8"><title>Jarvis</title>
<body style="font:18px sans-serif;margin:2rem">
<button id="go">Start listening</button>
<pre id="log" style="white-space:pre-wrap"></pre>
<script>
const log = (t) => document.getElementById("log").prepend(t + "\\n");
const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
if (!Speech) log("Open this page in Google Chrome or Edge.");
document.getElementById("go").onclick = () => {
  const rec = new Speech();
  rec.lang = "en-IN";
  rec.continuous = true;
  rec.maxAlternatives = 5;
  let active = true;
  rec.onresult = async (e) => {
    const heard = [...e.results[e.results.length - 1]].map((a) => a.transcript);
    log("Heard: " + heard[0]);
    const res = await fetch("/say", { method: "POST", headers: { "x-token": "${token}" }, body: JSON.stringify(heard) });
    const reply = await res.text();
    if (reply) log(reply);
    if (reply === "Stopped.") { active = false; rec.stop(); }
  };
  rec.onerror = (e) => {
    log("Error: " + e.error);
    if (["not-allowed", "audio-capture", "service-not-allowed"].includes(e.error)) active = false;
  };
  rec.onend = () => { if (active) rec.start(); };
  rec.start();
  log('Listening. Say "Jarvis open notepad".');
  document.getElementById("go").disabled = true;
};
</script>`;

http.createServer((req, res) => {
  if (req.headers.host !== `localhost:${PORT}`) return res.writeHead(403).end();
  if (req.method === "GET" && req.url === "/") {
    return res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page);
  }
  if (req.method !== "POST" || req.url !== "/say" || req.headers["x-token"] !== token) {
    return res.writeHead(403).end();
  }
  let body = "";
  req.on("data", (chunk) => { body += chunk; });
  req.on("end", () => {
    let reply = null;
    try {
      for (const heard of JSON.parse(body)) {
        reply = handle(String(heard));
        if (reply) break;
      }
    } catch (error) {
      console.log("Error:", error.message);
    }
    res.end(reply ?? "");
  });
}).listen(PORT, "127.0.0.1", () => console.log(`Open http://localhost:${PORT} in Chrome and click Start listening.`));
