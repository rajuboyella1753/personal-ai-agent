# Offline listener (Vosk, Indian English). Prints each recognised command.
import json, os, queue, sys, time
import tkinter as tk

import sounddevice as sd
import vosk
from PIL import ImageTk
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
for command in os.environ["VOICE_PHRASES"].split("|"):
    say = spoken(command)
    missing = [w for w in say.split() if not known(w)]
    if missing:
        print(f'cannot hear "{command}" (unknown: {", ".join(missing)})', file=sys.stderr)
        continue
    if say != command:
        print(f'for "{command}" say "{say}"', file=sys.stderr)
    table[say] = command

WAKE_ALONE = [w for w in (WAKE, "oj") if all(map(known, w.split()))]
grammar = WAKE_ALONE + list(table) + [f"{WAKE} {say}" for say in table] + ["[unk]"]
awake_until = 0


def handle(text):
    global awake_until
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
    print(command, flush=True)
    risky = command in os.environ.get("VOICE_RISKY", "").split("|")
    show('"Manoj confirm" cheppandi' if risky else command)


# ---------- Manoj window ----------
BG = "#0f172a"
root = tk.Tk()
root.title("Manoj")
root.configure(bg=BG)
root.attributes("-topmost", True)
root.resizable(False, False)
root.geometry(f"260x320+{root.winfo_screenwidth() - 290}+{root.winfo_screenheight() - 400}")
canvas = tk.Canvas(root, width=260, height=230, bg=BG, highlightthickness=0)
canvas.pack()
picture = canvas.create_image(130, 115)
photo = None
status = tk.Label(root, text="", fg="#e2e8f0", bg=BG, font=("Segoe UI", 12, "bold"), wraplength=240)
status.pack()
heard_label = tk.Label(root, text="", fg="#64748b", bg=BG, font=("Segoe UI", 9), wraplength=240)
heard_label.pack()
talk_until = 0


def show(message):
    global talk_until
    status.config(text=message)
    talk_until = time.time() + 1.5


def animate():
    global photo
    now = time.time()
    awake = now < awake_until
    talking = now < talk_until
    photo = ImageTk.PhotoImage(render(now, awake, talking))
    canvas.itemconfig(picture, image=photo)
    if not awake and not talking:
        status.config(text='"Manoj" ani pilavandi')
    root.after(50, animate)


def poll():
    while not audio.empty():
        if rec.AcceptWaveform(audio.get()):
            text = json.loads(rec.Result()).get("text", "")
            if text:
                print("heard:", text, file=sys.stderr, flush=True)
                heard_label.config(text="heard: " + text)
                handle(text)
    root.after(50, poll)


rate = int(sd.query_devices(kind="input")["default_samplerate"])
rec = KaldiRecognizer(model, rate, json.dumps(grammar))

audio = queue.Queue()
with sd.RawInputStream(samplerate=rate, blocksize=rate // 4, dtype="int16", channels=1,
                       callback=lambda data, *_: audio.put(bytes(data))):
    print("READY", flush=True)
    animate()
    poll()
    root.mainloop()