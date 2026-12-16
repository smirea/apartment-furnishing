import numpy as np
import trimesh


def layout(d, count, chaise):
    w, h, b = [round(d[t] * 25.4) for t in ("width", "height", "depth")]
    low = chaise != "none"
    depth = round(b * 0.586) if low else b
    rear = b // 2
    aw = round(w * (0.054 if low else 0.085))
    leg = round(h * (0.065 if low else 0.17))
    seat = round(h * 0.55)
    pad = round(h * 0.21)
    foundation = seat - pad - leg
    back = round(depth * 0.24)
    sw = round((w - 2 * aw) / count)
    parts = []

    def part(name, x, y, z, sx, sy, sz):
        parts.append(
            {
                "kind": name,
                "center": list(map(round, [x, y, z + sz / 2])),
                "size": list(map(round, [sx, sy, sz])),
            }
        )

    part("base", 0, rear - depth / 2, leg, w, depth, foundation)
    for sign in [-1, 1]:
        part(
            "arm",
            sign * (w - aw) / 2,
            rear - depth / 2,
            leg + foundation,
            aw,
            depth,
            h * 0.74 - leg - foundation,
        )
        for pos in [rear - 70, rear - depth + 70]:
            part("foot", sign * (w / 2 - 78), pos, 0, 78, 78, leg)
    for j in range(count):
        x = (j - (count - 1) / 2) * sw
        ext = chaise == "left" and j == 0 or chaise == "right" and j == count - 1
        part("seat", x, rear - (depth + back) / 2, seat - pad, sw - 3, depth - back, pad)
        part("back_cushion", x, rear - back / 2, seat - pad, sw - 3, back, h - seat + pad)
        if ext:
            part("base", x, rear - (depth + b) / 2, leg, sw, b - depth, foundation)
            part("seat", x, rear - (depth + b) / 2, seat - pad, sw - 3, b - depth, pad)
            for sign in [-1, 1]:
                part("foot", x + sign * (sw / 2 - 70), -rear + 70, 0, 78, 78, leg)
    return parts


def guide(parts):
    first = {}
    names = []
    body = "import sand3d as s3d\n\n\ndef sofa():\n"
    for j, p in enumerate(parts):
        kind = p["kind"]
        x, y, z = p["center"]
        w, d, h = p["size"]
        name = f"p{j}"
        names.append(name)
        if kind not in first:
            first[kind] = (w, d, h)
        body += f"    {name} = s3d.at({kind}(), x={x}, y={y}, z={round(z - h / 2)})\n"
    body += '    return s3d.assembly("sofa", ' + ", ".join(names) + ")\n\n\n"
    w, d, h = first["base"]
    body += f"def base(w={w}, d={d}, h={h}):\n    "
    return body


def assemble(parts):
    scene = trimesh.Scene()
    shapes = {k: trimesh.load_scene(f"{k}.glb") for k in {p["kind"] for p in parts}}
    widths = {k: v.extents[0] for k, v in shapes.items()}
    seats = [p for p in parts if p["kind"] == "seat"]
    # Some sofas have two broad seat pads under three back cushions.
    if (
        len(seats) == 3
        and len({p["center"][1] for p in seats}) == 1
        and widths["seat"] > widths["back_cushion"] * 1.65
    ):
        span = 3 * (seats[0]["size"][0] + 3)
        parts.remove(seats[1])
        for p, sign in [(seats[0], -1), (seats[2], 1)]:
            p["size"][0] = span / 2 - 3
            p["center"][0] = sign * span / 4
    rail = 0
    # Sand3D uses millimetres and Z up. GLB uses metres and Y up.
    for j, p in enumerate(parts):
        name = p["kind"]
        part = shapes[name]
        size = np.array(p["size"])[[0, 2, 1]] / 1000
        pos = np.array(p["center"])[[0, 2, 1]] * [0.001, 0.001, -0.001]
        if name == "foot" and rail:
            pos[1] += rail / 2
            size[1] += rail
        mtx = np.diag([*(size / part.extents), 1])
        if name in ("arm", "foot") and pos[0] > 0:
            mtx[0, 0] *= -1
        if name == "base" and any("rail" in k for k in part.geometry):
            front = next(m for m in part.dump() if "rail" in str(m.metadata).lower())
            if front.bounds.mean(axis=0)[2] < part.bounds.mean(axis=0)[2]:
                mtx[2, 2] *= -1
            rail = (max(m.bounds[0, 1] for m in part.dump()) - part.bounds[0, 1]) * mtx[1, 1]
        mtx[:3, 3] = pos - mtx[:3, :3] @ part.bounds.mean(axis=0)
        for n, mesh in enumerate(part.dump()):
            mesh.apply_transform(mtx)
            scene.add_geometry(mesh, node_name=f"{name}_{j}_{n}")
    return scene
