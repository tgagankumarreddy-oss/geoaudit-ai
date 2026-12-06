from __future__ import annotations

import math
import random
from pathlib import Path
from typing import Optional

from PIL import Image, ImageChops, ImageDraw, ImageEnhance, ImageFilter

WIDTH = 800
HEIGHT = 600
DEFAULT_SAMPLES_DIR = Path(__file__).resolve().parents[2] / "static" / "samples"


def _make_noise_layer(
    rng: random.Random,
    grid_w: int,
    grid_h: int,
    low: int = 105,
    high: int = 150,
) -> Image.Image:
    """Create a smooth grayscale grain layer upscaled to orthophoto dimensions."""
    raw = bytes(rng.randint(low, high) for _ in range(grid_w * grid_h))
    patch = Image.frombytes("L", (grid_w, grid_h), raw)
    return patch.resize((WIDTH, HEIGHT), Image.Resampling.BICUBIC)


def _apply_orthophoto_grain(img: Image.Image, rng: random.Random) -> Image.Image:
    """Blend multi-scale terrain grain into an RGB image for satellite realism."""
    coarse = _make_noise_layer(rng, 100, 75, low=112, high=144)
    fine = _make_noise_layer(rng, 400, 300, low=116, high=140)
    combined = Image.blend(coarse, fine, 0.45).convert("RGB")
    overlay = ImageChops.overlay(img, combined)
    return Image.blend(img, overlay, 0.55)


def _draw_coordinate_ticks(draw: ImageDraw.ImageDraw) -> None:
    """Draw subtle orthophoto edge registration ticks."""
    tick_color = (226, 232, 240)
    for x in range(80, WIDTH, 80):
        draw.line([(x, 0), (x, 8)], fill=tick_color, width=1)
        draw.line([(x, HEIGHT - 8), (x, HEIGHT)], fill=tick_color, width=1)
    for y in range(60, HEIGHT, 60):
        draw.line([(0, y), (8, y)], fill=tick_color, width=1)
        draw.line([(WIDTH - 8, y), (WIDTH, y)], fill=tick_color, width=1)


def _draw_canopy_crown(
    draw: ImageDraw.ImageDraw,
    rng: random.Random,
    cx: float,
    cy: float,
    radius: float,
    palette: list[tuple[int, int, int]],
) -> None:
    """Draw a top-down tree crown with SE shadow and multi-lobe highlights."""
    # SE cast shadow
    sx, sy = cx + radius * 0.35, cy + radius * 0.35
    draw.ellipse(
        [sx - radius, sy - radius, sx + radius, sy + radius],
        fill=(18, 34, 24),
    )
    base_color = rng.choice(palette)
    draw.ellipse(
        [cx - radius, cy - radius, cx + radius, cy + radius],
        fill=base_color,
    )
    # Sunlit NW highlight cluster
    hl = (
        min(255, base_color[0] + 18),
        min(255, base_color[1] + 22),
        min(255, base_color[2] + 12),
    )
    hr = radius * 0.55
    draw.ellipse(
        [cx - hr - radius * 0.18, cy - hr - radius * 0.18, cx + hr - radius * 0.18, cy + hr - radius * 0.18],
        fill=hl,
    )


def _draw_rooftop(
    draw: ImageDraw.ImageDraw,
    x1: int,
    y1: int,
    x2: int,
    y2: int,
    roof_rgb: tuple[int, int, int],
    parapet_rgb: tuple[int, int, int] = (235, 238, 242),
    shadow_dx: int = 9,
    shadow_dy: int = 9,
) -> None:
    """Draw an orthophoto building roof with SE cast shadow and rooftop details."""
    draw.polygon(
        [
            (x2, y1),
            (x2 + shadow_dx, y1 + shadow_dy),
            (x2 + shadow_dx, y2 + shadow_dy),
            (x1 + shadow_dx, y2 + shadow_dy),
            (x1, y2),
        ],
        fill=(30, 35, 38),
    )
    draw.rectangle([x1, y1, x2, y2], fill=roof_rgb, outline=parapet_rgb, width=2)
    # Interior rooftop equipment / skylight detail
    w, h = x2 - x1, y2 - y1
    if w >= 28 and h >= 22:
        draw.rectangle(
            [x1 + 7, y1 + 7, x1 + max(14, w // 3), y1 + max(13, h // 3)],
            fill=(165, 173, 182),
            outline=(118, 126, 136),
            width=1,
        )


def _generate_lb01(out_dir: Path) -> None:
    """LB-01: Hussain Sagar Lakebed Buffer — Illegal Construction inside [0.34, 0.36, 0.64, 0.66]."""
    rng = random.Random(101)
    base = Image.new("RGB", (WIDTH, HEIGHT), (68, 102, 62))
    draw = ImageDraw.Draw(base)

    # Vegetated buffer base patches
    for _ in range(90):
        px, py = rng.randint(150, WIDTH), rng.randint(0, HEIGHT)
        rw, rh = rng.randint(25, 75), rng.randint(20, 60)
        tone = rng.choice([(60, 96, 55), (78, 110, 64), (86, 114, 68), (52, 84, 48)])
        draw.ellipse([px - rw, py - rh, px + rw, py + rh], fill=tone)

    # Shoreline polygon on left (with pale silt littoral edge)
    shore_pts = [
        (0, 0),
        (225, 0),
        (205, 110),
        (235, 220),
        (210, 340),
        (240, 470),
        (195, HEIGHT),
        (0, HEIGHT),
    ]
    silt_pts = [(x + 14, y) if 0 < x < WIDTH else (x, y) for (x, y) in shore_pts]
    draw.polygon(silt_pts, fill=(142, 138, 108))
    draw.polygon(shore_pts, fill=(24, 92, 118))

    # Deep water gradient & wind ripples
    draw.polygon(
        [(0, 0), (165, 0), (145, 180), (170, 360), (135, HEIGHT), (0, HEIGHT)],
        fill=(18, 72, 98),
    )
    for _ in range(55):
        wx = rng.randint(10, 185)
        wy = rng.randint(15, HEIGHT - 15)
        draw.line([(wx, wy), (wx + rng.randint(12, 32), wy + 1)], fill=(45, 122, 148), width=1)

    # Narrow perimeter trail on far right
    draw.line([(650, 0), (630, 210), (665, 430), (640, HEIGHT)], fill=(146, 136, 112), width=6)

    # Natural shrub/tree clusters in buffer
    canopy_palette = [(42, 86, 46), (54, 102, 52), (65, 112, 58), (36, 74, 40)]
    for _ in range(135):
        tx = rng.randint(238, WIDTH - 15)
        ty = rng.randint(15, HEIGHT - 15)
        _draw_canopy_crown(draw, rng, tx, ty, rng.uniform(7, 15), canopy_palette)

    before_img = _apply_orthophoto_grain(base, random.Random(1011))
    _draw_coordinate_ticks(ImageDraw.Draw(before_img))
    before_img.save(out_dir / "LB-01_before.png", format="PNG")

    # AFTER: Illegal concrete multi-wing complex + cleared earth pad in [0.34, 0.36, 0.64, 0.66]
    # Pixel box: x 272..512, y 216..396
    after_base = base.copy()
    adraw = ImageDraw.Draw(after_base)

    # Dirt access road entering from right boundary
    adraw.polygon(
        [(505, 290), (800, 270), (800, 315), (505, 330)],
        fill=(178, 154, 118),
    )
    # Cleared earth & gravel staging pad
    adraw.polygon(
        [(272, 224), (508, 216), (512, 392), (278, 396)],
        fill=(192, 174, 142),
        outline=(150, 134, 104),
    )
    # Compacted concrete apron inside pad
    adraw.rectangle([292, 238, 492, 376], fill=(166, 168, 170))

    # Multi-wing concrete building complex (unmistakable pale roofs + crisp dark shadows)
    _draw_rooftop(adraw, 304, 246, 476, 296, roof_rgb=(224, 228, 232))
    _draw_rooftop(adraw, 304, 296, 362, 366, roof_rgb=(216, 220, 225))
    _draw_rooftop(adraw, 412, 306, 478, 366, roof_rgb=(208, 214, 222))
    # Pale blue temporary construction roof / material staging shed
    _draw_rooftop(adraw, 372, 326, 404, 358, roof_rgb=(72, 132, 188), shadow_dx=5, shadow_dy=5)

    after_img = _apply_orthophoto_grain(after_base, random.Random(1012))
    _draw_coordinate_ticks(ImageDraw.Draw(after_img))
    after_img.save(out_dir / "LB-01_after.png", format="PNG")


def _generate_rf02(out_dir: Path) -> None:
    """RF-02: Nallamala Reserved Forest Corridor — Forest Clearing inside [0.26, 0.28, 0.62, 0.65]."""
    rng = random.Random(202)
    base = Image.new("RGB", (WIDTH, HEIGHT), (32, 62, 34))
    draw = ImageDraw.Draw(base)

    # Undergrowth variation
    for _ in range(110):
        px, py = rng.randint(0, WIDTH), rng.randint(0, HEIGHT)
        rw, rh = rng.randint(35, 95), rng.randint(30, 80)
        tone = rng.choice([(28, 56, 30), (38, 72, 36), (46, 80, 40), (24, 48, 26)])
        draw.ellipse([px - rw, py - rh, px + rw, py + rh], fill=tone)

    # Narrow winding forest trail
    trail_pts = [(0, 480), (170, 430), (380, 460), (610, 410), (WIDTH, 435)]
    draw.line(trail_pts, fill=(108, 92, 68), width=7)

    # Dense forest canopy across whole frame
    canopy_palette = [
        (34, 78, 38),
        (44, 92, 44),
        (52, 102, 48),
        (28, 66, 32),
        (58, 96, 44),
    ]
    for _ in range(580):
        cx = rng.randint(0, WIDTH)
        cy = rng.randint(0, HEIGHT)
        # Keep trail slightly visible
        if 425 <= cy <= 465 and rng.random() < 0.55:
            continue
        _draw_canopy_crown(draw, rng, cx, cy, rng.uniform(9, 20), canopy_palette)

    before_img = _apply_orthophoto_grain(base, random.Random(2021))
    _draw_coordinate_ticks(ImageDraw.Draw(before_img))
    before_img.save(out_dir / "RF-02_before.png", format="PNG")

    # AFTER: Stark brown/ochre deforested clearing + felled timber + tracks in [0.26, 0.28, 0.62, 0.65]
    # Pixel box: x 208..496, y 168..390
    after_base = base.copy()
    adraw = ImageDraw.Draw(after_base)

    clearing_poly = [
        (215, 195),
        (310, 170),
        (455, 178),
        (494, 255),
        (482, 372),
        (350, 388),
        (228, 376),
        (208, 285),
    ]
    adraw.polygon(clearing_poly, fill=(154, 114, 72), outline=(112, 82, 50))

    # Exposed ochre / red-earth excavation patches
    for _ in range(28):
        ex = rng.randint(235, 465)
        ey = rng.randint(195, 360)
        erx, ery = rng.randint(16, 42), rng.randint(12, 30)
        earth = rng.choice([(172, 128, 82), (138, 98, 60), (186, 146, 98)])
        adraw.ellipse([ex - erx, ey - ery, ex + erx, ey + ery], fill=earth)

    # Skidder / bulldozer tracks cutting into clearing from trail
    adraw.line([(360, 455), (345, 325), (290, 235)], fill=(96, 68, 42), width=6)
    adraw.line([(372, 455), (357, 325), (302, 235)], fill=(96, 68, 42), width=6)
    adraw.line([(352, 320), (445, 250)], fill=(104, 74, 46), width=5)

    # Felled timber logs & dark stumps
    for lx, ly, angle in [
        (250, 225, 0.2),
        (255, 235, 0.18),
        (260, 245, 0.22),
        (405, 295, -0.3),
        (410, 306, -0.28),
        (414, 317, -0.32),
        (305, 330, 0.05),
        (308, 340, 0.06),
    ]:
        dx, dy = math.cos(angle) * 42, math.sin(angle) * 42
        adraw.line([(lx, ly), (lx + dx, ly + dy)], fill=(78, 52, 32), width=4)
        adraw.line([(lx, ly - 1), (lx + dx, ly + dy - 1)], fill=(122, 88, 56), width=2)

    for _ in range(22):
        sx, sy = rng.randint(235, 470), rng.randint(195, 365)
        adraw.ellipse([sx - 3, sy - 3, sx + 3, sy + 3], fill=(64, 42, 24))

    after_img = _apply_orthophoto_grain(after_base, random.Random(2022))
    _draw_coordinate_ticks(ImageDraw.Draw(after_img))
    after_img.save(out_dir / "RF-02_after.png", format="PNG")


def _generate_fp03(out_dir: Path) -> None:
    """FP-03: Godavari Riverine Floodplain Zone — Flood Damage inside [0.28, 0.24, 0.72, 0.74]."""
    rng = random.Random(303)
    base = Image.new("RGB", (WIDTH, HEIGHT), (84, 118, 66))
    draw = ImageDraw.Draw(base)

    # Agricultural green plots on right/bottom
    for gx in range(200, WIDTH, 95):
        for gy in range(0, HEIGHT, 85):
            tone = rng.choice([(76, 114, 58), (94, 128, 70), (68, 104, 54), (104, 134, 76)])
            draw.rectangle([gx + 2, gy + 2, gx + 91, gy + 81], fill=tone, outline=(66, 94, 50))

    # Calm river channel along left edge
    river_pts = [(0, 0), (190, 0), (165, 160), (185, 340), (155, 510), (180, HEIGHT), (0, HEIGHT)]
    draw.polygon([(x + 12, y) if x > 0 else (x, y) for (x, y) in river_pts], fill=(158, 146, 116))
    draw.polygon(river_pts, fill=(32, 106, 132))

    # Organized riverside settlement roads
    for ry in [165, 295, 425]:
        draw.rectangle([220, ry, 680, ry + 14], fill=(128, 130, 132))
    for rx in [235, 395, 560]:
        draw.rectangle([rx, 130, rx + 14, 460], fill=(128, 130, 132))

    # Riverside residential blocks (neat terracotta, slate, and white roofs)
    houses = [
        (262, 188, 308, 224, (194, 108, 82)),
        (322, 190, 376, 228, (212, 214, 218)),
        (262, 240, 314, 280, (186, 102, 78)),
        (328, 242, 380, 282, (164, 174, 184)),
        (422, 188, 476, 226, (206, 210, 214)),
        (490, 192, 544, 228, (190, 104, 80)),
        (424, 242, 480, 282, (200, 204, 210)),
        (494, 244, 546, 282, (182, 98, 76)),
        (264, 322, 316, 360, (208, 212, 216)),
        (330, 324, 382, 364, (192, 106, 82)),
        (264, 376, 318, 412, (172, 180, 190)),
        (332, 378, 382, 414, (204, 208, 212)),
        (424, 324, 480, 362, (192, 108, 84)),
        (494, 322, 548, 364, (214, 216, 220)),
        (426, 376, 482, 414, (186, 102, 78)),
        (496, 378, 548, 412, (168, 178, 188)),
        # Outer unaffected homes on right
        (590, 192, 648, 232, (210, 214, 218)),
        (592, 324, 648, 364, (190, 106, 82)),
    ]
    for x1, y1, x2, y2, color in houses:
        _draw_rooftop(draw, x1, y1, x2, y2, roof_rgb=color, shadow_dx=5, shadow_dy=5)

    # Courtyard trees
    for _ in range(70):
        tx, ty = rng.randint(200, WIDTH - 20), rng.randint(15, HEIGHT - 15)
        if 240 <= tx <= 565 and 160 <= ty <= 435 and rng.random() < 0.7:
            continue
        _draw_canopy_crown(draw, rng, tx, ty, rng.uniform(6, 12), [(44, 88, 46), (56, 104, 52)])

    before_img = _apply_orthophoto_grain(base, random.Random(3031))
    _draw_coordinate_ticks(ImageDraw.Draw(before_img))
    before_img.save(out_dir / "FP-03_before.png", format="PNG")

    # AFTER: Murky brown floodwaters inundating settlement inside [0.28, 0.24, 0.72, 0.74]
    # Pixel box: x 224..576, y 144..444
    after_base = base.copy()
    adraw = ImageDraw.Draw(after_base)

    # Swollen muddy river
    adraw.polygon(
        [(0, 0), (235, 0), (225, 145), (224, 444), (205, HEIGHT), (0, HEIGHT)],
        fill=(112, 86, 56),
    )

    # Inundation plume covering settlement [224..576, 144..444]
    flood_poly = [
        (224, 152),
        (360, 144),
        (535, 154),
        (576, 240),
        (572, 395),
        (495, 444),
        (285, 440),
        (224, 370),
    ]
    adraw.polygon(flood_poly, fill=(122, 94, 62), outline=(92, 70, 44))

    # Swirling silt / sediment plumes
    for _ in range(36):
        fx = rng.randint(240, 555)
        fy = rng.randint(160, 425)
        frx, fry = rng.randint(22, 58), rng.randint(12, 30)
        silt = rng.choice([(138, 108, 74), (104, 80, 52), (148, 118, 82)])
        adraw.ellipse([fx - frx, fy - fry, fx + frx, fy + fry], fill=silt)

    # Partially submerged / collapsed roofs & floating debris inside flooded zone
    for x1, y1, x2, y2, color in houses[:16]:
        if rng.random() < 0.45:
            # Collapsed dark structural shell
            adraw.rectangle([x1 + 3, y1 + 4, x2 - 2, y2 - 3], fill=(78, 62, 48), outline=(52, 40, 30), width=2)
            adraw.line([(x1 + 4, y1 + 4), (x2 - 3, y2 - 4)], fill=(45, 36, 28), width=3)
        else:
            # Half-submerged roof peeking through brown water
            submerged = (
                int(color[0] * 0.65 + 42),
                int(color[1] * 0.65 + 32),
                int(color[2] * 0.65 + 22),
            )
            adraw.rectangle([x1 + 4, y1 + 4, x2 - 4, y2 - 4], fill=submerged, outline=(162, 140, 112), width=1)

    # Debris streaks
    for _ in range(45):
        dx = rng.randint(245, 550)
        dy = rng.randint(165, 425)
        adraw.line([(dx, dy), (dx + rng.randint(10, 26), dy + rng.randint(-4, 6))], fill=(176, 152, 118), width=2)

    after_img = _apply_orthophoto_grain(after_base, random.Random(3032))
    _draw_coordinate_ticks(ImageDraw.Draw(after_img))
    after_img.save(out_dir / "FP-03_after.png", format="PNG")


def _generate_mh04(out_dir: Path) -> None:
    """MH-04: Charminar Municipal Heritage Buffer — Outside-boundary construction at [0.78, 0.05, 0.96, 0.24]."""
    rng = random.Random(404)
    base = Image.new("RGB", (WIDTH, HEIGHT), (132, 134, 136))
    draw = ImageDraw.Draw(base)

    # Outer municipal urban blocks & asphalt roads
    draw.rectangle([0, 0, WIDTH, HEIGHT], fill=(116, 118, 122))
    # Asphalt ring roads surrounding central heritage plot (x: 144..560, y: 168..480)
    draw.rectangle([108, 132, 598, 516], fill=(64, 68, 74))
    draw.rectangle([598, 0, 618, HEIGHT], fill=(64, 68, 74))
    draw.rectangle([0, 148, WIDTH, 166], fill=(64, 68, 74))

    # Existing quiet city buildings in left & bottom margins (unchanged)
    for bx, by, bw, bh in [
        (24, 30, 62, 48),
        (28, 220, 58, 74),
        (24, 350, 64, 62),
        (160, 540, 82, 42),
        (310, 540, 94, 42),
        (650, 320, 90, 66),
        (650, 420, 84, 70),
    ]:
        _draw_rooftop(draw, bx, by, bx + bw, by + bh, roof_rgb=(176, 178, 182), shadow_dx=5, shadow_dy=5)

    # Empty outer corner plot in top-right [624..768, 30..144] (before: vacant asphalt/grass lot)
    draw.rectangle([622, 26, 774, 146], fill=(142, 144, 134), outline=(104, 106, 102), width=2)

    # Central Protected Heritage Compound: x in [144..560], y in [168..480] (0.18..0.70, 0.28..0.80)
    draw.rectangle([144, 168, 560, 480], fill=(74, 122, 68), outline=(218, 206, 178), width=5)
    # Geometric heritage garden paths
    draw.rectangle([340, 176, 364, 472], fill=(208, 194, 164))
    draw.rectangle([152, 312, 552, 336], fill=(208, 194, 164))
    # Central sandstone historic pavilion courtyard
    _draw_rooftop(draw, 294, 274, 410, 374, roof_rgb=(218, 198, 158), parapet_rgb=(238, 226, 198), shadow_dx=8, shadow_dy=8)
    draw.rectangle([326, 304, 378, 344], fill=(186, 164, 124), outline=(235, 222, 192), width=2)

    # Heritage compound trees
    for cx, cy in [
        (185, 210), (235, 210), (465, 210), (515, 210),
        (185, 435), (235, 435), (465, 435), (515, 435),
        (185, 265), (515, 265), (185, 385), (515, 385),
    ]:
        _draw_canopy_crown(draw, rng, cx, cy, 14, [(44, 92, 48), (56, 104, 54)])

    before_img = _apply_orthophoto_grain(base, random.Random(4041))
    _draw_coordinate_ticks(ImageDraw.Draw(before_img))
    before_img.save(out_dir / "MH-04_before.png", format="PNG")

    # AFTER: Commercial construction strictly in far top-right outer corner [0.78, 0.05, 0.96, 0.24]
    # Pixel box: x 624..768, y 30..144
    after_base = base.copy()
    adraw = ImageDraw.Draw(after_base)

    # Cleared bright construction pad
    adraw.rectangle([624, 30, 768, 144], fill=(212, 200, 174), outline=(168, 156, 130), width=2)
    # New commercial concrete building + rebar grid + crane arm
    _draw_rooftop(adraw, 636, 40, 742, 112, roof_rgb=(236, 240, 244), shadow_dx=7, shadow_dy=7)
    # Unfinished steel/concrete wing & blue construction awning
    adraw.rectangle([644, 116, 712, 138], fill=(56, 124, 196), outline=(228, 236, 244), width=1)
    adraw.line([(688, 76), (758, 42)], fill=(234, 168, 36), width=4)  # Yellow crane jib
    adraw.line([(694, 84), (764, 50)], fill=(40, 44, 48), width=2)    # Crane shadow

    after_img = _apply_orthophoto_grain(after_base, random.Random(4042))
    _draw_coordinate_ticks(ImageDraw.Draw(after_img))
    after_img.save(out_dir / "MH-04_after.png", format="PNG")


def _generate_cw05(out_dir: Path) -> None:
    """CW-05: Pulicat Coastal Wetland Sanctuary — Clean control with subtle lighting shift only."""
    rng = random.Random(505)
    base = Image.new("RGB", (WIDTH, HEIGHT), (126, 138, 112))
    draw = ImageDraw.Draw(base)

    # Tidal mud & sand flats
    for _ in range(70):
        px, py = rng.randint(0, WIDTH), rng.randint(0, HEIGHT)
        rw, rh = rng.randint(40, 110), rng.randint(25, 70)
        flat = rng.choice([(148, 146, 118), (132, 138, 110), (164, 158, 128), (114, 128, 102)])
        draw.ellipse([px - rw, py - rh, px + rw, py + rh], fill=flat)

    # Winding intertidal marsh channels & lagoons
    channels = [
        [(0, 140), (180, 185), (340, 150), (520, 225), (690, 195), (WIDTH, 240)],
        [(140, 0), (220, 190), (295, 340), (255, 495), (310, HEIGHT)],
        [(460, 0), (510, 180), (470, 355), (565, 480), (535, HEIGHT)],
    ]
    for pts in channels:
        draw.line(pts, fill=(44, 108, 114), width=32)
        draw.line(pts, fill=(32, 88, 98), width=18)

    # Mangrove clusters along marsh banks
    mangrove_palette = [(46, 94, 52), (58, 108, 58), (38, 82, 46), (68, 114, 62)]
    for _ in range(210):
        mx = rng.randint(15, WIDTH - 15)
        my = rng.randint(15, HEIGHT - 15)
        _draw_canopy_crown(draw, rng, mx, my, rng.uniform(6, 13), mangrove_palette)

    before_img = _apply_orthophoto_grain(base, random.Random(5051))
    _draw_coordinate_ticks(ImageDraw.Draw(before_img))
    before_img.save(out_dir / "CW-05_before.png", format="PNG")

    # AFTER: Identical terrain & mangroves, subtle afternoon brightness/contrast shift only (clean control)
    after_img = ImageEnhance.Brightness(before_img).enhance(1.05)
    after_img = ImageEnhance.Color(after_img).enhance(0.95)
    after_img.save(out_dir / "CW-05_after.png", format="PNG")


def generate_all_samples(output_dir: Optional[Path] = None) -> list[Path]:
    """Generate all 10 deterministic aerial PNG pairs (before/after for 5 parcels)."""
    target_dir = output_dir or DEFAULT_SAMPLES_DIR
    target_dir.mkdir(parents=True, exist_ok=True)

    _generate_lb01(target_dir)
    _generate_rf02(target_dir)
    _generate_fp03(target_dir)
    _generate_mh04(target_dir)
    _generate_cw05(target_dir)

    expected_codes = ["LB-01", "RF-02", "FP-03", "MH-04", "CW-05"]
    generated: list[Path] = []
    for code in expected_codes:
        generated.append(target_dir / f"{code}_before.png")
        generated.append(target_dir / f"{code}_after.png")
    return generated


if __name__ == "__main__":
    paths = generate_all_samples()
    for p in paths:
        print(f"Generated: {p}")
