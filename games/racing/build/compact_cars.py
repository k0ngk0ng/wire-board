import hashlib
import json
import struct
import subprocess
from pathlib import Path

import numpy as np

from car_surfaces import batches, compact, exterior, reduce_faces

ROOT = Path(__file__).resolve().parents[3]
WORK = ROOT / ".local/racing/cockpits/tmp"
CARS = {"evo10": "EVO10", "spyderrs": "GT4RS", "octavia": "SKD", "model3": "model3", "ae86": "ae86"}
PAINT = {"evo10": "d51621", "spyderrs": "f8b91e", "octavia": "1761bc", "model3": "dce6f1", "ae86": "de2028"}
BODIES = json.loads((ROOT / "games/racing/server/data/car-bodies.json").read_text())
WHEELS = json.loads((ROOT / "games/racing/server/data/terrain-wheels.json").read_text())["vehicles"]
MATERIALS = {
    "paint": ("ffffff", 0.39, 0.22),
    "trim": ("12151b", 0.27, 0.41),
    "rubber": ("17191c", 0.02, 0.81),
    "glass": ("19283c", 0.56, 0.21),
    "alloy": ("b9c1cd", 0.76, 0.29),
    "silver": ("e9edf2", 0.57, 0.26),
    "lamp": ("c7e3ff", 0.38, 0.17),
    "indicator": ("ff841e", 0.23, 0.25),
    "tail": ("620819", 0.25, 0.2),
    "rear-led": ("ef2030", 0, 0.3),
    "seat": ("343944", 0.09, 0.69),
    "mesh": ("292d34", 0.43, 0.46),
}
BUDGET = {
    "evo10": {
        "paint": 50000, "glass": 10000, "trim": 27000, "silver": 7800, "lamp": 6350, "tail": 8000,
        "rear-led": 3250, "mesh": 12200, "wheel-alloy": 7210, "wheel-mesh": 3130, "wheel-rubber": 4900,
    },
    "spyderrs": {
        "paint": 30000, "glass": 1000, "trim": 52000, "alloy": 2000, "silver": 150, "lamp": 7430, "tail": 5000,
        "rear-led": 4000, "mesh": 16100, "seat": 4200, "wheel-alloy": 6400, "wheel-mesh": 1770, "wheel-rubber": 2700,
    },
    "ae86": {
        "paint": 60000, "glass": 5000, "trim": 48200, "silver": 9050, "indicator": 3190, "mesh": 4500,
        "tail": 12960, "rear-led": 3030, "wheel-alloy": 6820, "wheel-rubber": 3110, "wheel-mesh": 1840,
    },
    "model3": {
        "paint": 99000, "glass": 32100, "trim": 34300, "lamp": 2000, "tail": 14700, "alloy": 7000, "mesh": 4940,
        "rear-led": 5900, "wheel-alloy": 9200, "wheel-rubber": 3650, "wheel-mesh": 2250,
    },
    "octavia": {
        "paint": 145000, "glass": 24000, "trim": 35000, "lamp": 9400, "tail": 15900, "alloy": 5600,
        "silver": 7100, "mesh": 13300, "rear-led": 2500, "wheel-alloy": 7940, "wheel-rubber": 5200, "wheel-mesh": 1940,
    },
}
DISTANT = {
    "paint": 10700, "glass": 1650, "trim": 3150, "alloy": 620, "silver": 450,
    "indicator": 260, "lamp": 520, "tail": 655, "rear-led": 700, "mesh": 665, "seat": 740,
    "wheel-alloy": 870, "wheel-mesh": 330, "wheel-rubber": 650,
}


def linear(hex_color):
    return [round(((int(hex_color[i : i + 2], 16) / 255 + 0.055) / 1.055) ** 2.4, 6) for i in (0, 2, 4)]


class Model:
    def __init__(self, ident):
        self.ident = ident
        self.blob = bytearray()
        self.parts = {}
        self.faces = 0
        self.buffers = {}
        self.counts = {}
        self.doc = {
            "asset": {"version": "2.0", "generator": "wire-board compact cars"},
            "extensionsUsed": ["KHR_mesh_quantization", "KHR_materials_unlit"],
            "extensionsRequired": ["KHR_mesh_quantization"],
            "scene": 0,
            "scenes": [{"nodes": [0]}],
            "nodes": [{"name": "exterior", "children": []}],
            "meshes": [],
            "bufferViews": [],
            "accessors": [],
            "materials": [],
        }

    def append(self, key, value):
        target = self.doc[key]
        target.append(value)
        return len(target) - 1

    def view(self, array, stride=None):
        row = {
            "buffer": 0,
            "byteOffset": len(self.blob),
            "byteLength": array.nbytes,
            "target": 34962 if stride else 34963,
        }
        if stride:
            row["byteStride"] = stride
        self.blob.extend(array.tobytes())
        self.blob.extend(b"\0" * (-len(self.blob) % 4))
        return self.append("bufferViews", row)

    def material(self, name):
        if name in self.parts:
            return self.parts[name]
        color, metal, roughness = MATERIALS[name]
        if name == "paint":
            color = PAINT[self.ident]
        alpha = 0.4 if name == "glass" and self.ident == "spyderrs" else 1
        material = {
            "name": name,
            "doubleSided": True,
            "pbrMetallicRoughness": {
                "baseColorFactor": linear(color) + [alpha],
                "metallicFactor": metal,
                "roughnessFactor": roughness,
            },
        }
        if name == "paint":
            material["extras"] = {"seatPaint": True}
        if alpha != 1:
            material["alphaMode"] = "BLEND"
        if name == "rear-led":
            material["extensions"] = {"KHR_materials_unlit": {}}
        if name == "lamp":
            material["emissiveFactor"] = [0.12, 0.17, 0.25]
        self.parts[name] = self.append("materials", material)
        return self.parts[name]

    def indices(self, faces):
        return self.append(
            "accessors",
            {"bufferView": self.view(faces.astype("<u2")), "componentType": 5123, "count": faces.size, "type": "SCALAR"},
        )

    def distant(self):
        children = []
        shared = {}
        for source in self.doc["nodes"][0]["children"]:
            node = self.doc["nodes"][source]
            index = node["mesh"]
            name = node["name"]
            wheel = name.endswith("_whl")
            if index not in shared:
                primitives = []
                for prim in self.doc["meshes"][index]["primitives"]:
                    kind = self.doc["materials"][prim["material"]]["name"]
                    part = "wheel-" + kind if wheel else kind
                    points, faces, normals = self.buffers[prim["indices"]]
                    target = max(64, DISTANT[part] * len(faces) // self.counts[part])
                    if target < len(faces):
                        far = reduce_faces(self.ident, part, "distant", target, points, faces, normals)
                        prim = {**prim, "indices": self.indices(far)}
                        self.faces += len(far)
                    primitives.append(prim)
                shared[index] = self.append("meshes", {"primitives": primitives})
            label = name.replace("_whl", "_distant_whl") if wheel else "distant-" + name
            children.append(self.append("nodes", {**node, "name": label, "mesh": shared[index]}))
        group = self.append("nodes", {"name": "distant", "children": children})
        self.doc["scenes"][0]["nodes"].append(group)

    def geometry(self, name, points, faces, normals, scale):
        if not 0 < len(points) < 65536:
            raise ValueError("Invalid vertex count")
        self.faces += len(faces)
        step = 4 if scale == 2.5 else 2
        if self.ident == "spyderrs":
            step *= 2
        packed = (np.rint(points * (32767 / scale / step)) * step).astype("<i2")
        xyz = self.append(
            "accessors",
            {
                "bufferView": self.view(np.pad(packed, ((0, 0), (0, 1))), 8),
                "componentType": 5122,
                "count": len(points),
                "type": "VEC3",
                "normalized": True,
                "min": packed.min(0).tolist(),
                "max": packed.max(0).tolist(),
            },
        )
        precision = 4 if self.ident == "spyderrs" else 2
        normalized = (np.rint(normals * (126 // precision)) * precision).astype("i1")
        normal = self.append(
            "accessors",
            {
                "bufferView": self.view(np.pad(normalized, ((0, 0), (0, 1))), 4),
                "componentType": 5120,
                "count": len(points),
                "type": "VEC3",
                "normalized": True,
            },
        )
        indices = self.indices(faces)
        if scale in (2.5, 0.5):
            self.buffers[indices] = (points, faces, normals)
            part = "wheel-" + name if scale == 0.5 else name
            self.counts[part] = self.counts.get(part, 0) + len(faces)
        return {
            "attributes": {"POSITION": xyz, "NORMAL": normal},
            "indices": indices,
            "material": self.material(name),
        }

    def part(self, name, points, faces, normals):
        primitives = [self.geometry(name, *batch, 2.5) for batch in batches(points, faces, normals)]
        index = self.append("meshes", {"primitives": primitives})
        child = self.append("nodes", {"name": name, "mesh": index, "scale": [2.5] * 3})
        self.doc["nodes"][0]["children"].append(child)

    def wheels(self, wheel, groups):
        primitives = [self.geometry(material, *part, 0.5) for material, part in groups.items()]
        index = self.append("meshes", {"primitives": primitives})
        for spec in WHEELS[self.ident]["wheels"]:
            if self.ident == "spyderrs" and spec["front"] != wheel["front"]:
                continue
            x, y, z = spec["position"]
            center = [x / 10, (y + WHEELS[self.ident]["groundOffset"]) / 10, z / 10]
            sign = 1 if spec["name"].endswith("left_whl") else -1
            child = self.append(
                "nodes",
                {"name": spec["name"], "translation": center, "scale": [sign * 0.5, 0.5, 0.5], "mesh": index},
            )
            self.doc["nodes"][0]["children"].append(child)

    def encode(self):
        self.doc["buffers"] = [{"byteLength": len(self.blob)}]
        text = json.dumps(self.doc, separators=(",", ":"), allow_nan=False).encode()
        text += b" " * (-len(text) % 4)
        return (
            struct.pack("<4sIII4s", b"glTF", 2, 28 + len(text) + len(self.blob), len(text), b"JSON")
            + text
            + struct.pack("<I4s", len(self.blob), b"BIN\x00")
            + self.blob
        )


def labels(ident, data, centers):
    ids = data["refs"]
    kinds = np.full(len(ids), "trim", dtype="<U12")

    def mark(kind, indices):
        kinds[np.isin(ids, indices)] = kind

    height = np.rint(centers[:, 1] * 1000).astype(int)
    if ident == "evo10":
        mark("paint", [3, 4, 5, 9, 10, 11, 16, 20, 22, 24, 29, 30, 110, 112])
        kinds[(ids == 20) & (data["mats"] == 4)] = "trim"
        mark("glass", [1, 2, 6, 23])
        mark("seat", [62, 119, 120, 125])
        mark("lamp", [7, 35, 37, 38, 40, 43, 51])
        mark("tail", [15, 19, 31, 32, 33, 34, 45, 46, 53, 54])
        kinds[(ids == 15) & (height > 936)] = "rear-led"
        kinds[(ids == 15) & (height < 895)] = "silver"
        mark("silver", [17, 56, 57, 41, 52])
        mark("mesh", [13, 18, 26, 44, 64, 66])
        mark("skip", [12, 21, 25, 47, 59, 65, *range(67, 87), *range(90, 109)])
    elif ident == "octavia":
        mark("paint", [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 50])
        mark("glass", [32, 92, 94, 95, 97, 98, 100, 101, 116])
        mark("alloy", [16, 28, 29, 30, 71, 77, 104, 109])
        mark("lamp", [40, 48, 58, 59, 76, 102, 103])
        mark("tail", [17, 18, 41, 42, 43, 45, 46, 78, 80, 105, 107, 111])
        kinds[(ids == 107) & (height > 833)] = "rear-led"
        mark("seat", [85])
        mark("silver", [23, 33, 37, 38])
        mark("mesh", [22, 53, 55, 56, 117])
        mark("skip", [49, 86, 87, 88, 89, 90, 112, 113, 114, 115, *range(118, 130)])
    elif ident == "model3":
        kinds[:] = "skip"
        mark("trim", [1, 6, 19, 33, 38, 39, 58, 61, 65, 66, 70, 71, 83, 93, 115, 116, 117, 118])
        mark("paint", [9, 11, 18, 35, 37, 42, 56, 58, 71, 72, 82, 92, 100, 103])
        mark("glass", [3, 7, 40, 57, 73, 81, 91, 98])
        mark("lamp", [14, 121])
        mark("glass", [10])
        kinds[(ids == 10) & (height > 724)] = "lamp"
        mark("trim", [13, 60, 120])
        mark("mesh", [12, 34, 52, 74])
        mark("tail", [16, 17, 20, 106, 107, 108, 109, 123, 124])
        mark("rear-led", [16, 109])
        mark("alloy", [59, 66, 99, 110])
    elif ident == "ae86":
        mark("paint", [0, 2, 7, 12, 13, 27, 38, 52, 53, 54])
        mark("glass", [24, 40, 42])
        mark("indicator", [17, 65, 69, 76])
        mark("tail", [28, 60, 61, 62, 63, 64, 71])
        kinds[(ids == 28) & (np.rint(np.abs(centers[:, 0]) * 1000).astype(int) < 590)] = "rear-led"
        mark("rear-led", [59])
        mark("silver", [6, 18, 22, 32, 36, 37, 41, 44, 49, 50, 57, 66, 68])
        mark("mesh", [8, 14, 15, 16, 19, 20, 21, 23, 45])
        kinds[ids >= 77] = "skip"
    else:
        mark("paint", [118, 161, 620, 635, 932, 941, 944, 945, 946])
        mark("glass", [15, 923])
        mark("alloy", [16, 17, 108, 209, 210, 351, 352])
        mark("mesh", [20, 119, 212, 297, 317, 331, 333, 393, 649])
        mark("seat", [27, 28, 184, 185, 595, 598])
        mark("lamp", [871, 872, 873, 874, 875, 881, 1059, 1060, 1063, 1064, 1065, 1066, 1068, 1070, 1074])
        mark("tail", [885, 886, 887, 898, 949])
        kinds[np.isin(ids, [885, 886]) & (height > 690)] = "rear-led"
        mark("silver", [6, 7, 8, 9, 10, 11, 12, 214, 215, 216, 217, 218, 219, 220, 221, 222, 223])
        kinds[ids >= 1087] = "skip"
    if ident in ("evo10", "octavia"):
        kinds[kinds == "seat"] = "skip"
    if ident == "evo10":
        mark("skip", [0, 58, 60, 61, 115, 116, 117, 118, 121, 122, 123, 124])
    if ident == "octavia":
        mark("skip", [82, 83])
    return kinds


def wheels(model, vertices, triangles, refs):
    ident = model.ident
    rimsets = {
        "evo10": [(21, 12, [104, 105, 107, 108])],
        "spyderrs": [
            (1091, 1087, [1089, 1090, 1093, 1094, 1095, 1112]),
            (1171, 1167, [1169, 1170, 1146, 1147, 1148, 1149]),
        ],
        "model3": [(132, 133, [126, 127, 128, 129, 130, 131])],
        "ae86": [(80, 77, [81, 82, 83])],
        "octavia": [(128, 123, [121, 122, 124, 125, 126, 127])],
    }
    for i, (tire, rim, discs) in enumerate(rimsets[ident]):
        spec = WHEELS[ident]["wheels"][i * 2]
        radius = spec["radius"] / 10
        mask = refs == tire
        if ident == "octavia":
            mask |= refs == 129
        vertices_used = vertices[np.unique(triangles[mask])]
        low = vertices_used.min(0)
        high = vertices_used.max(0)
        center = (low + high) / 2
        local = vertices - center
        local[:, 1:] *= 2 * radius / (high[1:] - low[1:])
        groups = {}
        for material, selection in [
            ("rubber", mask),
            ("alloy", refs == rim),
            ("mesh", np.isin(refs, discs)),
        ]:
            subset = triangles[selection]
            subset = subset[np.rint(local[subset].mean(1)[:, 0] * 1000).astype(int) > -215]
            part = "wheel-" + material
            p, f, n = compact(ident, part, BUDGET[ident][part], local, subset)
            if material == "rubber":
                p[:, 1] = np.interp(p[:, 1], [p[:, 1].min(), p[:, 1].max()], [-radius, radius])
            groups[material] = (p, f, n)
        model.wheels(spec, groups)


def wheel_spokes(vertices, triangles):
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components

    used, ids = np.unique(triangles, return_inverse=True)
    edges = ids.reshape(-1, 3)
    a, b = edges[:, [0, 1]].ravel(), edges[:, [1, 2]].ravel()
    _, labels = connected_components(coo_matrix((np.ones(len(a)), (a, b)), shape=(len(used), len(used))), directed=False)
    return labels[edges[:, 0]] == labels[np.argmin(vertices[used, 1])]


def cockpit(model, vertices, data):
    ident = model.ident
    faces, refs = data["triangles"], data["refs"]
    mount = {
        "evo10": [366, 894, 394],
        "spyderrs": [335, 723, 181],
        "octavia": [361, 891, 531],
        "model3": [398, 855, 498],
        "ae86": [330, 802, 92],
    }[ident]
    x, y, z = np.rint(vertices[faces].mean(1) * 1000).astype(int).T
    local = vertices - np.array(mount) / 1000

    def source(name, selection, target):
        scale = 0.25 if name in ("steering", "wheel-trim", "wheel-emblem") else 1.6
        points, indices, normals = compact(ident, name, target, local, faces[selection])
        if np.max(np.rint(np.abs(points) * 1000)) > round(scale * 1000):
            raise ValueError("Invalid cabin bounds " + ident + " " + name)
        primitive = model.geometry("seat", points, indices, normals, scale)
        index = model.append("meshes", {"primitives": [primitive]})
        metadata = {"references": np.unique(refs[selection]).tolist()}
        node = model.append("nodes", {"name": "source-" + name, "mesh": index, "scale": [scale] * 3, "extras": metadata})
        model.doc["scenes"][0]["nodes"].append(node)

    if ident == "evo10":
        mats = data["mats"]
        wheel = (refs == 60) & (z < 496)
        source("steering", wheel & (mats == 1), 6800)
        source("wheel-trim", wheel & (mats == 4), 2700)
        source("wheel-emblem", (refs == 58) & (mats == 0), 2700)
        source("dashboard", (refs == 0) & (y > 556) & (z > 274) & (y < 1070), 7200)
        source("vents", (refs == 121) & (y > 780), 2700)
        source("instrument-rings", (refs == 115) | (refs == 116), 2700)
        source("shifter", ((refs == 118) & (y > 478)) | ((refs == 58) & (mats == 1)) | ((refs == 121) & (y <= 780)), 2700)
        source("door", (refs == 65) & (x > 585) & (y > 660) & (z > -66), 2700)
    elif ident == "spyderrs":
        source("steering", refs == 649, 8000)
        source("wheel-trim", np.isin(refs, [650, 651, *range(779, 785), *range(808, 813)]), 2320)
        source("wheel-emblem", refs == 1, 2320)
        source("dashboard", (refs == 393) & (y > 460) & ((z > 70) | ((y > 810) & (z > -175))) & (x > -657), 10000)
        source("vents", np.isin(refs, [*range(384, 393), *range(501, 510), *range(512, 521)]), 2320)
        source("instrument-rings", np.isin(refs, [397, 398, 537, 538, 539]), 2320)
        source("shifter", np.isin(refs, [383, 394, 395, 474, 475, 511, 531, 558]), 2320)
        source("fascia", np.isin(refs, [402, *range(462, 469), 473, 540, 786, 787, 788, 957, 958, 959]), 2320)
    elif ident == "octavia":
        rim = refs == 82
        rim[rim] = wheel_spokes(vertices, faces[rim])
        source("steering", rim, 4000)
        source("wheel-trim", (refs == 82) & ~rim, 4000)
        source("dashboard", refs == 83, 4000)
    elif ident == "model3":
        source("steering", np.isin(refs, [44, 45, 46, 47, 48]), 9500)
        source("dashboard", np.isin(refs, [26, 27, 28, 29, 30, 31, 32]), 12000)
    elif ident == "ae86":
        source("steering", (refs == 105) & (x > 155) & (x < 500) & (z < 159) & (z > 11) & (y > 635) & (y < 972), 4000)
        source("dashboard", refs == 106, 4000)


def convert(ident, data):
    model = Model(ident)
    v = data["vertices"].astype(float)
    if ident in ("octavia", "ae86"):
        v = v[:, [2, 1, 0]] * [1, 1, -1]
    bounds = v[np.unique(data["triangles"][data["refs"] != 114])] if ident == "model3" else v
    low = bounds.min(0)
    high = bounds.max(0)
    v -= (low + high) / 2
    v[:, 1] += (high[1] - low[1]) / 2
    body = BODIES[ident]
    size = body["length"]
    v *= size / (high[2] - low[2])
    f = data["triangles"]
    labels_by_face = labels(ident, data, v[f].mean(1))
    points, faces, materials, normals = exterior(ident, v, data, labels_by_face)
    for kind in np.unique(materials):
        if kind == "skip":
            continue
        selection = materials == kind
        directions = normals[selection] if normals is not None else None
        model.part(str(kind), *compact(ident, kind, BUDGET[ident][kind], points, faces[selection], directions))
    wheels(model, v, f, data["refs"])
    model.distant()
    cockpit(model, v, data)
    payload = model.encode()
    if "rear-led" not in model.parts:
        raise ValueError("Missing stop lamps")
    info = {
        "id": ident,
        "originalTriangles": len(f),
        "triangles": model.faces,
        "bytes": len(payload),
        "gzipBytes": int(subprocess.check_output([
            "node", "-e", "console.log(require('node:zlib').gzipSync(require('node:fs').readFileSync(0)).length)"
        ], input=payload)),
        "sha256": hashlib.sha256(payload).hexdigest(),
    }
    print(info, flush=True)
    if len(payload) > 4000000 or info["gzipBytes"] > 2500000:
        raise ValueError("Compact model exceeds budget: " + ident)
    return payload, info


def main():
    directory = WORK / "generated"
    directory.mkdir(exist_ok=True, parents=True)
    stats = []
    for ident, name in CARS.items():
        with np.load(WORK / "source" / (name + ".npz")) as data:
            payload, info = convert(ident, data)
        (directory / (ident + ".glb")).write_bytes(payload)
        stats.append(info)
    (directory / "conversion.json").write_text(json.dumps(stats, indent=2) + "\n")


if __name__ == "__main__":
    main()
