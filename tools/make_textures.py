"""Surface textures of the game, made from noise (no photographs, no third-party data): `python3 tools/make_textures.py`.

Needs numpy and Pillow. Every texture tiles. Output, all in public/textures:
  concrete.webp   R, G: surface normal (0.5 = flat), B: tone (stains, pores, fine grain), for the floor and the wall
  metal.webp      R: brushed lines, G: smudges and wear, B: fine scratches, for the robot and the steel props
"""
from pathlib import Path

import numpy as np
from PIL import Image

N = 1024
OUT = Path(__file__).resolve().parent.parent / "public" / "textures"
rng = np.random.default_rng(7)
fy = np.fft.fftfreq(N)[:, None] * N
fx = np.fft.fftfreq(N)[None, :] * N


def unit(a: np.ndarray) -> np.ndarray:
    """Centre on 0 with a standard deviation of 1."""
    a = np.nan_to_num(a)
    return (a - a.mean()) / a.std()


def noise(low: float, high: float, slope: float = 1.0, sx: float = 1.0, sy: float = 1.0) -> np.ndarray:
    """Tiling noise whose waves per tile lie between `low` and `high`; `sx`, `sy` stretch it."""
    r = np.hypot(fx * sx, fy * sy)
    amp = np.where((r >= low) & (r <= high), 1.0 / np.maximum(r, 1e-6) ** slope, 0.0)
    return unit(np.fft.ifft2(np.fft.fft2(rng.standard_normal((N, N))) * amp).real)


def blur(a: np.ndarray, s: float) -> np.ndarray:
    k = np.exp(-2 * (np.pi * s / N) ** 2 * (fx**2 + fy**2))
    return np.fft.ifft2(np.fft.fft2(a) * k).real


def step(a: np.ndarray, lo: float, hi: float) -> np.ndarray:
    t = np.clip((a - lo) / (hi - lo), 0, 1)
    return t * t * (3 - 2 * t)


def pits(count: int, rmin: float, rmax: float) -> np.ndarray:
    """Round pores, 0..1 deep."""
    out = np.zeros((N, N))
    for _ in range(count):
        r = rmin + (rmax - rmin) * rng.random() ** 3
        cx, cy = rng.random(2) * N
        w = int(np.ceil(r)) + 1
        ys, xs = np.arange(int(cy) - w, int(cy) + w + 1), np.arange(int(cx) - w, int(cx) + w + 1)
        ecc = 0.7 + 0.6 * rng.random()
        d = np.hypot((xs[None] - cx) * ecc, ys[:, None] - cy) / r
        ix = np.ix_(ys % N, xs % N)
        out[ix] = np.maximum(out[ix], np.clip(1 - d**2, 0, 1) * (0.4 + 0.6 * rng.random()))
    return out


def scratches(count: int, lmin: float, lmax: float, angle: float, spread: float, width: float = 0.6) -> np.ndarray:
    """Thin, slightly bent lines, 0..1."""
    out = np.zeros((N, N))
    for _ in range(count):
        a = angle + spread * rng.standard_normal()
        n = int(lmin + (lmax - lmin) * rng.random() ** 2)
        t = np.arange(n * 2) / 2
        bend = rng.standard_normal() * 0.0006
        x0, y0 = rng.random(2) * N
        x = x0 + t * np.cos(a) - bend * t**2 * np.sin(a)
        y = y0 + t * np.sin(a) + bend * t**2 * np.cos(a)
        fade = np.sin(np.pi * np.clip((t + 0.5) / n, 0, 1)).clip(0) ** 0.5 * (0.25 + 0.75 * rng.random())
        np.maximum.at(out, (y.astype(int) % N, x.astype(int) % N), fade)
    return np.clip(blur(out, width) * 1.8, 0, 1)


def save(name: str, r: np.ndarray, g: np.ndarray, b: np.ndarray, quality: int) -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    img = np.clip(np.stack([r, g, b], -1) * 255 + 0.5, 0, 255).astype(np.uint8)
    path = OUT / name
    Image.fromarray(img).save(path, quality=quality, method=6)
    print(path.name, path.stat().st_size // 1024, "kB")


def concrete() -> None:
    clouds = noise(1, 12, 1.5)
    trowel = noise(3, 60, 1.2, sx=0.45)
    grain = noise(120, 480, 0.3)
    sand = noise(40, 160, 0.6)
    pores = pits(1500, 0.9, 5.0)
    marks = scratches(80, 30, 260, 0.35, 0.9)
    # a few hairline cracks: where a slow noise crosses zero, broken up by another one
    line = np.abs(noise(2, 26, 1.7))
    crack = (1 - step(line, 0.0, 0.016)) * step(noise(1, 5, 1), 0.9, 1.5)
    height = 0.5 * trowel + 0.16 * grain + 0.2 * sand - 4.0 * pores - 0.8 * marks - 2.0 * crack
    k = 0.055
    nx = (np.roll(height, 1, 1) - np.roll(height, -1, 1)) * k
    ny = (np.roll(height, 1, 0) - np.roll(height, -1, 0)) * k
    tone = 0.56 + 0.075 * clouds + 0.03 * trowel + 0.022 * grain + 0.02 * sand
    tone -= 0.3 * pores + 0.28 * crack - 0.07 * marks
    # old stains with a darker rim
    s = noise(2, 14, 1.8)
    tone -= 0.05 * step(s, 0.9, 1.1) + 0.07 * np.exp(-(((s - 1.0) / 0.07) ** 2))
    save("concrete.webp", 0.5 + nx, 0.5 + ny, tone, 86)


def metal() -> None:
    lines = noise(40, 500, 0.3, sx=40) * 0.7 + noise(8, 120, 0.5, sx=16) * 0.3
    smudge = 0.6 * noise(1, 14, 1.4) + 0.4 * noise(8, 90, 1.0)
    fine = scratches(700, 15, 220, 0.0, 1.2, 0.45)
    save("metal.webp", 0.5 + 0.16 * unit(lines), 0.5 + 0.17 * unit(smudge), fine, 84)


concrete()
metal()
