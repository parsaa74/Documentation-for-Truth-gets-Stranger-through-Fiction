"""Generate deterministic racecourse grass albedo and height textures."""
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

SIZE = 512
SEED = 1907
OUTPUT = Path(__file__).resolve().parents[1] / "assets" / "textures"


def main():
    rng = np.random.default_rng(SEED)
    y, x = np.mgrid[0:SIZE, 0:SIZE]
    # Periodic broad variation avoids obvious seams when the texture repeats.
    broad = (
        np.sin(x / SIZE * np.pi * 6 + .7)
        + np.sin(y / SIZE * np.pi * 8 + 1.8)
        + .55 * np.sin((x + y) / SIZE * np.pi * 12)
    ) / 2.55
    fine = rng.normal(0, 1, (SIZE, SIZE))
    fine_image = Image.fromarray(np.uint8(np.clip(fine * 30 + 128, 0, 255))).filter(ImageFilter.GaussianBlur(1.1))
    fine = (np.asarray(fine_image, dtype=np.float32) - 128) / 36
    # Alternating mowing bands run with the course, but remain deliberately subtle.
    mowing = np.sin(y / SIZE * np.pi * 8) * .45
    value = broad * .42 + fine * .38 + mowing * .2
    base = np.empty((SIZE, SIZE, 3), dtype=np.float32)
    base[..., 0] = 61 + value * 13
    base[..., 1] = 91 + value * 19
    base[..., 2] = 48 + value * 10
    albedo = Image.fromarray(np.uint8(np.clip(base, 0, 255)), "RGB")

    # Fine blades break up the surface at walking distance.
    draw = ImageDraw.Draw(albedo, "RGBA")
    height = Image.fromarray(np.uint8(np.clip(126 + value * 34, 0, 255)), "L")
    height_draw = ImageDraw.Draw(height)
    for _ in range(7200):
        px = int(rng.integers(0, SIZE)); py = int(rng.integers(0, SIZE))
        length = int(rng.integers(2, 7)); lean = int(rng.integers(-1, 2))
        light = bool(rng.integers(0, 2))
        color = (107, 137, 73, int(rng.integers(25, 80))) if light else (20, 48, 25, int(rng.integers(22, 70)))
        draw.line((px, py, px + lean, py - length), fill=color, width=1)
        height_draw.line((px, py, px + lean, py - length), fill=int(rng.integers(105, 162)), width=1)

    # Alpha-cutout tuft used by crossed instanced cards. Each tapered polygon is
    # generated here rather than relying on a downloaded grass photograph.
    tuft_size = 512
    tuft = Image.new("L", (tuft_size, tuft_size), 0)
    tuft_draw = ImageDraw.Draw(tuft)
    tuft_rng = np.random.default_rng(SEED + 1)
    for blade in range(19):
        base_x = float(tuft_rng.uniform(72, 440))
        base_y = float(tuft_rng.uniform(472, 520))
        blade_height = float(tuft_rng.uniform(190, 455))
        lean = float(tuft_rng.uniform(-115, 115))
        width = float(tuft_rng.uniform(8, 22))
        tip_x = np.clip(base_x + lean, 8, tuft_size - 8)
        tip_y = max(8, base_y - blade_height)
        middle_x = base_x + lean * .55
        middle_y = base_y - blade_height * .55
        points = [
            (base_x - width, base_y),
            (middle_x - width * .58, middle_y),
            (tip_x, tip_y),
            (middle_x + width * .42, middle_y),
            (base_x + width, base_y),
        ]
        tuft_draw.polygon(points, fill=int(tuft_rng.integers(210, 256)))
    tuft = tuft.filter(ImageFilter.GaussianBlur(.65))

    OUTPUT.mkdir(parents=True, exist_ok=True)
    albedo.save(OUTPUT / "racecourse-grass.jpg", quality=90, subsampling=1, optimize=True)
    height.save(OUTPUT / "racecourse-grass-height.jpg", quality=88, optimize=True)
    tuft.save(OUTPUT / "racecourse-tuft-alpha.png", optimize=True)
    print(OUTPUT / "racecourse-grass.jpg")
    print(OUTPUT / "racecourse-grass-height.jpg")
    print(OUTPUT / "racecourse-tuft-alpha.png")


if __name__ == "__main__":
    main()
