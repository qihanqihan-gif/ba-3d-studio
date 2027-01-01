"""In-memory, topology-preserving 8-to-10 seam subdivision diagnostic.

Inputs are the frozen R27.057 cache. This module never writes GLB files.
It inserts two edge vertices into the eight-point side, preserves all face
ownership, UV corners, transformed normals, skinning and shared native clips,
then routes both ten-point rings through the frozen R27.075 variable-loop
adapter. Any changed action or face/material policy remains out of scope.
"""
from __future__ import annotations

import copy
import itertools
import math
import sys
from pathlib import Path
from typing import Any

import numpy as np

HERE = Path(__file__).resolve(strict=True).parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))
import assembly91 as _a


def _points(src: Any, side: int) -> np.ndarray:
    return np.array([src.pos[src.slots[k][side][0]] for k in range(len(src.slots))])


def _project(point: np.ndarray, start: np.ndarray, end: np.ndarray) -> tuple[float, np.ndarray]:
    edge = end - start
    den = float(edge @ edge)
    if den <= 1e-16:
        raise ValueError("zero length edge selected for seam interpolation")
    t = float(np.clip(((point - start) @ edge) / den, 0.0, 1.0))
    return t, start + t * edge


def _best_10_to_8(high: np.ndarray, low: np.ndarray) -> dict[str, Any]:
    """Pair ten actual points to eight existing corners plus two edge points."""
    if high.shape != (10, 3) or low.shape != (8, 3):
        raise ValueError(f"expected ten and eight ring points, got {high.shape} and {low.shape}")
    best = None
    for high_offset in range(10):
        high_order = [(q + high_offset) % 10 for q in range(10)]
        for skipped in itertools.combinations(range(10), 2):
            kept = [q for q in range(10) if q not in skipped]
            rank = {q: k for k, q in enumerate(kept)}
            for low_offset in range(8):
                pairs = []
                for q in kept:
                    hi = high_order[q]
                    li = (rank[q] + low_offset) % 8
                    pairs.append((q, hi, li, low[li], None))
                extras = []
                valid = True
                for q in skipped:
                    prev = max((x for x in kept if x < q), default=kept[-1] - 10)
                    nxt = min((x for x in kept if x > q), default=kept[0] + 10)
                    start_slot = (rank[prev % 10] + low_offset) % 8
                    end_slot = (rank[nxt % 10] + low_offset) % 8
                    if (end_slot - start_slot) % 8 != 1:
                        valid = False
                        break
                    high_index = high_order[q]
                    t, projected = _project(high[high_index], low[start_slot], low[end_slot])
                    extras.append((q, high_index, start_slot, end_slot, t, projected))
                if not valid:
                    continue
                split_edges = {(r[2], r[3]) for r in extras}
                # Do not split two adjacent edges. They could share one triangle
                # and would need a different local triangulation.
                starts = [e[0] for e in split_edges]
                if len(starts) != 2 or min((starts[0] - starts[1]) % 8, (starts[1] - starts[0]) % 8) <= 1:
                    continue
                for edge in split_edges:
                    ts = [r[4] for r in sorted((x for x in extras if (x[2], x[3]) == edge), key=lambda z: z[0])]
                    if any(t <= 1e-5 or t >= 1 - 1e-5 for t in ts) or any(x >= y for x, y in zip(ts, ts[1:])):
                        valid = False
                if not valid:
                    continue
                for q, high_index, start_slot, end_slot, t, projected in extras:
                    pairs.append((q, high_index, start_slot, projected, (start_slot, end_slot, t)))
                pairs.sort(key=lambda r: r[0])
                gaps = np.array([np.linalg.norm(high[r[1]] - r[3]) for r in pairs])
                key = (float(gaps.max()), float(np.sqrt(np.mean(gaps * gaps))), high_offset, low_offset, skipped)
                if best is None or key < best[0]:
                    best = (key, pairs, gaps)
    if best is None:
        raise ValueError("no order-preserving 10-to-8 edge correspondence with two separated splits")
    key, pairs, gaps = best
    split_points = []
    for q, high_index, low_slot, low_point, edge in pairs:
        if edge is None:
            continue
        split_points.append({
            "highOrderPosition": int(q),
            "highSourceSlot": int(high_index),
            "lowEdgeStartSlot": int(edge[0]),
            "lowEdgeEndSlot": int(edge[1]),
            "edgeFraction": float(edge[2]),
            "predictedGapMm": float(gaps[q] * 1000),
        })
    return {
        "maxGapMm": key[0] * 1000,
        "rmsGapMm": key[1] * 1000,
        "highOffset": key[2],
        "lowOffset": key[3],
        "skippedHighPositions": list(key[4]),
        "slotGapsMm": (gaps * 1000).tolist(),
        "splits": split_points,
    }


def _virtual_accessor(src: Any, accessor: dict[str, Any], data: np.ndarray, virtual: dict[int, np.ndarray]) -> int:
    idx = len(src.g["accessors"])
    record = {k: accessor[k] for k in ("componentType", "type") if k in accessor}
    record["count"] = len(data)
    record["extras"] = {"r27_092_virtual_in_memory": True}
    if data.size and record.get("type") != "SCALAR":
        record["min"] = np.min(data, axis=0).tolist()
        record["max"] = np.max(data, axis=0).tolist()
    elif data.size:
        record["min"] = [float(np.min(data))]
        record["max"] = [float(np.max(data))]
    src.g["accessors"].append(record)
    virtual[idx] = data
    return idx


def _interpolated_rows(src: Any, primitive: dict[str, Any], a: int, b: int, t: float) -> dict[str, np.ndarray]:
    attrs = primitive["attributes"]
    keys = set(attrs)
    required = {"POSITION", "NORMAL", "TEXCOORD_0", "JOINTS_0", "WEIGHTS_0"}
    if not required <= keys:
        raise ValueError(f"edge interpolation needs all five standard streams; got {sorted(keys)}")
    if keys - required:
        raise ValueError(f"unverified discrete edge attributes: {sorted(keys - required)}")
    rows: dict[str, np.ndarray] = {}
    for name in ("POSITION", "TEXCOORD_0"):
        values = src.get(attrs[name])
        rows[name] = ((1.0 - t) * values[a].astype(float) + t * values[b].astype(float)).astype(values.dtype)
    normal = (1.0 - t) * src.get(attrs["NORMAL"])[a].astype(float) + t * src.get(attrs["NORMAL"])[b].astype(float)
    norm = float(np.linalg.norm(normal))
    if norm <= 1e-12:
        raise ValueError("interpolated edge normal cancels to zero")
    rows["NORMAL"] = (normal / norm).astype(src.get(attrs["NORMAL"]).dtype)
    joints = src.get(attrs["JOINTS_0"])
    weights = src.get(attrs["WEIGHTS_0"])
    merged: dict[int, float] = {}
    for idx, weight in zip(joints[a], weights[a]):
        merged[int(idx)] = merged.get(int(idx), 0.0) + float(weight) * (1.0 - t)
    for idx, weight in zip(joints[b], weights[b]):
        merged[int(idx)] = merged.get(int(idx), 0.0) + float(weight) * t
    top = sorted(((j, w) for j, w in merged.items() if w > 1e-10), key=lambda q: (-q[1], q[0]))[:4]
    total = sum(w for _, w in top)
    if total <= 1e-12:
        raise ValueError("interpolated edge weights are empty")
    joint_row = np.zeros(joints.shape[1], dtype=joints.dtype)
    weight_row = np.zeros(weights.shape[1], dtype=weights.dtype)
    for slot, (joint, weight) in enumerate(top):
        joint_row[slot] = joint
        weight_row[slot] = weight / total
    rows["JOINTS_0"] = joint_row
    rows["WEIGHTS_0"] = weight_row
    if np.any(rows["WEIGHTS_0"] < 0) or abs(float(rows["WEIGHTS_0"].sum()) - 1.0) > 2e-7:
        raise AssertionError("edge interpolation did not produce normalized nonnegative skin weights")
    return rows


def _split_two_edges(src: Any, side: int, split_specs: list[dict[str, Any]]) -> dict[str, Any]:
    if len(src.slots) != 8 or side not in (0, 1) or len(split_specs) != 2:
        raise ValueError("edge splitter requires one eight-point side and exactly two split edges")
    attr_maps = [p["attributes"] for p in src.main]
    common_names = set(attr_maps[0])
    if any(set(a) != common_names for a in attr_maps):
        raise ValueError("different primitive attribute sets across the shared vertex stream")
    for name in common_names:
        ids = {a[name] for a in attr_maps}
        if len(ids) != 1:
            raise ValueError(f"primitives do not share one vertex accessor for {name}")
    base_attr_ids = dict(attr_maps[0])
    base_arrays = {name: src.get(accessor) for name, accessor in base_attr_ids.items()}
    base_count = len(base_arrays["POSITION"])
    if any(len(a) != base_count for a in base_arrays.values()):
        raise ValueError("shared vertex streams have different row counts")

    requests: dict[tuple[int, int], list[float]] = {}
    for row in split_specs:
        start = int(row["lowEdgeStartSlot"])
        end = int(row["lowEdgeEndSlot"])
        if (end - start) % 8 != 1:
            raise ValueError(f"nonadjacent ring edge selected: {start}->{end}")
        requests.setdefault((start, end), []).append(float(row["edgeFraction"]))
    if len(requests) != 2 or set(requests).intersection({(b, a) for a, b in requests}):
        raise ValueError("split plan does not name exactly two different oriented ring edges")

    virtual: dict[int, np.ndarray] = {}
    original_get = src.get
    def get(accessor: int) -> np.ndarray:
        if accessor in virtual:
            return virtual[accessor]
        return original_get(accessor)
    src.get = get

    appended = {name: [] for name in base_attr_ids}
    new_vertex_count = 0
    new_faces_by_side = [0, 0]
    max_weight_sum_error = 0.0
    details = []
    new_parts = list(src.parts)
    for primitive_i, primitive in enumerate(src.main):
        role_sides = list(src.parts[primitive_i])
        for split_side in (0, 1):
            selected = np.asarray(role_sides[split_side]).reshape(-1, 3)
            rewritten = []
            edge_hit_count = {edge: 0 for edge in requests}
            for tri_arr in selected:
                tri = [int(v) for v in tri_arr]
                matched = []
                for edge in requests:
                    start_slot, end_slot = edge
                    starts = set(int(v) for v in src.slots[start_slot][split_side])
                    ends = set(int(v) for v in src.slots[end_slot][split_side])
                    for k in range(3):
                        u, v = tri[k], tri[(k + 1) % 3]
                        if (u in starts and v in ends) or (u in ends and v in starts):
                            matched.append((edge, k, u, v, u in starts))
                if not matched:
                    rewritten.append(tri)
                    continue
                if len(matched) != 1:
                    raise ValueError("one face contains multiple split boundary edges; preserve topology with a three-corner subdivision")
                edge, k, u, v, forward = matched[0]
                edge_hit_count[edge] += 1
                fractions = sorted(requests[edge], reverse=not forward)
                mids = []
                low_start = u if forward else v
                low_end = v if forward else u
                for original_t in fractions:
                    # low_start/low_end are always in ring order. Only the
                    # child-triangle order changes with face winding.
                    t = original_t
                    rows = _interpolated_rows(src, primitive, low_start, low_end, t)
                    weight_error = abs(float(rows["WEIGHTS_0"].sum()) - 1.0)
                    max_weight_sum_error = max(max_weight_sum_error, weight_error)
                    new_index = base_count + new_vertex_count
                    new_vertex_count += 1
                    for name, row in rows.items():
                        appended[name].append(np.asarray(row))
                    mids.append(new_index)
                    details.append({"side": "head" if split_side == 0 else "body", "primitive": primitive_i, "edge": [int(low_start), int(low_end)], "t": float(t), "vertex": new_index, "weightSumError": weight_error})
                start = tri[k]
                end = tri[(k + 1) % 3]
                opposite = tri[(k + 2) % 3]
                chain = [start] + mids + [end]
                children = [[chain[j], chain[j + 1], opposite] for j in range(len(chain) - 1)]
                rewritten.extend(children)
                new_faces_by_side[split_side] += len(children) - 1
            for edge, hits in edge_hit_count.items():
                if hits:
                    details.append({"side": "head" if split_side == 0 else "body", "primitive": primitive_i, "edgeSlots": list(edge), "adjacentFaceCopies": hits})
            role_sides[split_side] = np.asarray(rewritten, dtype=selected.dtype).reshape(-1, 3)
        new_parts[primitive_i] = tuple(role_sides)
    if new_vertex_count == 0:
        raise ValueError("selected edges did not touch a routed face")
    for split_side in (0, 1):
        for edge in requests:
            used = sum(1 for q in details if q.get("side") == ("head" if split_side == 0 else "body") and q.get("edgeSlots") == list(edge))
            if used == 0:
                raise ValueError(f"selected seam edge had no adjacent routed face on {'head' if split_side == 0 else 'body'} side: {edge}")

    virtual_attrs = {}
    for name, accessor in base_attr_ids.items():
        rows = appended[name]
        if not rows:
            raise ValueError(f"missing interpolated rows for {name}")
        old = base_arrays[name]
        combined = np.concatenate((old, np.asarray(rows, dtype=old.dtype)), axis=0)
        virtual_attrs[name] = _virtual_accessor(src, src.g["accessors"][accessor], combined, virtual)
    for primitive in src.main:
        primitive["attributes"] = {name: virtual_attrs[name] for name in base_attr_ids}
    src.parts = new_parts
    # The seam detector must use the already verified per-face route. It must
    # never infer a new head/body assignment from interpolated weights.
    src.partition = lambda strip: src.parts
    src.ring()
    if len(src.slots) != 10:
        raise ValueError(f"edge subdivision did not create ten detected slots: {len(src.slots)}")
    return {
        "side": "head" if side == 0 else "body",
        "splitVertices": new_vertex_count,
        "splitFacesAdded": sum(new_faces_by_side),
        "splitFacesAddedBySide": {"head": new_faces_by_side[0], "body": new_faces_by_side[1]},
        "selectedRoleFaceAdditions": new_faces_by_side[side],
        "originalPointCount": 8,
        "detectedPointCount": len(src.slots),
        "splitDetails": details,
        "weightSumMaxError": max_weight_sum_error,
    }


def _surface_quality(head: Any, body: Any, data: bytes, info: dict[str, Any]) -> dict[str, Any]:
    gl = _a._batch.r.GLB(data)
    A = np.asarray(info["headMatrix"])
    fans = _a._collar74._fans(head, body, A)
    if fans is None:
        raise ValueError("R27.075 full adjacent-face check could not classify this primitive layout")
    reference, indices = fans
    h, b = _a._collar71.ring(head, body, A)
    expected_points = _a._collar74.anchor(h, b, info.get("collar71"))
    expected = reference.copy()
    mask = indices >= 0
    expected[mask] = expected_points[indices[mask]]
    quality = _a._collar74._quality(reference, expected[None])
    if quality is None or not bool(quality[3][0]):
        if quality is None:
            raise ValueError("R27.075 adjacent-face quality scorer rejected degenerate reference faces")
        raise ValueError("interpolated seam failed R27.075 adjacent-face edge/normal/area limits")

    out_primitives = gl.g["meshes"][gl.ns[info["mainNode"]]["mesh"]]["primitives"]
    seam_vertices: dict[int, set[int]] = {}
    for point in info["seam"]:
        for slot, vertex in point["B"] + point["H"]:
            seam_vertices.setdefault(int(slot), set()).add(int(vertex))
    actual_rows = []
    position_copies = 0
    for slot, vertices in sorted(seam_vertices.items()):
        primitive = out_primitives[slot]
        triangles = gl.get(primitive["indices"]).reshape(-1, 3)
        touched = triangles[np.isin(triangles, list(vertices)).any(1)]
        actual_rows.append(gl.get(primitive["attributes"]["POSITION"])[touched].astype(float))
        position_copies += int(np.isin(touched, list(vertices)).sum())
    actual = np.concatenate(actual_rows, axis=0)
    if actual.shape != expected.shape or not np.allclose(actual, expected, atol=2e-6, rtol=0):
        raise ValueError(f"serialized adjacent faces differ from predicted seam fan: expected={expected.shape}, actual={actual.shape}")
    serialized_quality = _a._collar74._quality(reference, actual[None])
    if serialized_quality is None or not bool(serialized_quality[3][0]):
        raise ValueError("serialized adjacent faces failed R27.075 edge/normal/area limits")

    max_seam_position_delta = 0.0
    max_seam_weight_delta = 0.0
    seam_points = 0
    for point in info["seam"]:
        locs = point["B"] + point["H"]
        if not locs:
            raise AssertionError("empty seam slot")
        positions = []
        joints = []
        weights = []
        for slot, vertex in locs:
            attrs = out_primitives[slot]["attributes"]
            positions.append(gl.get(attrs["POSITION"])[vertex])
            joints.append(gl.get(attrs["JOINTS_0"])[vertex])
            weights.append(gl.get(attrs["WEIGHTS_0"])[vertex])
        max_seam_position_delta = max(max_seam_position_delta, float(np.linalg.norm(np.asarray(positions) - positions[0], axis=1).max()))
        max_seam_weight_delta = max(max_seam_weight_delta, float(np.max(np.abs(np.asarray(weights) - weights[0]))))
        if not all(np.array_equal(joints[0], q) for q in joints[1:]) or not all(np.array_equal(weights[0], q) for q in weights[1:]):
            raise ValueError("serialized seam skin vectors are not synchronized")
        if np.min(weights[0]) < 0 or abs(float(weights[0].sum()) - 1) > 2e-7:
            raise ValueError("serialized seam skin weights are not normalized")
        seam_points += 1
    if max_seam_position_delta > 2e-6 or max_seam_weight_delta > 2e-7:
        raise ValueError("serialized seam positions or skin weights diverged")

    # Compare the serialized UV corners and independently transformed normals
    # against the exact routed source vertex rows for every main primitive.
    max_uv_error = 0.0
    max_normal_error = 0.0
    primitive_index = 0
    for src, side, is_head in ((body, 1, False), (head, 0, True)):
        for primitive, split in zip(src.main, src.parts, strict=True):
            triangles = np.asarray(split[side]).reshape(-1, 3)
            if not len(triangles):
                continue
            used = np.unique(triangles.reshape(-1))
            out_primitive = out_primitives[primitive_index]
            primitive_index += 1
            source_attrs = primitive["attributes"]
            output_attrs = out_primitive["attributes"]
            expected_uv = src.get(source_attrs["TEXCOORD_0"])[used]
            actual_uv = gl.get(output_attrs["TEXCOORD_0"])
            if expected_uv.shape != actual_uv.shape or not np.array_equal(expected_uv, actual_uv):
                raise ValueError("serialized UV corners changed during edge subdivision/assembly")
            max_uv_error = max(max_uv_error, float(np.max(np.abs(expected_uv.astype(float) - actual_uv.astype(float)))))
            pre = src.pre(primitive)[used]
            if is_head:
                pre = A @ pre
            linear = pre[:, :3, :3]
            source_normal = src.get(source_attrs["NORMAL"])[used]
            transformed = np.einsum("ijk,ik->ij", linear, source_normal)
            expected_normal = transformed / np.maximum(np.linalg.norm(transformed, axis=1, keepdims=True), 1e-20)
            actual_normal = gl.get(output_attrs["NORMAL"]).astype(float)
            if expected_normal.shape != actual_normal.shape or not np.allclose(expected_normal, actual_normal, atol=2e-6, rtol=0):
                raise ValueError("serialized independent normals changed during edge subdivision/assembly")
            max_normal_error = max(max_normal_error, float(np.max(np.abs(expected_normal - actual_normal))))
            weights = gl.get(output_attrs["WEIGHTS_0"]).astype(float)
            if not np.isfinite(weights).all() or weights.min() < 0 or np.max(np.abs(weights.sum(1) - 1)) > 2e-7:
                raise ValueError("serialized skin weights are invalid after edge subdivision")
    if primitive_index != len(out_primitives):
        raise ValueError(f"source-to-output primitive routing count changed: {primitive_index} vs {len(out_primitives)}")
    if len(gl.g.get("skins", [])) != 1:
        raise ValueError("serialized output does not have one skin")
    if len(gl.g.get("animations", [])) != len(info["sharedTakes"]):
        raise ValueError("serialized native action count changed")
    lo, hi, cos, _ = quality
    return {
        "adjacentTriangles": len(reference),
        "minEdgeRatio": float(lo[0]),
        "maxEdgeRatio": float(hi[0]),
        "minNormalCos": float(cos[0]),
        "serializedAdjacentTriangles": len(actual),
        "serializedPositionMatch": True,
        "sharedSeamPoints": seam_points,
        "seamCopiesPositionMaxDelta": max_seam_position_delta,
        "seamCopiesWeightMaxDelta": max_seam_weight_delta,
        "uvMaxAbsoluteError": max_uv_error,
        "transformedNormalMaxAbsoluteError": max_normal_error,
        "oneSkin": True,
        "nativeClipCount": len(gl.g.get("animations", [])),
        "nativeClipNames": info["sharedTakes"],
        "uvAndNormalStreams": "PASS; every selected output primitive compared to exact source corners after head transform",
    }


def assemble_10_to_8(head_id: str, body_id: str) -> tuple[bytes, dict[str, Any]]:
    """Split exactly two nonadjacent boundary edges of the eight-point side."""
    head = _a._load_source(head_id, "H")
    body = _a._load_source(body_id, "B")
    n_head, n_body = len(head.slots), len(body.slots)
    if (n_head, n_body) not in ((10, 8), (8, 10)):
        raise ValueError(f"expected 10×8 or 8×10 source pair; got {n_head}×{n_body}")
    align = body.head @ np.linalg.inv(head.head)
    head_points = (np.c_[_points(head, 0), np.ones(n_head)] @ align.T)[:, :3]
    body_points = _points(body, 1)
    if n_head == 10:
        high, low_points, low_source, low_side = head_points, body_points, body, 1
    else:
        high, low_points, low_source, low_side = body_points, head_points, head, 0
    mapping = _best_10_to_8(high, low_points)
    if mapping["maxGapMm"] > 8.0:
        raise ValueError(f"10-to-8 interpolated correspondence still exceeds the narrow rest-pose limit: {mapping['maxGapMm']:.6f} mm")
    split = _split_two_edges(low_source, low_side, mapping["splits"])

    original_loader = _a._load_source
    original_alignment = _a._align_ring_correspondence
    prepared = {(head_id, "H"): head, (body_id, "B"): body}
    def loader(uid: str, side: str):
        return prepared.get((uid, side)) or original_loader(uid, side)
    def alignment_with_persistent_offset(h: Any, b: Any) -> dict[str, Any]:
        record = original_alignment(h, b)
        offset = int(record["headOffset"])
        if offset:
            ordinary_ring = h.ring
            def ring_with_offset(debug: bool = False) -> None:
                ordinary_ring(debug)
                canonical = h.slots.copy()
                h.slots = {k: canonical[(k + offset) % len(canonical)] for k in range(len(canonical))}
            h.ring = ring_with_offset
        return record
    _a._load_source = loader
    _a._align_ring_correspondence = alignment_with_persistent_offset
    try:
        data, info = _a.assemble_with_info(head_id, body_id)
        quality = _surface_quality(head, body, data, info)
    finally:
        _a._load_source = original_loader
        _a._align_ring_correspondence = original_alignment
        _a.clear_caches()
    result = dict(info)
    result.update(
        interpolationRoute={
            "method": "cyclic order-preserving mapping, retain all ten high-side points, project two omitted-point targets onto two separated low-side edges and split",
            "ringPointsBefore": [n_head, n_body],
            "ringPointsAfter": [len(head.slots), len(body.slots)],
            "mapping": mapping,
            "split": split,
            "thresholdMm": 8.0,
            "thresholdPass": max(info["restGapBeforeMm"]) <= 8.0,
        },
        adjacentFaceQuality=quality,
    )
    return data, result


def assemble(head_id: str, body_id: str) -> bytes:
    return assemble_10_to_8(head_id, body_id)[0]
