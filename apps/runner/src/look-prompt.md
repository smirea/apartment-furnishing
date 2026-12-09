Build a 3D model of one configuration of a product, for previewing furniture in an apartment floor plan. A model of the listing's own configuration already exists; adapt it to this one.

Product: {{name}}
Category: {{category}}
Description: {{summary}}
The listing's own configuration ({{label}}): {{listed}}, {{listedSize}}
This configuration: {{look}}; {{lookSize}}

In the current directory:

- `base.glb`: the model of the listing's own configuration. Units are meters, +Y is up, the front faces +Z and the base rests on y = 0.
{{script}}
- Photos, in this order. Look at each one with your file-reading tool, which shows images:

{{photos}}

The first photo shows this configuration. The rest show the listing's own configuration and its gallery: other angles, close-ups, dimension diagrams and size charts (which often list every size), and sometimes other colorways.

## 1. Work out what changes

Compare this configuration with the listing's own, by its name, its photo and the diagrams:

- Size: when it is another size, its width, height and depth in inches. A diagram or size chart is the most reliable source, then the size in its name, then scaling from the photos. Width runs left to right seen from the front.
- Shape: another configuration (a sectional's facing side, the seat, drawer or panel count) changes parts, not only the size.
- Look: colors, fabric and finish, and for printed or painted artwork the picture itself.

Write `dimensions.json`:

    {"width": 40, "height": 20, "depth": 1.5, "note": "40 × 20 in from the size in its name, matching the gallery's size chart; depth as the listing's own.", "swatch": "#c46a3b"}

The note is one or two plain sentences naming where each value came from. The swatch is this configuration's main color as #rrggbb, the one a person would pick from a swatch card.

## 2. Build it

Write `build.py` in the current directory that exports `model.glb` here. Run it with:

    uv run -p 3.12 --with trimesh --with numpy --with scipy --with pillow --with matplotlib python build.py

- Keep everything this configuration shares with the listing's own: the same parts, construction and level of detail, so switching configurations in the plan changes only what really differs. Start from `base.py` where there is one. Otherwise load `base.glb` with trimesh and change its materials, parts and scale.
- Another size: resize so the bounding box matches `dimensions.json` within 2%, keeping parts that don't grow with the product (frame and canvas depth, leg thickness, handles) at their size.
- Another look: each part's PBR base color, roughness and metalness from the first photo, as saturated as it shows. Flat printed or painted artwork (a canvas print, poster, framed picture) shows the picture itself: crop the artwork from the first photo, straighten it if the photo shows it at an angle (Pillow's perspective transform), and put it on the front face as a texture (`PBRMaterial` with `baseColorTexture`, UVs spanning the face), instead of colored patches. A multi-panel set gets each panel's part of the picture.
- Units, axes and origin as in `base.glb`. Keep it under 60k faces.

## 3. Check it

Reload `model.glb` and print its bounds in inches. Render `preview.png` with matplotlib, front and three-quarter views, and compare them with the first photo: size, proportions, parts and colors. Fix mismatches, then render again. Do at most two revisions.

Finish with one line naming what changed from the listing's own configuration.
