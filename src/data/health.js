import { execFileSync } from "node:child_process";
import os from "node:os";

function runPS(psCommand) {
  try {
    const out = execFileSync(
      "powershell.exe",
      ["-NoProfile", "-NoLogo", "-Command", psCommand],
      { encoding: "utf8" }
    ).trim();
    return out ? JSON.parse(out) : null;
  } catch {
    return null;
  }
}

console.log("\n🔍 Laptop Health & Ports Report checking...\n");

// 1. Running Ports Check
const ports =
  runPS(
    "@(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Select-Object LocalPort, @{N='App';E={(Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue).ProcessName}} | Sort-Object LocalPort -Unique) | ConvertTo-Json -Compress"
  ) || [];

// 2. Top 5 High RAM Apps
const topApps =
  runPS(
    "@(Get-Process | Where-Object {$_.ProcessName -notin @('Memory Compression','System','Idle')} | Sort-Object WorkingSet64 -Descending | Select-Object -First 5 ProcessName, @{N='RamMB';E={[math]::Round($_.WorkingSet64/1MB,0)}}) | ConvertTo-Json -Compress"
  ) || [];   

// 3. Disk Storage Check
const drives =
  runPS(
    "@(Get-PSDrive -PSProvider FileSystem | Where-Object {$_.Free -ne $null} | Select-Object Name, @{N='FreeGB';E={[math]::Round($_.Free/1GB,1)}}) | ConvertTo-Json -Compress"
  ) || [];

// 4. Battery & RAM Info
const battery = runPS(
  "Get-CimInstance Win32_Battery | Select-Object -First 1 EstimatedChargeRemaining, BatteryStatus | ConvertTo-Json -Compress"
);
const totalRamGB = (os.totalmem() / 1024 ** 3).toFixed(1);
const freeRamGB = (os.freemem() / 1024 ** 3).toFixed(1);
const usedRamPct = Math.round(((os.totalmem() - os.freemem()) / os.totalmem()) * 100);

// --- REPORT PRINTING ---
console.log("📡 Active Listening Ports:");
console.table(ports.slice(0, 15));

console.log(`🧠 RAM Usage: ${usedRamPct}% used (${freeRamGB} GB free out of ${totalRamGB} GB)`);
console.log("Top RAM consuming apps:");
console.table(topApps);

console.log("💾 Storage Free Space:");
console.table(drives);

if (battery) {
  const status = battery.BatteryStatus === 2 ? "Charging" : "On Battery";
  console.log(`🔋 Battery: ${battery.EstimatedChargeRemaining}% (${status})\n`);
}

// --- ISSUES & SUGGESTIONS ---
const suggestions = [];

// Dev ports stuck ayyaya ani check
const devPorts = [3000, 5000, 5173, 8081];
const activeDevPorts = ports.filter((p) => devPorts.includes(p.LocalPort));
if (activeDevPorts.length > 0) {
  activeDevPorts.forEach((p) => {
    suggestions.push(
      `Port ${p.LocalPort} already '${p.App || "unknown"}' app use chestundi. Kotha server start avvakapothe 'kill node' run chey.`
    );
  });
}

// High RAM warning
if (usedRamPct > 85) {
  const heaviest = topApps[0];
  suggestions.push(
    `RAM usage ${usedRamPct}% ki vellindi (Laptop slow avvochu). '${heaviest?.ProcessName}' (${heaviest?.RamMB} MB) ekkuva vadutundi — avasaram lekapothe close chey.`
  );
}

// Low Disk space warning
drives.forEach((d) => {
  if (d.FreeGB < 15) {
    suggestions.push(
      `${d.Name}: drive lo kevalam ${d.FreeGB} GB space matrame undi. 'empty recycle bin' run chey ledha Downloads lo paatha files delete chey.`
    );
  }
});

// Low Battery warning
if (battery && battery.EstimatedChargeRemaining < 20 && battery.BatteryStatus !== 2) {
  suggestions.push(
    `Battery ${battery.EstimatedChargeRemaining}% ki padipoindi. Ventane charger pettu!`
  );
}

console.log("💡 Ruth Suggestions:");
if (suggestions.length === 0) {
  console.log("✅ Anni normal ga unnayi! Laptop lo ye issue ledu.");
} else {
  suggestions.forEach((s, i) => console.log(`${i + 1}. ${s}`));
}