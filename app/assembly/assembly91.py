"""R27.091 variable-loop adapter for the verified R27.057 snapshot.

Public API: assemble(head_id, body_id) -> GLB bytes.
No GLB is written to disk. Input bytes come only from the frozen R27.057 cache.
It reuses the R27.075 compiler and collar correction with variable point counts.
The 8 mm gate and conservative part ownership checks stay intact. The six
R27.075 action-weight profiles remain bound to their original exact output hashes.
"""
from __future__ import annotations

import ast
import hashlib
import inspect
import math
import os
import sys
import textwrap
from pathlib import Path
from typing import Any

for _key in ("OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS", "MKL_NUM_THREADS"):
    os.environ[_key] = "1"

R057=R049=R075=Path(__file__).resolve().parent
import numpy as np
import batch as _batch
import build49 as _build49
from parts68 import Extra68 as _Extra68
import compiler74 as _compiler74
import collar71 as _collar71
import collar74 as _collar74

assert Path(_batch.__file__).resolve().parent == R057
assert Path(_build49.__file__).resolve().parent == R049


def _flexible_ring(self: Any, debug: bool = False) -> None:
    """Detect the exact shared boundary cycle; order its vertices by angle.

    It keeps the original coordinate quantization, face classification, and
    same-source duplicate-vertex reconciliation. A partial, branching, or
    multiple seam remains a hard failure.
    """
    original_meta = self.m
    if len(self.main) == 1:
        self.m = dict(original_meta, parts=[dict(original_meta["parts"][0], name="combined_body")])
    try:
        pr = self.main[0]
        ps = self.main_attr("POSITION")
        p = np.einsum("ijk,ik->ij", self.pre(pr), np.c_[ps, np.ones(len(ps))])[:, :3]
        anchor = self.head[:3, 3]
        length = np.linalg.norm(anchor - self.world(self.m["neck"])[:3, 3])
        if not np.isfinite(length) or length <= 1e-8:
            raise ValueError("invalid neck axis length")

        for strip, radial_limit, lower_limit, upper_limit in (
            (True, 1.55, -1.3, 0.85),
            (False, 1.55, -1.3, 0.85),
            (True, 2.2, -2.2, 1.5),
            (False, 2.2, -2.2, 1.5),
        ):
            parts = self.partition(strip)

            def border(side: int):
                from collections import Counter, defaultdict
                edge_uses = Counter()
                points: dict[tuple[int, int, int], set[int]] = defaultdict(set)
                for i, pair in enumerate(parts):
                    role = self.m["parts"][i]["name"].lower()
                    if not role.endswith(("_body", "_face")):
                        continue
                    for tri in pair[side]:
                        keys = []
                        for vertex in tri:
                            rel = (p[int(vertex)] - anchor) / length
                            if np.hypot(rel[0], rel[2]) > radial_limit or not lower_limit < rel[1] < upper_limit:
                                keys.append(None)
                                continue
                            key = tuple(np.floor(p[int(vertex)] * 1e5 + 0.5).astype(int))
                            points[key].add(int(vertex))
                            keys.append(key)
                        for a, b in zip(keys, keys[1:] + keys[:1]):
                            if a is not None and b is not None and a != b:
                                edge_uses[tuple(sorted((a, b)))] += 1
                return {edge for edge, use in edge_uses.items() if use == 1}, points

            head_edges, head_points = border(0)
            body_edges, body_points = border(1)
            # Match head-side quantized keys to body-side vertices only when
            # the underlying positions are already the same within 10 microns.
            fix: dict[tuple[int, int, int], tuple[int, int, int]] = {}
            for key in {v for edge in head_edges for v in edge}:
                near = [
                    candidate
                    for candidate in body_points
                    if math.dist(candidate, key) < 2
                    and np.linalg.norm(
                        p[next(iter(head_points[key]))] - p[next(iter(body_points[candidate]))]
                    ) < 1e-5
                ]
                if len(near) == 1:
                    fix[key] = near[0]
            if len(set(fix.values())) != len(fix):
                continue
            head_edges = {
                tuple(sorted((fix[a], fix[b])))
                for a, b in head_edges
                if a in fix and b in fix
            }
            head_points = {body_key: head_points[head_key] for head_key, body_key in fix.items()}
            shared_edges = head_edges & body_edges
            vertices = {v for edge in shared_edges for v in edge}
            if len(vertices) < 6 or len(shared_edges) != len(vertices):
                continue
            degree = {v: 0 for v in vertices}
            for a, b in shared_edges:
                degree[a] += 1
                degree[b] += 1
            if any(value != 2 for value in degree.values()):
                continue
            # A simple closed cycle must be one connected component.
            first = next(iter(vertices))
            seen = {first}
            todo = [first]
            adjacency = {v: [] for v in vertices}
            for a, b in shared_edges:
                adjacency[a].append(b)
                adjacency[b].append(a)
            while todo:
                for neighbor in adjacency[todo.pop()]:
                    if neighbor not in seen:
                        seen.add(neighbor)
                        todo.append(neighbor)
            if seen != vertices:
                continue
            angles = {
                key: math.atan2(
                    p[next(iter(head_points[key])), 0] - anchor[0],
                    p[next(iter(head_points[key])), 2] - anchor[2],
                )
                for key in vertices
            }
            start = min(vertices, key=lambda key: (angles[key], key))
            cycles = []
            for first_neighbor in adjacency[start]:
                ordered = [start, first_neighbor]
                previous, current = start, first_neighbor
                while len(ordered) < len(vertices):
                    next_nodes = [key for key in adjacency[current] if key != previous]
                    if len(next_nodes) != 1:
                        break
                    following = next_nodes[0]
                    if following == start or following in ordered:
                        break
                    ordered.append(following)
                    previous, current = current, following
                if len(ordered) != len(vertices):
                    continue
                if tuple(sorted((ordered[-1], start))) not in shared_edges:
                    continue
                theta = [angles[key] for key in ordered]
                winding = sum(
                    (theta[(i + 1) % len(theta)] - theta[i] + math.pi) % (2 * math.pi) - math.pi
                    for i in range(len(theta))
                )
                if winding > math.pi:
                    cycles.append((winding, ordered))
            if len(cycles) != 1:
                continue
            ordered = cycles[0][1]
            slots = {}
            for index, key in enumerate(ordered):
                slots[index] = (sorted(head_points[key]), sorted(body_points[key]), index)
            self.parts = parts
            self.slots = slots
            self.pos = p
            self.strip = strip
            self.ringWindow = (radial_limit, lower_limit, upper_limit)
            if debug:
                print(self.tag, "closed-seam", len(slots), "strip", strip, "border", len(head_edges), len(body_edges))
            return
        raise ValueError("unsupported seam family: no single shared closed loop")
    finally:
        self.m = original_meta


class FlexibleSource(_Extra68):
    """R27.057 input parsed with conservative R27.068 partition evidence."""

    def __init__(self, uid: str, side: str, data: bytes) -> None:
        super().__init__(uid, side, data)
        # R27.075 can preserve these validated optional part classes. New
        # R27.091 sources have not been registered for those classes, so keep
        # them empty rather than infer extra ownership.
        self.aux70 = set()
        self.components70 = []
        self.accessory71 = []
        self.mount71 = []
        self.patch71 = None

    def ring(self, debug: bool = False) -> None:
        _flexible_ring(self, debug)


class _RangeOfSeamPoints(ast.NodeTransformer):
    """Change only literal range(8) seam loops to the controlled point count."""
    replaced = 0

    def visit_Call(self, node):
        self.generic_visit(node)
        if (
            isinstance(node.func, ast.Name)
            and node.func.id == "range"
            and len(node.args) == 1
            and isinstance(node.args[0], ast.Constant)
            and node.args[0].value == 8
        ):
            self.replaced += 1
            return ast.copy_location(
                ast.Call(
                    func=ast.Name(id="range", ctx=ast.Load()),
                    args=[
                        ast.Call(
                            func=ast.Name(id="len", ctx=ast.Load()),
                            args=[ast.Attribute(value=ast.Name(id="B", ctx=ast.Load()), attr="slots", ctx=ast.Load())],
                            keywords=[],
                        )
                    ],
                    keywords=[],
                ),
                node,
            )
        return node


def _variable_function(fn: Any, expected: int):
    source = textwrap.dedent(inspect.getsource(fn))
    tree = ast.parse(source)
    replacer = _RangeOfSeamPoints()
    tree = replacer.visit(tree)
    ast.fix_missing_locations(tree)
    if replacer.replaced != expected:
        raise RuntimeError(f"unexpected seam loop count for {fn.__module__}.{fn.__name__}: {replacer.replaced}")
    namespace = dict(fn.__globals__)
    exec(compile(tree, inspect.getsourcefile(fn) + "#R27.091", "exec"), namespace)
    return namespace[fn.__name__]


_collar71.ring = _variable_function(_collar71.ring, 2)
_collar71.plan = _variable_function(_collar71.plan, 1)
_collar74._fans = _variable_function(_collar74._fans, 1)
_compiler74.compile_rig = _variable_function(_compiler74.compile_rig, 3)
_build49.compile_rig = _compiler74.compile_rig


def _load_source(uid: str, side: str) -> FlexibleSource:
    if uid not in _batch.verified:
        raise ValueError(f"unverified R27.057 source: {uid}")
    return FlexibleSource(uid, side, _batch.raw(uid))


def inspect_source(uid: str) -> dict[str, Any]:
    """Read a frozen source and return its fingerprint, loop, clips and attributes."""
    src = _load_source(uid, "B")
    faces = []
    for i, (primitive, sides) in enumerate(zip(src.main, src.parts, strict=True)):
        faces.append({
            "primitive": i,
            "material": src.g["materials"][primitive["material"]]["name"],
            "headFaces": len(sides[0]),
            "bodyFaces": len(sides[1]),
            "attributes": sorted(primitive["attributes"]),
            "morphTargetCount": len(primitive.get("targets", [])),
        })
    return {
        "id": uid,
        "label": src.m["label"],
        "sourceSha256": src.m["sha256"],
        "bytes": len(_batch.raw(uid)),
        "nativeClips": [a["name"] for a in src.g.get("animations", [])],
        "ringPoints": len(src.slots),
        "ringIndices": sorted(src.slots),
        "strip": src.strip,
        "ringWindow": list(src.ringWindow),
        "parts": faces,
        "haloNodes": [src.ns[i].get("name") for i in src.m.get("halo", [])],
        "mouthNodes": [src.ns[i].get("name") for i in src.m.get("mouths", [])],
        "otherMeshNodes": [
            src.ns[i].get("name")
            for i, node in enumerate(src.ns)
            if "mesh" in node and i != src.m["body"] and i not in src.m.get("halo", []) + src.m.get("mouths", [])
        ],
    }


def _align_ring_correspondence(head: FlexibleSource, body: FlexibleSource) -> dict[str, Any]:
    """Use one measured cyclic shift to pair equal-count closed loops."""
    n = len(head.slots)
    if n != len(body.slots):
        raise ValueError(f"incompatible seam point counts: head={n} body={len(body.slots)}")
    original = head.slots.copy()
    align = body.head @ np.linalg.inv(head.head)
    body_points = np.array([body.pos[body.slots[k][1][0]] for k in range(n)])
    candidates = []
    for offset in range(n):
        ordered = {k: original[(k + offset) % n] for k in range(n)}
        head_points = np.array([(align @ np.r_[head.pos[ordered[k][0][0]], 1.0])[:3] for k in range(n)])
        gaps = np.linalg.norm(body_points - head_points, axis=1)
        candidates.append((float(gaps.max()), float(np.sqrt(np.mean(gaps * gaps))), offset, gaps))
    max_gap, rms_gap, offset, gaps = min(candidates, key=lambda q: (q[0], q[1], q[2]))
    head.slots = {k: original[(k + offset) % n] for k in range(n)}
    return {
        "method": "equal-point-count cyclic angular alignment",
        "headOffset": offset,
        "pointCount": n,
        "maxGapMmBefore075": max_gap * 1000,
        "rmsGapMmBefore075": rms_gap * 1000,
        "slotGapsMmBefore075": (gaps * 1000).tolist(),
    }


def assemble_with_info(head_id: str, body_id: str) -> tuple[bytes, dict[str, Any]]:
    """Build and read back a detached one-skin model, returning bytes and proof."""
    head = _load_source(head_id, "H")
    body = _load_source(body_id, "B")
    if len(head.slots) < 6:
        raise ValueError("seam has fewer than six points")
    correspondence = _align_ring_correspondence(head, body)
    data, info = _build49.assemble(body, head)
    digest = hashlib.sha256(data).hexdigest()
    if info.get("sha256") != digest:
        raise AssertionError("assembly digest mismatch")
    gl = _batch.r.GLB(data)
    _collar74.verify(head, body, gl, info)
    if len(gl.g.get("skins", [])) != 1:
        raise AssertionError("result does not have exactly one skin")
    if len(gl.g.get("animations", [])) != len(info.get("sharedTakes", [])):
        raise AssertionError("native animation count differs from shared-take record")
    if len(info.get("seam", [])) != len(head.slots):
        raise AssertionError("result seam does not cover the source loop")
    # Each source primitive contributes the exact face side selected for its
    # actor role. Attributes and position morphs are retained by 049 geometry.
    expected = []
    for src, side in ((body, 1), (head, 0)):
        for primitive, split in zip(src.main, src.parts, strict=True):
            tris = split[side]
            if len(tris):
                expected.append((len(tris), sorted(primitive["attributes"]), len(primitive.get("targets", []))))
    out_mesh = gl.g["meshes"][gl.ns[info["mainNode"]]["mesh"]]
    actual = []
    for primitive in out_mesh["primitives"]:
        count = len(gl.get(primitive["indices"])) // 3
        attrs = sorted(primitive["attributes"])
        targets = len(primitive.get("targets", []))
        actual.append((count, attrs, targets))
    if expected != actual:
        raise AssertionError(f"main primitive preservation mismatch: expected={expected} actual={actual}")
    info = dict(info)
    info.update(
        sha256=digest,
        bytes=len(data),
        correspondence=correspondence,
        seamPoints=len(head.slots),
        mainPrimitiveCount=len(actual),
        mainFaces=sum(x[0] for x in actual),
        mainAttributes=sorted({key for _, attrs, _ in actual for key in attrs}),
        morphTargetPrimitives=sum(targets > 0 for _, _, targets in actual),
    )
    return data, info


def assemble(head_id: str, body_id: str) -> bytes:
    """Public interface. In an isolated Python process: assemble(head, body) -> bytes."""
    return assemble_with_info(head_id, body_id)[0]


def clear_caches() -> None:
    _batch.r.GLB.world.cache_clear()
    _batch.r.Writer.mat.cache_clear()
