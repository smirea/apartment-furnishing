import ast
import json
import math
import re
import sys
from pathlib import Path

import bpy
import numpy as np
import sand3d as s3d
import trimesh
from sofa import assemble

parts = json.loads(Path("parts.json").read_text())
source = Path("generated.txt").read_text()
# Dust occasionally adds a fifth space to the first few statements of a continued function.
tree = ast.parse(re.sub(r"\n     (\S)", r"\n    \1", source))
functions = []
scope = {
    "__builtins__": {
        f.__name__: f
        for f in (abs, min, max, round, float, int, len, range, enumerate, zip, list, tuple, sum)
    }
}
modules = {"sand3d": s3d, "math": math}
for node in tree.body:
    if isinstance(node, ast.Import):
        for alias in node.names:
            scope[alias.asname or alias.name] = modules[alias.name]
    elif isinstance(node, ast.FunctionDef) and not node.decorator_list:
        functions.append(node)
    else:
        raise ValueError("Expected Sand3D functions")
tree.body = functions
for node in ast.walk(tree):
    if (
        isinstance(node, (ast.Import, ast.ImportFrom, ast.ClassDef))
        or isinstance(node, ast.Attribute)
        and node.attr.startswith("_")
        or isinstance(node, ast.Name)
        and node.id.startswith("__")
    ):
        raise ValueError("Unexpected generated code")

exec(compile(tree, "<dust>", "exec"), scope)


def export(kind):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    s3d.facets(24, smooth=True)
    s3d.export(scope[kind](), str(Path(kind + ".glb").resolve()))


if parts:
    for name in ("base", "foot", "seat", "back_cushion", "arm"):
        export(name)
    scene = assemble(parts)
else:
    main = functions[0].name
    export(main)
    scene = trimesh.load_scene(main + ".glb")

if (
    not 0 < len(scene.triangles) <= 60000
    or not np.isfinite(scene.bounds).all()
    or not (scene.extents > 0).all()
):
    raise ValueError("Invalid preview mesh")
dims = json.load(sys.stdin)
if not dims:
    raise ValueError("Missing preview measurements")
expected = np.array([dims.get(k, np.nan) for k in ("width", "height", "depth")]) * 0.0254
known = np.isfinite(expected)
if not known.any() or (expected[known] <= 0).any():
    raise ValueError("Invalid preview measurements")
if not known.all():
    # Without a complete bounding box Dust chooses its own scale. Anchor it to the longest listed side.
    axis = np.nanargmax(expected)
    scene.apply_scale(expected[axis] / scene.extents[axis])
    expected[~known] = scene.extents[~known]
if max(abs(scene.extents / expected - 1)) > 0.1:
    raise ValueError("Preview dimensions differ by more than 10%")
scene.apply_transform(np.diag([*(expected / scene.extents), 1]))
scene.apply_translation([0, -scene.bounds[0, 1], 0])
scene.export("preview.glb")
