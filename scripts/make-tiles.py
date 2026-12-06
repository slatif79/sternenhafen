"""Schneidet die Feldbilder aus Input/ auf das Sechseck des Spielbretts zu.

Aufruf: uv run --with pillow python scripts/make-tiles.py
Pro Bild ist der Innenbereich des gemalten Rahmens angegeben (links, rechts,
oben, unten in Pixeln). Er wird leicht nach innen gezogen, damit kein Rahmen
übrig bleibt, auf ein regelmäßiges Sechseck (Spitze oben) entzerrt und
außerhalb davon transparent gemacht.
"""
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "Input"
OUT = ROOT / "public" / "tiles"

# Bilddatei -> (Ausgabename, Innenbereich L, R, T, B)
TILES = {
    "Holz": ("holz", (140, 888, 108, 885)),
    "Lehm": ("lehm", (150, 875, 190, 800)),
    "Wolle": ("wolle", (185, 840, 172, 830)),
    "Getreide": ("getreide", (163, 862, 128, 880)),
    "Erz": ("erz", (160, 865, 112, 905)),
    "Wüste": ("wueste", (165, 860, 118, 895)),
    "Wasser": ("wasser", (165, 860, 118, 893)),
}
INSET = 0.035          # Anteil, um den der Ausschnitt nach innen rückt
W = 360                # Ausgabebreite; Höhe = W / (sqrt(3)/2)
H = round(W / (3 ** 0.5 / 2))
SS = 4                 # Supersampling für eine glatte Maske


def hex_mask(w: int, h: int) -> Image.Image:
    m = Image.new("L", (w * SS, h * SS), 0)
    cw, ch = w * SS, h * SS
    pts = [(cw / 2, 0), (cw, ch / 4), (cw, ch * 3 / 4), (cw / 2, ch), (0, ch * 3 / 4), (0, ch / 4)]
    ImageDraw.Draw(m).polygon(pts, fill=255)
    return m.resize((w, h), Image.LANCZOS)


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    mask = hex_mask(W, H)
    for src, (name, (l, r, t, b)) in TILES.items():
        im = Image.open(SRC / f"{src}.jpeg").convert("RGB")
        dx, dy = (r - l) * INSET, (b - t) * INSET
        crop = im.crop((round(l + dx), round(t + dy), round(r - dx), round(b - dy)))
        tile = crop.resize((W, H), Image.LANCZOS).convert("RGBA")
        tile.putalpha(mask)
        tile.save(OUT / f"{name}.webp", quality=82, method=6)
        print(name, (OUT / f"{name}.webp").stat().st_size // 1024, "KB")


if __name__ == "__main__":
    main()
