# Offline listener (Vosk, Indian English). Prints each recognised command.
import json, os, queue, sys, threading, time
import tkinter as tk

import sounddevice as sd
import vosk
from PIL import Image, ImageTk
from vosk import KaldiRecognizer, Model, SetLogLevel

from avatar import render

SetLogLevel(-1)
vosk.MODEL_DIRS[:] = [r"B:\vosk-models"]  # keep the model off the C drive
model = Model(model_name="vosk-model-small-en-in-0.4")  # downloads once

# How to say words the model does not know
SAY_AS = {
    "notepad": "note pad", "vscode": "vs code", "vs": "v s", "youtube": "you tube",
    "github": "git hub", "gmail": "g mail", "chatgpt": "chat g p t", "whatsapp": "whats app",
    "linkedin": "linked in", "stackoverflow": "stack overflow", "localhost": "local host",
    "powershell": "power shell", "gitignore": "git ignore", "json": "jason", "js": "j s",
    "npm": "n p m", "dns": "d n s", "ip": "i p", "git": "get", "downloads": "down loads", "todo": "to do", "netstat": "net stat",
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


# Wake word: use the first spelling the model knows
WAKE = next((w for w in ("manoj", "man oj", "man age") if all(map(known, w.split()))), None)
if not WAKE:
    sys.exit("The voice model cannot hear the name Manoj.")
AWAKE_SECONDS = 30
NEEDS_NAME = ("confirm", "cancel")  # always need the name

table = {}  # what you say -> command
with open(os.environ["VOICE_PHRASE_FILE"], encoding="utf-8") as f:
    wanted = json.load(f)
for command in wanted["phrases"] + wanted["extra"]:
    say = spoken(command)
    missing = [w for w in say.split() if not known(w)]
    if missing:
        if command in wanted["phrases"]:
            print(f'cannot hear "{command}" (unknown: {", ".join(missing)})', file=sys.stderr)
        continue
    if say != command and command in wanted["phrases"]:
        print(f'for "{command}" say "{say}"', file=sys.stderr)
    table.setdefault(say, command)

WAKE_ALONE = [w for w in (WAKE, "oj") if all(map(known, w.split()))]
grammar = WAKE_ALONE + list(table) + [f"{WAKE} {say}" for say in table] + ["[unk]"]
awake_until = 0
SEARCHES = os.environ.get("VOICE_SEARCHES", "").split("|")
dictating = None   # the search command waiting for its words
dictate_until = 0


def handle(text):
    global awake_until, dictating, dictate_until
    if text in WAKE_ALONE:
        text = WAKE
    named = text == WAKE or text.startswith(WAKE + " ")
    say = text[len(WAKE):].strip() if named else text
    if named and not say:
        awake_until = time.time() + AWAKE_SECONDS
        print("Manoj: cheppu Raju", file=sys.stderr, flush=True)
        show("Cheppu Raju")
        return
    command = table.get(say)
    if not command:
        return
    if not named and (command in NEEDS_NAME or time.time() > awake_until):
        print('(say "Manoj" first)', file=sys.stderr, flush=True)
        show('Mundu "Manoj" anandi')
        return
    awake_until = time.time() + AWAKE_SECONDS
    if command in SEARCHES:
        dictating, dictate_until = command, time.time() + 12
        rec.Reset()
        free.Reset()
        show("Em search cheyali? cheppandi")
        print("say the words to search", file=sys.stderr, flush=True)
        return
    print(command, flush=True)
    risky = command in os.environ.get("VOICE_RISKY", "").split("|")
    show('"Manoj confirm" cheppandi' if risky else command)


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
root.geometry(f"190x130+{root.winfo_screenwidth() - 200}+{root.winfo_screenheight() - 190}")
picture = tk.Label(root, bg=CLEAR, bd=0, cursor="hand2")
picture.pack(anchor="e", padx=8)
status = tk.Label(root, text="", bg=CLEAR, fg="white", font=("Segoe UI", 9), wraplength=180)
status.pack(anchor="e", padx=8)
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


def show(message):
    global talk_until, hide_at
    status.config(text=message, bg="#0f172a")
    talk_until = time.time() + 1.5
    hide_at = time.time() + (20 if "confirm" in message else 4)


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
        status.config(text="", bg=CLEAR)
        hide_at = 0
    root.after(60, animate)


messages = queue.Queue()  # text from voice.js to show in the window
threading.Thread(target=lambda: [messages.put(line.strip()) for line in sys.stdin], daemon=True).start()


def poll():
    while not messages.empty():
        show(messages.get())
    global dictating, awake_until
    if dictating and time.time() > dictate_until:
        dictating = None
        show("Search cancel ayyindi")
    while not audio.empty():
        active = free if dictating else rec
        if not active.AcceptWaveform(audio.get()):
            continue
        text = json.loads(active.Result()).get("text", "")
        if not text:
            continue
        print("heard:", text, file=sys.stderr, flush=True)
        if not dictating:
            handle(text)
            continue
        if text != "cancel":
            print(f"query:{dictating}:{text}", flush=True)
        dictating = None
        awake_until = time.time() + AWAKE_SECONDS
    root.after(50, poll)


rate = int(sd.query_devices(kind="input")["default_samplerate"])
rec = KaldiRecognizer(model, rate, json.dumps(grammar))
free = KaldiRecognizer(model, rate)  # no fixed phrases, used for search words

audio = queue.Queue()
with sd.RawInputStream(samplerate=rate, blocksize=rate // 4, dtype="int16", channels=1,
                       callback=lambda data, *_: audio.put(bytes(data))):
    print("READY", flush=True)
    animate()
    poll()
    root.mainloop()