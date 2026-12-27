"""Lets outside software judge the finished files: lib3mf opens each one, and manifold3d
says whether it is solid and cuts it into 40 layers.

    node tests/real/bench.mjs all results.json <folder>
    python tests/real/judge.py results.json <folder>

Needs numpy, lib3mf and manifold3d.
"""
import json, sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import lib3mf
import manifold3d
import numpy as np


def judge(job):
    path, ready = job
    try:
        model = lib3mf.get_wrapper().CreateModel()
        reader = model.QueryReader("3mf")
        reader.SetStrictModeActive(True)
        reader.ReadFromFile(path)
        items = model.GetMeshObjects()
        items.MoveNext()
        o = items.GetCurrentMeshObject()
        v = np.array([p.Coordinates for p in o.GetVertices()], dtype=np.float32)
        f = np.array([t.Indices for t in o.GetTriangleIndices()], dtype=np.uint32)
        warnings = reader.GetWarningCount()
        m = manifold3d.Manifold(manifold3d.Mesh(v, f))
        solid = m.status() == manifold3d.Error.NoError and not m.is_empty()
        layers = 0
        if solid:
            low, high = v[:, 2].min(), v[:, 2].max()
            layers = sum(m.slice(float(low + (high - low) * (i + 0.5) / 40)).area() > 0 for i in range(40))
        return Path(path).stem, ready, bool(o.IsManifoldAndOriented()), solid, layers, warnings
    except Exception as e:  # noqa: BLE001
        return Path(path).stem, ready, False, False, 0, repr(e)[:120]


if __name__ == "__main__":
    folder = Path(sys.argv[2])
    jobs = [(str(folder / f"{r['id']}-{r['size']}.3mf"), r["ready"]) for r in json.load(open(sys.argv[1])) if "error" not in r]
    with ProcessPoolExecutor(5) as pool:
        out = list(pool.map(judge, jobs))
    good = [x for x in out if x[2] and x[3] and x[4] == 40 and x[5] == 0]
    print(f"{sum(x[1] for x in good)} of {sum(x[1] for x in out)} files we called ready are solid, and slice into 40 layers")
    for x in out:
        if x[1] and x not in good:
            print("DISAGREES", x)
    print("not called ready, and solid all the same:", [x[0] for x in good if not x[1]])
