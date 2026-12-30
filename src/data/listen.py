# Manoj's ears: Whisper running on this laptop. Prints each sentence meant for Manoj.
import os, queue, re, sys, threading, time
import tkinter as tk

import numpy as np
import sounddevice as sd
from faster_whisper import WhisperModel
from PIL import Image, ImageTk

from avatar import render

sys.stdout.reconfigure(encoding="utf-8")
sys.stdin.reconfigure(encoding="utf-8")

model = WhisperModel("base.en", device="cpu", compute_type="int8",   # base = fast; "small.en" = more accurate but slower
                     download_root=r"B:\whisper-models")  # downloads once, stays off C
HINT = ("Manoj, open B drive. Manoj, find the sudara folder. Manoj, open it in VS Code. "
        "Manoj, open this folder in Git Bash. Manoj, git status. Manoj, maximize. Manoj, scroll down.")
WAKE = re.compile(r"^\W*(?:(?:hey|hi|ok|okay)\W+)?(?:manoj|manoje|manooj|mano j|man oj|manage|manos|manuj|oj)\b\W*", re.I)
awake_until = 0   # called once, he stays awake until "Manoj rest"
REST = re.compile(r"^(rest|take rest|take a rest|wait)\W*$", re.I)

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
root.geometry(f"360x230+{root.winfo_screenwidth() - 370}+{root.winfo_screenheight() - 290}")
picture = tk.Label(root, bg=CLEAR, bd=0, cursor="hand2")
picture.pack(anchor="e", padx=8)
card = tk.Frame(root, bg="#111827")           # message card under the icon
stripe = tk.Frame(card, bg="#22c55e", width=4)  # colour shows the state
stripe.pack(side="left", fill="y")
body = tk.Frame(card, bg="#111827")
body.pack(side="left", padx=10, pady=8)
title = tk.Label(body, bg="#111827", fg="#22c55e", font=("Segoe UI Semibold", 9), anchor="w")
title.pack(fill="x")
status = tk.Label(body, bg="#111827", fg="#f9fafb", font=("Segoe UI", 10), wraplength=310, justify="left", anchor="w")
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


def show(message, state="done"):
    global talk_until, hide_at
    colour, label = COLOURS.get(state, COLOURS["done"])
    stripe.config(bg=colour)
    title.config(text=label, fg=colour)
    status.config(text=message[:260])
    card.pack(anchor="e", padx=8, pady=(4, 0))
    talk_until = time.time() + 1.5
    hide_at = time.time() + (30 if state == "ask" else 9)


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
threading.Thread(target=lambda: [messages.put(line.strip().partition("|")[::2]) for line in sys.stdin], daemon=True).start()


def poll():
    global awake_until
    while not messages.empty():
        state, text = messages.get()
        if state == "awake":          # a command ran: 30 more seconds without "Manoj"
            pass                      # already awake
        else:
            show(text, state)
    root.after(50, poll)


def understand(sound):
    global awake_until
    parts, _ = model.transcribe(sound, language="en", initial_prompt=HINT, beam_size=1,
                                vad_filter=True, condition_on_previous_text=False)
    text = " ".join(p.text.strip() for p in parts if p.no_speech_prob < 0.6).strip()
    if not text:
        return
    print("heard:", text, file=sys.stderr, flush=True)
    match = WAKE.match(text)
    kind = "task" if match else "more"
    if match:
        text = text[match.end():].strip()
    elif time.time() > awake_until:
        return                       # not meant for Manoj
    if match and REST.match(text):
        awake_until = 0
        messages.put(("listen", 'Rest teesukuntunna. "Manoj" ani piliste vasta'))
        return
    if match:
        awake_until = float("inf")
    if not text.strip(" .!?"):
        messages.put(("listen", "Cheppu Raju"))
        return
    if match:
        messages.put(("listen", "Vinnanu: " + text))
    print(f"{kind}:{text}", flush=True)


RATE = 16000
audio = queue.Queue()


def listen():
    """Cuts the microphone stream into sentences at pauses."""
    noise, sentence, quiet, before = 0.004, [], 0, []
    while True:
        block = audio.get()          # 0.1 second
        level = float(np.sqrt(np.mean(block ** 2)))
        loud = level > max(noise * 3, 0.008)
        if not sentence and not loud:
            noise = 0.95 * noise + 0.05 * level
            before = (before + [block])[-3:]
            continue
        if not sentence:
            sentence = before[:]
        sentence.append(block)
        quiet = 0 if loud else quiet + 1
        if quiet >= 6 or len(sentence) >= 120:   # 0.6 s pause, or 12 s
            if len(sentence) - quiet > 4:
                try:
                    understand(np.concatenate(sentence))
                except Exception as error:
                    print("listen error:", error, file=sys.stderr, flush=True)
            sentence, quiet, before = [], 0, []


with sd.InputStream(samplerate=RATE, blocksize=RATE // 10, dtype="float32", channels=1,
                    callback=lambda data, *_: audio.put(data[:, 0].copy())):
    threading.Thread(target=listen, daemon=True).start()
    print("READY", flush=True)
    animate()
    poll()
    show('"Manoj" ani piliste vintanu', "listen")
    root.mainloop()