from __future__ import annotations
from collections import Counter, defaultdict
from copy import deepcopy
from pathlib import Path
import hashlib, json, re, struct, sys
import numpy as np

from extend import r  # noqa: E402

BODY_ID = "y9cyj3JLHY3GzOaf"
BODY_SHA = "93045d791cfcc7688ba56d12104d10ee732a60fac38caf32bdc9252e0eb3aed6"
AUX_NAME = "CH0209_Body_Alpha_01_Mesh"
EXPECTED_TRIANGLES = 3164
SHA = lambda b: hashlib.sha256(b).hexdigest()
COMPONENT = {1: "SCALAR", 2: "VEC2", 3: "VEC3", 4: "VEC4", 16: "MAT4"}

def add_view(g, binary, data: bytes, target=None):
    while len(binary) % 4:
        binary.append(0)
    view = {"buffer": 0, "byteOffset": len(binary), "byteLength": len(data)}
    if target is not None:
        view["target"] = target
    g["bufferViews"].append(view)
    binary.extend(data)
    return len(g["bufferViews"]) - 1


def add_accessor(g, binary, values, component_type, target=None, mat4=False):
    dtype = np.dtype(r.DTS[component_type])
    arr = np.ascontiguousarray(np.asarray(values, dtype=dtype))
    if arr.ndim == 1:
        arr = arr[:, None]
    count, width = arr.shape
    kind = "MAT4" if mat4 else COMPONENT[width]
    bv = add_view(g, binary, arr.tobytes(), target)
    acc = {"bufferView": bv, "componentType": component_type, "count": count, "type": kind}
    if not mat4:
        acc["min"] = arr.min(axis=0).tolist()
        acc["max"] = arr.max(axis=0).tolist()
    g["accessors"].append(acc)
    return len(g["accessors"]) - 1


def copy_material(src, g, binary, material_index):
    mat = deepcopy(src.g["materials"][material_index])
    if "extensions" in mat:
        raise ValueError("unsupported material extension")
    for key in ("normalTexture", "occlusionTexture", "emissiveTexture"):
        if key in mat:
            raise ValueError("unsupported material texture " + key)
    pbr = mat["pbrMetallicRoughness"]
    if "metallicRoughnessTexture" in pbr:
        raise ValueError("unsupported metallic/roughness texture")
    if "baseColorTexture" in pbr:
        ref = pbr["baseColorTexture"]
        if "extensions" in ref:
            raise ValueError("unsupported texture transform")
        tex = deepcopy(src.g["textures"][ref["index"]])
        if "extensions" in tex:
            raise ValueError("unsupported texture extension")
        image = deepcopy(src.g["images"][tex["source"]])
        if "uri" in image or "bufferView" not in image:
            raise ValueError("source image is not embedded")
        image["bufferView"] = add_view(g, binary, src.view(image["bufferView"]))
        tex["source"] = len(g["images"])
        g["images"].append(image)
        if "sampler" in tex:
            sampler = deepcopy(src.g["samplers"][tex["sampler"]])
            tex["sampler"] = len(g["samplers"])
            g["samplers"].append(sampler)
        ref["index"] = len(g["textures"])
        g["textures"].append(tex)
    g["materials"].append(mat)
    return len(g["materials"]) - 1


def map_body_nodes(src, out):
    """Pair the copied body rig subtree by parent, child order, name and local transform."""
    src_roots = [i for i, n in enumerate(src.ns) if n.get("name") == "bone_root"]
    out_roots = [i for i, n in enumerate(out.ns) if n.get("name") == "bone_root"]
    if len(src_roots) != 1 or len(out_roots) != 1:
        raise ValueError("body bone_root is not unique")
    body_head = src.m["head"]
    mapping = {}
    used_children = defaultdict(set)

    def pair(si, oi):
        sn, on = src.ns[si], out.ns[oi]
        if sn.get("name", "") != on.get("name", ""):
            raise ValueError("body node name mismatch")
        if not np.allclose(r.matrix(sn), r.matrix(on), atol=1e-7, rtol=0):
            raise ValueError("body node local transform mismatch: " + src.name(si))
        if si in mapping and mapping[si] != oi:
            raise ValueError("source node mapped twice")
        mapping[si] = oi
        if si == body_head:
            return
        src_kids = [k for k in sn.get("children", [])
                    if k == body_head or k not in src.headset]
        out_kids = list(on.get("children", []))
        for sk in src_kids:
            sname = src.name(sk)
            candidates = [
                ok for ok in out_kids
                if ok not in used_children[oi]
                and out.name(ok) == sname
                and np.allclose(r.matrix(src.ns[sk]), r.matrix(out.ns[ok]), atol=1e-7, rtol=0)
            ]
            if not candidates:
                raise ValueError("copied body child not found: " + sname)
            # The original body subtree keeps child ordering. This resolves repeated names
            # such as Point002 without choosing the donor head's same-named node.
            ok = candidates[0]
            used_children[oi].add(ok)
            pair(sk, ok)

    pair(src_roots[0], out_roots[0])
    return mapping


def fix(body, data: bytes):
    """Attach only the R27.059-verified complete Hanako swimwear body garment."""
    if not isinstance(data, (bytes, bytearray, memoryview)):
        raise TypeError("data must be GLB bytes")
    data = bytes(data)
    if body is None or body.m.get("id") != BODY_ID or getattr(body, "tag", None) != "B":
        raise ValueError("complete garment is verified only for body uid y9cyj3JLHY3GzOaf (Hanako swimwear)")
    if body.m.get("sha256") != BODY_SHA:
        raise ValueError("Hanako swimwear body source hash differs from R27.059")
    b = body
    out = r.GLB(data)
    g = out.g
    binary = bytearray(out.bin)
    if len(g.get("skins", [])) != 1:
        raise ValueError("assembled input must have exactly one main skin")
    source_takes = [a.get("name") for a in b.g.get("animations", []) if a.get("name")]
    output_takes = {a.get("name") for a in out.g.get("animations", []) if a.get("name")}
    shared_takes = [name for name in source_takes if name in output_takes]
    info = {"sha256": SHA(data), "sharedTakes": shared_takes}
    aux_nodes = [i for i, n in enumerate(b.ns) if n.get("name") == AUX_NAME and "mesh" in n and "skin" in n]
    if len(aux_nodes) != 1:
        raise ValueError("named auxiliary garment node is not unique")
    aux_node_id = aux_nodes[0]
    aux_node = b.ns[aux_node_id]
    if aux_node_id == b.m["body"] or "skin" not in aux_node or "mesh" not in aux_node:
        raise ValueError("garment node is not a separate skinned mesh")
    if not np.allclose(b.world(aux_node_id), np.eye(4), atol=1e-7, rtol=0):
        raise ValueError("auxiliary garment mesh node has a non-identity world transform")
    if re.search(r"weapon|outline|halo", AUX_NAME, re.I):
        raise ValueError("forbidden accessory matched")

    aux_skin = b.g["skins"][aux_node["skin"]]
    aux_joint_nodes = list(aux_skin["joints"])
    aux_ibm = b.get(aux_skin["inverseBindMatrices"]).reshape(-1, 4, 4).transpose(0, 2, 1)
    source_mesh = b.g["meshes"][aux_node["mesh"]]
    if len(aux_ibm) != len(aux_joint_nodes):
        raise ValueError("auxiliary inverse-bind count mismatch")

    if not source_mesh.get("primitives"):
        raise ValueError("auxiliary garment mesh has no primitives")

    selections = []
    selected_joint_indices = set()
    source_triangle_counts = Counter()
    selected_triangle_counts = Counter()
    selected_face_count = 0
    for prim_i, prim in enumerate(source_mesh["primitives"]):
        if prim.get("mode", 4) != 4 or prim.get("targets") or "extensions" in prim:
            raise ValueError("unsupported auxiliary primitive")
        attrs = prim["attributes"]
        if set(attrs) != {"POSITION", "NORMAL", "TEXCOORD_0", "JOINTS_0", "WEIGHTS_0"}:
            raise ValueError("unverified auxiliary vertex stream")
        triangles = b.get(prim["indices"]).reshape(-1, 3)
        joints = b.get(attrs["JOINTS_0"])
        weights = b.get(attrs["WEIGHTS_0"])
        if joints.shape != weights.shape or joints.shape[1] != 4:
            raise ValueError("unsupported joint stream")
        if not np.isfinite(weights).all() or weights.min() < 0 or not np.allclose(weights.sum(1), 1, atol=1e-4):
            raise ValueError("invalid auxiliary weights")
        if joints.max() >= len(aux_joint_nodes):
            raise ValueError("auxiliary joint index out of range")
        # R27.059 checks the complete, explicitly named auxiliary mesh. Every face
        # must pass the same downstream bind, material, UV, weight, and track gates.
        keep = np.ones(len(triangles), dtype=bool)
        material_name = b.g["materials"][prim["material"]]["name"]
        source_triangle_counts[material_name] += len(triangles)
        selected_triangle_counts[material_name] += int(keep.sum())
        selected_face_count += int(keep.sum())
        if keep.any():
            tri = triangles[keep]
            vertices = np.unique(tri.reshape(-1))
            used_joints = joints[vertices]
            used_weights = weights[vertices]
            active = set(int(x) for x in used_joints[used_weights > 0])
            selected_joint_indices.update(active)
            selections.append((prim_i, prim, tri, vertices))
    source_face_count = sum(source_triangle_counts.values())
    if source_face_count != EXPECTED_TRIANGLES or selected_face_count != source_face_count:
        raise ValueError(f"source auxiliary mesh face count changed or incomplete: source={source_face_count}, retained={selected_face_count}")
    if not selections:
        raise ValueError("no skirt-weighted faces selected")

    body_map = map_body_nodes(b, out)
    base_skin = g["skins"][0]
    base_joint_nodes = list(base_skin["joints"])
    if len(base_joint_nodes) != len(set(base_joint_nodes)):
        raise ValueError("base skin has duplicate joint nodes")
    base_joint_to_slot = {node: slot for slot, node in enumerate(base_joint_nodes)}
    base_ibm_accessor = base_skin["inverseBindMatrices"]
    base_ibm_raw = out.get(base_ibm_accessor).reshape(-1, 16).copy()
    base_ibm = base_ibm_raw.reshape(-1, 4, 4).transpose(0, 2, 1)
    if len(base_ibm) != len(base_joint_nodes):
        raise ValueError("base inverse-bind count mismatch")

    mapped_aux_nodes = {}
    shared_bind = []
    for aux_slot in sorted(selected_joint_indices):
        src_node = aux_joint_nodes[aux_slot]
        if src_node not in body_map:
            raise ValueError("weighted auxiliary joint is outside copied body tree: " + b.name(src_node))
        out_node = body_map[src_node]
        if not np.allclose(b.world(src_node), out.world(out_node), atol=1e-6, rtol=0):
            raise ValueError("body joint bind world changed: " + b.name(src_node))
        mapped_aux_nodes[aux_slot] = out_node
        if out_node in base_joint_to_slot:
            shared_bind.append((aux_slot, base_joint_to_slot[out_node]))

    if len(shared_bind) < 3:
        raise ValueError("too few shared body joints to solve garment basis")
    basis_candidates = np.array([
        np.linalg.inv(base_ibm[base_slot]) @ aux_ibm[aux_slot]
        for aux_slot, base_slot in shared_bind
    ])
    basis = basis_candidates.mean(axis=0)
    basis_residual = float(np.max(np.abs(basis_candidates - basis)))
    if basis_residual > 1e-5 or abs(np.linalg.det(basis[:3, :3])) < 1e-6:
        raise ValueError("auxiliary bind basis is not common across shared bones")
    inverse_basis = np.linalg.inv(basis)
    for aux_slot, base_slot in shared_bind:
        if not np.allclose(base_ibm[base_slot] @ basis, aux_ibm[aux_slot], atol=1e-5, rtol=0):
            raise ValueError("shared bone bind conversion failed")

    final_joint_nodes = list(base_joint_nodes)
    final_ibm_rows = [row.copy() for row in base_ibm_raw]
    joint_remap = {}
    appended = []
    for aux_slot in sorted(selected_joint_indices):
        out_node = mapped_aux_nodes[aux_slot]
        if out_node in base_joint_to_slot:
            slot = base_joint_to_slot[out_node]
        else:
            slot = len(final_joint_nodes)
            final_joint_nodes.append(out_node)
            new_ibm = aux_ibm[aux_slot] @ inverse_basis
            if not np.allclose(new_ibm @ basis, aux_ibm[aux_slot], atol=1e-5, rtol=0):
                raise ValueError("new garment joint bind conversion failed")
            final_ibm_rows.append(new_ibm.T.reshape(16).astype(np.float32))
            appended.append({"sourceJoint": b.name(aux_joint_nodes[aux_slot]), "outputNode": out_node, "skinIndex": slot})
        joint_remap[aux_slot] = slot
    if len(final_joint_nodes) != len(set(final_joint_nodes)):
        raise ValueError("final skin contains duplicate joint nodes")

    # Retain the existing output skin rows byte-for-byte; append only the required garment bones.
    all_ibm_rows = np.asarray(final_ibm_rows, dtype=np.float32)
    final_ibm_mats = all_ibm_rows.reshape(-1, 4, 4).transpose(0, 2, 1)
    new_ibm_accessor = add_accessor(g, binary, all_ibm_rows, 5126, mat4=True)
    base_skin["joints"] = final_joint_nodes
    base_skin["inverseBindMatrices"] = new_ibm_accessor

    material_remap = {}
    garment_primitives = []
    observed_bind_max = 0.0
    observed_uv_exact = True
    observed_weights_exact = True
    for prim_i, prim, triangles, vertices in selections:
        old_attrs = prim["attributes"]
        local, inverse = np.unique(triangles.reshape(-1), return_inverse=True)
        local_indices = inverse.reshape(-1)
        attrs_out = {}
        values_out = {}
        for key in ("POSITION", "NORMAL", "TEXCOORD_0", "JOINTS_0", "WEIGHTS_0"):
            accessor = old_attrs[key]
            ctype = b.g["accessors"][accessor]["componentType"]
            values = b.get(accessor)[local].copy()
            if key == "POSITION":
                hp = np.c_[values, np.ones(len(values))]
                values = (hp @ basis.T)[:, :3]
            elif key == "NORMAL":
                values = values @ inverse_basis[:3, :3]
                values /= np.maximum(np.linalg.norm(values, axis=1, keepdims=True), 1e-12)
            elif key == "JOINTS_0":
                wvals = b.get(old_attrs["WEIGHTS_0"])[local]
                for row in range(len(values)):
                    active_slots = np.flatnonzero(wvals[row] > 0)
                    if not len(active_slots):
                        raise ValueError("garment vertex has no active joint")
                    anchor = int(active_slots[0])
                    for col in range(values.shape[1]):
                        aux_slot = int(values[row, col])
                        if wvals[row, col] > 0:
                            if aux_slot not in joint_remap:
                                raise ValueError("active garment joint has no compiled mapping")
                            values[row, col] = joint_remap[aux_slot]
                        else:
                            values[row, col] = values[row, anchor]
            elif key == "TEXCOORD_0":
                pass
            elif key == "WEIGHTS_0":
                pass
            target = 34963 if key == "INDICES" else 34962
            attrs_out[key] = add_accessor(g, binary, values, ctype, target=target)
            values_out[key] = values.copy()
        index_accessor = add_accessor(
            g, binary, local_indices.astype(np.uint16 if len(local) < 65536 else np.uint32),
            5123 if len(local) < 65536 else 5125, target=34963
        )
        mat_index = prim["material"]
        if mat_index not in material_remap:
            material_remap[mat_index] = copy_material(b, g, binary, mat_index)
        gp = {"attributes": attrs_out, "indices": index_accessor, "material": material_remap[mat_index], "mode": 4}
        if "extras" in prim:
            gp["extras"] = deepcopy(prim["extras"])
        garment_primitives.append(gp)

        original_weights = b.get(old_attrs["WEIGHTS_0"])[local]
        copied_weights = values_out["WEIGHTS_0"]
        observed_weights_exact = observed_weights_exact and np.array_equal(original_weights, copied_weights)
        original_uv = b.get(old_attrs["TEXCOORD_0"])[local]
        copied_uv = values_out["TEXCOORD_0"]
        observed_uv_exact = observed_uv_exact and np.array_equal(original_uv, copied_uv)

        # Bind-pose deformation must be preserved across the one-skin basis conversion.
        old_pos = b.get(old_attrs["POSITION"])[local]
        old_j = b.get(old_attrs["JOINTS_0"])[local]
        old_w = b.get(old_attrs["WEIGHTS_0"])[local]
        old_world = np.array([b.world(aux_joint_nodes[int(k)]) @ aux_ibm[int(k)] for k in old_j.reshape(-1)])
        old_world = old_world.reshape(len(local), 4, 4, 4)
        old_h = np.c_[old_pos, np.ones(len(old_pos))]
        source_deformed = np.einsum("ik,ikjl,ikl->ij", old_w, old_world, np.broadcast_to(old_h[:, None, :], (len(local), 4, 4)))
        new_pos = values_out["POSITION"]
        new_j = values_out["JOINTS_0"].astype(int)
        new_w = values_out["WEIGHTS_0"]
        new_world = np.array([out.world(final_joint_nodes[int(k)]) @ final_ibm_mats[int(k)] for k in new_j.reshape(-1)])
        new_world = new_world.reshape(len(local), 4, 4, 4)
        new_h = np.c_[new_pos, np.ones(len(new_pos))]
        target_deformed = np.einsum("ik,ikjl,ikl->ij", new_w, new_world, np.broadcast_to(new_h[:, None, :], (len(local), 4, 4)))
        observed_bind_max = max(observed_bind_max, float(np.max(np.abs(source_deformed - target_deformed))))

    if not observed_uv_exact or not observed_weights_exact:
        raise ValueError("UV or skin-weight data changed during transfer")
    if observed_bind_max > 2e-5:
        raise ValueError(f"garment bind deformation changed: {observed_bind_max}")

    mesh_name = "Assembly_Garment_CH0209_Body_Alpha_01"
    mesh_index = len(g["meshes"])
    g["meshes"].append({"name": mesh_name, "primitives": garment_primitives})
    node_index = len(g["nodes"])
    g["nodes"].append({"name": mesh_name, "mesh": mesh_index, "skin": 0})
    g["scenes"][g.get("scene", 0)]["nodes"].append(node_index)

    # The 049 compiler already copied body bone nodes and their channels, so verify exact
    # source-track correspondence for every active garment bone and every ancestor.
    relevant_nodes = set(mapped_aux_nodes.values())
    for aux_slot in selected_joint_indices:
        cur = aux_joint_nodes[aux_slot]
        while True:
            if cur in body_map:
                relevant_nodes.add(body_map[cur])
            if cur not in b.parents:
                break
            cur = b.parents[cur]
    track_report = {}
    for take in info["sharedTakes"]:
        ba = [a for a in b.g.get("animations", []) if a["name"] == take]
        oa = [a for a in g.get("animations", []) if a["name"] == take]
        if len(ba) != 1 or len(oa) != 1:
            raise ValueError("shared garment take missing: " + take)
        src_anim, out_anim = ba[0], oa[0]
        src_channels = {
            (ch["target"]["node"], ch["target"]["path"]): ch
            for ch in src_anim["channels"] if ch["target"]["node"] in set(body_map.keys())
            and body_map[ch["target"]["node"]] in relevant_nodes
        }
        out_channels = {
            (ch["target"]["node"], ch["target"]["path"]): ch
            for ch in out_anim["channels"] if ch["target"]["node"] in relevant_nodes
        }
        rows = []
        for (src_node, path), source_ch in src_channels.items():
            out_node = body_map[src_node]
            out_ch = out_channels.get((out_node, path))
            if out_ch is None:
                raise ValueError(f"missing copied motion channel {take}/{b.name(src_node)}/{path}")
            sm = src_anim["samplers"][source_ch["sampler"]]
            om = out_anim["samplers"][out_ch["sampler"]]
            if sm.get("interpolation", "LINEAR") != om.get("interpolation", "LINEAR"):
                raise ValueError("motion interpolation changed")
            if not np.array_equal(b.get(sm["input"]), out.get(om["input"])):
                raise ValueError("motion time keys changed")
            if not np.array_equal(b.get(sm["output"]), out.get(om["output"])):
                raise ValueError("motion values changed")
            rows.append({"node": b.name(src_node), "path": path, "keys": int(b.get(sm["input"]).shape[0])})
        track_report[take] = rows

    # Safety guard: no head, weapon, outline or second skin was imported.
    if len(g["skins"]) != 1:
        raise ValueError("assembled file no longer has one skin")
    if any(re.search(r"weapon|outline|halo", n.get("name", ""), re.I)
           for n in [g["nodes"][node_index]]):
        raise ValueError("forbidden node was imported")
    if g["nodes"][node_index]["skin"] != 0:
        raise ValueError("garment is not on the single shared skin")

    result = encode_glb(g, binary)
    check = r.GLB(result)
    skin = check.g["skins"][0]
    if len(skin["joints"]) != len(final_joint_nodes) or len(set(skin["joints"])) != len(skin["joints"]):
        raise ValueError("final skin validation failed")
    if any(x >= len(skin["joints"]) for p in check.g["meshes"][mesh_index]["primitives"]
           for x in check.get(p["attributes"]["JOINTS_0"]).reshape(-1)):
        raise ValueError("joint remap out of range")
    if sum(len(check.get(p["indices"])) // 3 for p in check.g["meshes"][mesh_index]["primitives"]) != EXPECTED_TRIANGLES:
        raise ValueError("final full garment triangle count mismatch")
    result_materials = [
        {"name": check.g["materials"][p["material"]]["name"], "triangles": len(check.get(p["indices"])) // 3}
        for p in check.g["meshes"][mesh_index]["primitives"]
    ]
    evidence = {
        "task": "R27.060 reusable complete garment inheritance check",
        "adaptedFrom": "preserve_garment",
        "inputBody": {"id": b.m["id"], "label": b.m["label"], "sha256": b.m["sha256"]},
        "assembledInput": {"sha256": info["sha256"], "sharedTakes": info["sharedTakes"]},
        "output": {"sha256": SHA(result), "bytes": len(result)},
        "garment": {
            "sourceNode": AUX_NAME, "sourceNodeIndex": aux_node_id, "meshPrimitives": len(source_mesh["primitives"]),
            "sourceTrianglesByMaterial": dict(source_triangle_counts),
            "retainedTrianglesByMaterial": dict(selected_triangle_counts),
            "sourceTriangles": source_face_count,
            "retainedTriangles": selected_face_count,
            "retainedMaterials": result_materials,
            "copiedOriginalUVsExactly": observed_uv_exact,
            "copiedOriginalWeightsExactly": observed_weights_exact,
            "forbiddenNodesExcluded": ["Hanako_Original_Weapon", "CH0209_Tapwater_Outline", "CH0209_Haniwa_Outline"],
        },
        "singleSkin": {
            "beforeJointCount": len(base_joint_nodes), "afterJointCount": len(final_joint_nodes),
            "addedJointCount": len(appended), "addedJoints": appended,
            "sharedBindBonesChecked": len(shared_bind), "commonBasisMaxAbsResidual": basis_residual,
            "commonBasisMatrix": basis.tolist(), "bindPoseMaxAbsPositionError": observed_bind_max,
        },
        "motion": {
            "sharedTakes": info["sharedTakes"], "exactBodyTrackChecksByTake": track_report,
            "note": "骨节点及身体动画轨来自调用方给出的 057 组装；仅把来源衣片实际加权骨并入同一 Skin；若无共享动作，保留空轨道检查集并继续结构处理。",
        },
        "validation": {
            "oneSkin": len(check.g["skins"]) == 1, "allJointIndicesValid": True,
            "selectedFaceCount": sum(len(check.get(p["indices"])) // 3 for p in check.g["meshes"][mesh_index]["primitives"]),
            "glbReparsed": True,
        },
        "scope": "仅适用于来源哈希锁定的泳装花子身；对任何头部只追加原始 CH0209_Body_Alpha_01_Mesh 的 3164 面，不带入其他网格或道具。视觉连续性仍需另行审看。",
    }
    return result, evidence



def encode_glb(g, binary):
    while len(binary) % 4:
        binary.append(0)
    g["buffers"] = [{"byteLength": len(binary)}]
    json_chunk = json.dumps(g, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode("utf-8")
    json_chunk += b" " * (-len(json_chunk) % 4)
    return (
        struct.pack("<4s4I", b"glTF", 2, 28 + len(json_chunk) + len(binary), len(json_chunk), 0x4E4F534A)
        + json_chunk + struct.pack("<I4s", len(binary), b"BIN\0") + bytes(binary)
    )
