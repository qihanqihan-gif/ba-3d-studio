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
