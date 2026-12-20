import gzip
import hashlib
import json
import struct
import subprocess
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[3]
WORK = ROOT / ".local/racing/imports"
CARS = {"evo10": "EVO10", "spyderrs": "GT4RS", "octavia": "SKD"}
PAINT = {"evo10": "d51621", "spyderrs": "f8b91e", "octavia": "1761bc"}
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
    "tail": ("620819", 0.25, 0.2),
    "rear-led": ("ef2030", 0, 0.3),
    "seat": ("343944", 0.09, 0.69),
    "mesh": ("292d34", 0.43, 0.46),
}
BUDGET = {
    "glass": 1420,
    "trim": 4100,
    "alloy": 1140,
    "silver": 835,
    "lamp": 910,
    "tail": 530,
    "rear-led": 940,
    "mesh": 870,
    "seat": 1380,
}


def linear(hex_color):
    return [round(((int(hex_color[i : i + 2], 16) / 255 + 0.055) / 1.055) ** 2.4, 6) for i in (0, 2, 4)]


class Model:
    def __init__(self, ident):
        self.ident = ident
        self.blob = bytearray()
        self.parts = {}
        self.faces = 0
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

    def geometry(self, name, points, faces, normals, scale):
        if not 0 < len(points) < 65536:
            raise ValueError("Invalid vertex count")
        self.faces += len(faces)
        packed = np.rint(points * (32767 / scale)).astype("<i2")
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
        normalized = np.rint(normals * 127).astype("i1")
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
        indices = self.append(
            "accessors",
            {
                "bufferView": self.view(faces.astype("<u2")),
                "componentType": 5123,
                "count": faces.size,
                "type": "SCALAR",
            },
        )
        return {
            "attributes": {"POSITION": xyz, "NORMAL": normal},
            "indices": indices,
            "material": self.material(name),
        }

    def part(self, name, points, faces, normals):
        primitive = self.geometry(name, points, faces, normals, 2.5)
        index = self.append("meshes", {"primitives": [primitive]})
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


def vertex_normals(points, faces):
    triangles = points[faces]
    cross = np.cross(triangles[:, 1] - triangles[:, 0], triangles[:, 2] - triangles[:, 0])
    cross /= np.maximum(np.linalg.norm(cross, axis=1, keepdims=True), 1.0e-16) ** 0.16
    normals = np.zeros_like(points)
    for k in range(3):
        np.add.at(normals, faces[:, k], cross)
    magnitude = np.linalg.norm(normals, axis=1)
    missing = np.rint(magnitude * 100000).astype(int) == 0
    normals[missing] = [0, 1, 0]
    return normals / np.linalg.norm(normals, axis=1, keepdims=True)


def compact(v, f, target):
    used, index = np.unique(f, return_inverse=True)
    selected = v[used]
    rounded = np.rint(selected * 100000).astype(np.int32)
    _, first, inverse = np.unique(rounded, axis=0, return_index=True, return_inverse=True)
    points = selected[first]
    faces = inverse[index.reshape(-1, 3)].astype(np.int32)
    valid = (faces[:, 0] != faces[:, 1]) & (faces[:, 1] != faces[:, 2]) & (faces[:, 2] != faces[:, 0])
    faces = faces[valid]
    if len(faces) > target:
        data = (
            struct.pack("<II", len(points), target)
            + points.astype("<f4").tobytes()
            + faces.astype("<u4").tobytes()
        )
        command = ["node", str(Path(__file__).with_name("compact-mesh.mjs"))]
        result = subprocess.run(command, check=False, input=data, capture_output=True)
        if result.returncode:
            raise ValueError(result.stderr.decode()[:800])
        faces = np.frombuffer(result.stdout, dtype="<u4").reshape(-1, 3)
    used, ids = np.unique(faces, return_inverse=True)
    return points[used], ids.reshape(-1, 3), vertex_normals(points[used], ids.reshape(-1, 3))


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
    return kinds


def wheels(model, vertices, triangles, refs):
    ident = model.ident
    rimsets = {
        "evo10": [(21, 12, [104, 105, 107, 108])],
        "spyderrs": [
            (1091, 1087, [1089, 1090, 1093, 1094, 1095, 1112]),
            (1171, 1167, [1169, 1170, 1146, 1147, 1148, 1149]),
        ],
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
        for material, selection, target in [
            ("rubber", mask, 1210),
            ("alloy", refs == rim, 1680),
            ("mesh", np.isin(refs, discs), 690),
        ]:
            subset = triangles[selection]
            subset = subset[np.rint(local[subset].mean(1)[:, 0] * 1000).astype(int) > -215]
            p, f, n = compact(local, subset, target)
            if material == "rubber":
                p[:, 1] = np.interp(p[:, 1], [p[:, 1].min(), p[:, 1].max()], [-radius, radius])
            groups[material] = (p, f, n)
        model.wheels(spec, groups)


def convert(ident, data):
    model = Model(ident)
    v = data["vertices"].astype(float)
    if ident == "octavia":
        v = v[:, [2, 1, 0]] * [1, 1, -1]
    low = v.min(0)
    high = v.max(0)
    v -= (low + high) / 2
    v[:, 1] += (high[1] - low[1]) / 2
    body = BODIES[ident]
    size = body["length"]
    v *= size / (high[2] - low[2])
    f = data["triangles"]
    labels_by_face = labels(ident, data, v[f].mean(1))
    paint = {"octavia": 13800, "spyderrs": 12000, "evo10": 12800}
    for kind, budget in {"paint": paint[ident], **BUDGET}.items():
        subset = f[labels_by_face == kind]
        if not len(subset):
            continue
        if kind == "glass" and ident == "evo10":
            budget = 3800
        model.part(kind, *compact(v, subset, budget))
    wheels(model, v, f, data["refs"])
    payload = model.encode()
    if "rear-led" not in model.parts:
        raise ValueError("Missing stop lamps")
    info = {
        "id": ident,
        "originalTriangles": len(f),
        "triangles": model.faces,
        "bytes": len(payload),
        "gzipBytes": len(gzip.compress(payload, mtime=0)),
        "sha256": hashlib.sha256(payload).hexdigest(),
    }
    if len(payload) > 500000 or info["gzipBytes"] > 320000:
        raise ValueError("Compact model exceeds budget: " + ident)
    print(info, flush=True)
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
