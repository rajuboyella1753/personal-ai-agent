"""Draws the Manoj avatar. Put your own manoj.png beside this file to use it instead."""
import math
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageOps

W, H, S = 260, 230, 2          # size on screen, drawn at 2x for smooth edges
BG = (15, 23, 42)
PHOTO = Path(__file__).with_name("manoj.png")


def box(cx, cy, rx, ry):
    return [(cx - rx) * S, (cy - ry) * S, (cx + rx) * S, (cy + ry) * S]


def blank(mode="RGBA", fill=0):
    return Image.new(mode, (W * S, H * S), fill)


def shaded(mask, light, dark, lx, ly, reach):
    """Fills a shape with a soft light-to-dark gradient, which makes it look 3D."""
    spot = Image.radial_gradient("L").resize((reach * 2 * S, reach * 2 * S))
    ramp = blank("L", 255)
    ramp.paste(spot, ((lx - reach) * S, (ly - reach) * S))
    layer = Image.composite(Image.new("RGB", ramp.size, dark), Image.new("RGB", ramp.size, light), ramp)
    layer.putalpha(mask)
    return layer


def shape(kind, xy, radius=0):
    mask = blank("L")
    d = ImageDraw.Draw(mask)
    if kind == "oval":
        d.ellipse(xy, fill=255)
    else:
        d.rounded_rectangle(xy, radius=radius * S, fill=255)
    return mask


def build_head():
    head = blank()
    for x in (52, 208):  # ear pods
        head.alpha_composite(shaded(shape("round", box(x, 115, 14, 30), 12), (148, 197, 255), (30, 58, 110), x - 5, 98, 55))
    ImageDraw.Draw(head).line([130 * S, 45 * S, 130 * S, 22 * S], fill=(148, 163, 184), width=5 * S)
    shell = shape("round", box(130, 115, 78, 72), 62)
    head.alpha_composite(shaded(shell, (255, 255, 255), (100, 116, 150), 100, 68, 150))
    visor = shape("round", box(130, 118, 62, 46), 38)
    head.alpha_composite(shaded(visor, (40, 56, 92), (3, 7, 18), 110, 90, 90))
    glint = blank("L")
    ImageDraw.Draw(glint).ellipse(box(104, 60, 26, 7), fill=230)
    shine = blank("RGBA", (255, 255, 255, 0))
    shine.putalpha(glint.filter(ImageFilter.GaussianBlur(3 * S)))
    head.alpha_composite(shine)
    return head


def build_photo():
    photo = ImageOps.fit(Image.open(PHOTO).convert("RGBA"), (160 * S, 160 * S))
    layer = blank()
    layer.paste(photo, (50 * S, 35 * S))
    layer.putalpha(ImageChops.multiply(layer.getchannel("A"), shape("oval", box(130, 115, 80, 80))))
    return layer


CUSTOM = PHOTO.exists()
HEAD = build_photo() if CUSTOM else build_head()


def glowing(draw_shapes, color):
    layer = blank()
    draw_shapes(ImageDraw.Draw(layer), color + (255,))
    halo = layer.filter(ImageFilter.GaussianBlur(5 * S))
    halo.alpha_composite(halo)
    halo.alpha_composite(layer)
    return halo


def render(now, awake, talking):
    frame = blank("RGBA", BG + (0,))  # see-through background
    bob = int(math.sin(now * (3 if awake else 1.2)) * 5)

    if awake or talking:  # light waves while listening
        def waves(d, c):
            for i in range(2):
                p = (now * 0.7 + i / 2) % 1
                d.ellipse(box(130, 115, 84 + p * 28, 84 + p * 28), outline=c[:3] + (int(255 * (1 - p)),), width=2 * S)
        frame.alpha_composite(glowing(waves, (34, 211, 238)))

    face = HEAD.copy()
    if not CUSTOM:
        color = (34, 211, 238) if awake else (100, 140, 200)
        blink = (now % 3.5) < 0.15
        look = math.sin(now * 0.8) * 4

        def features(d, c):
            d.ellipse(box(130, 19, 6, 6), fill=c)
            for x in (105, 155):
                if not awake or blink:
                    d.rounded_rectangle(box(x, 110, 13, 3), radius=3 * S, fill=c)
                else:
                    d.rounded_rectangle(box(x + look, 108, 11, 16), radius=10 * S, fill=c)
            if talking:
                for i in range(-3, 4):
                    height = 2 + abs(math.sin(now * 13 + i * 1.3)) * 10
                    d.rounded_rectangle(box(130 + i * 8, 143, 2.5, height), radius=2 * S, fill=c)
            else:
                d.arc(box(130, 132, 20, 14), 25, 155, fill=c, width=4 * S)

        face.alpha_composite(glowing(features, color))

    frame.alpha_composite(ImageChops.offset(face, 0, bob * S))
    return frame.resize((W, H), Image.LANCZOS)