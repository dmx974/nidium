"""
The pictures of the people, from the ones of the Rocketbox library to what the game reads:
python3 -I tools/people/bake-textures.py <rocketbox folder> assets/people [names...]

  <name>-<body|head>.jpg      the colors
  <name>-<body|head>-n.jpg    the normal (red, green) and, in the blue, how much it shines: 0 to 0.5 for cloth, 0.5 to 1 for skin
                              (on a head, 0 to 0.2 for cloth, 0.35 to 0.43 for hair)
  <name>-hair.jpg, -hair-n.jpg   the colors of the strands, and where they are
"""
import glob
import os
import sys

import numpy as np
from PIL import Image, ImageFilter

FOLDERS = {
    "f001": "Female_Adult_01", "f003": "Female_Adult_03", "f005": "Female_Adult_05", "f008": "Female_Adult_08", "f012": "Female_Adult_12", "fparty": "Female_Party_01",
    "m001": "Male_Adult_01", "m004": "Male_Adult_04", "m007": "Male_Adult_07", "m008": "Male_Adult_08", "m013": "Male_Adult_13", "m018": "Male_Adult_18", "m020": "Male_Adult_20",
    "fsuit": "Business_Female_02", "msuit": "Business_Male_02", "mplaid": "Delivery_Male_01", "mpolice": "Police_Male_01", "fguard": "Security_Female_01",
}
# Seen from near, twice as many pixels: the faces of the story, and what the one who is played wears
NEAR = {"head": {"f005", "f008", "fguard", "fsuit", "m004", "m013", "m018", "mplaid"}, "body": {"f001", "f012", "fguard", "fsuit"}, "hair": {"f005", "f008", "fsuit", "m004"}}
# What the library drew of real institutions (a flag, badges, words) is covered with the cloth next to it:
# the rectangle that goes, and where it's taken, in parts of the picture
COVER = {
    "mpolice": [((0.095, 0.475, 0.215, 0.575), (0.0, 0.10)), ((0.805, 0.490, 0.900, 0.570), (0.0, 0.11)), ((0.380, 0.355, 0.470, 0.405), (0.0, 0.05)), ((0.530, 0.355, 0.625, 0.405), (0.0, 0.05))],
    "f008": [((0.405, 0.460, 0.595, 0.635), (0.0, 0.16))],
    "f012": [((0.512, 0.540, 0.605, 0.660), (0.0, 0.11))],
    "fguard-hat": [((0.505, 0.740, 0.690, 0.845), (0.0, -0.13))],
    "fguard": [((0.420, 0.220, 0.580, 0.280), (0.0, -0.08)), ((0.390, 0.455, 0.460, 0.515), (0.0, 0.07))],
}


def picture(folder, part, kind):
    found = glob.glob(os.path.join(folder, "Textures", f"*_{part}_{kind}.tga"))
    return Image.open(found[0]) if found else None


def covered(image, name):
    """Copies of the cloth, with the light of the place they go to and soft edges"""
    size = image.size * 2
    for (x0, y0, x1, y1), (dx, dy) in COVER.get(name, []):
        box = [round(v * s) for v, s in zip((x0, y0, x1, y1), size)]
        move = (round(dx * size[0]), round(dy * size[1]))
        piece = image.crop((box[0] + move[0], box[1] + move[1], box[2] + move[0], box[3] + move[1]))
        w, h = piece.size
        mask = Image.new("L", (w, h), 0)
        edge = max(2, min(w, h) // 8)
        mask.paste(255, (edge, edge, w - edge, h - edge))
        image.paste(piece, box[:2], mask.filter(ImageFilter.GaussianBlur(edge / 2)))
    return image


# The edge of the beanie that is drawn on a head: how low it comes, from the middle of the forehead to the nape
BEANIE = {"mplaid": ((0, 0.10, 0.14, 0.18, 0.225, 0.26, 0.35, 0.50), (0.176, 0.200, 0.232, 0.300, 0.332, 0.350, 0.368, 0.372))}


# Soot on a face of the library: the places (middle, reach, in parts of the picture) that take the color of a clean one
SOOT = {"mplaid": ((0.595, 0.365), ((0.500, 0.225, 0.150, 0.050), (0.630, 0.290, 0.055, 0.080), (0.590, 0.330, 0.050, 0.035), (0.370, 0.290, 0.050, 0.080), (0.410, 0.325, 0.040, 0.040), (0.575, 0.215, 0.075, 0.050), (0.655, 0.270, 0.050, 0.075), (0.350, 0.265, 0.045, 0.070), (0.430, 0.215, 0.080, 0.045)))}


def washed(image, name):
    """The spots go, the pores stay: only what is wider than a few of them is made even"""
    if name not in SOOT:
        return image
    (u, v), places = SOOT[name]
    c = np.asarray(image, np.float32)
    h, w, _ = c.shape
    clean = np.median(c[int((v - 0.008) * h):int((v + 0.008) * h), int((u - 0.008) * w):int((u + 0.008) * w)].reshape(-1, 3), 0)

    def blur(a, reach):
        """Three means over a square, which are nearly a Gaussian; Pillow has none for real numbers"""
        r = max(1, round(reach))
        for _ in range(3):
            for axis in (0, 1):
                total = np.cumsum(np.pad(a, [(r + 1, r) if k == axis else (0, 0) for k in (0, 1)], "edge"), axis, dtype=np.float64)
                n = total.shape[axis]
                a = (np.take(total, range(2 * r + 1, n), axis) - np.take(total, range(0, n - 2 * r - 1), axis)) / (2 * r + 1)
        return a.astype(np.float32)

    # What is much darker than a spot is a brow, a lash, the hat or the beard: it's left alone, and out of the mean
    skin = np.clip((blur(c.mean(-1), w * 0.0015) / clean.mean() - 0.42) / 0.10, 0, 1)
    near = blur(skin, w * 0.0035)
    wide = np.stack([blur(c[..., k] * skin, w * 0.0035) for k in range(3)], -1) / np.maximum(near, 0.02)[..., None]
    y, x = np.mgrid[0:h, 0:w].astype(np.float32) / (np.array([h, w], np.float32)[:, None, None])
    much = np.zeros((h, w), np.float32)
    for pu, pv, ru, rv in places:
        much = np.maximum(much, np.clip(2.2 - 2.2 * np.hypot((x - pu) / ru, (y - pv) / rv), 0, 1))
    much *= np.clip(near * 1.6 - 0.6, 0, 1) * 0.94
    return Image.fromarray(np.clip(c * (1 + (np.clip(clean / np.maximum(wide, 8), 0.8, 1.9) - 1) * much[..., None]), 0, 255).astype(np.uint8))


# Whose hair passes for a skin in the shade; and from where down (across, down) there are only locks in the picture
LOCKS = {"fsuit": ((0.34, 0.5, 0.9, 1), (0.69, 0.715, 0.615, 0.605)), "fguard": ((0.34, 0.46, 1), (0.83, 0.835, 0.585)), "m004": ((0, 1), (1, 1))}
# Whose hair is as light as its skin, in places
FAIR = {"f001", "fguard", "fparty", "fsuit", "m004"}


def cloth_on(name, small):
    """What a head wears that is in its picture: a beanie, the cap of an officer (blue), a collar (white)"""
    c = np.asarray(small, np.float32)
    v, u = np.mgrid[0:1024, 0:1024] / 1024
    if name in BEANIE:
        return v < np.interp(np.abs(u - 0.5), *BEANIE[name])
    if name == "mpolice":
        return (v > 0.53) & (u > 0.12) & (c[..., 2] > c[..., 0] * 1.05)
    return (v > 0.6) & (c.min(-1) > 90) & (np.ptp(c, -1) < 40) & (u > 0.35) if name == "m018" else np.zeros((1024, 1024), bool)


def lab(rgb):
    c = np.asarray(rgb, np.float32) / 255
    c = np.where(c > 0.04045, ((c + 0.055) / 1.055) ** 2.4, c / 12.92)
    x, y, z = (c @ np.array([[0.4124, 0.3576, 0.1805], [0.2126, 0.7152, 0.0722], [0.0193, 0.1192, 0.9505]], np.float32).T / np.array([0.95, 1, 1.09], np.float32)).transpose(2, 0, 1)
    f = [np.cbrt(np.maximum(v, 1e-6)) for v in (x, y, z)]
    return np.stack([116 * f[1] - 16, 500 * (f[0] - f[1]), 200 * (f[1] - f[2])], -1)


def main():
    source, out, only = sys.argv[1], sys.argv[2], sys.argv[3:]
    os.makedirs(out, exist_ok=True)
    total = 0
    for name, title in FOLDERS.items():
        if only and name not in only:
            continue
        folder = (glob.glob(os.path.join(source, "*", title)))[0]
        head = picture(folder, "head", "color").convert("RGB")
        # The color of its skin: the middle of the cheeks
        w, h = head.size
        cheek = lab(head.crop((int(w * 0.40), int(h * 0.36), int(w * 0.60), int(h * 0.44))).resize((64, 32)))
        skin = np.median(cheek.reshape(-1, 3), 0)
        files = []
        for part, kept in (("body", "body"), ("head", "head"), ("equipment", "gear"), ("hat", "hat")):
            color = picture(folder, part, "color")
            if not color:
                continue
            color = color.convert("RGB")
            color = covered(color, {"body": name}.get(part, f"{name}-{part}"))
            if part == "head":
                color = washed(color, name)
            near = name in NEAR.get(part, ())
            size = 2048 if near else 512 if part in ("equipment", "hat") else 1024
            bump, shine = picture(folder, part, "normal"), picture(folder, part, "specular")
            small = color.resize((1024, 1024), Image.LANCZOS)
            loose = 1.6 if part == "head" else 1      # nothing on a face looks like a skin and isn't one
            d = lab(small.filter(ImageFilter.GaussianBlur(1.5))) - skin
            # Shadow on a skin changes its lightness more than its hue
            is_skin = (np.abs(d[..., 1]) < 7.5 * loose) & (np.abs(d[..., 2]) < 9 * loose) & (np.abs(d[..., 0]) < 26)
            if part == "head" and name not in FAIR:
                # What is as light as a skin isn't dark hair, whatever its hue (a temple in the light, a neck)
                is_skin |= d[..., 0] > -16
            if part == "head" and name in LOCKS:
                # What is much darker and less red as well is hair: a shadow leaves a skin its red
                v, u = np.mgrid[0:1024, 0:1024] / 1024
                is_skin &= ((d[..., 0] > -15) | (d[..., 1] > -7)) & ((u < 0.34) | (v < np.interp(u, *LOCKS[name])))
            mask = Image.fromarray((is_skin * 255).astype(np.uint8)).filter(ImageFilter.MedianFilter(9)).filter(ImageFilter.GaussianBlur(1))
            n = np.asarray((bump.convert("RGB") if bump else Image.new("RGB", (64, 64), (128, 128, 255))).resize((1024, 1024), Image.LANCZOS)).copy()
            s = np.asarray((shine.convert("L") if shine else Image.new("L", (64, 64), 40)).resize((1024, 1024), Image.LANCZOS), np.float32)
            n[..., 2] = np.where(np.asarray(mask) > 127, 140 + s * 115 / 255, s * 115 / 255).astype(np.uint8)
            if part == "head":
                # Hair has no use for how much it shines: 0 to 0.2 is what is worn, then hair. A pixel between two others
                # has a value between theirs, and hair is what an edge can have
                rest = np.where(cloth_on(name, small), s * 50 / 255, 90 + s * 20 / 255)
                n[..., 2] = np.where((n[..., 2] >= 140) & ~cloth_on(name, small), n[..., 2], rest).astype(np.uint8)
            path = os.path.join(out, f"{name}-{kept}.jpg")
            color.resize((size, size), Image.LANCZOS).save(path, quality=80, optimize=True)
            files.append(path)
            path = os.path.join(out, f"{name}-{kept}-n.jpg")
            Image.fromarray(n).resize((size // 2, size // 2) if part != "body" or near else (512, 512), Image.LANCZOS).save(path, quality=86, subsampling=0, optimize=True)
            files.append(path)
        hair = picture(folder, "opacity", "color")
        if hair:
            strands = hair.convert("RGBA")
            # Between the strands: their color, not the black that was there, which the smaller levels would mix with it
            wide = np.asarray(strands, np.float32) / 255
            colors, much = wide[..., :3] * wide[..., 3:], np.ascontiguousarray(wide[..., 3])
            for reach in (4, 16, 64, 256):
                small = (max(1, much.shape[1] // reach), max(1, much.shape[0] // reach))
                spread = [np.asarray(Image.fromarray(c).resize(small, Image.BOX).resize(much.shape[::-1], Image.BILINEAR)) for c in (*(np.ascontiguousarray(c) for c in colors.transpose(2, 0, 1)), much)]
                there = np.minimum(spread[3] * 40, 1)[..., None] * (much[..., None] < 0.02)
                colors = np.where(there > 0.5, np.stack(spread[:3], -1) / np.maximum(spread[3], 1e-4)[..., None], colors).astype(np.float32)
                much = np.where(there[..., 0] > 0.5, 1, much).astype(np.float32)
            plain = np.where(wide[..., 3:] >= 0.02, wide[..., :3], np.clip(colors, 0, 1))
            # The tips have the color of the skin that was behind them: they keep their light, and get the hue of the locks
            lum = plain @ np.array([0.2126, 0.7152, 0.0722], np.float32)
            solid = plain[wide[..., 3] > 0.6].mean(0)
            hue = solid / max(float(solid @ np.array([0.2126, 0.7152, 0.0722])), 1e-3)
            thin = np.clip(1.25 - wide[..., 3] * 1.1, 0.35, 1)[..., None]
            plain = np.clip(plain + (np.minimum(lum, np.percentile(lum[wide[..., 3] > 0.6], 97))[..., None] * hue - plain) * thin, 0, 1)
            out_size = 1024 if name in NEAR["hair"] else 512
            path = os.path.join(out, f"{name}-hair.jpg")
            Image.fromarray((plain * 255).astype(np.uint8)).resize((out_size, out_size), Image.LANCZOS).save(path, quality=82, optimize=True)
            files.append(path)
            path = os.path.join(out, f"{name}-hair-n.jpg")
            strands.getchannel("A").resize((out_size, out_size), Image.LANCZOS).convert("RGB").save(path, quality=82, optimize=True)
            files.append(path)
        kb = sum(os.path.getsize(f) for f in files) / 1024
        total += kb
        print(f"{name}: {kb:.0f} kB, skin {skin.round()}")
    print(f"{total / 1024:.1f} MB")


main()
