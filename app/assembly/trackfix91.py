from __future__ import annotations

import argparse
import collections
import hashlib
import json
import os
import sys
import types
from pathlib import Path

for _key in ("MKL_NUM_THREADS", "OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS", "NUMEXPR_NUM_THREADS"):
    os.environ[_key] = "1"

import numpy as np
import engine60 as rt


def _curve_hash(interpolation, times, values):
    h = hashlib.sha256()
    h.update(interpolation.encode("ascii"))
    h.update(np.ascontiguousarray(times).tobytes())
    h.update(np.ascontiguousarray(values).tobytes())
    return h.hexdigest()


def _normalized_curve(src, anim, channel, factor):
    sampler = anim["samplers"][channel["sampler"]]
    source_times = src.get(sampler["input"]).reshape(-1).astype(float)
    times = (source_times * factor).astype("<f4")
    for u in range(len(times) - 2, -1, -1):
        if times[u] >= times[u + 1]:
            times[u] = np.nextafter(times[u + 1], np.float32(-np.inf))
    if not len(times) or times[0] < 0 or (len(times) > 1 and not np.all(np.diff(times) > 0)):
        raise ValueError("non-increasing normalized duplicate-track times")
    if np.max(np.abs(times.astype(float) - source_times * factor)) >= 2e-6:
        raise ValueError("duplicate-track normalized times exceeded the existing 2e-6 rounding guard")
    interpolation = sampler.get("interpolation", "LINEAR")
    values = src.get(sampler["output"])
    if interpolation == "CUBICSPLINE" and factor != 1.0:
        values = values.copy()
        keys = values.reshape(len(src.get(sampler["input"])), 3, -1)
        keys[:, 0, :] /= factor
        keys[:, 2, :] /= factor
    return interpolation, times, values


def _safe_empty_leaf(src, source_index, output_index, writer):
    source_node = src.ns[source_index]
    source_parents = [p for p, node in enumerate(src.ns) if source_index in node.get("children", [])]
    forbidden = {"mesh", "skin", "camera", "extensions", "weights", "extras"}
    if len(source_parents) > 1:
        return False, "source node has multiple parents"
    if source_index in src.joints or any(source_index in skin.get("joints", []) for skin in src.g.get("skins", [])):
        return False, "source node is a skin joint"
    if forbidden.intersection(source_node) or source_node.get("children"):
        return False, "source node has geometry, children, or extra dependencies"
    if set(source_node) - {"name", "translation", "rotation", "scale"}:
        return False, "source node has unreviewed properties"
    if not (0 <= output_index < len(writer.ns)):
        return False, "output node index is invalid"
    output_node = writer.ns[output_index]
    if forbidden.intersection(output_node) or output_node.get("children"):
        return False, "output node has geometry, children, or extra dependencies"
    if set(output_node) - {"name", "translation", "rotation", "scale"}:
        return False, "output node has unreviewed properties"
    parents = [p for p, node in enumerate(writer.ns) if output_index in node.get("children", [])]
    if len(parents) > 1:
        return False, "output node has multiple parents"
    return True, "empty transform leaf; no skin, mesh, child, camera, extension, or extras"


def _clone_leaf91(writer, output_index, source_tag, source_index, source_name, path, occurrence):
    base = writer.ns[output_index]
    parent = [p for p, node in enumerate(writer.ns) if output_index in node.get("children", [])]
    if len(parent) > 1:
        raise ValueError("duplicate-track output leaf has multiple parents")
    safe_path = "".join(c if c.isalnum() else "_" for c in path)
    node_name = f"{base.get('name', 'node')}__R27_091_{source_tag}_{source_index}_{safe_path}_{occurrence}"
    if any(node.get("name") == node_name for node in writer.ns):
        raise ValueError("duplicate-track isolation node name already exists")
    clone = {k: v for k, v in base.items() if k in ("name", "translation", "rotation", "scale")}
    clone["name"] = node_name
    clone["extras"] = {
        "R27_091_trackIsolation": {
            "sourceTag": source_tag,
            "sourceNode": int(source_index),
            "sourceName": source_name,
            "originalOutputNode": int(output_index),
            "path": path,
            "occurrence": int(occurrence),
            "meaning": "independent preserved animation track; effect interpretation unknown",
        }
    }
    index = len(writer.ns)
    writer.ns.append(clone)
    if parent:
        writer.ns[parent[0]].setdefault("children", []).append(index)
    else:
        writer.roots.append(index)
    return index, node_name


def prepare_duplicate_tracks91(B, H, lut, TAKES, hh, local69, writer):
    """Return (target plan, evidence) without replacing a conflicting curve.

    The compiler consumes the plan by (take, pre-remap node, path, occurrence).
    Exact-equal repeated curves are marked for safe duplicate removal. Conflicting
    tracks are routed in stable source occurrence order to independent empty leaf
    nodes, after all takes agree on count, identity order, timing, and leaf safety.
    """
    grouped = collections.defaultdict(dict)

    def duration(src, anim):
        return max(float(src.get(sampler["input"])[-1, 0]) for sampler in anim["samplers"])

    for take_name in TAKES:
        body_anim, = [a for a in B.g.get("animations", []) if a["name"] == take_name]
        head_anim, = [a for a in H.g.get("animations", []) if a["name"] == take_name]
        total = duration(B, body_anim)
        head_total = duration(H, head_anim)
        for src, anim, factor in ((B, body_anim, 1.0), (H, head_anim, total / head_total)):
            for channel in anim["channels"]:
                source_index = channel["target"]["node"]
                path = channel["target"]["path"]
                if source_index not in lut[src] or (
                    src is H and (source_index == hh or (
                        source_index not in H.headset
                        and source_index not in H.m["mouths"]
                        and source_index not in local69
                    ))
                ):
                    continue
                output_index = lut[src][source_index]
                interpolation, times, values = _normalized_curve(src, anim, channel, factor)
                source_name = src.name(source_index)
                same_name_indices = [k for k, node in enumerate(src.ns) if node.get("name") == source_name]
                record = {
                    "sourceTag": src.tag,
                    "sourceNode": int(source_index),
                    "sourceName": source_name,
                    "sameNameSourceNodeIndices": same_name_indices,
                    "outputNode": int(output_index),
                    "path": path,
                    "interpolation": interpolation,
                    "times": times,
                    "values": values,
                    "keyCount": int(len(times)),
                    "curveHash": _curve_hash(interpolation, times, values),
                }
                key = (int(output_index), path)
                grouped[key].setdefault(take_name, []).append(record)

    plan = {}
    metadata = []
    for key, by_take in grouped.items():
        counts = [len(by_take.get(take, [])) for take in TAKES]
        if max(counts, default=0) <= 1:
            continue
        if len(set(counts)) != 1:
            raise ValueError(f"duplicate track path count differs across takes for {key}: {dict(zip(TAKES, counts))}")
        sequences = [
            [(item["sourceTag"], item["sourceNode"]) for item in by_take[take]]
            for take in TAKES
        ]
        if any(sequence != sequences[0] for sequence in sequences[1:]):
            raise ValueError(f"duplicate track occurrence order differs across takes for {key}: {dict(zip(TAKES, sequences))}")

        comparisons = []
        any_conflict = False
        for take in TAKES:
            records = by_take[take]
            first = records[0]
            for occurrence, record in enumerate(records):
                time_equal = np.array_equal(first["times"], record["times"])
                interpolation_equal = first["interpolation"] == record["interpolation"]
                values_equal = np.array_equal(first["values"], record["values"])
                exact = time_equal and interpolation_equal and values_equal
                if occurrence and not exact:
                    any_conflict = True
                comparisons.append({
                    "take": take,
                    "occurrence": occurrence,
                    "sourceTag": record["sourceTag"],
                    "sourceNode": record["sourceNode"],
                    "sourceName": record["sourceName"],
                    "sameNameSourceNodeIndices": record["sameNameSourceNodeIndices"],
                    "outputNodeBefore": record["outputNode"],
                    "path": record["path"],
                    "interpolation": record["interpolation"],
                    "keyCount": record["keyCount"],
                    "curveHash": record["curveHash"],
                    "timeEqualToFirst": time_equal,
                    "interpolationEqualToFirst": interpolation_equal,
                    "valuesEqualToFirst": values_equal,
                    "exactEqualToFirst": exact,
                })

        base_index, path = key
        if not any_conflict:
            for take in TAKES:
                for occurrence in range(1, counts[0]):
                    plan[(take, base_index, path, occurrence)] = None
            metadata.append({
                "mode": "deduplicated-exact-equal-curves",
                "outputNodeBefore": base_index,
                "outputNodeName": writer.ns[base_index].get("name"),
                "path": path,
                "countPerTake": counts[0],
                "comparisons": comparisons,
            })
            continue

        source_refs = []
        for take in TAKES:
            for occurrence, record in enumerate(by_take[take]):
                ref = (record["sourceTag"], record["sourceNode"])
                if ref not in source_refs:
                    source_refs.append(ref)
        for source_tag, source_index in source_refs:
            src = B if source_tag == B.tag else H
            ok, why = _safe_empty_leaf(src, source_index, base_index, writer)
            if not ok:
                raise ValueError(
                    f"conflicting duplicate track cannot be isolated safely: side={source_tag}, "
                    f"sourceNode={source_index}, outputNode={base_index}, path={path}: {why}"
                )

        destinations = [base_index]
        destination_names = [writer.ns[base_index].get("name")]
        for occurrence in range(1, counts[0]):
            source_tag, source_index = sequences[0][occurrence]
            src = B if source_tag == B.tag else H
            clone_index, clone_name = _clone_leaf91(
                writer,
                base_index,
                source_tag,
                source_index,
                src.name(source_index),
                path,
                occurrence,
            )
            destinations.append(clone_index)
            destination_names.append(clone_name)
        for take in TAKES:
            for occurrence, destination in enumerate(destinations):
                plan[(take, base_index, path, occurrence)] = destination
        metadata.append({
            "mode": "conflicting-curves-isolated-to-independent-empty-leaves",
            "interpretation": "unknown; no effect semantics inferred",
            "outputNodeBefore": base_index,
            "outputNodeNameBefore": writer.ns[base_index].get("name"),
            "path": path,
            "countPerTake": counts[0],
            "destinationNodes": destinations,
            "destinationNames": destination_names,
            "sourceIdentitySequencePerTake": [
                {"take": take, "sourceNodes": [
                    {"sourceTag": x["sourceTag"], "sourceNode": x["sourceNode"], "sourceName": x["sourceName"]}
                    for x in by_take[take]
                ]}
                for take in TAKES
            ],
            "comparisons": comparisons,
        })
    return plan, metadata


def install_compiler91():
    compiler = rt.compiler74
    path = Path(compiler.__file__).resolve(strict=True)
    original = path.read_text(encoding="utf8")
    marker = " for name in TAKES:\n  ba,=[a for a in B.g['animations'] if a['name']==name]"
    replacement = " trackPlan91,trackIsolationMeta91=prepare_duplicate_tracks91(B,H,lut,TAKES,hh,local69,w)\n" + marker
    if original.count(marker) != 1:
        raise RuntimeError("compiler74 animation loop no longer matches the reviewed insertion point")
    patched = original.replace(marker, replacement, 1)
    old_init = "  samplers=[];channels=[];dedup=set();timeTable={};normalized={}"
    new_init = "  samplers=[];channels=[];dedup=set();timeTable={};normalized={};rankCounts91={}"
    if patched.count(old_init) != 1:
        raise RuntimeError("compiler74 per-take channel initialization no longer matches")
    patched = patched.replace(old_init, new_init, 1)
    old_target = """    j=lut[src][i]
    if trace is None:assert (j,path)not in dedup
    dedup.add((j,path));sm=anim['samplers'][ch['sampler']]"""
    new_target = """    j=lut[src][i]
    base_j=j;key=(base_j,path);rank=rankCounts91.get(key,0);rankCounts91[key]=rank+1
    dedup.add(key)
    target91=trackPlan91.get((name,base_j,path,rank),base_j)
    if target91 is None:continue
    j=target91;dedup.add((j,path));sm=anim['samplers'][ch['sampler']]"""
    if patched.count(old_target) != 1:
        raise RuntimeError("compiler74 duplicate-channel assertion no longer matches")
    patched = patched.replace(old_target, new_target, 1)
    report_marker = " report['_check70']=(linked70,anchors70,witnesses70,coat70)"
    report_insert = report_marker + "\n if trackIsolationMeta91:report['trackIsolation91']=trackIsolationMeta91"
    if patched.count(report_marker) != 1:
        raise RuntimeError("compiler74 report insertion point no longer matches")
    patched = patched.replace(report_marker, report_insert, 1)
    extras_marker = " g['asset']['extras']={'assembly46':{'schema':1,'bodyHash':B.m['sha256'],'headHash':H.m['sha256'],'seam':seam,'mainNode':mainNode}}"
    extras_insert = extras_marker + "\n if trackIsolationMeta91:g['asset']['extras']['assembly46']['trackIsolation91']=trackIsolationMeta91"
    if patched.count(extras_marker) != 1:
        raise RuntimeError("compiler74 GLB metadata insertion point no longer matches")
    patched = patched.replace(extras_marker, extras_insert, 1)
    compiler.prepare_duplicate_tracks91 = prepare_duplicate_tracks91
    exec(compile(patched, str(path), "exec"), compiler.__dict__)
    patched_compile = compiler.compile_rig
    rt.e.assemble.__globals__["compile_rig"] = patched_compile
    return patched_compile


def verify_track_isolation91(blob, rows):
    gl = rt.e.r.GLB(blob)
    embedded = gl.g["asset"]["extras"]["assembly46"].get("trackIsolation91", [])
    if embedded != rows:
        raise AssertionError("track-isolation metadata differs between report and serialized GLB")
    if not rows:
        return {"checked": 0, "status": "no duplicate tracks in this direction"}
    checks = 0
    for group in rows:
        if group["mode"] != "conflicting-curves-isolated-to-independent-empty-leaves":
            continue
        for row in group["comparisons"]:
            occurrence = row["occurrence"]
            destination = group["destinationNodes"][occurrence]
            take = row["take"]
            animation, = [a for a in gl.g.get("animations", []) if a["name"] == take]
            channels = [c for c in animation["channels"] if c["target"] == {"node": destination, "path": row["path"]}]
            if len(channels) != 1:
                raise AssertionError(f"isolated track target count is not one: {take} {destination} {row['path']} {len(channels)}")
            sampler = animation["samplers"][channels[0]["sampler"]]
            interpolation = sampler.get("interpolation", "LINEAR")
            times = gl.get(sampler["input"]).reshape(-1).astype("<f4")
            values = gl.get(sampler["output"])
            digest = _curve_hash(interpolation, times, values)
            if interpolation != row["interpolation"] or digest != row["curveHash"]:
                raise AssertionError(f"serialized duplicate track differs from source-normalized curve: {take} {row['sourceTag']}:{row['sourceNode']} {row['path']}")
            node = gl.ns[destination]
            if destination != group["outputNodeBefore"]:
                if node.get("mesh") is not None or node.get("skin") is not None or node.get("children"):
                    raise AssertionError("isolated duplicate node acquired geometry or children")
                if node.get("extras", {}).get("R27_091_trackIsolation", {}).get("sourceNode") != row["sourceNode"]:
                    raise AssertionError("isolated duplicate node lost source-index trace")
            checks += 1
    return {"checked": checks, "status": "serialized curves and leaf nodes verified"}
