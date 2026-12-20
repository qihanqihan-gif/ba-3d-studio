"""Build and apply animation supplements to their pinned R11 GLBs."""

import argparse
import base64
from dataclasses import dataclass
from functools import lru_cache
import gzip
import hashlib
import io
import json
import math
import os
from pathlib import Path
import runpy
import struct
import tempfile
import zlib


MAIN_FILE = "Arisu (Battle).glb"
MAIN_SHA256 = "11a1fbf7b5fde9252e09e8aec0fbdbe7fc91e946038682fb8e6c7c9f427fd89b"
CARRIER_SHA256 = "04157bb45178f7cc45c87d12ede753b7a9a19f0b1640dfe9f7383514ffae4524"
PACK_SHA256 = "f12f42cb12c6f8b9633bcd2d3ee973bd1647732f26646629f9b4922fdf53e618"
PACK_PATH = Path(__file__).resolve().with_name("aris-battle-carrier.json.gz")

CLIP_NAMES = ("Idle", "Walk")
BODY_NAMES = ("CH0334_Body", "CH0334_Arms_Body")
TRANSFORMS = ("translation", "rotation", "scale", "matrix")
PATH_TYPES = {"translation": "VEC3", "rotation": "VEC4", "scale": "VEC3", "weights": "SCALAR"}
FLOATS_PER_ELEMENT = {"SCALAR": 1, "VEC3": 3, "VEC4": 4}


@dataclass(frozen=True)
class Supplement:
    main_name: str
    main_sha256: str
    source_sha256: str
    pack_name: str
    revision: str
    source_key: str
    label: str
    clip_names: tuple[str, ...]
    aliases: dict[str, str]
    expand_bodies: tuple[str, ...] = ()
    # A known source-only morph is allowed only if the clip retains the named scale bone.
    source_only_morph: tuple[str, str] | None = None
    source_hide_marker: str | None = None
    mouth_names: tuple[str, ...] = ()
    skin_mesh_names: tuple[str, ...] = ()
    # Indexed by source clip. None keeps a distinct motion. A verified index
    # allows extra mouth channels only when they are constant at their rest value.
    equivalent_main_indices: tuple[int | None, ...] = ()
    reuse_main_samples: bool = False
    # A source with its own skin binding plays from its complete pinned GLB.
    native_file: bool = False
    framing: str | None = None
    clip_text: tuple[tuple[str, str], ...] = ()


ARISU = Supplement(
    MAIN_FILE, MAIN_SHA256, CARRIER_SHA256, PACK_PATH.name, PACK_SHA256,
    "carrier", "Carrier", CLIP_NAMES, {"CH0334_Carrier_Mesh": "CH0334_Mesh"},
    expand_bodies=BODY_NAMES,
    source_only_morph=("CH0334_Weapon01", "Bip001_Weapon"),
    source_hide_marker="switch0",
)
KEI = Supplement(
    "Kei.glb",
    "eae652421d870907e5b450eac067e99bc07fe232a82af886b464d617956fa158",
    "03b567f774dc0a1db6712a09a545c53aab333df73eb052c58c4fc56c332392ee",
    "kei-carrier2.json.gz",
    "02c132a24cd4ab2f0ed95e0d7dc62a0513d973bff1f226b9b3a6f715824d8d01",
    "carrier2", "Carrier 2", ("Idle", "Walk"),
    {
        "CH0335_Carrier2_Mesh": "CH0335_Mesh",
        "CH0335_Carrier2": "CH0335",
        "CH0335_Carrier2_Halo": "CH0335_Halo",
    },
    equivalent_main_indices=(1, 2),
)
REISA = Supplement(
    "Reisa (Magical).glb",
    "fc9b534af37c14c13e24cebce5cae9807ae40653c4bc2a906322eaa80be6e338",
    "c2dde5491745d7594b671d9474189320337f4112be5da4680f6c9f8bd600f85e",
    "reisa-magical-special.json.gz",
    "f46eec412a354452b8a6483f05a967306c2759c59d54cfada53a200ad942affb",
    "special", "Special",
    ("Normal_Idle", "Vital_Death", "Vital_Panic", "Vital_Retreat", "Public01", "Appear"),
    {"SM032601_Mesh": "CH0326_Mesh", "SM032601": "CH0326"},
    mouth_names=("Mouth_101", "Mouth_205"),
    skin_mesh_names=("CH0326_Body",),
)
TOKI = Supplement(
    "Toki (Battle).glb",
    "56eba6e74a6f80fbeef834bcf1d70705e0fb997b2eb4ead2a6aa9a532ef7e50a",
    "2d52d1479625af195bfa4f29f9ec5f57f47e3ad3baa42ac6dcffbb0da0b821f1",
    "toki-battle-scenario.json.gz",
    "10b184fb5158aacff22cb4ff81292ec3908dce8103bf2054adaba43b153161f1",
    "scenario", "Scenario",
    ("Exs01", "Exs02", "Normal_Idle", "Normal_Attack_Delay", "Normal_Attack_End",
     "Normal_Attack_Ing", "Normal_Attack_Start", "Normal_Reload", "Move_End_Normal",
     "Move_Ing", "Vital_Death", "Vital_Panic"),
    {"CH0333_Scenario_Mesh": "CH0333_Mesh", "CH0333_Scenario": "CH0333",
     "CH0333_Scenario_Halo": "CH0333_Halo"},
    equivalent_main_indices=(None, None, 14, 15, 16, 17, 18, 21, 29, 30, None, None),
    reuse_main_samples=True,
)
KEI_SCENARIO = Supplement(
    "Kei (Scenario 1).glb",
    "472e5129d86c979935a5b2694b2c2996390c36f764a1dbd88bc02ba7482cdbe4",
    "198f88a56ff453cca7d882fd0a1ab2c2ca5faae27c71a0bc22256550a903ab86",
    "kei-scenario1-carrier.json.gz",
    "52e09320b089ce653d8744fc8f66da8765972f6772bec296ee09218c719af3d3",
    "carrier", "Carrier", ("Idle",),
    {"CH0335_Carrier_Mesh": "CH0335_Scenario_01_Mesh", "CH0335_Carrier": "CH0335_Scenario_01",
     "CH0335_Carrier_Halo": "CH0335_Scenario_01_Halo"},
)
EIMI_SCENARIO = Supplement(
    "Eimi (Battle) (Scenario).glb",
    "e30b2df3e716791c8ba67f659aae305f6cb9e5ba4c3321c0e18e6b0b3d60cc9a",
    "8c64c9b1fc4f542d83ccb8d113807ceef0999fe5e8a994127d4d31063b9e3418",
    "Eimi (Battle) (Carrier).glb",
    "8c64c9b1fc4f542d83ccb8d113807ceef0999fe5e8a994127d4d31063b9e3418",
    "carrier", "Carrier", ("Cafe_Idle", "Cafe_Walk"), {}, native_file=True,
)
RANA = Supplement(
    "古畑兰娜 (Rana).glb",
    "dd1e14315f201342be72a5fe6a4d95eaba54dabe4b99328543a861364b130944",
    "3d3075f1665f7a89652e9c8ee00857b5f4ad889190d477f28e6b14edda019d61",
    "Rana (SM032201).glb",
    "3d3075f1665f7a89652e9c8ee00857b5f4ad889190d477f28e6b14edda019d61",
    "koinu", "子犬号", (
        "SM032201_Move_Ing", "SM032201_Normal_Attack_Ing",
        "SM032201_Normal_Idle", "SM032201_Ex01",
        "SM032201_Appearance", "SM032201_Move_End_Normal",
        "SM032201_Normal_Attack_Delay", "SM032201_Normal_Attack_End",
        "SM032201_Normal_Attack_Start", "SM032201_Normal_Reload",
        "SM032201_Vital_Destroy", "SM032201_Vital_Panic",
        "SM032201_Vital_Retreat", "CH0322_Exs_Cutin_01",
        "CH0322_Exs_Cutin_02", "CH0322_Exs_Cutin_03",
        "CH0322_Exs_Cutin_04", "CH0322_Exs_Cutin_05",
    ), {}, native_file=True, framing="vehicle",
)
NATSU_DREAMMAKER = Supplement(
    "Natsu (Band).glb",
    "c0ea97fc02f41d9de60c46ee00431f468b8c8e4a2f326a10ff467e955e30faba",
    "ec9ac7d2fd601b910e43ec55f11d0cfb8fa06c0f2f05bbcb2b78fdb35034a0e2",
    "Natsu (Band) (No Weapon).glb",
    "ec9ac7d2fd601b910e43ec55f11d0cfb8fa06c0f2f05bbcb2b78fdb35034a0e2",
    "minigame", "乐队养成", ("DessertTable", "Drum", "Idle", "Stretching", "Study"),
    {}, native_file=True,
    clip_text=(
        ("乐队养成 · 甜点桌", "甜点休息段的小夏角色轨。原场景另有甜点桌和其他成员的轨道。"),
        ("乐队养成 · 练鼓", "分组排练和全员排练共用的小夏鼓手动作。"),
        ("乐队养成 · 待机", "第 1 天和第 7 天时间轴使用的小夏待机。"),
        ("乐队养成 · 拉伸", "第 5 天拉伸段的小夏角色轨。"),
        ("乐队养成 · 学习", "第 2 天学习段的小夏角色轨。原场景另有书桌和其他成员的轨道。"),
    ),
)
SUPPLEMENTS = {profile.main_name.casefold(): profile for profile in
               (ARISU, KEI, REISA, TOKI, KEI_SCENARIO, EIMI_SCENARIO, RANA, NATSU_DREAMMAKER)}
SUPPLEMENTS_BY_SHA = {profile.main_sha256: profile for profile in SUPPLEMENTS.values()}


class MotionPackError(ValueError):
    """The pinned model or its animation supplement could not be used."""


def _check(condition, message):
    if not condition:
        raise MotionPackError(message)


def _sha256(data):
    return hashlib.sha256(data).hexdigest()


def _read(path):
    try:
        return Path(path).read_bytes()
    except OSError as exc:
        raise MotionPackError(f"Cannot read {Path(path).name}: {exc.strerror}") from exc


def _glb(data):
    _check(len(data) >= 28, "GLB header is truncated")
    magic, version, length, json_size, json_kind = struct.unpack_from("<4sIII4s", data)
    _check(magic == b"glTF" and version == 2 and length == len(data), "Invalid GLB header")
    _check(json_kind == b"JSON" and json_size % 4 == 0 and 28 + json_size <= length,
           "Invalid GLB JSON chunk")
    document = json.loads(data[20:20 + json_size])
    bin_size, bin_kind = struct.unpack_from("<I4s", data, 20 + json_size)
    _check(bin_kind == b"BIN\0" and bin_size % 4 == 0 and 28 + json_size + bin_size == length,
           "Invalid GLB BIN chunk")
    buffers = document["buffers"]
    _check(document["asset"]["version"] == "2.0" and len(buffers) == 1 and "uri" not in buffers[0],
           "Expected one embedded glTF 2.0 buffer")
    size = buffers[0]["byteLength"]
    _check(0 <= size <= bin_size <= size + 3 and not any(data[28 + json_size + size:]),
           "GLB buffer length or padding is invalid")
    return document, memoryview(data)[28 + json_size:28 + json_size + size]


def _json_bytes(value):
    return json.dumps(value, separators=(",", ":"), ensure_ascii=False, allow_nan=False).encode("utf-8")


def _write_glb(document, binary, extra_binary):
    header = _json_bytes(document)
    header += b" " * (-len(header) % 4)
    bin_size = len(binary) + len(extra_binary)
    padding = b"\0" * (-bin_size % 4)
    return b"".join((
        struct.pack("<4sIII4s", b"glTF", 2, 28 + len(header) + bin_size + len(padding), len(header), b"JSON"),
        header, struct.pack("<I4s", bin_size + len(padding), b"BIN\0"),
        binary, extra_binary, padding,
    ))


def _get(items, index):
    _check(type(index) is int and 0 <= index < len(items), f"Invalid glTF index: {index}")
    return items[index]


def _describe_nodes(document, aliases=None):
    """Index reachable nodes by the exact hierarchy and by mesh or transform role."""
    nodes = document["nodes"]
    scene = _get(document["scenes"], document["scene"])
    by_index = {}
    by_path = {}
    aliases = aliases or {}

    def visit(index, lineage, parent_transforms):
        _check(index not in by_index, "Node has multiple parents or a cycle")
        node = _get(nodes, index)
        name = node["name"]
        transform = tuple(tuple(node.get(key, ())) for key in TRANSFORMS)
        transforms = (*parent_transforms, transform)
        path = (*lineage, (aliases.get(name, name), "mesh" in node))
        _check(path not in by_path, f"Ambiguous glTF node path: {path}")
        by_index[index] = (path, transforms)
        by_path[path] = index
        for child in node.get("children", ()):
            visit(child, path, transforms)

    for root in scene["nodes"]:
        visit(root, (), ())
    return by_index, by_path


def _mesh(document, index):
    node = _get(document["nodes"], index)
    return _get(document["meshes"], node["mesh"])


def _morph_count(document, index):
    node = _get(document["nodes"], index)
    if "mesh" not in node:
        return 0
    mesh = _mesh(document, index)
    counts = {len(primitive.get("targets", ())) for primitive in mesh["primitives"]}
    _check(len(counts) == 1, f"Inconsistent primitive morph counts for {node['name']}")
    count = counts.pop()
    for owner in (node, mesh):
        _check("weights" not in owner or len(owner["weights"]) == count, f"Invalid weights on {node['name']}")
    return count


def _float_data(document, binary, index):
    accessor = _get(document["accessors"], index)
    view = _get(document["bufferViews"], accessor["bufferView"])
    kind = accessor["type"]
    _check(accessor["componentType"] == 5126 and kind in FLOATS_PER_ELEMENT
           and not accessor.get("normalized") and "sparse" not in accessor and "extensions" not in accessor,
           "Expected a dense float accessor")
    _check(view["buffer"] == 0 and "extensions" not in view and "byteStride" not in view,
           "Expected a tightly packed view in the embedded buffer")
    count = accessor["count"]
    length = count * FLOATS_PER_ELEMENT[kind] * 4
    view_offset = view.get("byteOffset", 0)
    offset = accessor.get("byteOffset", 0)
    _check(count > 0 and offset >= 0 and offset + length <= view["byteLength"]
           and view_offset >= 0 and view_offset + view["byteLength"] <= len(binary)
           and (view_offset + offset) % 4 == 0, "Float accessor exceeds its aligned view")
    start = view_offset + offset
    return kind, count, bytes(binary[start:start + length])


def _verify_bodies(main, main_binary, source, source_binary, main_paths, source_paths, body_names):
    expanded_nodes = []
    for name in body_names:
        path = ((name, True),)
        mid, sid = main_paths[path], source_paths[path]
        mnode, snode = main["nodes"][mid], source["nodes"][sid]
        _check(any(key.startswith("switch") and enabled is True for key, enabled in mnode.get("extras", {}).items()),
               f"Main body lacks its switch marker: {name}")
        _check(_morph_count(main, mid) == 1 and _morph_count(source, sid) == 0,
               f"Expected a single missing morph on {name}")
        _check(main["skins"][mnode["skin"]]["joints"] == source["skins"][snode["skin"]]["joints"],
               f"Skin joints differ for {name}")
        mprimitives = _mesh(main, mid)["primitives"]
        sprimitives = _mesh(source, sid)["primitives"]
        _check(len(mprimitives) == len(sprimitives) == 2, f"The two draw primitives differ for {name}")
        for mprim, sprim in zip(mprimitives, sprimitives):
            position = _float_data(main, main_binary, mprim["attributes"]["POSITION"])
            source_position = _float_data(source, source_binary, sprim["attributes"]["POSITION"])
            delta = _float_data(main, main_binary, mprim["targets"][0]["POSITION"])
            _check(position == source_position and position[:2] == delta[:2] and position[0] == "VEC3",
                   f"Body geometry or morph layout differs for {name}")
            points = zip(struct.iter_unpack("<3f", position[2]), struct.iter_unpack("<3f", delta[2]))
            base, shift = next(points)
            pivot = tuple(a + b for a, b in zip(base, shift))
            _check(all(math.dist(tuple(a + b for a, b in zip(base, shift)), pivot) <= 1e-6
                       for base, shift in points), f"Weight 1 does not collapse {name}")
        expanded_nodes.append(mid)
    return expanded_nodes


@lru_cache(maxsize=None)
def _part_tools(module):
    return runpy.run_path(str(Path(__file__).resolve().with_name(module)))


def _base_samplers(animation):
    result = {}
    for channel in animation["channels"]:
        target = channel["target"]
        key = (target["node"], target["path"])
        _check(key not in result, "Ambiguous base animation target")
        result[key] = _get(animation["samplers"], channel["sampler"])
    return result


def _check_unused_mouths(main, binary, unused, duration):
    # A fixed source mouth can be represented by the main file's rest weights.
    for (node_id, prop), sampler in unused.items():
        node = main["nodes"][node_id]
        _check(prop == "weights" and node["name"].startswith("Mouth_")
               and _morph_count(main, node_id) == 1 and len(node.get("weights", ())) == 1,
               "Base clip has an extra non-mouth channel")
        _, _, samples = _float_data(main, binary, sampler["output"])
        kind, _, times = _float_data(main, binary, sampler["input"])
        _check(kind == "SCALAR" and struct.unpack_from("<f", times, len(times) - 4)[0] <= duration
               and sampler.get("interpolation", "LINEAR") in ("LINEAR", "STEP")
               and all(v == node["weights"][0] for v, in struct.iter_unpack("<f", samples)),
               "Base mouth changes expression or extends the clip")


def _build(main_data, source_data):
    profile = SUPPLEMENTS_BY_SHA.get(_sha256(main_data))
    _check(profile is not None, "R11 main GLB fingerprint mismatch")
    _check(_sha256(source_data) == profile.source_sha256, f"{profile.label} source GLB fingerprint mismatch")
    main, main_binary = _glb(main_data)
    source, source_binary = _glb(source_data)
    mouth_parts = []
    skin_rows = []
    if profile.mouth_names:
        tools = _part_tools("mouth_parts.py")
        mouth_parts = tools["build_parts"](main, main_binary, source, source_binary,
                                          profile.aliases, profile.mouth_names)
    if profile.skin_mesh_names:
        skin_rows = _part_tools("skin_rows.py")["build_skin_rows"](
            main, main_binary, source, source_binary, profile.aliases, profile.skin_mesh_names)
    if mouth_parts:
        _part_tools("mouth_parts.py")["apply_parts"](main, mouth_parts, len(main_binary))
    main_nodes, main_paths = _describe_nodes(main)
    source_nodes, source_paths = _describe_nodes(source, profile.aliases)
    expanded_nodes = _verify_bodies(main, main_binary, source, source_binary, main_paths, source_paths,
                                     profile.expand_bodies)
    _check(tuple(clip["name"] for clip in source["animations"]) == profile.clip_names,
           f"Unexpected {profile.label} clip order")

    binary = bytearray()
    accessors = []
    samples = {}

    def add_data(kind, count, data):
        key = (kind, count, data)
        if key not in samples:
            samples[key] = len(accessors)
            accessors.append({"type": kind, "count": count, "byteOffset": len(binary)})
            binary.extend(data)
        return samples[key]

    if expanded_nodes:
        zero = add_data("SCALAR", 1, b"\0" * 4)
    expected_extras = {"hide": [profile.source_hide_marker]} if profile.source_hide_marker else None
    clips = []
    if profile.reuse_main_samples:
        _check(len(profile.equivalent_main_indices) == len(source["animations"])
               and not expanded_nodes and not profile.source_only_morph,
               "Reusing base samples requires an index table and unchanged source channels")
    for source_index, clip in enumerate(source["animations"]):
        base_index = profile.equivalent_main_indices[source_index] if profile.reuse_main_samples else None
        remaining = None if base_index is None else _base_samplers(_get(main["animations"], base_index))
        _check(clip.get("extras") == expected_extras, f"Unsupported source extras on {clip['name']}")
        channels, samplers = [], []
        seen = set()
        duration = 0.0
        dropped = 0
        for channel in clip["channels"]:
            target = channel["target"]
            sid, prop = target["node"], target["path"]
            path, transforms = source_nodes[sid]
            _check(path in main_paths, f"Cannot map {clip['name']} target: {path} / {prop}")
            mid = main_paths[path]
            _check(transforms == main_nodes[mid][1] and "matrix" not in source["nodes"][sid] and prop in PATH_TYPES,
                   f"Incompatible target for {clip['name']}: {path} / {prop}")
            weight_count = 1
            if prop == "weights":
                source_count = _morph_count(source, sid)
                weight_count = _morph_count(main, mid)
                if (profile.source_only_morph and path == ((profile.source_only_morph[0], True),)
                        and (source_count, weight_count) == (1, 0)):
                    dropped += 1
                    continue
                _check(source_count == weight_count > 0, f"Cannot bind morph weights for {path}")
            _check((mid, prop) not in seen, f"Duplicate target for {clip['name']}: {path} / {prop}")
            seen.add((mid, prop))

            sampler = _get(clip["samplers"], channel["sampler"])
            interpolation = sampler.get("interpolation", "LINEAR")
            _check(interpolation in ("LINEAR", "STEP", "CUBICSPLINE"), "Unknown interpolation")
            input_kind, input_count, input_data = _float_data(source, source_binary, sampler["input"])
            times = [time for time, in struct.iter_unpack("<f", input_data)]
            _check(input_kind == "SCALAR" and times[0] >= 0 and all(map(math.isfinite, times))
                   and all(before < after for before, after in zip(times, times[1:])),
                   "Invalid animation times")
            output_kind, output_count, output_data = _float_data(source, source_binary, sampler["output"])
            multiplier = 3 if interpolation == "CUBICSPLINE" else 1
            _check(output_kind == PATH_TYPES[prop] and output_count == input_count * weight_count * multiplier
                   and all(math.isfinite(value) for value, in struct.iter_unpack("<f", output_data)),
                   f"Sampler shape or values do not match {prop} for {path}")
            duration = max(duration, times[-1])
            channels.append({"sampler": len(samplers), "target": {"node": mid, "path": prop}})
            if remaining is None:
                samplers.append({"input": add_data(input_kind, input_count, input_data),
                                 "output": add_data(output_kind, output_count, output_data),
                                 "interpolation": interpolation})
            else:
                base = remaining.pop((mid, prop), None)
                _check(base is not None and base.get("interpolation", "LINEAR") == interpolation
                       and _float_data(main, main_binary, base["input"]) == (input_kind, input_count, input_data)
                       and _float_data(main, main_binary, base["output"]) == (output_kind, output_count, output_data),
                       f"Base sampler differs for {clip['name']}: {path} / {prop}")
                samplers.append(dict(base))

        if remaining is not None:
            _check_unused_mouths(main, main_binary, remaining, duration)
        if profile.source_only_morph:
            scale_bone = profile.source_only_morph[1]
            has_scale = any(prop == "scale" and main["nodes"][node]["name"] == scale_bone
                            for node, prop in seen)
            _check(dropped == 1 and has_scale, f"Unexpected {profile.label} tracks for {scale_bone}")
        for node in expanded_nodes:
            _check((node, "weights") not in seen, "Expected missing weight track on Carrier body")
            channels.append({"sampler": len(samplers), "target": {"node": node, "path": "weights"}})
            samplers.append({"input": zero, "output": zero, "interpolation": "STEP"})
        # The validated source-only hide marker belongs to the source weapon mesh.
        name = clip["name"]
        clips.append({
            "id": f"{profile.source_key}:{name}", "source_index": source_index, "duration": duration,
            "animation": {"name": f"{name} ({profile.label})", "channels": channels, "samplers": samplers},
            **({"mainAccessors": True} if remaining is not None else {}),
        })

    return {
        "format": 1, "main_sha256": profile.main_sha256, "source_sha256": profile.source_sha256,
        "accessors": accessors, "binary": base64.b64encode(binary).decode("ascii"), "clips": clips,
        **({"mouthParts": mouth_parts} if mouth_parts else {}),
        **({"skinRows": skin_rows} if skin_rows else {}),
    }


def _pack_path(profile):
    return PACK_PATH if profile is ARISU else PACK_PATH.with_name(profile.pack_name)


def _load_pack(profile=ARISU):
    try:
        payload = gzip.decompress(_read(_pack_path(profile)))
    except (OSError, EOFError, zlib.error) as exc:
        raise MotionPackError(f"{profile.label} motion pack is unreadable") from exc
    revision = _sha256(payload)
    _check(revision == profile.revision, f"{profile.label} motion pack fingerprint mismatch")
    pack = json.loads(payload)
    _check(pack["format"] == 1 and pack["main_sha256"] == profile.main_sha256
           and pack["source_sha256"] == profile.source_sha256,
           f"{profile.label} motion pack has incompatible provenance")
    return pack, revision


def _load_main(main_path, profile):
    data = _read(main_path)
    _check(_sha256(data) == profile.main_sha256, "R11 main GLB fingerprint mismatch")
    return data


def _native_catalogue(profile, data):
    _check(_sha256(data) == profile.source_sha256, "Native source GLB fingerprint mismatch")
    doc, binary = _glb(data)
    _check(tuple(a["name"] for a in doc["animations"]) == profile.clip_names, "Native source clip order mismatch")
    _check(not profile.clip_text or len(profile.clip_text) == len(profile.clip_names), "Native source label count mismatch")
    rows = []
    for i, clip in enumerate(doc["animations"]):
        ends = []
        for accessor in {sampler["input"] for sampler in clip["samplers"]}:
            kind, _, times = _float_data(doc, binary, accessor)
            _check(kind == "SCALAR", "Invalid source timeline")
            ends.append(struct.unpack_from("<f", times, len(times) - 4)[0])
        name = clip["name"]
        text = dict(zip(("labelZh", "descriptionZh"), profile.clip_text[i])) if profile.clip_text else {}
        rows.append({"id": f"{profile.source_key}:{i}", "name": f"{name} ({profile.label})",
                     "source_index": i, "sourceName": name, "playbackIndex": i, "playbackName": name,
                     **({"framing": profile.framing} if profile.framing else {}),
                     "duration": max(ends), "channel_count": len(clip["channels"]),
                     "origin": profile.label, "revision": profile.revision, **text})
    return rows


def catalogue(main_path):
    """Return the ordered supplement metadata for its exact main GLB."""
    profile = SUPPLEMENTS.get(Path(main_path).name.casefold())
    if profile is None:
        return []
    _load_main(main_path, profile)
    if profile.native_file:
        return _native_catalogue(profile, _read(_pack_path(profile)))
    pack, revision = _load_pack(profile)
    return [
        {
            "id": clip["id"], "name": clip["animation"]["name"], "source_index": clip["source_index"],
            "sourceName": profile.clip_names[clip["source_index"]],
            "duration": clip["duration"], "channel_count": len(clip["animation"]["channels"]),
            "origin": profile.label, "revision": revision,
            **({"equivalentMainIndex": profile.equivalent_main_indices[clip["source_index"]]}
               if profile.equivalent_main_indices and profile.equivalent_main_indices[clip["source_index"]] is not None else {}),
        }
        for clip in pack["clips"]
    ]



def library_entries(roots):
    """Find role-motion manifests beside the indexed asset library."""
    entries = {}
    for root in roots:
        index_path = root / "索引/角色目录.json"
        if not index_path.exists(): index_path = root / "角色目录.json"
        if not index_path.is_file():
            continue
        index = json.loads(index_path.read_text(encoding="utf-8-sig"))
        relative = index.get("motionSupplements")
        if not relative:
            continue
        manifest_path = library_file(root, relative, ".json")
        manifest = json.loads(manifest_path.read_text(encoding="utf-8-sig"))
        _check(manifest.get("schema") == "ba.local-role-motion-supplements.v1",
               "Unrecognized role motion manifest")
        for entry in manifest["entries"]:
            ident = entry["roleId"]
            existing = entries.get(ident)
            _check(existing is None or existing[1] == entry, f"Conflicting role motion registration: {ident}")
            entries.setdefault(ident, (root, entry))
    return entries


def library_file(root, relative, extension):
    _check(isinstance(relative, str) and "\\" not in relative and ":" not in relative,
           "Role motion asset must use a relative library path")
    relative = Path(relative)
    resolved = (root / relative).resolve()
    _check(not relative.is_absolute() and ".." not in relative.parts
           and resolved.is_relative_to(root.resolve())
           and resolved.suffix.casefold() == extension,
           f"Invalid role motion asset path: {relative}")
    return resolved


def library_profile(path, registration, native_names):
    """Bind optional library motions to a stable actor and its exact GLB."""
    root, entry = registration
    _check(_sha256(_read(path)) == entry["modelSHA256"], "Role motion base GLB fingerprint mismatch")
    clips = entry["clips"]
    _check(all(c["playbackIndex"] == i and c["providedBy"] in ("model", "supplement")
               and (c["name"] in native_names) == (c["providedBy"] == "model")
               for i, c in enumerate(clips)), f"Role motion manifest disagrees with {entry['roleId']}")
    labels = {c["name"]: {"labelZh": c["label"], "descriptionZh": c["description"]}
              for c in clips if c["providedBy"] == "model"}
    external = {c["name"] for c in clips if c["providedBy"] == "supplement"}
    if not external:
        return labels, (), None
    _check(entry.get("nativeFile") is True, "External role clip must provide its native GLB")
    source = library_file(root, entry["source"], ".glb")
    profile = Supplement(
        Path(path).name, entry["modelSHA256"], entry["sourceSHA256"], str(source),
        entry["sourceSHA256"], entry["sourceKey"], entry["label"],
        tuple(c["name"] for c in clips), {}, native_file=True,
        clip_text=tuple((c["label"], c["description"]) for c in clips),
    )
    rows = _native_catalogue(profile, _read(source))
    return labels, [row for row in rows if row["sourceName"] in external], profile


def compose_library_native(main_path, profile):
    _load_main(main_path, profile)
    data = _read(profile.pack_name)
    _native_catalogue(profile, data)
    return data

def compose(main_path, clip_id=None):
    """Return the pinned source scene or the main scene assembled with extra clips."""
    profile = SUPPLEMENTS.get(Path(main_path).name.casefold())
    _check(profile is not None, "Motion pack does not match this model")
    main_data = _load_main(main_path, profile)
    if profile.native_file:
        data = _read(_pack_path(profile))
        rows = _native_catalogue(profile, data)
        if clip_id is None:
            return data
        index = next((r["source_index"] for r in rows if r["id"] == clip_id), None)
        _check(index is not None, f"Unknown {profile.label} clip: {clip_id}")
        document, binary = _glb(data)
        document["animations"] = [document["animations"][index]]
        return _write_glb(document, binary, b"")
    pack, _ = _load_pack(profile)
    clips = [clip for clip in pack["clips"] if clip_id is None or clip["id"] == clip_id]
    _check(clips, f"Unknown {profile.label} clip: {clip_id}")
    document, binary = _glb(main_data)
    _check(len(binary) % 4 == 0, "R11 embedded buffer is not aligned")
    delta = base64.b64decode(pack["binary"], validate=True)
    mouth_parts = pack.get("mouthParts")
    mouth_binary = b""
    if mouth_parts:
        mouth_binary = _part_tools("mouth_parts.py")["apply_parts"](document, mouth_parts, len(binary))
    skin_rows = pack.get("skinRows")
    skin_binary = b""
    if skin_rows:
        skin_binary = _part_tools("skin_rows.py")["apply_skin_rows"](document, skin_rows, len(binary) + len(mouth_binary))
    parts_binary = mouth_binary + skin_binary
    samples_offset = len(binary) + len(parts_binary)
    added = bytearray()
    view_index = len(document["bufferViews"])
    accessor_ids = {}

    def append_accessor(index, is_input=False):
        # Reuse the same bytes for a time and a value accessor, but time accessors need min/max.
        if (index, is_input) in accessor_ids:
            return accessor_ids[index, is_input]
        packed = _get(pack["accessors"], index)
        kind, count, offset = packed["type"], packed["count"], packed["byteOffset"]
        length = FLOATS_PER_ELEMENT[kind] * count * 4
        _check(offset >= 0 and offset % 4 == 0 and offset + length <= len(delta), "Pack accessor overruns samples")
        data = delta[offset:offset + length]
        if (index, not is_input) in accessor_ids:
            other = document["accessors"][accessor_ids[index, not is_input]]
            accessor_offset = other["byteOffset"]
        else:
            accessor_offset = len(added)
            added.extend(data)

        accessor = {"bufferView": view_index, "byteOffset": accessor_offset,
                    "componentType": 5126, "count": count, "type": kind}
        if is_input:
            accessor["min"] = [struct.unpack_from("<f", data)[0]]
            accessor["max"] = [struct.unpack_from("<f", data, length - 4)[0]]
        target = len(document["accessors"])
        document["accessors"].append(accessor)
        accessor_ids[index, is_input] = target
        return target

    registered = {clip["name"] for clip in document["animations"]}
    for clip in clips:
        animation = clip["animation"]
        _check(animation["name"] not in registered, f"Extra clip already exists in the main model: {animation['name']}")
        registered.add(animation["name"])
        if not clip.get("mainAccessors"):
            for sampler in animation["samplers"]:
                sampler["input"] = append_accessor(sampler["input"], is_input=True)
                sampler["output"] = append_accessor(sampler["output"])
        document["animations"].append(animation)

    if added:
        document["bufferViews"].append({"buffer": 0, "byteOffset": samples_offset, "byteLength": len(added)})
    document["buffers"][0]["byteLength"] += len(parts_binary) + len(added)
    return _write_glb(document, binary, parts_binary + added if parts_binary else added)


def _main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--main", type=Path, required=True, help="Pinned main R11 GLB")
    parser.add_argument("--carrier", type=Path, required=True, help="Pinned source GLB")
    args = parser.parse_args()
    try:
        main_data, source_data = _read(args.main), _read(args.carrier)
        profile = SUPPLEMENTS_BY_SHA.get(_sha256(main_data))
        _check(profile is not None, "R11 main GLB fingerprint mismatch")
        if profile.native_file:
            _native_catalogue(profile, source_data)
            result, revision = source_data, profile.source_sha256
        else:
            payload = _json_bytes(_build(main_data, source_data))
            revision = _sha256(payload)
            _check(revision == profile.revision, f"Rebuilt {profile.label} pack has unexpected fingerprint {revision}")
            buffer = io.BytesIO()
            with gzip.GzipFile(filename="", mode="wb", fileobj=buffer, mtime=0) as compressed:
                compressed.write(payload)
            result = buffer.getvalue()
    except ValueError as exc:
        parser.exit(1, f"{exc}\n")
    # Install the complete verified file atomically.
    path = _pack_path(profile)
    if not path.is_file() or path.read_bytes() != result:
        with tempfile.NamedTemporaryFile(dir=path.parent, prefix=".motion-pack-", delete=False) as temp:
            temp_path = Path(temp.name)
            temp.write(result)
        try:
            os.replace(temp_path, path)
        finally:
            temp_path.unlink(missing_ok=True)
    print(f"{path.name}: {len(result)} bytes, content SHA-256 {revision}")


if __name__ == "__main__":
    _main()

