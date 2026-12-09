#!/usr/bin/env python3
"""Rebuilds public/assets from the original public-domain / CC0 / OFL sources.

Dev tool only: the game never runs this. Needs Pillow, fonttools and brotli.
    python3 tools/assets.py [download-cache-dir]
To add a backdrop for a new age, append a row to BACKDROPS and copy the printed
`ground` / `tone` values into BACKDROPS in public/art.js.
"""
import os, re, subprocess, sys, zipfile
from PIL import Image, ImageFilter, ImageStat

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'public', 'assets')
CACHE = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'tools', '.cache')
os.makedirs(OUT, exist_ok=True)
os.makedirs(CACHE, exist_ok=True)
Image.MAX_IMAGE_PIXELS = None


def fetch(url, name):
    path = os.path.join(CACHE, name)
    if not os.path.exists(path) or os.path.getsize(path) < 1000:
        subprocess.run(['curl', '-sS', '-L', '-m', '240', '-A', 'asset-fetch/1.0', '-o', path, url], check=True)
    return path


import numpy as np


def paint_color(im, seed, colors=40):
    """Paint a colour photograph while keeping its colours: flat brushy patches, stroke texture, inked edges."""
    h, w = im.height, im.width
    rng = np.random.default_rng(seed)
    def noise(sx, sy=None):
        small = rng.random((max(2, h // (sy or sx)), max(2, w // sx)))
        return np.asarray(Image.fromarray((small * 255).astype('uint8')).resize((w, h), Image.BICUBIC), float) / 255
    img = im.filter(ImageFilter.MedianFilter(7)).quantize(colors=colors, method=Image.Quantize.MEDIANCUT).convert('RGB').filter(ImageFilter.MedianFilter(3))
    rgb = np.asarray(img, float)
    rgb *= (1 + (noise(18, 2) - 0.5) * 0.12 + (noise(3) - 0.5) * 0.06)[..., None]   # horizontal strokes + bristle grain
    rgb = rgb * 0.92 + np.array([255, 236, 205]) * 0.08                               # a little warm varnish
    edges = np.asarray(img.convert('L').filter(ImageFilter.FIND_EDGES).filter(ImageFilter.GaussianBlur(1.2)), float) / 255
    rgb *= (1 - np.clip(edges * 1.6, 0, 0.35))[..., None]
    return Image.fromarray(np.clip(rgb, 0, 255).astype('uint8'))


def paint(im, stops, seed):
    """Turn a (public-domain) photograph into a painting: clouds painted into the blank photo sky,
    brush-like colour patches, directional stroke texture, a period colour palette, and soft inked edges."""
    L = np.asarray(im.convert('L'), float) / 255
    lo, hi = np.percentile(L, 2), np.percentile(L, 98)
    L = np.clip((L - lo) / max(1e-3, hi - lo), 0, 1)
    h, w = L.shape
    rng = np.random.default_rng(seed)
    def noise(sx, sy=None):
        small = rng.random((max(2, h // (sy or sx)), max(2, w // sx)))
        return np.asarray(Image.fromarray((small * 255).astype('uint8')).resize((w, h), Image.BICUBIC), float) / 255
    clouds = 0.55 * noise(220) + 0.3 * noise(70) + 0.15 * noise(24)
    sky = np.clip((L - 0.72) / 0.2, 0, 1)                      # near-white photo sky gets painted clouds
    L = L * (1 - sky) + (0.38 + 0.6 * clouds) * sky
    img = Image.fromarray((L * 255).astype('uint8')).filter(ImageFilter.MedianFilter(5)).filter(ImageFilter.ModeFilter(7))
    L = np.asarray(img, float) / 255 + (noise(18, 2) - 0.5) * 0.09 + (noise(3) - 0.5) * 0.04   # horizontal strokes + bristle grain
    L = np.clip(L, 0, 1)
    pos = [q for q, _ in stops]
    rgb = np.stack([np.interp(L, pos, [int(c[1 + 2 * i:3 + 2 * i], 16) for _, c in stops]) for i in range(3)], -1)
    edges = np.asarray(img.filter(ImageFilter.FIND_EDGES).filter(ImageFilter.GaussianBlur(1.2)), float) / 255
    rgb *= (1 - np.clip(edges * 1.6, 0, 0.35))[..., None]
    return Image.fromarray(np.clip(rgb, 0, 255).astype('uint8'))


PALETTES = {   # dark -> light
    'mud':  [(0, '#17150f'), (0.3, '#3b3628'), (0.55, '#6b6448'), (0.78, '#a59a76'), (1, '#d9cfb0')],
    'fire': [(0, '#140c08'), (0.25, '#3a2116'), (0.5, '#7a3d20'), (0.72, '#c8692c'), (0.88, '#e9a45a'), (1, '#f6d9a8')],
}


# One painting per age from The Metropolitan Museum of Art Open Access (CC0); the Atomic Age photo is NASA's and the
# Information Age and Near Future photos are Carol M. Highsmith's (all public domain).
# (file, Met image path or full URL, left, right, top, ground[, palette]): a palette means the source is a photograph to be painted ('color' keeps its colours); crop fractions; `ground` is the
# row that sits on the battlefield's horizon line, everything below it is hidden by the ground.
MET = 'https://images.metmuseum.org/CRDImages/'
BACKDROPS = [
    ('bg0.jpg', 'dp/original/DP805929.jpg', 0.022, 0.978, 0.05, 0.70),   # Lear, Mount Olympus from Larissa
    ('bg1.jpg', 'ep/original/DP-14274-007.jpg', 0.03, 0.99, 0.015, 0.46),  # Coubertin, Halt of Caravans at the Wells of Saba
    ('bg2.jpg', 'ad/original/DT1540.jpg',   0.012, 0.988, 0.02, 0.61),   # Church, The Parthenon
    ('bg3.jpg', 'ep/original/DP169445.jpg', 0.02,  0.98,  0.02, 0.68),   # Coignet, View of Beirut
    ('bg4.jpg', 'ep/original/DP145936.jpg', 0.01,  0.99,  0.03, 0.76),   # van Goyen, Castle by a River
    ('bg5.jpg', 'ep/original/DP226145.jpg', 0.01,  0.99,  0.02, 0.66),   # Claude Lorrain, The Trojan Women Setting Fire to Their Fleet
    ('bg6.jpg', 'ad/original/DT2892.jpg',   0.01,  0.99,  0.02, 0.73),   # George Inness, Delaware Water Gap
    ('bg7.jpg', 'ph/original/DP274772.jpg', 0.03,  0.97,  0.03, 0.62, 'mud'),   # George N. Barnard, Ruins of Mrs. Henry's House, Bull Run (photo, painted)
    ('bg8.jpg', 'ph/original/DT1172.jpg',   0.02,  0.975, 0.1, 0.745, 'fire'),  # Alexander Gardner, Ruins of Gallego Flour Mills, Richmond (photo, painted)
    ('bg9.jpg', 'https://images-assets.nasa.gov/image/s65-50774/s65-50774~orig.jpg', 0.0, 1.0, 0.0, 0.74, 'color'),  # NASA, launch of Gemini 5 from Pad 19, 1965 (photo, painted)
    ('bg10.jpg', 'https://tile.loc.gov/image-services/iiif/service:pnp:highsm:12900:12921/full/full/0/default.jpg', 0.0, 1.0, 0.0, 0.615, 'color', 120),  # Carol M. Highsmith, Skyline, Houston, Texas (Library of Congress, public domain; photo, painted)
    ('bg11.jpg', 'https://tile.loc.gov/image-services/iiif/service:pnp:highsm:22900:22929/full/full/0/default.jpg', 0.0, 1.0, 0.0, 0.68, 'color', 120),  # Carol M. Highsmith, Wind turbines in the California desert (Library of Congress, public domain; photo, painted)
]
for name, src, l, r, t, g, *style in BACKDROPS:
    if os.environ.get('ONLY') and name != os.environ['ONLY']:   # e.g. ONLY=bg10.jpg rebuilds one backdrop
        continue
    url = src if src.startswith('http') else MET + src   # NASA and Library of Congress images are given as full URLs
    im = Image.open(fetch(url, 'web_' + re.sub(r'\W+', '_', src)[-70:] if src.startswith('http') else 'met_' + os.path.basename(src))).convert('RGB')
    W, H = im.size
    above = (g - t) * H
    im = im.crop((int(l * W), int(t * H), int(r * W), int(min(H, g * H + 0.05 * above))))
    k = min(1, 1000 / above)                      # horizon about 1000px below the top; never upscale
    im = im.resize((round(im.width * k), round(im.height * k)), Image.LANCZOS)
    ground = round(above * k)
    if style:
        im = paint_color(im, seed=len(name), colors=style[1] if len(style) > 1 else 40) if style[0] == 'color' else paint(im, PALETTES[style[0]], seed=len(name) * 7 + int(g * 1000))
    tone = ImageStat.Stat(im.crop((0, ground - 30, im.width, ground))).mean
    im.save(os.path.join(OUT, name), quality=84, optimize=True, progressive=True)
    print(f"{name}: w {im.width}, h {im.height}, ground {ground}, tone #{''.join('%02x' % round(c) for c in tone)}")

# CC0 textures from ambientCG.
TEXTURES = [('ground.jpg', 'Ground102'), ('wall_layered.jpg', 'Bricks083'), ('wall_block.jpg', 'Bricks084'),
            ('wall_ashlar.jpg', 'Bricks008'), ('wall_rough.jpg', 'Bricks089'), ('wall_mixed.jpg', 'Bricks100')]
for name, asset in TEXTURES:
    z = zipfile.ZipFile(fetch(f'https://ambientcg.com/get?file={asset}_1K-JPG.zip', asset + '.zip'))
    with z.open(next(n for n in z.namelist() if n.endswith('Color.jpg'))) as f:
        Image.open(f).convert('RGB').resize((512, 512), Image.LANCZOS).save(os.path.join(OUT, name), quality=82, optimize=True)
    print(name)

# Paper grain: keep only the fibre texture of Paper001, amplified, on a flat mid tone.
z = zipfile.ZipFile(fetch('https://ambientcg.com/get?file=Paper001_1K-JPG.zip', 'Paper001.zip'))
with z.open(next(n for n in z.namelist() if n.endswith('Color.jpg'))) as f:
    g = Image.open(f).convert('L').resize((512, 512), Image.LANCZOS)
mean = ImageStat.Stat(g).mean[0]
g = g.filter(ImageFilter.GaussianBlur(0.6)).point(lambda v: max(0, min(255, 244 + (v - mean) * 2.2)))
Image.merge('RGB', (g, g.point(lambda v: v * 0.975), g.point(lambda v: v * 0.92))).save(os.path.join(OUT, 'paper.jpg'), quality=85)
print('paper.jpg')

# Fonts (SIL Open Font License) from github.com/google/fonts, cut down to Latin text.
from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer
GF = 'https://raw.githubusercontent.com/google/fonts/main/ofl/'
FONTS = [('cormorant-600.woff2', 'cormorantgaramond/CormorantGaramond%5Bwght%5D.ttf', 600),
         ('cormorant-500i.woff2', 'cormorantgaramond/CormorantGaramond-Italic%5Bwght%5D.ttf', 500),
         ('barlow-500.woff2', 'barlowsemicondensed/BarlowSemiCondensed-Medium.ttf', None),
         ('barlow-600.woff2', 'barlowsemicondensed/BarlowSemiCondensed-SemiBold.ttf', None)]
for name, src, wght in FONTS:
    font = TTFont(fetch(GF + src, 'font_' + name + '.ttf'))
    if wght:
        font = instancer.instantiateVariableFont(font, {'wght': wght})
    opts = subset.Options()
    opts.flavor = 'woff2'
    opts.layout_features = ['kern', 'liga', 'smcp', 'c2sc', 'lnum', 'tnum', 'onum']
    s = subset.Subsetter(opts)
    s.populate(unicodes=list(range(0x20, 0x7f)) + list(range(0xa0, 0x100)) + [0x2013, 0x2014, 0x2018, 0x2019, 0x201c, 0x201d, 0x2026, 0x2116, 0x2192, 0x2212, 0x266a])
    s.subset(font)
    font.flavor = 'woff2'
    font.save(os.path.join(OUT, name))
    print(name, os.path.getsize(os.path.join(OUT, name)) // 1024, 'KB')
for fam in ('cormorantgaramond', 'barlowsemicondensed'):
    os.replace(fetch(GF + fam + '/OFL.txt', fam + '-OFL.txt'), os.path.join(OUT, fam + '-OFL.txt'))
