"""Makes broken shapes, lets the browser engine clean them, and has outside tools judge the files.

    python referee.py make <folder> | node batch.mjs <folder> | python referee.py judge <folder>

Needs numpy, trimesh, lib3mf, manifold3d, and the scan_to_3mf package on the path.
"""
import json, sys
from pathlib import Path

import numpy as np
import trimesh

mode, folder = sys.argv[1], Path(sys.argv[2])


def make():
    folder.mkdir(parents=True, exist_ok=True)
    base = {
        "ball": trimesh.creation.icosphere(subdivisions=4, radius=20),
        "ring": trimesh.creation.torus(18, 6, major_sections=80, minor_sections=40),
        "box": trimesh.creation.box((30, 20, 10)).subdivide().subdivide().subdivide(),
        "pill": trimesh.creation.capsule(height=30, radius=8, count=[40, 40]),
    }
    for name, m in base.items():
        for seed in range(8):
            r = np.random.default_rng(100 * seed + len(name))
            v, f = np.array(m.vertices), np.array(m.faces)
            v = v + r.normal(0, 0.05 * (seed % 3), v.shape) * (0.2 if name == "box" else 1)
            for _ in range(seed % 4 + 1):  # holes of several sizes
                c = v[r.integers(len(v))]
                f = f[np.linalg.norm(v[f].mean(1) - c, axis=1) > r.uniform(0.5, 9)]
            if seed % 2:  # scattered missing triangles, often touching at a corner
                f = f[r.random(len(f)) > 0.01]
            if seed in (2, 5):  # some triangles inside out
                i = r.random(len(f)) < 0.1
                f[i] = f[i][:, ::-1]
            if seed == 3:  # the whole thing inside out
                f = f[:, ::-1]
            if seed in (4, 5):  # fins, repeats and corners used twice
                e = r.integers(len(f), size=20)
                n = len(v)
                v = np.vstack([v, v[f[e]].mean(1) * 1.3])
                f = np.vstack([f, np.column_stack([f[e, 0], f[e, 1], n + np.arange(20)]), f[:15], np.column_stack([f[:5, 0], f[:5, 0], f[:5, 1]])])
            if seed == 6:  # loose specks, and every triangle's corners stored apart with tiny gaps
                s = trimesh.creation.icosphere(subdivisions=0, radius=0.3)
                f = np.vstack([f, np.array(s.faces) + len(v)])
                v = np.vstack([v, np.array(s.vertices) + 40])
                v, f = v[f].reshape(-1, 3) + r.normal(0, 1e-4, (3 * len(f), 3)), np.arange(3 * len(f)).reshape(-1, 3)
            kind = ["stl", "ply", "obj", "stl", "ply", "obj", "ply", "glb"][seed]
            t = trimesh.Trimesh(v, f, process=False)
            if kind == "glb":  # meters, y up
                t.apply_transform(np.array([[0.001, 0, 0, 0], [0, 0, 0.001, 0], [0, -0.001, 0, 0], [0, 0, 0, 1]]))
            t.export(folder / f"{name}-{seed}.{kind}")
    outer, inner = trimesh.creation.icosphere(3, 20), trimesh.creation.icosphere(3, 12)
    inner.invert()
    hollow = trimesh.util.concatenate([outer, inner])
    hollow.export(folder / "hollow-0.stl")
    hollow.invert()
    hollow.export(folder / "hollow-1.stl")
    two = trimesh.creation.box((10, 10, 10))
    other = two.copy()
    other.apply_translation((10, 10, 0))  # two boxes that share one edge
    trimesh.util.concatenate([two, other]).export(folder / "kiss-0.stl")
    other.apply_translation((0, 0, 10))  # and that share one point
    trimesh.util.concatenate([two, other]).export(folder / "kiss-1.stl")
    tube = trimesh.creation.cylinder(10, 30, sections=700)
    tube.update_faces(np.abs(tube.face_normals[:, 2]) < 0.5)  # both ends open, 700 rim edges each
    tube.export(folder / "tube-0.stl")


def judge():
    sys.path.insert(0, str(Path(__file__).parents[2] / "src"))
    import manifold3d
    from scan_to_3mf.engine import analysis
    from scan_to_3mf.engine.meshio import load_mesh
    from scan_to_3mf.engine.repair import merge_identical
    from scan_to_3mf.engine.threemf import read_3mf_lib3mf, read_3mf_xml

    results, bad = json.loads((folder / "results.json").read_text()), 0
    crossing = []
    for name, r in results.items():
        wrong = []
        if "error" in r:
            wrong.append(r["error"])
        else:
            if not name.endswith("glb"):  # do both engines measure the damage alike?
                m = load_mesh(folder / name)
                v, f = (merge_identical(m.vertices, m.faces)[:2]) if m.soup else (m.vertices, m.faces)
                a, b = analysis.analyze(v, f).metrics, r["before"]
                for ours, theirs in (("triangles", "triangles"), ("shells", "shells"), ("holes", "holes"), ("openEdges", "boundary_edges"),
                                     ("crowdedEdges", "non_manifold_edges"), ("pinchedVertices", "non_manifold_vertices"),
                                     ("repeats", "duplicate_faces"), ("slivers", "degenerate_faces"), ("closed", "watertight")):
                    if b[ours] != getattr(a, theirs):
                        wrong.append(f"{ours} {b[ours]} but the old engine says {getattr(a, theirs)}")
            c, x = read_3mf_lib3mf(folder / f"out-{name}.3mf"), read_3mf_xml(folder / f"out-{name}.3mf")
            if c.unit != "mm" or not np.array_equal(c.faces, x.faces) or c.notes:
                wrong.append(f"3MF library: {c.unit} {c.notes}")
            s = manifold3d.Manifold(manifold3d.Mesh(c.vertices.astype(np.float32), c.faces.astype(np.uint32)))
            ok = s.status() == manifold3d.Error.NoError and s.volume() > 0
            if ok and abs(s.volume() - r["after"]["volume"]) > 1e-3 * s.volume():
                wrong.append(f"volume {r['after']['volume']:.0f} but the checker says {s.volume():.0f}")
            if ok != r["ready"] or not ok:
                wrong.append(f"checker says {s.status()}, we said ready={r['ready']} {r['failed']} {r['left']}")
            if r["after"]["crossings"]:
                crossing.append(f"{name} {r['before']['crossings']}→{r['after']['crossings']}")
        bad += bool(wrong)
        if wrong:
            print("BAD ", name, "; ".join(wrong))
    print(f"{len(results) - bad} of {len(results)} pass. Crossing triangles left in: {', '.join(crossing) or 'none'}")
    sys.exit(bool(bad))


make() if mode == "make" else judge()
