// Manoj: voice control.  Needs listen.py, avatar.py and windows.ps1 beside it.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { pathToFileURL } from "node:url";
import { commands } from "./registry.js";

const here = import.meta.dirname;

// These need a file or folder name, which fixed phrases cannot give
const needsName = ["create folder", "create file", "read file", "show file", "last 20 lines", "get member"];
// Hard to pronounce (each has a spoken alternative)
const unspoken = ["ls", "dir", "pwd", "cls", "lhr", "search todo"]; // "find todo" does the same
const aliases = { "health check": "lhr" };
// These ask for "Manoj confirm" first
const risky = ["shutdown", "restart", "sleep", "hibernate", "empty recycle bin", "kill node",
  "kill chrome", "git add", "git pull", "git push", "set execution policy", "npm install", "close all"];
// These open in their own window and stay open
const newWindow = ["npm start", "npm run dev", "open powershell", "open command prompt"];
// Handled by Ruth (execute.js)
const ruthCommands = ["start frontend", "start backend", "start both", "stop frontend",
  "stop backend", "stop both", "server status", "show tasks", "due tasks"];

// Manoj stays silent; messages appear in his window
const show = (text) => listener.stdin.write(text + "\n");

// ---------- Windows: app windows and keys ----------
const script = (...args) => ["powershell.exe",
  ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(here, "windows.ps1"), ...args]];
const keys = (combo) => script("-Action", "keys", "-Keys", combo);
// Brings the YouTube window to the front, then presses the keys
const youtube = (combo) => script("-Action", "keys", "-Keys", combo, "-Title", "(^| - )YouTube($| - )");

const windowCommands = {
  "close all": script("-Action", "closeall"),
  "minimize": script("-Action", "min"),
  "maximize": script("-Action", "max"),
  "restore window": script("-Action", "restore"),
  "show desktop": keys("win+d"),
  "snap left": keys("win+left"),
  "snap right": keys("win+right"),
  "minimize all": keys("win+d"),
  "increase volume": keys("volumeup*5"),
  "reduce volume": keys("volumedown*5"),
  // YouTube (needs the youtube-ext extension)
  "move left": youtube("alt+shift+left"),
  "move right": youtube("alt+shift+right"),
  "move up": youtube("alt+shift+up"),
  "move down": youtube("alt+shift+down"),
  "move top": youtube("alt+shift+up"),
  "move bottom": youtube("alt+shift+down"),
  "play it": youtube("alt+shift+p"),
  "stop it": youtube("alt+shift+s"),
  "close it": keys("ctrl+w"),
  "new tab": keys("ctrl+t"),
  "close tab": keys("ctrl+w"),
  "next tab": keys("ctrl+tab"),
  "go back": keys("alt+left"),
  "go forward": keys("alt+right"),
  "refresh": keys("f5"),
  "full screen": keys("f11"),
  "scroll down": keys("pagedown"),
  "scroll up": keys("pageup"),
  "go to top": keys("home"),
  "go to bottom": keys("end"),
  "copy": keys("ctrl+c"),
  "paste": keys("ctrl+v"),
  "select all": keys("ctrl+a"),
  "undo": keys("ctrl+z"),
  "save": keys("ctrl+s"),
  "press enter": keys("enter"),
  "press escape": keys("esc"),
  "play": keys("playpause"),
  "pause": keys("playpause"),
  "next song": keys("nexttrack"),
  "previous song": keys("prevtrack"),
  "next video": keys("shift+n"),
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

// Every app in the Start menu
function installedApps() {
  const result = spawnSync("powershell.exe",
    ["-NoProfile", "-Command", "[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-StartApps | ConvertTo-Json -Compress"],
    { encoding: "utf8" });
  try {
    return [JSON.parse(result.stdout)].flat();
  } catch {
    console.log("Could not read the installed apps list.");
    return [];
  }
}

const openApp = {};
const extraPhrases = []; // from the Start menu; silently skipped if not speakable
for (const app of installedApps()) {
  const name = String(app.Name).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  if (!name || name.split(" ").length > 4 || /uninstall|readme|help|documentation/.test(name)) continue;
  if (!commands[`open ${name}`]) {
    openApp[`open ${name}`] = app.AppID;
    extraPhrases.push(`open ${name}`);
  }
  if (!(name in apps)) {
    apps[name] = String(app.Name).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    extraPhrases.push(`switch to ${name}`, `close ${name}`);
  }
}

for (const [app, title] of Object.entries(apps)) {
  let target = ["-Title", title];
  if (app === "file explorer") target = ["-Class", "CabinetWClass"];
  if (app === "powershell") target = ["-Shell"];
  windowCommands[`switch to ${app}`] = script("-Action", "switch", ...target);
  // no "close powershell": Manoj runs inside it
  if (app !== "powershell") windowCommands[`close ${app}`] = script("-Action", "close", ...target);
}

// ---------- Questions Manoj can answer ----------
function sayBattery() {
  const result = spawnSync("powershell.exe",
    ["-NoProfile", "-Command", "(Get-CimInstance Win32_Battery).EstimatedChargeRemaining"],
    { encoding: "utf8" });
  const level = parseInt(result.stdout, 10);
  const text = `Battery: ${level || "unknown"}%`;
  console.log(text);
  show(text);
}
const answers = {
  "what time": () => {
    const text = new Date().toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
    console.log(text);
    show(text);
  },
  "battery": sayBattery,
};

// ---------- Voice search: the next sentence you say is the search text ----------
const searches = {
  "search youtube": "https://www.youtube.com/results?search_query=",
  "youtube search": "https://www.youtube.com/results?search_query=",
  "search google": "https://www.google.com/search?q=",
};

function search(name, words) {
  console.log(`\n> ${name}: ${words}`);
  show(words);
  if (name !== "search google") { // type it into the YouTube app that is already open
    return start(...script("-Action", "keys", "-Keys", "search", "-Title", "(^| - )YouTube($| - )", "-Text", words));
  }
  start("rundll32.exe", ["url.dll,FileProtocolHandler", searches[name] + encodeURIComponent(words)]);
}

// ---------- Running things ----------
const system = {
  "clear": () => console.clear(),
  "clear screen": () => console.clear(),
  "shutdown": ["shutdown.exe", ["/s", "/t", "30"]],
  "restart": ["shutdown.exe", ["/r", "/t", "30"]],
  "cancel shutdown": ["shutdown.exe", ["/a"]],
  "hibernate": ["shutdown.exe", ["/h"]],
  "lock": ["rundll32.exe", ["user32.dll,LockWorkStation"]],
  "sleep": ["powershell.exe", ["-NoProfile", "-Command",
    "Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Application]::SetSuspendState('Suspend',$false,$false)"]],
};

function start(executable, args, options = {}) {
  const child = spawn(executable, args, { stdio: ["ignore", "inherit", "inherit"], ...options });
  child.on("error", (error) => console.log("Could not run:", error.message));
}

let ruthBusy = false;
let ruthAnswer = null; // set while Ruth waits for yes or no
const voiceRl = {
  question: (text) => new Promise((resolve) => {
    console.log(text.replace(/\(yes\/no\): ?/, '(say "Manoj confirm" or "Manoj cancel")'));
    show('"Manoj confirm" cheppandi');
    const timer = setTimeout(() => ruthAnswer?.("no"), 20000);
    ruthAnswer = (answer) => {
      clearTimeout(timer);
      ruthAnswer = null;
      resolve(answer);
    };
  }),
};

async function runRuth(name) {
  if (ruthBusy) return console.log("Ruth is still busy.");
  ruthBusy = true;
  try {
    // execute.js sits in one of the folders inside src
    const src = path.join(here, "..");
    const file = fs.readdirSync(src).map((dir) => path.join(src, dir, "execute.js")).find((f) => fs.existsSync(f));
    if (!file) throw new Error("execute.js not found under " + src);
    const { executeCommand } = await import(pathToFileURL(file).href);
    await executeCommand(name, voiceRl);
  } catch (error) {
    console.log("Ruth error:", error.message);
    show("Ruth error");
  } finally {
    ruthBusy = false;
  }
}

function run(name) {
  console.log(`\n> ${name}`);
  if (answers[name]) return answers[name]();
  if (ruthCommands.includes(name)) return runRuth(name);
  if (windowCommands[name]) return start(...windowCommands[name]);
  if (openApp[name]) return start("explorer.exe", [`shell:AppsFolder\\${openApp[name]}`]);
  const command = commands[name];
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

// ---------- Listening ----------
const known = (name) => commands[name] || windowCommands[name] || openApp[name] || answers[name] || ruthCommands.includes(name);

const phrases = [
  ...Object.keys(commands).filter((n) => !needsName.includes(n) && !unspoken.includes(n)),
  ...Object.keys(aliases), ...Object.keys(windowCommands), ...Object.keys(answers), ...ruthCommands,
  "confirm", "cancel", "stop listening", ...Object.keys(searches),
];
const quiet = new Set(extraPhrases);
const phraseFile = path.join(os.tmpdir(), "manoj-phrases.json");
fs.writeFileSync(phraseFile, JSON.stringify({
  phrases: [...new Set(phrases.filter((p) => !quiet.has(p)))],
  extra: [...quiet],
}));

const listener = spawn("python", ["-u", path.join(here, "listen.py")], {
  env: { ...process.env, VOICE_SEARCHES: Object.keys(searches).join("|"), VOICE_PHRASE_FILE: phraseFile, VOICE_RISKY: risky.join("|") },
  stdio: ["pipe", "pipe", "inherit"],
});
listener.stdin.on("error", () => {});

let pending = null;
let pendingAt = 0;

readline.createInterface({ input: listener.stdout }).on("line", (line) => {
  if (line === "READY") {
    return console.log('Listening. Say "Manoj".');
  }
  if (line.startsWith("query:")) {
    const [, command, words] = line.trim().split(":");
    return search(command, words);
  }
  let name = line.trim();
  name = aliases[name] ?? name;

  if (name === "stop listening") return listener.kill();
  if (name === "confirm" || name === "cancel") {
    if (ruthAnswer) return ruthAnswer(name === "confirm" ? "yes" : "no");
    const waiting = pending && Date.now() - pendingAt < 20000 ? pending : null;
    pending = null;
    if (!waiting) return console.log("Nothing to confirm.");
    return name === "confirm" ? run(waiting) : console.log("Cancelled.");
  }
  if (!known(name)) return;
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