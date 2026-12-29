// Voice control for registry.js.  Run:  node voice.js  (needs listen.py)
// Say "Manoj" + a command, e.g. "Manoj open notepad". Ctrl+C to quit.
import { spawn } from "node:child_process";
import path from "node:path";
import readline from "node:readline";
import { commands } from "./registry.js";

// These need a file or folder name, which fixed phrases cannot give
const needsName = ["create folder", "create file", "read file", "show file", "last 20 lines", "get member"];
// Hard to pronounce (each has a spoken alternative)
const unspoken = ["ls", "dir", "pwd", "cls", "lhr"];
const aliases = { "health check": "lhr" };
// These ask for "Manoj confirm" first
const risky = ["shutdown", "restart", "sleep", "hibernate", "empty recycle bin", "kill node",
  "kill chrome", "git add", "git pull", "git push", "set execution policy", "npm install", "close all"];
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

// App name -> text in its window title
const apps = {
  "youtube": "YouTube", "gemini": "Gemini", "chatgpt": "ChatGPT", "claude": "Claude",
  "notepad": "Notepad$", "calculator": "^Calculator$", "paint": "Paint$", "settings": "^Settings$",
  "chrome": "Google Chrome$", "vs code": "Visual Studio Code", "whatsapp": "WhatsApp",
  "task manager": "^Task Manager$", "file explorer": "", "powershell": "",
  "brave": "Brave$", "edge": "Edge$", "gmail": "Gmail", "github": "GitHub", "facebook": "Facebook",
  "instagram": "Instagram", "linkedin": "LinkedIn", "google maps": "Google Maps",
};
const windowCommands = {
  "close all": ["-Action", "closeall"],
};
for (const [app, title] of Object.entries(apps)) {
  let target = ["-Title", title];
  if (app === "file explorer") target = ["-Class", "CabinetWClass"];
  if (app === "powershell") target = ["-Shell"];
  // no "close powershell": Manoj runs inside it
  if (app !== "powershell") windowCommands[`close ${app}`] = ["-Action", "close", ...target];
  windowCommands[`switch to ${app}`] = ["-Action", "switch", ...target];
}

function start(executable, args, options = {}) {
  const child = spawn(executable, args, { stdio: ["ignore", "inherit", "inherit"], ...options });
  child.on("error", (error) => console.log("Could not run:", error.message));
}

function run(name) {
  if (windowCommands[name]) {
    console.log(`\n> ${name}`);
    const script = path.join(import.meta.dirname, "windows.ps1");
    return start("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, ...windowCommands[name]]);
  }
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

const phrases = [
  ...Object.keys(commands).filter((n) => !needsName.includes(n) && !unspoken.includes(n)),
  ...Object.keys(aliases), ...Object.keys(windowCommands), "confirm", "cancel", "stop listening",
];

const listener = spawn(
  "python",
  ["-u", path.join(import.meta.dirname, "listen.py")],
  { env: { ...process.env, VOICE_PHRASES: phrases.join("|"), VOICE_RISKY: risky.join("|") }, stdio: ["ignore", "pipe", "inherit"] }
);

let pending = null;
let pendingAt = 0;

readline.createInterface({ input: listener.stdout }).on("line", (line) => {
  if (line === "READY") return console.log('Listening. Say "Manoj".');
  let name = line.trim();
  name = aliases[name] ?? name;

  if (name === "stop listening") {
    listener.kill();
    return;
  }
  if (name === "confirm" || name === "cancel") {
    const waiting = pending && Date.now() - pendingAt < 20000 ? pending : null;
    pending = null;
    if (!waiting) return console.log("Nothing to confirm.");
    return name === "confirm" ? run(waiting) : console.log("Cancelled.");
  }
  if (!commands[name] && !windowCommands[name]) return;
  if (risky.includes(name)) {
    pending = name;
    pendingAt = Date.now();
    return console.log(`\n"${name}": say "Manoj confirm" or "Manoj cancel".`);
  }
  pending = null;
  run(name);
});

listener.on("error", (error) => console.log("Could not start the listener:", error.message));
listener.on("exit", () => console.log("Stopped listening."));