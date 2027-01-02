# Manoj's ears. Vosk hears the known commands instantly; Whisper is used only for
# free sentences ("Manoj, find the sudara folder") and for the words you dictate.
import json, os, queue, re, socket, sys, threading, time
import tkinter as tk

import numpy as np
import sounddevice as sd
import vosk
from PIL import Image, ImageDraw, ImageTk

from avatar import render

sys.stdout.reconfigure(encoding="utf-8")
sys.stdin.reconfigure(encoding="utf-8")


def log(text):
    print(text, file=sys.stderr, flush=True)


# Only one Manoj at a time: a new one tells the old one to quit
PORT = 47533


def quit_when_replaced(server):
    server.accept()
    os._exit(0)                 # at once, even if this one is still busy loading


try:
    socket.create_connection(("127.0.0.1", PORT), timeout=1).close()
    log("Closing the Manoj that was already running...")
except OSError:
    pass
for attempt in range(30):       # the old one may need a few seconds to go
    alone = socket.socket()
    try:
        alone.bind(("127.0.0.1", PORT))
        break
    except OSError:
        alone.close()
        time.sleep(0.5)
else:
    sys.exit("The old Manoj did not close. Restart the laptop once.")
alone.listen()
threading.Thread(target=quit_when_replaced, args=(alone,), daemon=True).start()

log("2/3 Loading the voice models...")
vosk.SetLogLevel(-1)
vosk.MODEL_DIRS[:] = [r"B:\vosk-models"]
model = vosk.Model(model_name="vosk-model-small-en-in-0.4")


# How to say words the model does not know
SAY_AS = {
    "notepad": "note pad", "vscode": "vs code", "vs": "v s", "youtube": "you tube",
    "github": "git hub", "gmail": "g mail", "chatgpt": "chat g p t", "whatsapp": "whats app",
    "linkedin": "linked in", "stackoverflow": "stack overflow", "localhost": "local host",
    "powershell": "power shell", "gitignore": "git ignore", "json": "jason", "js": "j s",
    "npm": "n p m", "dns": "d n s", "ip": "i p", "git": "get", "downloads": "down loads", "todo": "to do", "netstat": "net stat",
    "bluetooth": "blue tooth", "wifi": "wi fi", "wallpaper": "wall paper",
    "3000": "three thousand", "5000": "five thousand", "5173": "five one seven three",
}


def known(word):
    return model.vosk_model_find_word(word) >= 0


def spoken(phrase):
    words = []
    for word in phrase.split():
        if not known(word):
            word = SAY_AS.get(word, word)
        words += [w if known(w) else SAY_AS.get(w, w) for w in word.split()]
    return " ".join(words)


WAKE = next((w for w in ("manoj", "man oj", "man age") if all(map(known, w.split()))), None)
if not WAKE:
    sys.exit("The voice model cannot hear the name Manoj.")
NAMES = [WAKE]  # never wake on the suffix alone

table = {}  # what you say -> command
with open(os.environ["VOICE_PHRASE_FILE"], encoding="utf-8") as f:
    for command in json.load(f):
        phrase = spoken(command)
        if phrase and all(map(known, phrase.split())):
            table.setdefault(phrase, command)
# Add only complete phrases, without guessing personal details.
for phrase in ("what is my city", "what is my name", "recall my city", "recall my name",
               "what is my favorite browser", "show my memory", "list my tasks",
               "display my tasks", "show my task", "switch back to it"):
    if all(map(known, phrase.split())):
        table.setdefault(phrase, phrase)
# Map complete time questions directly. Never guess from "ten" or partial speech.
for phrase in ("what is time", "what is the time", "what time is it", "tell me the time",
               "current time", "what is the current time", "tell me time", "time please"):
    if all(map(known, phrase.split())):
        table.setdefault(phrase, "what time")
for phrase in ("what is my full name", "recall my full name", "display my tasks", "show me my tasks"):
    if all(map(known, phrase.split())):
        table.setdefault(phrase, phrase)
grammar = NAMES + list(table) + [f"{WAKE} {say}" for say in table] + ["[unk]"]

AWAKE = 30  # idle timeout after each recognized command
awake_until = dictate_until = 0
query_tag = None
whisper = None
slow_jobs = queue.Queue(maxsize=1)
WAKE_TEXT = re.compile(r"^\W*(?:(?:hey|hi|ok|okay)\W+)?(?:manoj|manoje|manooj|mano j|man oj|manoch|manuj)\b\W*", re.I)
# Only forward supported command families. Do not log private background text.
INTENT = re.compile(
    r"^(?:(?:please|can you|could you|okay|now)\W+)*(?:remember|recall|forget|learn|save|run|"
    r"time|current|show|display|list|read|check|tell|what|who|when|where|how|why|open|start|launch|"
    r"switch|change|go|move|copy|paste|cut|select|close|scroll|set|put|stop|cancel|"
    r"connect|find|search|locate|look|git|push|google|youtube|take|write|add|type|"
    r"maximize|minimize|send|submit|battery|drive|storage|disk|timer|number|tab|"
    r"page|next|previous|new|memory|bring|tasks?|chrome|brave)\b", re.I)


# ---------- Manoj icon ----------
ICON = 80          # size in pixels; change to make it bigger or smaller
CLEAR = "#010203"  # this colour is see-through on Windows
root = tk.Tk()
root.title("Manoj")
root.configure(bg=CLEAR)
root.overrideredirect(True)  # no title bar or border
root.attributes("-topmost", True)
if sys.platform == "win32":
    root.attributes("-transparentcolor", CLEAR)
root.geometry(f"360x300+{root.winfo_screenwidth() - 370}+{root.winfo_screenheight() - 360}")
picture = tk.Label(root, bg=CLEAR, bd=0, cursor="hand2")
picture.pack(anchor="e", padx=8)
card = tk.Frame(root, bg="#111827")           # message card under the icon
stripe = tk.Frame(card, bg="#22c55e", width=4)  # colour shows the state
stripe.pack(side="left", fill="y")
badge = tk.Label(card, bg="#111827", bd=0)      # picture for battery warnings
body = tk.Frame(card, bg="#111827")
body.pack(side="left", padx=10, pady=8)
title = tk.Label(body, bg="#111827", fg="#22c55e", font=("Segoe UI Semibold", 9), anchor="w")
title.pack(fill="x")
said = tk.Label(body, bg="#111827", fg="#9ca3af", font=("Segoe UI", 9), wraplength=230, justify="left", anchor="w")
said.pack(fill="x")          # what Manoj heard
status = tk.Label(body, bg="#111827", fg="#f9fafb", font=("Segoe UI", 10), wraplength=230, justify="left", anchor="w")
status.pack(fill="x")
photo = None
talk_until = 0
hide_at = 0
drag = (0, 0)


def grab(event):
    global drag
    drag = (event.x_root - root.winfo_x(), event.y_root - root.winfo_y())


def move(event):
    root.geometry(f"+{event.x_root - drag[0]}+{event.y_root - drag[1]}")


menu = tk.Menu(root, tearoff=0)
menu.add_command(label="Close Manoj", command=root.destroy)
picture.bind("<Button-1>", grab)
picture.bind("<B1-Motion>", move)
picture.bind("<Button-3>", lambda e: menu.tk_popup(e.x_root, e.y_root))


COLOURS = {"listen": ("#38bdf8", "LISTENING"), "work": ("#facc15", "WORKING"),
           "done": ("#22c55e", "DONE"), "error": ("#f87171", "ATTENTION"), "ask": ("#fb923c", "CONFIRM")}


def battery_picture(level):
    colour = "#f87171" if level <= 20 else "#fb923c" if level <= 30 else "#facc15" if level <= 40 else "#22c55e"
    big = Image.new("RGB", (176, 96), "#111827")          # drawn large, then shrunk for smooth edges
    pen = ImageDraw.Draw(big)
    pen.rounded_rectangle((8, 12, 152, 84), radius=16, outline="#e5e7eb", width=7)
    pen.rounded_rectangle((154, 34, 170, 62), radius=5, fill="#e5e7eb")
    pen.rounded_rectangle((22, 26, 22 + max(10, int(116 * level / 100)), 70), radius=6, fill=colour)
    return ImageTk.PhotoImage(big.resize((66, 36), Image.LANCZOS)), colour


badge_photo = None


def show(message, state="done"):
    global talk_until, hide_at, badge_photo
    badge.pack_forget()
    battery = state == "battery"
    if battery:
        said.config(text="")
    if battery:
        level, _, message = message.partition("|")
        badge_photo, colour = battery_picture(int(level))
        badge.config(image=badge_photo)
        badge.pack(side="left", padx=(10, 0), before=body)
        COLOURS["battery"] = (colour, "BATTERY")
    colour, label = COLOURS.get(state, COLOURS["done"])
    stripe.config(bg=colour)
    title.config(text=label, fg=colour)
    status.config(text=message[:260])
    card.pack(anchor="e", padx=8, pady=(4, 0))
    talk_until = time.time() + 1.5
    hide_at = time.time() + (3 if battery else 30 if state == "ask" else 9)


# ---------- Live panel under the icon: time, battery, awake/sleep, timer ----------
panel = tk.Label(root, bg="#334155", fg="#ffffff", font=("Segoe UI Semibold", 9), padx=10, pady=3, justify="center")
panel.pack(anchor="e", padx=8)
timer_end = 0


def battery_level():
    try:
        import ctypes

        class Power(ctypes.Structure):
            _fields_ = [("ac", ctypes.c_byte), ("flag", ctypes.c_byte), ("percent", ctypes.c_ubyte),
                        ("saver", ctypes.c_byte), ("left", ctypes.c_ulong), ("full", ctypes.c_ulong)]

        power = Power()
        ctypes.windll.kernel32.GetSystemPowerStatus(ctypes.byref(power))
        return (power.percent, power.ac == 1) if power.percent <= 100 else None
    except Exception:
        return None


def tick():
    global timer_end, awake_until
    now = time.time()
    line = time.strftime("%I:%M %p").lstrip("0")
    colour = "#334155"                      # sleeping
    battery = battery_level()
    if battery:
        line += f"   {battery[0]}%{' +' if battery[1] else ''}"
    state = "SLEEP"
    if now < awake_until:
        state = "AWAKE" if awake_until == float("inf") else f"AWAKE {int(awake_until - now + 0.999)}s"
        colour = "#15803d"
    if battery and battery[0] <= 20 and not battery[1]:
        colour = "#b91c1c"
    line += "\n" + state
    if timer_end:
        left = int(timer_end - now + 0.999)
        if left > 0:
            line += f"   TIMER {left // 60:02d}:{left % 60:02d}"
            colour = "#c2410c"
        else:
            timer_end = 0
            show("Timer ayyipoyindi!", "ask")
            try:
                import winsound
                winsound.MessageBeep(winsound.MB_ICONEXCLAMATION)
            except Exception:
                pass
    panel.config(text=line, bg=colour)
    root.after(500, tick)


def animate():
    global photo, hide_at
    now = time.time()
    face = render(now, now < awake_until, now < talk_until).crop((15, 0, 245, 230)).resize((ICON, ICON))
    solid = face.getchannel("A").point(lambda a: 255 if a > 110 else 0)
    icon = Image.new("RGB", face.size, CLEAR)
    icon.paste(face.convert("RGB"), (0, 0), solid)
    photo = ImageTk.PhotoImage(icon)
    picture.config(image=photo)
    if hide_at and now > hide_at:
        card.pack_forget()
        hide_at = 0
    root.after(60, animate)


messages = queue.Queue()  # ("state", "text") for the card


def show_heard(text):
    global hide_at
    said.config(text=text[:200])
    card.pack(anchor="e", padx=8, pady=(4, 0))
    hide_at = max(hide_at, time.time() + 9)


def poll():
    global awake_until, dictate_until, timer_end, query_tag
    while not messages.empty():
        state, text = messages.get()
        if state == "awake":
            # Only a matched command in voice.js sends this signal.
            now = time.time()
            if now < awake_until:
                awake_until = now + AWAKE
            continue
        elif state == "timer":
            timer_end = time.time() + int(text) if int(text) else 0
        elif state == "heard":
            show_heard(text)
        elif state == "quit":
            root.destroy()
            return
        else:
            if state == "dictate" or re.fullmatch(r"query[0-9]+", state):
                query_tag = state if state.startswith("query") else None
                dictate_until = time.time() + 15
                state = "listen"
            show(text, state)
    root.after(50, poll)


def read_voice_js():
    for line in sys.stdin:
        messages.put(line.strip().partition("|")[::2])
    messages.put(("quit", ""))       # voice.js has gone (terminal closed): leave the screen


def send(kind, text):
    print(f"{kind}:{text}", flush=True)


def display_command(text, note=""):
    line = text + (" (" + note + ")" if note else "")
    log("heard: " + line)
    messages.put(("heard", "Vinnadi: " + line))


def heard(audio_bytes, result):
    global awake_until, dictate_until
    now = time.time()
    if now < dictate_until:
        dictate_until = 0
        return slow(audio_bytes, query_tag or "words")
    tokens = result.get("text", "").split()
    words = result.get("result", [])
    n = len(WAKE.split())
    named = tokens[:n] == WAKE.split()
    if named:
        if len(words) < n or min(w["conf"] for w in words[:n]) < 0.80:
            return
        if n > 1 and words[n-1]["start"] - words[0]["end"] > 0.35:
            return
    elif now >= awake_until:
        return
    say = " ".join(tokens[n:] if named else tokens)
    if named:
        awake_until = now + AWAKE
    if named and not say:
        display_command("Manoj")
        return messages.put(("listen", "Ready for commands (30s)"))
    command = table.get(say)
    if command:
        display_command(("Manoj " if named else "") + say)
    if command == "rest":
        awake_until = 0
        return messages.put(("done", "Rest. Say Manoj to wake."))
    if command in ("confirm", "cancel", "stop listening") and not named:
        return messages.put(("ask", "Say Manoj " + command))
    if command:
        details = words[n:] if named else words
        floor = 0.90 if command in ("confirm", "stop listening") else (0.75 if named else 0.90)
        if details and min(w["conf"] for w in details) >= floor:
            awake_until = now + AWAKE
            messages.put(("work", "Chesthunnanu..."))
            return send("task" if named else "more", command)
        # A second pass is safe for these read-only commands.
        if not named and command in ("what time", "battery health", "show tasks", "show task", "show memory"):
            return slow(audio_bytes, "verify:" + command)
        if not named or command in ("confirm", "cancel", "stop listening"):
            return messages.put(("ask", "Not clear. Repeat Manoj " + command))
    elif not named and not INTENT.match(say):
        return  # ignore unrelated background conversation
    elif not command:
        display_command(("Manoj " if named else "") + say, "checking")
    slow(audio_bytes, "named" if named else "reply")


def slow(audio_bytes, kind):
    if whisper is None:
        return messages.put(("work", "Konchem aagandi, inka load avuthundi"))
    try:
        slow_jobs.put_nowait((audio_bytes, kind))
        messages.put(("work", "Ardham chesukuntunna..."))
    except queue.Full:
        messages.put(("work", "Mundu pani avaneeyandi"))


def whisper_worker():
    global whisper
    from faster_whisper import WhisperModel
    options = dict(device="cpu", compute_type="int8", cpu_threads=2,  # leave the laptop some room
                    download_root=r"B:\whisper-models")
    try:
        try:
            whisper = WhisperModel("base.en", local_files_only=True, **options)
        except Exception:
            log("Downloading the Whisper model (about 150 MB)...")
            whisper = WhisperModel("base.en", **options)
        log("Free sentences are ready.")
    except Exception as error:
        return log(f"Whisper could not load: {error}")
    while True:
        audio_bytes, kind = slow_jobs.get()
        started = time.time()
        sound = np.frombuffer(audio_bytes, dtype="int16").astype("float32") / 32768
        try:
            parts, _ = whisper.transcribe(
                sound, language="en", beam_size=1, temperature=0.0,
                vad_filter=True, vad_parameters=dict(min_silence_duration_ms=550, speech_pad_ms=250),
                hotwords=None if kind == "words" or kind.startswith("query") else "Manoj, Bengaluru, Bangalore, Raju, Brave, VS Code",
                condition_on_previous_text=False)
            text = " ".join(p.text.strip() for p in parts
                            if p.no_speech_prob < 0.55 and p.compression_ratio < 2.0
                            and p.avg_logprob > -0.95).strip()
            if kind.startswith("query"):
                if text:
                    display_command(text)
                send(kind, text)
                continue
            if kind.startswith("verify:"):
                expected = kind.split(":", 1)[1]
                normalized = re.sub(r"[^a-z ]", "", text.lower()).strip()
                if time.time() >= awake_until or table.get(normalized) != expected:
                    messages.put(("ask", "Not clear. Repeat Manoj " + expected))
                    continue
                text, kind = expected, "reply"
            if kind == "reply" and time.time() >= awake_until:
                messages.put(("done", "Session ended"))
                continue
            if kind == "named":
                if not WAKE_TEXT.match(text):
                    messages.put(("done", "Ready"))
                    continue
                text = WAKE_TEXT.sub("", text, count=1)
            if not text.strip(" .!?") or (kind != "words" and not INTENT.match(text)):
                messages.put(("done", "Ready"))
                continue
            log(f"Speech processed ({time.time() - started:.1f} s)")
            display_command(("Manoj " if kind == "named" else "") + text)
            send("task" if kind != "reply" else "more", text)
        except Exception as error:
            log(f"Speech recognition failed: {error}")
            messages.put(("error", "Please repeat with Manoj"))


RATE = 16000
audio = queue.Queue()


def listen():
    """Feeds the microphone to Vosk; keeps the current sentence for Whisper."""
    rec = vosk.KaldiRecognizer(model, RATE, json.dumps(grammar))
    rec.SetWords(True)
    sentence = []
    while True:
        block = audio.get()
        sentence.append(block)
        del sentence[:-120]                       # at most 12 seconds
        if rec.AcceptWaveform(block):
            result = json.loads(rec.Result())
            if result.get("text") or time.time() < dictate_until:
                words = result.get("result")
                if result.get("text") or words:
                    try:
                        heard(b"".join(sentence), result)
                    except Exception as error:
                        log(f"listen error: {error}")
            sentence = []


log("3/3 Opening the microphone and icon...")
with sd.RawInputStream(samplerate=RATE, blocksize=RATE // 10, dtype="int16", channels=1,
                       callback=lambda data, *_: audio.put(bytes(data))):
    for job in (listen, whisper_worker, read_voice_js):
        threading.Thread(target=job, daemon=True).start()
    print("READY", flush=True)
    awake_until = 0  # require the wake word from startup
    animate()
    tick()
    poll()
    show("Ready. Say Manoj + command", "listen")
    root.mainloop()