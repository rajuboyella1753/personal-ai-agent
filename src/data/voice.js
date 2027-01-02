// Manoj: voice control.  Needs listen.py, avatar.py and windows.ps1 beside it.
import { execFile, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createMemory, phrases as memoryPhrases } from "../ai/memory.mjs";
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
// Handled by Ruth (execute.js)
const ruthCommands = ["start frontend", "start backend", "start both", "stop frontend",
  "stop backend", "stop both", "server status", "show tasks", "due tasks"];

// Manoj stays silent; messages appear in his window
// state: "work", "done", "error" or "ask" (sets the colour of the card)
const show = (text, state = "done") => {
  if (state !== "awake") console.log(`   [${state}] ${text}`); // so the log shows what happened
  listener.stdin.write(`${state}|${String(text).replace(/\s+/g, " ")}\n`);
};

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
console.log("1/3 Reading installed apps...");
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
const answers = {
  "what time": () => {
    const text = new Date().toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
    console.log(text);
    show(text);
  },
  "battery": () => brain.batteryReport(),
};

// ---------- Voice search: the next sentence you say is the search text ----------
const voiceSearch = new Map([
  ["search this", "YouTube"], ["search this on youtube", "YouTube"],
  ["google it", "Google"], ["google this", "Google"],
  ["search google", "Google"], ["search youtube", "YouTube"], ["youtube search", "YouTube"]
]);
let queryId = 0, query = null;
function beginQuery(site) {
  const id = ++queryId;
  query = { id, site, deadline: Date.now() + 20000 };
  show("", "awake");
  show(site + ": say your search or cancel", "query" + id);
}
function finishQuery(id, words) {
  if (!query || query.id !== id) return;
  const { site, deadline } = query;
  query = null;
  const text = words.replace(/[\r\n]+/g, " ").trim().replace(/[.?!]+$/, "").trim();
  if (!text || Date.now() > deadline || /^(?:manoj[, ]+)?(?:cancel|stop|never mind|stop listening|rest)$/i.test(text))
    return show("Search cancelled");
  const url = new URL(site === "YouTube" ? "https://www.youtube.com/results" : "https://www.google.com/search");
  url.searchParams.set(site === "YouTube" ? "search_query" : "q", text);
  show("", "awake");
  show(site + ": " + text, "work");
  const child = start("rundll32.exe", ["url.dll,FileProtocolHandler", url.href]);
  child.once("exit", code => show(code === 0 ? site + " search requested: " + text : "Browser launch failed", code === 0 ? "done" : "error"));
}

const searches = {
  "search youtube": "https://www.youtube.com/results?search_query=",
  "youtube search": "https://www.youtube.com/results?search_query=",
  "search google": "https://www.google.com/search?q=",
};

function search(name, words) {
  console.log(`\n> ${name}: ${words}`);
  show(words, "work");
  if (dictation[name]) return dictation[name](words);
  if (name !== "search google") { // type it into the YouTube app that is already open
    return start(...script("-Action", "keys", "-Keys", "search", "-Title", "(^| - )YouTube($| - )", "-Text", words));
  }
  start("rundll32.exe", ["url.dll,FileProtocolHandler", searches[name] + encodeURIComponent(words)]);
}

// ---------- Files ----------
const home = os.homedir();
const fileFolders = ["Desktop", "Documents", "Downloads", "Pictures", "Videos", "Music"]
  .map((name) => path.join(home, name)).concat(process.cwd());
const numbers = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
let found = []; // the list "open one" ... "open nine" refers to

function listFiles(folders) {
  const files = new Map();
  const queue = folders.map((dir) => [dir, 0]);
  while (queue.length && files.size < 20000) {
    const [dir, depth] = queue.shift();
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (entry.name.startsWith(".") || entry.name === "node_modules" || entry.name === "desktop.ini") continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (depth < 4) queue.push([full, depth + 1]);
      } else if (!/\.(tmp|crdownload|part)$/i.test(entry.name)) {
        try { files.set(full, fs.statSync(full).mtimeMs); } catch {}
      }
    }
  }
  return [...files].sort((a, b) => b[1] - a[1]).map(([file]) => file); // newest first
}

function showText(lines) {
  const report = path.join(os.tmpdir(), "manoj-report.txt");
  fs.writeFileSync(report, "\ufeff" + lines.join("\r\n"), "utf8");
  openWindow(`Get-Content -Encoding UTF8 -LiteralPath '${report.replaceAll("'", "''")}'`);
}

function showFiles(files) {
  found = files.slice(0, 9);
  if (!found.length) return show("File dorakaledu");
  showText([...found.map((file, i) => `${i + 1}. ${path.basename(file)}    (${path.dirname(file)})`),
    "", 'Say "Manoj open one" (or two, three ...)']);
}

function openFile(file) {
  if (!file) return show("Mundu file list chudandi");
  console.log("Opening", file);
  // Programs and scripts are only pointed at, never run by voice
  if (/\.(exe|msi|bat|cmd|ps1|vbs|js|jar|scr|com|lnk|reg)$/i.test(file)) {
    return start("explorer.exe", ["/select,", file]);
  }
  start("powershell.exe", ["-NoProfile", "-Command", `Invoke-Item -LiteralPath '${file.replaceAll("'", "''")}'`]);
}

function findFile(words) {
  const wanted = words.toLowerCase().split(" ").filter((w) => !["the", "a", "file"].includes(w));
  const clean = (file) => path.basename(file).toLowerCase().replace(/[^a-z0-9]/g, "");
  const files = listFiles(fileFolders);
  let matches = files.filter((f) => wanted.every((w) => clean(f).includes(w)));
  if (!matches.length) matches = files.filter((f) => wanted.some((w) => w.length > 2 && clean(f).includes(w)));
  showFiles(matches);
}

// ---------- Notes, tasks, reminders, routines ----------
const notesFile = path.join(home, "Documents", "manoj-notes.txt");

function takeNote(words) {
  fs.appendFileSync(notesFile, `${new Date().toLocaleString("en-IN")} - ${words}\r\n`, "utf8");
  show("Note saved");
}

async function addTask(words) {
  await runRuth(`task today: ${words}`);
  show("Task added");
}

function remind(minutes) {
  show(`Reminder set: ${minutes} min`);
  setTimeout(() => start("powershell.exe", ["-NoProfile", "-Command",
    `(New-Object -ComObject WScript.Shell).Popup('${minutes} minutes ayyindi!', 0, 'Manoj', 0x40040)`]), minutes * 60000).unref();
}

// Change this to whatever you want "start work" to do
function startWork() {
  run("open brave");
  if (fs.existsSync(path.join(process.cwd(), "frontend"))) runRuth("start frontend"); // also opens VS Code
  else run("open vscode");
}

const tools = {
  "open latest download": () => openFile(listFiles([path.join(home, "Downloads")])[0]),
  "recent files": () => showFiles(listFiles(fileFolders)),
  "start work": startWork,
  "show notes": () => showText(fs.existsSync(notesFile) ? fs.readFileSync(notesFile, "utf8").split(/\r?\n/) : ["No notes yet."]),
  "remind me five minutes": () => remind(5),
  "remind me ten minutes": () => remind(10),
  "remind me fifteen minutes": () => remind(15),
  "remind me thirty minutes": () => remind(30),
  "remind me one hour": () => remind(60),
};
numbers.forEach((word, i) => { tools[`open ${word}`] = () => openFile(found[i]); });

// ---------- Bluetooth, Wi-Fi, phone, wallpaper, power ----------
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const safely = (job) => () => job().catch((error) => show("Error: " + error.message, "error"));

async function radio(kind, state) {
  const name = kind === "WiFi" ? "Wi-Fi" : kind;
  const result = await sh(...script("-Action", "radio", "-Keys", kind, "-Text", state));
  if (result.out.endsWith("Allowed")) return show(`${name} ${state.toLowerCase()} chesanu`);
  show(`${name} ${state.toLowerCase()} cheyyalekapoyanu`, "error");
  console.log(result.out, result.err);
}

async function connectWifi(wanted = "") {
  await sh(...script("-Action", "radio", "-Keys", "WiFi", "-Text", "On"));
  await pause(2000);
  const saved = (await sh("netsh.exe", ["wlan", "show", "profiles"])).out.split(/\r?\n/)
    .map((line) => line.match(/Profile\s*:\s*(.+)$/)?.[1].trim()).filter(Boolean);
  const squash = (text) => text.toLowerCase().replace(/[^a-z0-9]/g, "");
  const name = wanted ? saved.find((s) => squash(s).includes(squash(wanted))) : saved[0];
  if (!name) return show(wanted ? `"${wanted}" saved Wi-Fi lo ledu` : "Saved Wi-Fi emi ledu", "error");
  const result = await sh("netsh.exe", ["wlan", "connect", `name=${name}`]);
  show(result.ok ? `Wi-Fi connect chesthunnanu: ${name}` : `Wi-Fi connect avvaledu: ${name}`, result.ok ? "done" : "error");
}

async function disconnectWifi() {
  const result = await sh("netsh.exe", ["wlan", "disconnect"]);
  show(result.ok ? "Wi-Fi disconnect chesanu" : "Disconnect avvaledu", result.ok ? "done" : "error");
}

function connectPhone() {
  const app = Object.keys(openApp).find((name) => /^open o ?(plus )?connect/.test(name));
  if (!app) return show("O+ Connect app dorakaledu", "error");
  start("explorer.exe", [`shell:AppsFolder\\${openApp[app]}`]);
  show("O+ Connect open chesanu. Phone lo kuda open cheyyandi");
}

let wallpaperAt = -1;
async function changeWallpaper() {
  const images = (dir, depth = 0) => {
    try {
      return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return depth < 2 && !/screenshot/i.test(entry.name) ? images(full, depth + 1) : [];
        return /\.(jpe?g|png|bmp)$/i.test(entry.name) ? [full] : [];
      });
    } catch {
      return [];
    }
  };
  let list = images(path.join(home, "Pictures"));
  if (list.length < 2) list = list.concat(images(path.join(process.env.WINDIR ?? "C:\\Windows", "Web", "Wallpaper")));
  if (!list.length) return show("Pictures folder lo photos levu", "error");
  wallpaperAt = (wallpaperAt + 1) % list.length;
  const result = await sh(...script("-Action", "wallpaper", "-Text", list[wallpaperAt]));
  show(result.out === "OK" ? `Wallpaper marchanu: ${path.basename(list[wallpaperAt])}` : "Wallpaper maraledu",
    result.out === "OK" ? "done" : "error");
}

// Close the windows first so apps can ask to save, then shut down
async function shutDown() {
  show("Anni close chesi shutdown chesthunnanu", "work");
  await sh(...script("-Action", "closeall"));
  await pause(5000);
  const action = system["shutdown"];
  if (typeof action === "function") return action();
  if (action) return start(...action);
  start("shutdown.exe", ["/s", "/t", "10"]);
}

function startDay() {
  run("open brave");
  run("open vscode");
}

function showCommands() {
  showText([
    "MANOJ COMMANDS",
    "",
    "Apps:      start | open <app> | close <app> | switch to <app> | close all",
    "Window:    maximize | minimize | close this | refresh | scroll up/down",
    "Tabs:      new tab | next tab | close tab | switch to <name> tab",
    "Typing:    type this | send it | copy | paste | select all",
    "Files:     open b drive | find <name> | open it in vs code | open this folder in git bash",
    "Git:       git status | git add | git commit | git push",
    "Network:   turn on/off bluetooth | turn on/off wifi | connect wifi | disconnect wifi",
    "Phone:     connect my phone",
    "Desktop:   change wallpaper",
    "Timer:     set timer for five minutes | stop timer",
    "Tasks:     add task | show tasks | due tasks | take note | show notes",
    "Laptop:    battery | drive space | lock | sleep | restart | shutdown",
    "Manoj:     Manoj | rest | confirm | cancel | stop listening",
  ]);
}

Object.assign(tools, {
  "start": startDay,
  "show commands": showCommands,
  "shutdown": safely(shutDown),
  "change wallpaper": safely(changeWallpaper),
  "connect my phone": connectPhone,
  "connect phone": connectPhone,
  "connect my mobile": connectPhone,
  "connect wifi": safely(() => connectWifi()),
  "connect to wifi": safely(() => connectWifi()),
  "disconnect": safely(disconnectWifi),
  "disconnect wifi": safely(disconnectWifi),
});
for (const [word, kind] of [["bluetooth", "Bluetooth"], ["wifi", "WiFi"]]) {
  for (const state of ["on", "off"]) {
    const job = safely(() => radio(kind, state === "on" ? "On" : "Off"));
    for (const say of [`turn ${state} ${word}`, `turn ${state} the ${word}`, `${word} ${state}`, `turn ${word} ${state}`]) tools[say] = job;
  }
}

// Timers count down on the panel under the icon
const timeWords = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, fifteen: 15, twenty: 20, thirty: 30, "forty five": 45, sixty: 60 };
const timerPhrases = ["stop timer", ...Object.keys(timeWords).flatMap((word) => [
  `set timer for ${word} ${word === "one" ? "minute" : "minutes"}`,
  `set a timer for ${word} ${word === "one" ? "minute" : "minutes"}`]), "set timer for one hour"];

function setTimer(amount, unit) {
  const count = timeWords[amount] ?? Number(amount);
  if (!count) return show("Entha time? \"set timer for five minutes\" ani cheppandi", "error");
  show(String(count * { second: 1, minute: 60, hour: 3600 }[unit]), "timer");
  show(`Timer start: ${count} ${unit}${count > 1 ? "s" : ""}`);
}

// Commands that take the next sentence you say
const dictation = { "find file": findFile, "take note": takeNote, "add task": addTask };
for (const say of ["type", "type this", "type this one", "type it", "type that"]) dictation[say] = typeText;

// Pastes into whatever input box has the cursor
function typeText(words) {
  return start(...script("-Action", "keys", "-Keys", "type", "-Text", words));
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

// Starting PowerShell for every command is slow, so one stays open and runs windows.ps1
const hostCode = `
$ProgressPreference = "SilentlyContinue"
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
while ($null -ne ($line = [Console]::In.ReadLine())) {
  $clock = [Diagnostics.Stopwatch]::StartNew()
  try {
    $job = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($line)) | ConvertFrom-Json
    $named = @{}
    for ($i = 0; $i -lt $job.args.Count; $i++) {
      $key = $job.args[$i].Substring(1)
      if ($key -eq 'Shell') { $named[$key] = $true } else { $i++; $named[$key] = $job.args[$i] }
    }
    $ErrorActionPreference = "Stop"
    $result = & $job.file @named
    $answer = @{ id=$job.id; ok=$true; note=($result -join " ") }
  } catch { $answer = @{ id=$job.id; ok=$false; note=$_.Exception.Message } }
  $answer.ms = $clock.ElapsedMilliseconds
  [Console]::Out.WriteLine(($answer | ConvertTo-Json -Compress))
}`;
let host = null, nextJob = 0;
const jobs = new Map();
function finish(id, ok, note, ms) {
  const job = jobs.get(id);
  if (!job) return;
  jobs.delete(id);
  clearTimeout(job.timer);
  if (job.label !== "warm") {
    if (ms != null) console.log("   Windows: " + ms + " ms");
    show(ok ? (note || job.label) : (note || "Windows action failed"), ok ? "done" : "error");
  } else if (!ok) console.warn("Window warm-up:", note);
  job.resolve(ok);
}
function powershellHost() {
  if (host && host.exitCode === null && !host.killed) return host;
  const proc = host = spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-OutputFormat", "Text", "-EncodedCommand",
    Buffer.from(hostCode, "utf16le").toString("base64")], { stdio: ["pipe", "pipe", "inherit"], windowsHide: true });
  const fail = error => {
    if (host === proc) host = null;
    for (const [id, job] of jobs) if (job.proc === proc) finish(id, false, error?.message || "Window helper stopped");
  };
  proc.on("error", fail);
  proc.on("close", () => fail());
  proc.stdin.on("error", fail);
  readline.createInterface({ input: proc.stdout }).on("line", line => {
    try {
      const r = JSON.parse(line);
      if (jobs.get(r.id)?.proc === proc) finish(r.id, r.ok, r.note, r.ms);
    } catch { console.warn("Window helper:", line); }
  });
  return proc;
}

function windowJob(file, args) {
  const proc = powershellHost(), id = ++nextJob;
  const action = args[1], key = args[args.indexOf("-Keys")+1];
  const label = action === "keys" ? "Keys sent: " + key :
    action === "switch" ? "Window switched" : action === "warm" ? "warm" : "Request sent: " + action;
  return new Promise(resolve => {
    const timer = setTimeout(() => {
      finish(id, false, "No response from Windows. Check the target window.");
      proc.kill();
    }, 20000);
    jobs.set(id, { proc, label, resolve, timer });
    proc.stdin.write(Buffer.from(JSON.stringify({ id, file, args })).toString("base64") + "\n",
      err => { if (err) finish(id, false, err.message); });
  });
}

function start(executable, args, options = {}) {
  const file = args.indexOf("-File");
  if (executable === "powershell.exe" && file >= 0 && args[file + 1].endsWith("windows.ps1")) {
    return windowJob(args[file + 1], args.slice(file + 2));
  }
  const child = spawn(executable, args, { stdio: ["ignore", "inherit", "inherit"], ...options });
  child.on("error", error => show("Could not run: " + error.message, "error"));
  return child;
}

// Manoj's own terminal is hidden, so results need a window of their own
const noOutput = ["mute volume", "volume up", "volume down"];
const showsResult = (command) => command.executable === "powershell.exe" && !command.args.at(-1).includes("Get-StartApps");

function openWindow(code) {
  const encoded = Buffer.from(code, "utf16le").toString("base64");
  start("powershell.exe", ["-NoProfile", "-Command",
    `Start-Process powershell -WindowStyle Normal -ArgumentList '-NoExit','-NoProfile','-EncodedCommand','${encoded}'`]);
}

// Ruth prints these; collect the text and show it in a window
const ruthReports = ["show tasks", "due tasks", "server status"];

let ruthBusy = false;
let ruthAnswer = null; // set while Ruth waits for yes or no
const voiceRl = {
  question: (text) => new Promise((resolve) => {
    console.log(text.replace(/\(yes\/no\): ?/, '(say "Manoj confirm" or "Manoj cancel")'));
    show(`${text.replace(/\(yes\/no\): ?/, "")} | "Manoj confirm" cheppandi`, "ask");
    const timer = setTimeout(() => ruthAnswer?.("no"), 30000);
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
    const lines = [];
    const original = console.log;
    if (ruthReports.includes(name)) console.log = (...parts) => lines.push(parts.join(" "));
    try {
      await executeCommand(name, voiceRl);
    } finally {
      console.log = original;
    }
    if (ruthReports.includes(name)) {
      const report = path.join(os.tmpdir(), "manoj-report.txt");
      fs.writeFileSync(report, lines.join("\r\n"), "utf8");
      openWindow(`Get-Content -Encoding UTF8 -LiteralPath '${report.replaceAll("'", "''")}'`);
    }
  } catch (error) {
    console.log("Ruth error:", error.message);
    show("Ruth error: " + error.message, "error");
  } finally {
    ruthBusy = false;
  }
}

function run(name) {
  console.log(`\n> ${name}`);
  if (tools[name]) return tools[name]();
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
  if (name === "open command prompt") return start("powershell.exe", ["-NoProfile", "-Command", "Start-Process cmd"]);
  if (name === "open powershell") return start("powershell.exe", ["-NoProfile", "-Command", "Start-Process powershell"]);
  if (showsResult(command) && !noOutput.includes(name)) return openWindow(command.args.at(-1));
  // "cursor" is a .cmd file on Windows, so it has to go through cmd.exe
  // VS Code prints its own logs; keep them out of this window
  if (/Code[.]exe$/i.test(command.executable)) {
    return start(command.executable, command.args, { stdio: "ignore" });
  }
  if (command.executable === "code") return start("cmd.exe", ["/c", "code", ...command.args], { stdio: "ignore" });
  if (command.executable === "cursor") return start("cmd.exe", ["/c", "cursor", ...command.args]);
  return start(command.executable, command.args);
}

// ---------- Understanding sentences, laptop reports ----------
const sh = (cmd, args, cwd) => new Promise((resolve) =>
  execFile(cmd, args, { cwd, encoding: "utf8", maxBuffer: 1 << 25, windowsHide: true },
    (error, stdout, stderr) => resolve({ ok: !error, out: (stdout || "").trim(), err: (stderr || error?.message || "").trim() })));
const ps = (code) => sh("powershell.exe", ["-NoProfile", "-Command", "[Console]::OutputEncoding=[Text.Encoding]::UTF8; " + code]);
const quote = (text) => `'${String(text).replaceAll("'", "''")}'`;
const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Spoken names are rarely spelled exactly: ignore case, spaces, "h" and doubled letters
const loose = (text) => String(text).toLowerCase().replace(/[^a-z0-9]/g, "").replace(/h/g, "").replace(/(.)\1+/g, "$1");

function clean(sentence) {
  return sentence.toLowerCase()
    .replace(/[,!?]/g, " ").replace(/\.(\s|$)/g, "$1")
    .replace(/\bv ?s ?code\b/g, "vs code").replace(/\bget ?bash\b|\bgitbash\b/g, "git bash")
    .replace(/\bget (status|add|commit|push|pull|log|diff)\b/g, "git $1")
    .replace(/\bmaximi[sz]e\b|\bmaximi[sx]e?\b|\bmaxinami[sx]e?\b/g, "maximize")
    .replace(/\bminimi[sz]e\b/g, "minimize")
    .replace(/^\s*(please |can you |could you |okay |ok |now |then |i )+/, "")
    .replace(/\s+(please|now)\s*$/, "")
    .replace(/\s+/g, " ").trim();
}

const numberWords = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
const toNumber = (word) => numberWords.indexOf(word) + 1 || Number(word) || 0;

const skipFolders = new Set(["node_modules", "$recycle.bin", "system volume information", "windows", "appdata", ".git", "programdata"]);

async function findPaths(name, roots, kind = "any", limit = 20000 * 10) {
  const wanted = loose(name);
  if (!wanted) return [];
  const matches = [];
  const queue = roots.map((dir) => [dir, 0]);
  for (let i = 0, seen = 0; i < queue.length && seen < limit && matches.length < 200; i++) {
    const [dir, depth] = queue[i];
    let entries = [];
    try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      seen++;
      if (skipFolders.has(entry.name.toLowerCase())) continue;
      const full = path.join(dir, entry.name);
      const folder = entry.isDirectory();
      const bare = loose(folder ? entry.name : path.parse(entry.name).name);
      if ((kind === "any" || (kind === "folder") === folder) && bare.includes(wanted)) {
        matches.push({ full, folder, depth, exact: bare === wanted });
      }
      if (folder && depth < 8) queue.push([full, depth + 1]);
    }
  }
  return matches.sort((a, b) => b.exact - a.exact || b.folder - a.folder || a.depth - b.depth).slice(0, 9);
}

// A commit message made from what changed
function commitMessage(nameStatus) {
  const groups = { Add: [], Update: [], Remove: [], Rename: [] };
  const kinds = { A: "Add", M: "Update", D: "Remove", R: "Rename" };
  for (const line of nameStatus.split("\n").filter(Boolean)) {
    const parts = line.split("\t");
    (groups[kinds[parts[0][0]]] ?? groups.Update).push(path.posix.basename(parts.at(-1)));
  }
  return Object.entries(groups).filter(([, files]) => files.length)
    .map(([verb, files]) => `${verb} ${files.slice(0, 3).join(", ")}${files.length > 3 ? ` and ${files.length - 3} more` : ""}`)
    .join("; ");
}

const secret = /(^|\/)(\.env(\..+)?|id_rsa|.*\.(pem|key|pfx)|credentials\.json|secrets?\.json)$/i;

function createBrain(io) {
  // io: show, report, keys, windows, open, openFile, known, run, confirm, note, task, youtubeSearch, searchRoots
  let current = null;   // last folder or file found/opened; "it" and "this folder" mean this
  let opened = null;    // last window opened, for "close it"
  let results = [];

  const isFolder = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
  const folderOf = (p) => (isFolder(p) ? p : path.dirname(p));

  async function find(name, drive, kind) {
    const roots = drive ? [`${drive.toUpperCase()}:\\`] : io.searchRoots();
    io.show(`Vethukuthunnanu: ${name}${drive ? ` (${drive.toUpperCase()} drive)` : ""}`, "work");
    results = await findPaths(name, roots, kind);
    if (!results.length) return io.show(`"${name}" dorakaledu`, "error");
    current = results[0].full;
    io.found(results.map((r) => r.full)); // "open two" works on this list too
    const what = results[0].folder ? "Folder" : "File";
    io.show(`${what} dorikindi: ${current}`, "done");
    if (results.length > 1) io.report(["Matches:", "", ...results.map((r, i) => `${i + 1}. ${r.full}`), "", 'Say "Manoj select two", or "Manoj open it in VS Code"']);
  }

  function open(target, app) {
    if (!target) return io.show("Mundu folder leda file find cheyyandi", "error");
    const folder = app ? (app === "vs code" ? target : folderOf(target)) : target;
    const base = path.basename(folder) || folder;
    if (app === "vs code") {
      const target = folder.endsWith("\\") ? folder + "." : folder; // "B:\" would break the quotes
      io.open("powershell.exe", ["-NoProfile", "-Command",
        `Start-Process code -ArgumentList ${quote(`"${target}"`)} -WindowStyle Hidden`]);
      opened = `${escapeRegex(base)}.*Visual Studio Code`;
    } else if (app === "git bash") {
      const bash = [process.env.ProgramFiles, process.env["ProgramFiles(x86)"], `${process.env.LOCALAPPDATA}\\Programs`]
        .map((root) => `${root}\\Git\\git-bash.exe`).find((f) => fs.existsSync(f));
      if (!bash) return io.show("Git Bash dorakaledu", "error");
      io.open(bash, [`--cd=${folder}`], { detached: true });
      opened = escapeRegex(base);
    } else if (isFolder(folder)) {
      io.open("explorer.exe", [folder]);
      opened = `^${escapeRegex(base)}`;
    } else {
      io.openFile(folder);
      opened = escapeRegex(base);
    }
    current = target;
    io.show(`Open chesthunnanu: ${base}${app ? ` (${app})` : ""}`, "done");
  }

  // The project open in the window you are looking at (VS Code or Git Bash)
  async function frontFolder() {
    const title = await io.frontTitle();
    const bash = title.match(/^(?:MINGW(?:64|32)|MSYS):\/([a-z])(\/.*)?$/i);
    if (bash) return { path: path.normalize(`${bash[1].toUpperCase()}:${bash[2] || "/"}`) };
    const editor = title.match(/^(.*?)(?: - )?(Visual Studio Code|Cursor)(?: \[Administrator\])?$/);
    if (!editor || !editor[1]) return null;
    const name = editor[1].split(" - ").at(-1).replace(/^● /, "");
    const store = path.join(io.appData(), editor[2] === "Cursor" ? "Cursor" : "Code", "User", "workspaceStorage");
    const seen = [];
    let ids = [];
    try { ids = fs.readdirSync(store); } catch {}
    for (const id of ids) {
      try {
        const info = path.join(store, id, "workspace.json");
        const folder = fileURLToPath(JSON.parse(fs.readFileSync(info, "utf8")).folder);
        if (path.basename(folder) !== name || !fs.existsSync(folder)) continue;
        const used = path.join(store, id, "state.vscdb"); // changes while you work there
        seen.push({ folder, time: fs.statSync(fs.existsSync(used) ? used : info).mtimeMs });
      } catch {}
    }
    seen.sort((a, b) => b.time - a.time);
    return seen.length ? { path: seen[0].folder } : { unknown: name };
  }

  async function repo() {
    const front = await frontFolder();
    // never fall back to some other project while you are looking at this one
    if (front?.unknown) { io.show(`VS Code lo "${front.unknown}" folder path dorakaledu`, "error"); return null; }
    if (front) current = front.path;
    const where = current ? folderOf(current) : process.cwd();
    const top = await sh("git", ["rev-parse", "--show-toplevel"], where);
    if (!top.ok) { io.show(`"${path.basename(where)}" git project kaadu`, "error"); return null; }
    return path.normalize(top.out);
  }

  async function git(action, message) {
    const dir = await repo();
    if (!dir) return false;
    const name = path.basename(dir);
    const run = (...args) => sh("git", args, dir);
    const fail = (result) => { io.show(`git error: ${result.err.split("\n").at(-1)}`, "error"); return false; };

    if (action === "status") {
      const result = await run("status");
      io.report([`Project: ${dir}`, "", ...result.out.split("\n")]);
      return result.ok;
    }
    if (action === "add") {
      const changed = (await run("status", "--porcelain", "-uall")).out.split("\n").map((l) => l.slice(3).trim());
      const risky = changed.filter((f) => secret.test(f));
      if (risky.length) {
        io.show(`Aapesanu: ${risky[0]} lo passwords/keys undochu. .gitignore lo pettandi`, "error");
        return false;
      }
      const result = await run("add", ".");
      if (!result.ok) return fail(result);
      io.show(`git add ayyindi (${name})`, "done");
      return true;
    }
    if (action === "commit") {
      const staged = (await run("diff", "--cached", "--name-status")).out;
      if (!staged) { io.show("Commit cheyyadaniki emi ledu (mundu git add)", "error"); return false; }
      const text = message || commitMessage(staged);
      if (!(await io.confirm(`Commit (${name}): "${text}"`))) return false;
      const result = await run("commit", "-m", text);
      if (!result.ok) return fail(result);
      io.show(`Commit ayyindi: ${text}`, "done");
      return true;
    }
    if (action === "push") {
      const branch = (await run("branch", "--show-current")).out;
      if (!branch) { io.show("Branch kanipinchaledu", "error"); return false; }
      if (!(await io.confirm(`Push: ${name} -> ${branch}`))) return false;
      io.show(`Push avuthundi: ${branch}`, "work");
      const result = await run("push", "-u", "origin", branch);
      if (!result.ok) return fail(result);
      io.show(`Push ayyindi: ${branch}`, "done");
      return true;
    }
    if (action === "pull" || action === "log" || action === "diff") {
      if (action === "pull" && !(await io.confirm(`Pull: ${name}`))) return false;
      const result = await run(...(action === "log" ? ["log", "--oneline", "-20"] : [action === "diff" ? "diff" : "pull", ...(action === "diff" ? ["--stat"] : [])]));
      io.report([`git ${action} (${name})`, "", ...(result.out || result.err || "No changes").split("\n")]);
      return result.ok;
    }
  }

  async function google(question) {
    io.show(`Google: ${question}`, "work");
    io.open("rundll32.exe", ["url.dll,FileProtocolHandler", "https://www.google.com/search?q=" + encodeURIComponent(question)]);
    try {
      const response = await fetch("https://html.duckduckgo.com/html/?q=" + encodeURIComponent(question),
        { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(8000) });
      const html = await response.text();
      const plain = (s) => s.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').trim();
      const titles = [...html.matchAll(/class="result__a"[^>]*>([\s\S]*?)<\/a>/g)].map((m) => plain(m[1]));
      const notes = [...html.matchAll(/class="result__snippet"[^>]*>([\s\S]*?)<\/a>/g)].map((m) => plain(m[1]));
      if (!notes.length) return io.show("Google browser lo open chesanu", "done");
      io.report([`Search: ${question}`, "", ...notes.slice(0, 4).flatMap((n, i) => [`${i + 1}. ${titles[i] ?? ""}`, `   ${n}`, ""])]);
      io.show(notes[0], "done");
    } catch {
      io.show("Google browser lo open chesanu (summary raaledu)", "done");
    }
  }

  // ---------- Laptop reports ----------
  async function batteryInfo() {
    const now = await ps("$b = Get-CimInstance Win32_Battery | Select-Object -First 1; if ($b) { \"$($b.EstimatedChargeRemaining) $($b.BatteryStatus)\" }");
    const [level, status] = now.out.split(" ").map(Number);
    return Number.isFinite(level) && now.out ? { level, charging: status !== 1 } : null;
  }

  async function batteryReport() {
    const info = await batteryInfo();
    if (!info) return io.show("Battery samacharam dorakaledu", "error");
    const file = path.join(os.tmpdir(), "manoj-battery.xml");
    await sh("powercfg.exe", ["/batteryreport", "/xml", "/output", file]);
    const lines = [`Charge: ${info.level}% (${info.charging ? "plugged in" : "on battery"})`];
    try {
      const xml = fs.readFileSync(file, "utf8");
      const full = Number(xml.match(/<FullChargeCapacity>(\d+)/)?.[1]);
      const design = Number(xml.match(/<DesignCapacity>(\d+)/)?.[1]);
      if (full && design) {
        lines.push(`Battery health: ${Math.round((full / design) * 100)}%`, `Full charge: ${full} mWh`, `Kothadi ga unnappudu: ${design} mWh`);
      }
    } catch {}
    // a small picture card beside the icon for 3 seconds, no window
    const health = lines.find((l) => l.startsWith("Battery health"));
    io.show(`${info.level}|Battery ${info.level}%${info.charging ? " (charging)" : ""}${health ? `. Health ${health.split(": ")[1]}` : ""}`, "battery");
  }

  async function drives() {
    const result = await ps("Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | ForEach-Object { \"$($_.DeviceID) $($_.Size) $($_.FreeSpace)\" }");
    return result.out.split(/\r?\n/).map((line) => {
      const [name, size, free] = line.split(" ");
      return { name, size: Number(size), free: Number(free) };
    }).filter((d) => d.size);
  }
  const gb = (bytes) => bytes >= 1e9 ? (bytes / 1024 ** 3).toFixed(1) + " GB" : (bytes / 1024 ** 2).toFixed(1) + " MB";
  const driveLine = (d) => `${d.name}  ${gb(d.free)} free / ${gb(d.size)}  (${Math.round((1 - d.free / d.size) * 100)}% full)`;

  async function driveReport() {
    const list = await drives();
    if (!list.length) return io.show("Drive samacharam dorakaledu", "error");
    io.report(["DRIVES", "", ...list.map(driveLine)]);
  }

  // Watches battery, drives and the Downloads folder
  function monitor(downloads = path.join(os.homedir(), "Downloads")) {
    let batteryTold = 100; // lowest warning step already shown
    const fullTold = new Set();
    const list = () => { try { return fs.readdirSync(downloads); } catch { return []; } };
    const seen = new Set(list());
    const sizes = new Map();
    const checkPower = async () => {
      const info = await batteryInfo();
      const step = info && [20, 30, 40].find((limit) => info.level <= limit);
      if (info && (info.charging || info.level > 40)) batteryTold = 100;
      else if (step && step < batteryTold) { batteryTold = step; await batteryReport(); }
      for (const d of await drives()) {
        if (d.free / d.size < 0.1 && !fullTold.has(d.name)) {
          fullTold.add(d.name);
          io.show(`Warning: ${d.name} drive nindipothundi, ${gb(d.free)} matrame undi`, "error");
        }
      }
    };
    const checkDownloads = async () => {
      for (const name of list()) {
        if (seen.has(name) || /\.(tmp|crdownload|part|partial)$/i.test(name)) continue;
        let stat;
        try { stat = fs.statSync(path.join(downloads, name)); } catch { continue; }
        if (sizes.get(name) !== stat.size) { sizes.set(name, stat.size); continue; } // still growing
        seen.add(name);
        const drive = path.parse(downloads).root.slice(0, 2);
        const d = (await drives()).find((x) => x.name.toLowerCase() === drive.toLowerCase());
        io.show(`Download ayyindi: ${name} (${gb(stat.size)}) | ${downloads}${d ? ` | ${drive} lo ${gb(d.free)} free` : ""}`, "done");
      }
    };
    checkPower();
    setInterval(checkPower, 60000).unref();
    setInterval(checkDownloads, 5000).unref();
    return { checkDownloads };
  }

  // ---------- Understanding the sentence ----------
  const keyRules = [
    [/^(send|send it|send (this|that|the)( message)?|send message|submit( it)?)$/, "enter"],
    // "close this" = whatever window is in front ("close it" = what Manoj opened)
    [/^close (this|(this |the )?(window|screen|app)|this (one|folder|file|project|page))( on (the )?screen)?$/, "alt+f4"],
    [/^(switch |go )?(to )?(the )?next tab$/, "ctrl+tab"],
    [/^(switch |go )?(to )?(the )?(previous|last) tab$/, "ctrl+shift+tab"],
    [/^(switch|change) tabs?$/, "ctrl+tab"],
    [/^(open )?(a )?new tab$/, "ctrl+t"],
    [/^close (the |this )?tab$/, "ctrl+w"],
    [/^maximize( (the |this )?(window|screen|it|all))?$/, "win+up"],
    [/^copy( (it|this|that|the (text|matter)|matter))?$/, "ctrl+c"],
    [/^paste( (it|this|that|here|the (text|matter)|matter))?$/, "ctrl+v"],
    [/^cut( (it|this|that))?$/, "ctrl+x"],
    [/^select (all|everything)( (the )?(text|matter))?$/, "ctrl+a"],
  ];

  const rules = [
    [/^(?:set|start|put) (?:a |the )?timer (?:for )?(forty five|\S+) (second|minute|hour)s?$/, (m) => io.timer(m[1], m[2])],
    [/^(?:set|start|put) (?:a )?(forty five|\S+) (second|minute|hour)s? timer$/, (m) => io.timer(m[1], m[2])],
    [/^(?:stop|cancel) (?:the )?timer$/, () => io.stopTimer()],
    [/^connect (?:to )?(?:the )?(?:wi-?fi )(.+)$/, (m) => io.wifi(m[1])],
    [/^(?:go|switch|move) to (?:the )?tab (?:number )?(\w+)$|^(?:open )?tab (?:number )?(\w+)$/, (m) => {
      const n = toNumber(m[1] || m[2]);
      return n ? io.keys(`ctrl+${n}`) : "skip";
    }],
    [/^(?:search|find) (?:in )?(?:the )?tabs? (?:for )?(.+)$|^(?:switch|go) to (?:the )?(.+?) tab$/, (m) => io.windows("-Action", "keys", "-Keys", "tabsearch", "-Text", m[1] || m[2])],
    [/^(?:page )?scroll (up|down)(?: (?:the )?page)?( more| a lot| fast)?$|^(?:page )?(up|down) scroll$/, (m) => io.windows("-Action", "wheel", "-Keys", `${m[1] || m[3]}${m[2] ? "*15" : "*5"}`)],
    [/^(?:go to|open|change to) (?:the )?([a-z]) drive$|^open (?:drive )?([a-z]) drive$/, (m) => {
      const root = `${(m[1] || m[2]).toUpperCase()}:\\`;
      if (!fs.existsSync(root)) return io.show(`${root} drive ledu`, "error");
      return open(root);
    }],
    [/^(?:(?:go to|open|in) (?:the )?([a-z]) drive (?:and )?)?(?:find|search for|locate|look for) (?:the |my |a )?(?:(?:file|folder) (?:named |called )?)?(.+?)(?: (file|folder|project))?(?: in (?:the )?([a-z]) drive)?$/, (m) =>
      find(m[2], m[1] || m[4], m[3] === "folder" || m[3] === "project" ? "folder" : "any")],
    [/^(?:select|number) (\w+)$/, (m) => {
      const item = results[toNumber(m[1]) - 1];
      if (!item) return io.show("Aa number list lo ledu", "error");
      current = item.full;
      io.show(`Select ayyindi: ${current}`, "done");
    }],
    [/^open (?:it|this|that|(?:this|that|the) (?:folder|file|project))?(?: ?(?:in|with) )?(vs code|git bash)?$/, (m) => open(current, m[1])],
    [/^open (?:the )?(.+?) (?:in|with) (vs code|git bash)$/, async (m) => { await find(m[1].replace(/ (folder|project)$/, ""), null, "folder"); if (results.length) open(current, m[2]); }],
    [/^close (?:it|this|that|(?:this|that|the) (?:folder|file|project|window))$/, async () => {
      if (!opened) return io.keys("ctrl+w");
      const sent = await io.windows("-Action", "close", "-Title", opened);
      if (sent) opened = null;
    }],
    [/^git add(?: (?:dot|\.|all))?(?: and)? (?:git )?commit(?: and)? (?:git )?push.*$|^(?:save|push) (?:everything )?to git$/, async () => (await git("add")) && (await git("commit")) && git("push")],
    [/^git commit(?: (?:-m|with message|message|as) (.+))?$/, (m) => git("commit", m[1])],
    [/^git (status|add|push|pull|log|diff)(?: .*)?$/, (m) => git(m[1])],
    [/^(?:open )?google (?:and )?(?:find|search(?: for)?|tell me)(?: me)? (.+)$|^(?:search|find) (?:in |on )?google (?:for )?(.+)$|^(?:what|who|when|where|how) .+$/, (m) => google(m[1] || m[2] || m[0])],
    [/^(?:search )?youtube (?:search )?(?:for )?(.+)$|^search (.+) (?:in|on) youtube$/, (m) => io.youtubeSearch(m[1] || m[2])],
    [/^(?:take|write) (?:a )?note (.+)$/, (m) => io.note(m[1])],
    [/^add (?:a )?task (.+)$/, (m) => io.task(m[1])],
    [/^type .+$/, (m, said) => io.type(said.replace(/^.*?\btype\b\s*(?:this one\b|(?:this|that|it)\s*[,:])?[\s,:.]*/i, ""))],
    [/^(?:show |check |tell me )?(?:my |the )?battery(?: (?:health|report|status|percentage))*$/, batteryReport],
    [/^(?:show |check )?(?:my |the )?(?:drives?|disk|storage|space)(?: (?:report|status|space))?$/, driveReport],
  ];

  async function handle(sentence, named = true) {
    const text = clean(sentence);
    if (!text) return;
    // these change things, and videos say them too: they need "Manoj"
    if (!named && /^close\b/.test(text)) {
      return io.show(`"Manoj ${text}" ani cheppandi`, "ask");
    }
    if (/^(?:what is (?:the )?(?:current )?time|what time is it|tell me (?:the )?time|current time|time|time please|what's the time)$/.test(text)) {
      io.awake();
      return io.run("what time");
    }
    const key = keyRules.find(([pattern]) => pattern.test(text));
    if (key) { io.awake(); io.show(text, "work"); return io.keys(key[1]); }
    // Whisper spells freely ("chat GPT", "5 minutes"), so compare without spaces and with number words
    const spelled = (t) => t.replace(/\b(1|2|3|4|5|6|7|8|9|10|15|30)\b(?= minutes| hour|$)/g,
      (n) => ({ 10: "ten", 15: "fifteen", 30: "thirty" })[n] ?? numberWords[n - 1]);
    const squash = (t) => t.replace(/[^a-z0-9]/g, "");
    const plain = text.replace(/\b(the|my|a|an)\b /g, "");
    const forms = [text, spelled(text), plain, spelled(plain), plain.replace(/^(launch|start) /, "open ")];
    const older = () => {
      for (const form of forms) {
        const found = io.names().find((n) => n === form) ?? io.names().find((n) => squash(n) === squash(form));
        if (found) return found;
      }
    };
    const runOlder = (name) => { opened = null; io.awake(); return io.run(name); };
    if (!text.startsWith("git ") && !/^scroll /.test(text) && !/^close (it|this)$/.test(text) && older()) return runOlder(older());
    const two = text.match(/^(git status|git add(?: all)?) (?:and|then) (git .+)$/);
    if (two && !/commit.*push/.test(two[2])) { await handle(two[1], named); return handle(two[2], named); }
    for (const [pattern, action] of rules) {
      const match = text.match(pattern);
      // without "Manoj", ignore things a video could easily say
      if (match && !named && /^(who|what|when|where|how) /.test(text)) return;
      if (match) io.awake();
      if (match && (await action(match, sentence)) !== "skip") return;
    }
    if (older()) return runOlder(older());
    if (named) io.show(`Ardham kaledu: "${text}"`, "error");
  }

  return { handle, monitor, batteryReport, openFolder: open, folder: () => current && isFolder(current) ? current : process.cwd() };
}

// ---------- Listening ----------
const known = (name) => Boolean(tools[name] || commands[name] || windowCommands[name] || openApp[name] || answers[name]
  || aliases[name] || ruthCommands.includes(name));

const brain = createBrain({
  show,
  report: showText,
  keys: (combo) => start(...keys(combo)),
  windows: (...args) => start(...script(...args)),
  open: (executable, args, options) => start(executable, args, options),
  openFile,
  names: () => [...new Set([...Object.keys(tools), ...Object.keys(commands), ...Object.keys(windowCommands),
    ...Object.keys(openApp), ...Object.keys(answers), ...Object.keys(aliases), ...ruthCommands])]
    .filter((name) => !needsName.includes(name)),
  found: (list) => { found = list; },
  type: typeText,
  timer: setTimer,
  stopTimer: () => { show("0", "timer"); show("Timer aapesanu"); },
  wifi: (name) => safely(() => connectWifi(name))(),
  frontTitle: async () => (await sh(...script("-Action", "title"))).out,
  appData: () => process.env.APPDATA ?? path.join(os.homedir(), "AppData", "Roaming"),
  awake: () => show("", "awake"),
  run: (name) => perform(aliases[name] ?? name),
  confirm: async (text) => (await voiceRl.question(text)) === "yes",
  note: takeNote,
  task: addTask,
  youtubeSearch: (words) => search("search youtube", words),
  searchRoots: () => [...fileFolders, ..."DEFGHIJKLMNOPQRSTUVWXYZAB".split("").map((l) => `${l}:\\`).filter((d) => fs.existsSync(d))],
});

const memory = createMemory({
  show, folder: brain.folder, openFolder: brain.openFolder,
  run: name => brain.handle(name, true),
});

// The commands Vosk should recognise instantly
const phrases = [
  ...Object.keys(commands).filter((n) => !needsName.includes(n) && !unspoken.includes(n)),
  ...Object.keys(aliases), ...Object.keys(windowCommands), ...Object.keys(answers), ...Object.keys(openApp),
  ...ruthCommands, ...Object.keys(tools), ...voiceSearch.keys(), ...Object.keys(dictation),
  "confirm", "cancel", "stop listening", "rest",
  "git status", "git add", "git commit", "git push", "git pull", "git log", "git diff",
  "maximize", "next tab", "previous tab", "new tab", "close tab", "copy", "paste", "select all",
  "send it", "close this", "close it", "scroll down", "scroll up", "battery health", "drive space",
  "open it in vs code", "open this folder in git bash", "open it in git bash", "open this folder in vs code",
  ...timerPhrases, ...memoryPhrases,
  ..."abcdefghijklmnopqrstuvwxyz".split("").filter((l) => fs.existsSync(`${l.toUpperCase()}:\\`)).map((l) => `open ${l} drive`),
];
const phraseFile = path.join(os.tmpdir(), "manoj-phrases.json");
fs.writeFileSync(phraseFile, JSON.stringify([...new Set(phrases)]));

const listener = spawn("python", ["-u", path.join(here, "listen.py")], {
  env: { ...process.env, VOICE_PHRASE_FILE: phraseFile },
  stdio: ["pipe", "pipe", "inherit"],
});
listener.stdin.on("error", () => {});

let pending = null;
let pendingAt = 0;

function perform(name) {
  if (!risky.includes(name)) {
    pending = null;
    show(name, "work");
    const outcome = run(name);
    if (outcome?.once) outcome.once("spawn", () => show("Launch requested: " + name));
    return outcome;
  }
  pending = name;
  pendingAt = Date.now();
  show(`${name}: "Manoj confirm" cheppandi`, "ask");
}

let waitingFor = null; // "search youtube", "find file" ... : the next sentence is the words
let waitingUntil = 0;

async function heard(sentence, named) {
  const text = clean(sentence);
  if (waitingFor && Date.now() < waitingUntil) {
    memory.cancel();
    const command = waitingFor;
    waitingFor = null;
    if (text === "cancel") return show("Cancel ayyindi");
    show("", "awake");
    return search(command, sentence.replace(/[.!?]+$/, ""));
  }
  query = null;
  if (voiceSearch.has(text)) {
    memory.cancel();
    return beginQuery(voiceSearch.get(text));
  }
  if (dictation[text]) {
    memory.cancel();
    waitingFor = text;
    waitingUntil = Date.now() + 15000;
    return show("Cheppandi...", "dictate");
  }
  if (text === "stop listening") return listener.kill();
  if (pending && Date.now() - pendingAt >= 30000) pending = null;
  if (pending || ruthAnswer) {
    memory.cancel();
    if (named && /^(remember|forget|learn routine|save routine|run routine)\b/.test(text)) return show("Manoj confirm or cancel first", "ask");
  } else if (await memory.handle(text, named)) return;
  if (/^(confirm|yes confirm|cancel)$/.test(text)) {
    if (!named) return show('"Manoj confirm" ani cheppandi', "ask");
    const yes = text !== "cancel";
    if (ruthAnswer) return ruthAnswer(yes ? "yes" : "no");
    const waiting = pending && Date.now() - pendingAt < 30000 ? pending : null;
    pending = null;
    if (!waiting) return show("Confirm cheyyadaniki emi ledu", "error");
    return yes ? run(waiting) : show("Cancel ayyindi");
  }
  memory.rememberApp(text);
  await brain.handle(sentence, named);
}

readline.createInterface({ input: listener.stdout }).on("line", (line) => {
  if (line === "READY") {
    void start(...script("-Action", "warm"));
    brain.monitor();
    return console.log('Listening. Say "Manoj".');
  }
  const result = line.match(/^query(\d+):(.*)$/);
  if (result) return finishQuery(Number(result[1]), result[2]);
  const said = line.match(/^(task|more):(.*)$/); // "more": said without "Manoj", soon after a command
  if (said) {
    heard(said[2], said[1] === "task").catch((error) => {
      console.log("Error:", error.stack);
      show("Error: " + error.message, "error");
    });
  }
});

listener.on("error", (error) => console.log("Could not start the listener:", error.message));
listener.on("exit", () => { console.log("Stopped listening."); host?.kill(); process.exit(0); });