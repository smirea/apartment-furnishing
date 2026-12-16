import json
import re
import signal
import sys
from pathlib import Path

import numpy as np
from mlx_vlm import load, stream_generate
from PIL import Image, ImageOps
from sofa import guide, layout
from vision import vision

root = Path.home() / ".cache/apartment-dust"
sys.path.insert(0, str(root))
from nemo.nemotron_decision_mlx import NemotronDecisionMLX


def choose(info, photos, ask):
    border = {}
    for k, im in photos.items():
        a = np.array(im.resize((128, 128)))
        pixels = np.concatenate(
            [
                a[:3].reshape(-1, 3),
                a[-3:].reshape(-1, 3),
                a[:, :3].reshape(-1, 3),
                a[:, -3:].reshape(-1, 3),
            ]
        )
        border[k] = round((pixels.min(axis=1) > 242).mean() * 100)
    selected = list(dict.fromkeys(sorted(border, key=border.get, reverse=True)[:3] + ["0"]))
    if max(border.values()) < 60:
        selected = list(photos)
    gallery = {}
    for k in selected:
        caption = ask(
            photos[k],
            "Describe this product photo in 30 words for a 3D artist. Indicate any text labels or multiple panels, background, object count, full view vs detail, camera angle, and furniture shape. Be literal.",
        )
        gallery[k] = {"white_border_pct": border[k], "caption": caption}
    decider = NemotronDecisionMLX.from_pretrained(str(root / "nemo"))
    q = [
        {
            "name": "best",
            "type": "choice",
            "instructions": "Pick one image of this product suitable for reconstructing its 3D geometry. Strongly prefer full isolated studio shot with very high white border coverage, no labels, no accessories, no clutter and three-quarter viewing angle. If unavailable prefer a single clean dimension diagram on white to staged scenes. Avoid cropped details, multiple objects and collages. The image descriptions are noisy.",
            "criteria": {"photo" + k: "Photo " + k for k in gallery},
        }
    ]
    state = {"product": info["name"], "summary": info["summary"], "photos": gallery}
    if info["category"].lower() in ("sofa", "couch", "sectional") and info["dimensions"]:
        q.append(
            {
                "name": "shape",
                "type": "choice",
                "instructions": "Classify the overall shape from the product name and summary, ignoring other variants.",
                "criteria": {
                    "straight": "straight couch with no chaise",
                    "chaise": "L-shaped sofa with one chaise or ottoman",
                    "curved": "curved sofa",
                    "other": "other",
                },
            }
        )
        q.append(
            {
                "name": "seats",
                "type": "choice",
                "instructions": "How many seating positions are there across the main back of the sofa? Ignore any ottomans, side seats, and pillows. When uncertain use one per 22 to 32 inches of overall width.",
                "criteria": {"two": "Two", "three": "Three", "four": "Four or more"},
            }
        )
        state["overall_width_in_inches"] = info["dimensions"]["width"]
    r = decider.decide({"state": state, "questions": q}, attention_layout="state_sees_own_question")
    dec = r["decisions"]

    j = dec["best"]["answer"][5:]
    shape = dec.get("shape", {}).get("answer")
    photo = photos[j]
    parts = []
    side = "none"
    count = 0
    if shape:
        dims = info["dimensions"]
        explicit = re.search(r"\b([234])[ -]?seat(?:er)?s?\b", info["name"], re.IGNORECASE)
        if explicit and dims["depth"] < dims["width"] * 0.43 and shape == "other":
            shape = "straight"
        if shape == "chaise" and dims["depth"] >= 0.85 * dims["width"]:
            raise ValueError("Corner sectional needs a full build")
    if shape in ["straight", "chaise"]:
        count = {"two": 2, "three": 3, "four": 4}[dec["seats"]["answer"]]

        def query(k, p):
            return ask(photos[k], p, 720, 8)

        q1 = query(
            j,
            "Look at the front edge of the upholstered seat. How many wide horizontal cushions form the seat itself? Only count cushions side by side. Exclude ottoman and backrest. Choose between two, three, or four. Respond with a digit only.",
        )
        q2 = query(
            j,
            "Count places to sit across the main row. Count the chaise seat once. Exclude armrests and the ottoman extension. Reply with one digit.",
        )
        if q1 == q2 and q1 in ("2", "3", "4"):
            count = int(q1)
        if shape == "straight" and explicit:
            count = int(explicit[1])
        if shape == "chaise":
            sideq = "Answer with only LEFT or RIGHT. From the viewer perspective, on which side of the picture is the projecting ottoman or long chaise?"
            side = ask(photos["0"], sideq, 640, 25).lower()
            other = ask(photo, sideq, 640, 25).lower()
            if side not in ("left", "right") or other not in ("left", "right"):
                raise ValueError((side, other))
            if side != other:
                photo = ImageOps.mirror(photo)
        parts = layout(info["dimensions"], count, side)
    print("photo", j, "layout", shape, count, side, flush=True)
    return photo, parts


def generate(photo, parts, dims):
    model, processor = load(str(root / "dust"))
    prefix = guide(parts) if parts else ""
    header = {"task": "generate", "lang": "sand3d", "version": "1.x.x", "form": "parts", "joints": False}
    if dims:
        w, b, h = [round(dims[k] * 25.4) for k in ("width", "depth", "height")]
        header["bbox"] = {"min": [-w // 2, -b // 2, 0], "max": [w // 2, b // 2, h]}
    prompt = (
        "<|im_start|>system\nYou are a Sandflow 3D model.<|im_end|>\n<|im_start|>user\n"
        + json.dumps(header, separators=(",", ":"))
        + "\n\n<|vision_start|><|image_pad|><|vision_end|><|im_end|>\n<|im_start|>assistant\n"
        + prefix
    )
    x, y = photo.size
    k = max(1, (x * y / 512**2) ** 0.5)
    photo = photo.resize(
        (max(32, int(x / k / 32) * 32), max(32, int(y / k / 32) * 32)), Image.Resampling.LANCZOS
    )
    result = prefix
    required = {"base", "foot", "seat", "back_cushion", "arm"}
    for token in stream_generate(
        model, processor, prompt, image=[photo], temperature=0, max_tokens=3400
    ):
        result += token.text
        if prefix and result.endswith("("):
            prev, _, name = result.rpartition("\n\ndef ")
            if name[:-1] in required and required.issubset(re.findall(r"\ndef (\w+)\(", prev)):
                result = prev
                break
    return result


def stop(*_):
    # Let the context manager shut down llama-server when the runner times out or exits.
    raise SystemExit(1)


signal.signal(signal.SIGTERM, stop)
info = json.load(sys.stdin)
photos = {}
for i, file in enumerate(info["photos"]):
    with Image.open(file) as im:
        im.thumbnail((1600, 1600))
        photos[str(i)] = im.convert("RGB")
with vision(root) as ask:
    photo, parts = choose(info, photos, ask)
Path("parts.json").write_text(json.dumps(parts))
Path("generated.txt").write_text(generate(photo, parts, info["dimensions"]))
