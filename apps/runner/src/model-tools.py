# /// script
# requires-python = ">=3.12,<3.13"
# dependencies = ["numpy", "pillow", "trimesh", "scipy", "matplotlib", "shapely", "mapbox-earcut", "embreex"]
# ///
import json
import math
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageOps


def sheet(files):
    cols = min(4, math.ceil(math.sqrt(len(files))))
    sheet = Image.new("RGB", (cols * 320, math.ceil(len(files) / cols) * 300), "white")
    draw = ImageDraw.Draw(sheet)
    for i, name in enumerate(files):
        x, y = i % cols * 320, i // cols * 300
        draw.text((x + 6, y + 2), name, fill="black", font_size=16)
        try:
            with Image.open(name) as photo:
                photo.thumbnail((312, 270))
                photo = ImageOps.exif_transpose(photo)
                sheet.paste(photo, (x + (320 - photo.width) // 2, y + 24))
        except OSError:
            draw.text((x + 6, y + 40), "Unavailable", fill="gray")
    sheet.save("gallery.jpg", quality=90)


def check():
    import numpy as np
    import trimesh

    scene = trimesh.load_scene("model.glb")
    dims = json.loads(Path("dimensions.json").read_text())
    expected = np.array([dims[k] for k in ("width", "height", "depth")])
    size = scene.extents / 0.0254
    print("Width, height, depth (inches)", size.round(2), "floor (m)", scene.bounds[0, 1])
    if not (expected > 0).all() or not np.allclose(size, expected, rtol=0.02):
        raise ValueError("Bounds must match dimensions.json within 2%")
    if abs(scene.bounds[0, 1]) > 0.001 or not 0 < len(scene.triangles) <= 60000:
        raise ValueError("Rest the base on y=0 and use at most 60k triangles")

    # Ray cast three orthographic views with flat shading, so the check works without a display.
    meshes = scene.dump()
    colors = []
    for mesh in meshes:
        material = getattr(mesh.visual, "material", None)
        if material is None:
            colors.extend(mesh.visual.face_colors[:, :3])
        else:
            colors.extend([material.main_color[:3]] * len(mesh.faces))
    mesh = trimesh.util.concatenate(meshes)
    light = np.clip(0.8 + mesh.face_normals @ [-0.2, 0.25, 0.1], 0.45, 1.2)
    rgb = np.clip(np.asarray(colors) * light[:, None], 0, 255)
    side = 400
    y, x = np.mgrid[:side, :side] - side / 2
    views = []
    for yaw, pitch in [(0, 0), (35, 20), (0, 90)]:
        rotation = trimesh.transformations.euler_matrix(
            *np.radians([pitch, -yaw, 0]), axes="rxyz"
        )[:3, :3]
        points = mesh.vertices @ rotation.T
        low, high = points.min(0), points.max(0)
        scale = max((high - low)[:2]) / (side * 0.94)
        plane = np.column_stack([x.ravel(), -y.ravel(), np.zeros(x.size)]) * scale
        plane += [(low[0] + high[0]) / 2, (low[1] + high[1]) / 2, high[2] + 1]
        hit = mesh.ray.intersects_first(plane @ rotation, np.tile(-rotation[2], (x.size, 1)))
        pixels = np.full((x.size, 3), [244, 242, 239], dtype=np.uint8)
        pixels[hit >= 0] = rgb[hit[hit >= 0]]
        views.append(pixels.reshape(side, side, 3))
    Image.fromarray(np.hstack(views)).save("preview.png")


if __name__ == "__main__":
    if sys.argv[1:]:
        sheet(sys.argv[1:])
    else:
        subprocess.run([sys.executable, "build.py"], check=True)
        check()
