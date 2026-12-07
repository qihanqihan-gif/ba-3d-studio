"""Include source-only mouth tiles that can use an existing skinned mouth mesh."""
import base64
from copy import deepcopy
import re


def _require(ok, message):
    if not ok:
        raise ValueError(f"Incompatible supplemental mouth: {message}")


def _view(doc, binary, index):
    view = doc["bufferViews"][index]
    start, size = view.get("byteOffset", 0), view["byteLength"]
    _require(view["buffer"] == 0 and "byteStride" not in view and "extensions" not in view
             and start >= 0 and size > 0 and start + size <= len(binary), "embedded view")
    return bytes(binary[start:start + size])


def _accessor(doc, binary, index):
    a = doc["accessors"][index]
    _require("sparse" not in a and "extensions" not in a, "dense mouth data required")
    # Accept separate views with identical layout and bytes even when their IDs differ.
    return {k: v for k, v in a.items() if k != "bufferView"}, _view(doc, binary, a["bufferView"])


def _root_mouths(doc):
    return {n["name"]: i for i in doc["scenes"][doc["scene"]]["nodes"]
            if (n := doc["nodes"][i]).get("mesh") is not None
            and re.fullmatch(r"Mouth_\d+(?:_Flipped)?", n["name"])}


def _mouth_shape(doc, binary, node, aliases):
    mesh = doc["meshes"][node["mesh"]]
    _require(set(mesh) == {"name", "primitives"} and len(mesh["primitives"]) == 1,
             "expected one draw per mouth")
    p = mesh["primitives"][0]
    _require(set(p) <= {"attributes", "targets", "indices", "material", "mode"}
             and p.get("mode", 4) == 4 and len(p["targets"]) == 1, "triangle morph layout")
    skin = doc["skins"][node["skin"]]
    _require(set(skin) == {"joints", "inverseBindMatrices"}, "skin layout")
    parents = {child: i for i, n in enumerate(doc["nodes"]) for child in n.get("children", ())}

    def joint_path(i):
        path = []
        while i is not None:
            n = doc["nodes"][i]
            path.append((aliases.get(n["name"], n["name"]),
                         {k: n[k] for k in ("matrix", "scale", "translation", "rotation") if k in n}))
            i = parents.get(i)
        return path

    def attributes(group):
        return {k: _accessor(doc, binary, i) for k, i in group.items()}

    return (attributes(p["attributes"]), attributes(p["targets"][0]),
            _accessor(doc, binary, p["indices"]), [joint_path(i) for i in skin["joints"]],
            _accessor(doc, binary, skin["inverseBindMatrices"]))


def build_parts(main, main_binary, source, source_binary, aliases, mouth_names):
    """Verify geometry, bind space and material layout before reusing a main mouth."""
    if not mouth_names:
        return []
    dest, origin = _root_mouths(main), _root_mouths(source)
    common = sorted(dest.keys() & origin.keys())
    _require(common, "no shared mouth template")
    template = dest[common[0]]
    main_node = main["nodes"][template]
    main_shape = _mouth_shape(main, main_binary, main_node, {})
    parts = []
    for name in mouth_names:
        _require(name in origin and name not in dest, f"expected a source-only mouth {name}")
        node = source["nodes"][origin[name]]
        _require(set(node) == set(main_node) == {"name", "mesh", "skin", "weights"}
                 and node["weights"] == [1.0], f"default hidden root mesh {name}")
        _require(_mouth_shape(source, source_binary, node, aliases) == main_shape,
                 f"geometry, joint paths or inverse bind matrices differ for {name}")
        primitive = source["meshes"][node["mesh"]]["primitives"][0]
        material = deepcopy(source["materials"][primitive["material"]])
        _require(set(material) <= {"name", "pbrMetallicRoughness", "alphaMode",
                                   "alphaCutoff", "doubleSided"}, "unhandled material fields")
        pbr = material["pbrMetallicRoughness"]
        _require(set(pbr) <= {"baseColorFactor", "metallicFactor", "roughnessFactor", "baseColorTexture"},
                 "additional mouth textures")
        tex_info = pbr["baseColorTexture"]
        _require(set(tex_info) == {"index"}, "base texture layout")
        tex = source["textures"][tex_info["index"]]
        _require(set(tex) == {"source", "sampler"}, "texture layout")
        sampler = source["samplers"][tex["sampler"]]
        _require(sampler in main["samplers"], "sampler differs")
        image = source["images"][tex["source"]]
        _require(set(image) == {"name", "mimeType", "bufferView"} and image["mimeType"] == "image/png",
                 "embedded PNG required")
        png = _view(source, source_binary, image["bufferView"])
        _require(png.startswith(b"\x89PNG\r\n\x1a\n"), "image signature")
        # Texture indices belong to the source file. Resolve the new index at assembly.
        del tex_info["index"]
        parts.append({"name": name, "templateNode": template, "sampler": main["samplers"].index(sampler),
                      "material": material, "imageName": image["name"],
                      "png": base64.b64encode(png).decode("ascii")})
    return parts


def apply_parts(document, parts, binary_offset):
    """Append hidden scene roots and PNG views; leave original node and accessor IDs intact."""
    added = bytearray()
    for part in parts:
        png = base64.b64decode(part["png"], validate=True)
        view_index = len(document["bufferViews"])
        document["bufferViews"].append({"buffer": 0, "byteOffset": binary_offset + len(added),
                                        "byteLength": len(png)})
        added.extend(png)
        added.extend(b"\0" * (-len(added) % 4))
        image_index = len(document["images"])
        document["images"].append({"name": part["imageName"], "mimeType": "image/png", "bufferView": view_index})
        material = deepcopy(part["material"])
        material["pbrMetallicRoughness"]["baseColorTexture"]["index"] = len(document["textures"])
        document["textures"].append({"source": image_index, "sampler": part["sampler"]})
        template = document["nodes"][part["templateNode"]]
        mesh = deepcopy(document["meshes"][template["mesh"]])
        mesh["name"] = part["name"]
        mesh["primitives"][0]["material"] = len(document["materials"])
        document["materials"].append(material)
        node = {"name": part["name"], "skin": template["skin"], "weights": [1.0], "mesh": len(document["meshes"])}
        document["meshes"].append(mesh)
        document["scenes"][document["scene"]]["nodes"].append(len(document["nodes"]))
        document["nodes"].append(node)
    return bytes(added)
