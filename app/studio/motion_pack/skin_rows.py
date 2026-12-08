"""Overlay changed skin rows on explicitly matched supplemental draw primitives."""
import base64
from functools import partial
import struct


_SKIN_ATTRIBUTES = ("JOINTS_0", "WEIGHTS_0")
_TRANSFORMS = ("matrix", "translation", "rotation", "scale")
_COMPONENTS = {5120: "b", 5121: "B", 5122: "h", 5123: "H", 5125: "I", 5126: "f"}
_WIDTHS = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}


def _require(condition, message):
    if not condition:
        raise ValueError(f"Incompatible supplemental skin rows: {message}")


def _get(items, index):
    _require(type(index) is int and 0 <= index < len(items), f"invalid glTF index {index}")
    return items[index]


def _row_layout(accessor):
    kind = accessor["type"]
    component = accessor["componentType"]
    _require(kind in _WIDTHS and component in _COMPONENTS
             and (kind != "MAT4" or component == 5126), "unsupported accessor layout")
    return struct.Struct("<" + _COMPONENTS[component] * _WIDTHS[kind])


def _dense(document, binary, index):
    accessor = _get(document["accessors"], index)
    _require("bufferView" in accessor and "sparse" not in accessor
             and "extensions" not in accessor, "dense accessor required")
    view = _get(document["bufferViews"], accessor["bufferView"])
    _require(view["buffer"] == 0 and "byteStride" not in view and "extensions" not in view,
             "tightly packed embedded view required")
    count = accessor["count"]
    length = _row_layout(accessor).size * count
    view_start, start = view.get("byteOffset", 0), accessor.get("byteOffset", 0)
    _require(count > 0 and view_start >= 0 and 0 <= start <= start + length <= view["byteLength"]
             and view_start + view["byteLength"] <= len(binary), "accessor exceeds its buffer view")
    layout = (accessor["type"], accessor["componentType"], accessor.get("normalized", False), count)
    offset = view_start + start
    return layout, bytes(binary[offset:offset + length])


def _scene_paths(document, aliases):
    nodes = document["nodes"]
    scene = _get(document["scenes"], document.get("scene", 0))
    paths = {}

    def visit(index, parent):
        _require(index not in paths, "ambiguous scene ancestry")
        node = _get(nodes, index)
        name = node.get("name")
        transform = tuple(tuple(node.get(key, ())) for key in _TRANSFORMS)
        path = (*parent, (aliases.get(name, name), "mesh" in node, transform))
        paths[index] = path
        for child in node.get("children", ()):
            visit(child, path)

    for index in scene["nodes"]:
        visit(index, ())
    return paths


def _member(document, paths, aliases, name):
    meshes = document["meshes"]
    matches = [i for i, mesh in enumerate(meshes)
               if aliases.get(mesh.get("name"), mesh.get("name")) == name]
    _require(len(matches) == 1, f"expected one declared mesh {name}")
    mesh_index = matches[0]
    nodes = [(i, node) for i, node in enumerate(document["nodes"]) if node.get("mesh") == mesh_index]
    _require(len(nodes) == 1 and nodes[0][0] in paths and nodes[0][1].get("name")
             and "skin" in nodes[0][1] and "extensions" not in nodes[0][1]
             and "extensions" not in meshes[mesh_index],
             f"expected one active skinned instance of {name}")
    return mesh_index, document["meshes"][mesh_index], *nodes[0]


def _binding(document, paths, dense, node):
    skin = _get(document["skins"], node["skin"])
    _require("inverseBindMatrices" in skin and "extensions" not in skin, "explicit bind matrices required")
    joints = skin["joints"]
    required_paths = joints + ([skin["skeleton"]] if "skeleton" in skin else [])
    _require(all(i in paths for i in required_paths), "joint is outside the active scene")
    joint_paths = [paths[i] for i in joints]
    _require(all(all(part[0] for part in path) for path in joint_paths), "unnamed skin joint path")
    _require(len(set(joint_paths)) == len(joint_paths), "ambiguous skin joint path")
    matrices = dense(skin["inverseBindMatrices"])
    _require(matrices[0] == ("MAT4", 5126, False, len(joints)), "invalid inverse bind matrix layout")
    return joint_paths, paths.get(skin.get("skeleton")), matrices


def _is_skin_layout(attribute, layout):
    kind, component, normalized, _ = layout
    if attribute == "JOINTS_0":
        return kind == "VEC4" and component in (5121, 5123) and not normalized
    return kind == "VEC4" and ((component == 5126 and not normalized)
                              or (component in (5121, 5123) and normalized))


def _geometry(primitive, dense):
    _require(primitive.get("mode", 4) == 4 and "indices" in primitive and "extensions" not in primitive,
             "expected a dense indexed triangle draw")
    attributes = primitive["attributes"]
    _require({"POSITION", *_SKIN_ATTRIBUTES} <= attributes.keys(), "missing position or skin attributes")
    _require(all(not key.startswith(("JOINTS_", "WEIGHTS_")) or key in _SKIN_ATTRIBUTES
                 for key in attributes), "additional skin influences are unsupported")
    return (
        {key: dense(index) for key, index in attributes.items() if key not in _SKIN_ATTRIBUTES},
        [{key: dense(index) for key, index in target.items()} for target in primitive.get("targets", ())],
        dense(primitive["indices"]),
    )


def build_skin_rows(main, main_binary, source, source_binary, aliases, mesh_names):
    """Compare skin rows only after proving the geometry and bind space agree."""
    if not mesh_names:
        return []

    aliases = aliases or {}
    main_paths, source_paths = _scene_paths(main, {}), _scene_paths(source, aliases)
    main_data = partial(_dense, main, main_binary)
    source_data = partial(_dense, source, source_binary)
    patches = {}
    for name in dict.fromkeys(mesh_names):
        mesh_index, main_mesh, main_node_index, main_node = _member(main, main_paths, {}, name)
        _, source_mesh, source_node_index, source_node = _member(source, source_paths, aliases, name)
        _require(main_paths[main_node_index] == source_paths[source_node_index],
                 f"mesh path or transform differs for {name}")
        _require(_binding(main, main_paths, main_data, main_node)
                 == _binding(source, source_paths, source_data, source_node),
                 f"joint paths or inverse bind matrices differ for {name}")
        main_draws, source_draws = main_mesh["primitives"], source_mesh["primitives"]
        _require(len(main_draws) == len(source_draws)
                 and main_mesh.get("weights") == source_mesh.get("weights")
                 and main_node.get("weights") == source_node.get("weights"), f"draw layout differs for {name}")
        for primitive_index, (main_draw, source_draw) in enumerate(zip(main_draws, source_draws)):
            draw = f"{name}[{primitive_index}]"
            geometry = _geometry(main_draw, main_data)
            _require(geometry == _geometry(source_draw, source_data), f"geometry differs for {draw}")
            position_kind, _, _, position_count = geometry[0]["POSITION"][0]
            (kind, component, normalized, index_count), indices = geometry[2]
            _require(position_kind == "VEC3" and kind == "SCALAR"
                     and component in (5121, 5123, 5125) and not normalized
                     and index_count % 3 == 0, f"invalid triangle indices for {draw}")
            _require(all(row < position_count for (row,) in
                         struct.iter_unpack("<" + _COMPONENTS[component], indices)),
                     f"triangle index exceeds vertex count for {draw}")
            for attribute in _SKIN_ATTRIBUTES:
                base = main_draw["attributes"][attribute]
                supplemental = source_draw["attributes"][attribute]
                identity = attribute, base, supplemental
                main_layout, main_rows = main_data(base)
                source_layout, source_rows = source_data(supplemental)
                _require(main_layout == source_layout and _is_skin_layout(attribute, main_layout)
                         and main_layout[3] == position_count, f"{attribute} layout differs for {draw}")
                if identity not in patches:
                    size = _row_layout(main["accessors"][base]).size
                    rows, values = [], bytearray()
                    for row in range(position_count):
                        span = slice(row * size, (row + 1) * size)
                        if main_rows[span] != source_rows[span]:
                            rows.append(row)
                            values.extend(source_rows[span])
                    patches[identity] = {"attribute": attribute, "accessor": base, "rows": rows,
                                         "values": base64.b64encode(values).decode("ascii"), "targets": []}
                patches[identity]["targets"].append([mesh_index, primitive_index])
    return [patch for patch in patches.values() if patch["rows"]]


def apply_skin_rows(document, patches, binary_offset):
    """Append sparse accessors based on the original rows and redirect only named draws."""
    _require(type(binary_offset) is int and binary_offset % 4 == 0
             and binary_offset >= document["buffers"][0]["byteLength"],
             "unaligned append offset")
    added = bytearray()
    accessors, views, redirects = [], [], []
    claimed = set()
    first_view = len(document["bufferViews"])
    first_accessor = len(document["accessors"])

    def append_view(data):
        index = first_view + len(views)
        views.append({"buffer": 0, "byteOffset": binary_offset + len(added), "byteLength": len(data)})
        added.extend(data)
        added.extend(b"\0" * (-len(added) % 4))
        return index

    for patch in patches:
        attribute = patch["attribute"]
        base = patch["accessor"]
        _require(attribute in _SKIN_ATTRIBUTES, f"unexpected attribute {attribute}")
        accessor = _get(document["accessors"], base)
        layout = (accessor["type"], accessor["componentType"], accessor.get("normalized", False),
                  accessor["count"])
        _require(_is_skin_layout(attribute, layout) and "bufferView" in accessor
                 and "sparse" not in accessor and "extensions" not in accessor,
                 f"invalid base {attribute} accessor")
        rows = patch["rows"]
        values = base64.b64decode(patch["values"], validate=True)
        _require(rows and all(type(row) is int and 0 <= row < accessor["count"] for row in rows)
                 and all(a < b for a, b in zip(rows, rows[1:]))
                 and len(values) == len(rows) * _row_layout(accessor).size, "invalid sparse rows")
        _require(patch["targets"], "no primitive targets")
        next_accessor = first_accessor + len(accessors)
        for mesh_index, primitive_index in patch["targets"]:
            target = (mesh_index, primitive_index, attribute)
            mesh = _get(document["meshes"], mesh_index)
            primitive = _get(mesh["primitives"], primitive_index)
            attributes = primitive["attributes"]
            _require(target not in claimed and attributes.get(attribute) == base,
                     f"unexpected or duplicate primitive target {target}")
            claimed.add(target)
            redirects.append((attributes, attribute, next_accessor))
        component = 5123 if rows[-1] <= 65535 else 5125
        index_data = struct.pack("<" + _COMPONENTS[component] * len(rows), *rows)
        # Skin attributes do not require extrema. Bounds of the base data may be stale after a patch.
        patched = {key: value for key, value in accessor.items() if key not in ("min", "max")}
        patched["sparse"] = {
            "count": len(rows),
            "indices": {"bufferView": append_view(index_data), "componentType": component},
            "values": {"bufferView": append_view(values)},
        }
        accessors.append(patched)

    document["bufferViews"].extend(views)
    document["accessors"].extend(accessors)
    for attributes, attribute, index in redirects:
        attributes[attribute] = index
    return bytes(added)

