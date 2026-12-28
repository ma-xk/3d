# Scanmender

Repair 3D scans for printing. There are two versions: Scanmender, which runs in the browser, and the original Python app, scan-to-3mf.

Turn a 3D-scan triangle mesh (STL, OBJ, PLY, or 3MF) into a cleaned, verified, printable 3MF in millimeters.
Drop a scan into the local browser app, check its size and what is wrong with it, and download a 3MF.
Everything runs on your computer; files never leave it.

The cleaning engine (`src/scan_to_3mf/engine`) has no web code in it, so the same engine can later sit behind a
hosted website. The browser UI and the command line are thin layers over it.

## In the browser, with nothing to install

`browser/` holds Scanmender, written from scratch in plain JavaScript. It is a set of files with no server, no
build step and no packages: the page does all the work itself and its security rules stop it from sending anything.

```bash
node browser/serve.mjs                              # then open http://localhost:8080
node --test browser/tests/*.test.mjs                # its tests, no packages needed
```

You can click single holes to close them or leave them open, click loose pieces to remove them, slice off the ground a
scan stood on, measure between two points, resize the scan by typing the real length of what you measured,
undo any of it, and save a 3MF, an STL and a PDF report. Patches carry on the curve of the surface around a hole, except
where the scan stood on something, which stays flat. Torn edges that face each other are joined, a second pass that
doesn't line up is trimmed to the holes in the first, and a wide hole is copied from the other side if both sides match.
A surface that still cuts through itself can be wrapped in a new one. Smoothing (off unless asked for) evens out bumps and keeps sharp
edges; set to as much as each spot needs, it works on the rough parts and leaves the clean ones. The wall thickness view shows what is thinner than a limit you set. It can make thin walls thicker, and hollow
a closed model out to an even wall with drain holes; See inside cuts the picture open to check. It reads GLB as well,
or a ZIP with a scan in it, and it has no slice test. It opens point clouds too (a PLY or OBJ with no triangles, or XYZ, PTS,
ASC, CSV or TXT; not LAS or E57): it joins the dots into a surface, keeps their colors, and leaves holes where dots are
missing. Walls thinner than about three times the space between dots can blur into one. A scan's own colors, whether a picture or a color for each point, are
kept in the 3MF (as the 3MF materials extension has it) or in an OBJ with a color for each point, and new surface takes
its color from around it. Compare paints the model by how far it is from the scan, and Select picks a part with a brush or
a lasso to smooth, delete, rebuild (a new surface for a crumpled part) or split (a thin gap between things that grew
together). Several scans of the same object, opened together, are fitted to each other whichever way each
one lay, and blended into one; it leaves out a scan that doesn't fit and says when more than one position would do. Smooth
curved things, like pieces of a pot, can slide along each other and still seem to fit, so there it searches along the slide
for the place where the finest marks agree, and says it isn't sure if no place stands out.
A scan that doesn't fit, or went in the wrong place, can be lined up by hand: click three or more matching spots on it and
on the others, and the surfaces do the fine fitting. Sealed spaces inside a model, which would trap resin or powder, are
pointed out and can be filled in or given drain holes. Say whether the printer uses filament, resin or powder and the wall
and drain settings start from common values for it; give the size of its bed and it says whether the model fits, and offers
to shrink it if not. The printer is remembered on the device. Save project puts the scans and every choice in one
`.scanmender` file on the device (a ZIP inside), and opening that file carries on where it left off.
By itself it also takes out spikes, stray dots and parts hidden inside, moves a ghosted second pass back into place, joins
broken pieces across a gap, and carries sharp edges across a hole. Trimming ragged edges, joining cracks up to a width you
type, taking out even ripples and tidying needle-thin triangles are there to turn on. Say which kind of scanner it was
(photos, structured light, laser or lidar) and the ones that usually help are set. It can miss ripples that are weaker than
the scan's own roughness, and gaps between broken pieces wider than 4% of the model's length stay open.
Scans over 3 million triangles are reduced to about a million before the repair, and the page says so and how far the surface
moved. A big binary STL is read from the disk a piece at a time, so a 1 GB file doesn't have to fit in memory. A project
saved from one holds the reduced scan. Other kinds of file are still read whole, so very big ones can run out of memory.
Reducing triangles uses [meshoptimizer](https://github.com/zeux/meshoptimizer) (MIT), in
`browser/vendor/`.

### Tested on real scans

`browser/tests/real/` runs the engine on 36 openly licensed scans that other people made, and records what happened,
failures included: [RESULTS.md](browser/tests/real/RESULTS.md). The scans aren't in this repository.

```bash
cd browser
node tests/real/fetch.mjs                           # downloads the scans (about 900 MB) and checks each one
node tests/real/bench.mjs all results.json out      # repairs each one twice; about five minutes
node tests/real/report.mjs results.json --check     # says if anything got worse; without --check, rewrites RESULTS.md
python tests/real/judge.py results.json out         # outside libraries check the files and slice them
node tests/real/punch.mjs                           # cuts holes where the surface is known, and measures the patches
```

`browser/tests/score/` grades the engine instead of passing or failing it: it damages, colors, hollows and thickens shapes whose
right answer is known, scans them from several sides and puts the scans back together, by itself and from roughly clicked points, and measures how far off each result is. Lower is better, and `best.json` holds the numbers to beat.

```bash
node tests/score/score.mjs                          # every part; add color, damage, walls, thicker, together or byhand for just one
node tests/score/score.mjs walls --keep             # makes this run the one to beat
```

`node tests/real/bench.mjs fresh` repairs 28 more scans that nothing was tuned on. Run it rarely, to stay honest.

`browser/tests/referee.py` breaks simple shapes on purpose instead, and checks the results with lib3mf, manifold3d and
the Python engine below.

`browser/art/` holds the logo and pictures. The two stone heads on the home page are illustrations; the vase is a real repair,
done by the page while you look at it. The typeface is [DM Sans](https://github.com/googlefonts/dm-fonts) (SIL Open Font License).
It is live at [scanmender.com](https://scanmender.com).

The rest of this page is about the Python version.

## Start it (macOS)

You need [uv](https://docs.astral.sh/uv/), which also installs the right Python for you:

```bash
curl -LsSf https://astral.sh/uv/install.sh | sh     # once
cd scan-to-3mf
uv run scan-to-3mf                                  # opens http://localhost:8765 in your browser
```

Or double-click **`Start scan-to-3mf.command`** in Finder. It offers to install uv if it is missing, then starts the
app and opens your browser. Close the Terminal window to stop it. The first start downloads about 150 MB of Python
packages; later starts take a few seconds.

If macOS refuses to open the launcher because it came from the internet, right-click it and choose **Open**, or run
`xattr -d com.apple.quarantine "Start scan-to-3mf.command"` once.

For the slice test, install [PrusaSlicer](https://www.prusa3d.com/page/prusaslicer_424/) in `/Applications`.
Without it the app still cleans and verifies the file; it just skips the slice test. OrcaSlicer or Bambu Studio are
used, if PrusaSlicer is missing, to double-check the size and that the mesh is closed.

## Use

1. Drop a scan on the page (or choose a file).
2. Pick the unit the file's numbers are in. STL, OBJ, and PLY have no units; the app shows the resulting size in mm
   and inches and warns when it looks wrong (a 0.16 mm bunny is a meters file). 3MF files declare their unit.
3. Choose cleaning options and click **Clean and build 3MF**.
4. Read the before/after report, look at the before/after 3D preview (red lines are open edges, orange is the inside
   seen through holes), and download the 3MF.

Command line, same pipeline:

```bash
uv run scan-to-3mf clean scan.stl --unit mm                 # writes scan-clean.3mf next to the input
uv run scan-to-3mf clean scan.obj --unit cm --fill-large-holes --place-on-bed --report report.json
uv run scan-to-3mf inspect scan.ply --unit m                # report only, writes nothing
uv run scan-to-3mf slicer                                   # which slicer the slice test would use
```

Exit codes: 0 printable, 2 written but not printable (for example a large hole left open), 1 error.

## What cleaning does

Always:

- Welds duplicate vertices: STL corners are shared, open-edge vertices within 0.001 mm are joined (closes cracks),
  and zero-length edges are collapsed only where that keeps the surface manifold. Touching sheets are never merged.
- Drops degenerate and duplicate triangles; zero-area slivers are removed by an edge flip so no hole opens.
- Removes tiny floating shells (under 1% of the main shell's triangles by default) and lists each one.
- Repairs non-manifold edges (removes the smallest triangles on them) and splits pinched vertices.
- Makes normals consistent and turns inside-out shells outward.
- Fills holes up to 10 mm across by default. Larger holes are reported, not filled, unless you turn on
  **fill larger holes**: that invents surface where the scanner saw nothing.
- Never changes the scale except through the unit.

Optional: decimate to a target triangle count, and place the model on the bed (lowest point at z = 0).

Every output is verified: read back with lib3mf and with an independent parser (unit must be millimeter, triangles
and coordinates must match), size compared with the input, closed-solid check with manifold3d, and a headless slice
with the PrusaSlicer command line (size, closed mesh, and layer count). The report says plainly what changed and what
is still wrong.

## Limits

- Hole filling invents geometry. Large fills are flat-ish caps, not a reconstruction of the missing surface.
- Self-intersections are counted, not repaired. Big fills can add some; slicers usually merge them.
- Not checked: wall thickness, overhangs and supports, fit on your printer's bed, accuracy against the real object.
- One object per 3MF, geometry only (no color, textures, or print settings). No automatic orientation.
- Point clouds and scanner project files are not supported here (the browser version opens point clouds); export a mesh from the scanner software first.

## Development

```bash
uv run pytest                  # fast suite; real-scan tests run when the scans are present
uv run pytest -m large         # million-triangle scans (slow)
uv run ruff check src tests scripts
```

Third-party scans are never committed. Put them in `data/scans/` (ignored by git) or point `SCAN_TO_3MF_SCANS` at
a folder of scans.

three.js (MIT) is vendored in `src/scan_to_3mf/web/static/vendor/three` so the app works offline.
