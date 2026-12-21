import argparse
import hashlib
import importlib.util
import sys
from pathlib import Path
from types import ModuleType

import numpy as np
from scipy.spatial.transform import Rotation

WORK = Path(__file__).resolve().parents[3] / ".local/racing/imports"
SOURCE_DIGESTS = {
    "EVO10.max": "2a110207f5b2a94f2a038343d8428f8c33aa16bf33f6e1a5936acde2985a2568",
    "GT4RS.obj": "0a1e962765d004b9ea78fdc8db59ff078d8a1a7203351819367e75bb7ce1ad2c",
    "SKD.obj": "9e696c731107a2f1c7b5bb869193a79ed13a2fa5235db00cd7c372869a8324e3",
}
IMPORTER_DIGEST = "0919dab79611d3983e471e1c768be8794b6c2f002b4bcc003b7d02d098990265"


def check_digest(path, expected):
    with path.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != expected:
            raise ValueError("Unexpected input: " + path.name)


class Geometry:
    def __init__(self):
        self.vertices = []
        self.triangles = []
        self.refs = []
        self.materials = []
        self.normals = []
        self.normal_indices = []

    def polygon(self, indices, part, offset=0, material=None):
        for i in range(1, len(indices) - 1):
            self.triangles.append((indices[0] + offset, indices[i] + offset, indices[i + 1] + offset))
            self.refs.append(part)
            if material is not None:
                self.materials.append(material)

    def save(self, path):
        vertices = np.array(self.vertices, np.float32)
        triangles = np.array(self.triangles, np.int32)
        if not np.isfinite(vertices).all() or triangles.min() < 0 or triangles.max() >= len(vertices):
            raise ValueError("Invalid model geometry")
        if self.normal_indices and len(self.normal_indices) != len(triangles):
            raise ValueError("Incomplete corner normals")
        np.savez(
            path,
            normals=np.array(self.normals, np.float32),
            normal_indices=np.array(self.normal_indices, np.int32),
            vertices=vertices,
            triangles=triangles,
            refs=np.array(self.refs, np.int32),
            mats=np.array(self.materials, np.int32),
        )
        print(path.name, len(vertices), len(triangles))


def read_obj(path):
    geometry = Geometry()
    part = -1
    with path.open("rb") as stream:
        for line in stream:
            if line.startswith(b"v "):
                geometry.vertices.append(list(map(float, line.split()[1:4])))
            elif line.startswith(b"vn "):
                geometry.normals.append(list(map(float, line.split()[1:4])))
            elif line.startswith(b"o "):
                part += 1
            elif line.startswith(b"f "):
                corners = [x.split(b"/") for x in line.split()[1:]]
                geometry.polygon([int(x[0]) - 1 for x in corners], part)
                indices = [int(x[2]) - 1 for x in corners]
                for i in range(1, len(indices) - 1):
                    geometry.normal_indices.append((indices[0], indices[i], indices[i + 1]))
    return geometry


class Euler:
    def __init__(self, angles):
        self.angles = angles

    def to_quaternion(self):
        return Rotation.from_euler("xyz", self.angles).as_quat()


def max_reader():
    path = WORK / "tools/import_max.py"
    check_digest(path, IMPORTER_DIGEST)
    for name in ("bpy", "mathutils", "bpy_extras.image_utils", "bpy_extras.node_shader_utils"):
        sys.modules[name] = ModuleType(name)
    sys.modules["bpy_extras.image_utils"].load_image = None
    sys.modules["bpy_extras.node_shader_utils"].PrincipledBSDFWrapper = None
    spec = importlib.util.spec_from_file_location("import_max", path)
    reader = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(reader)
    reader.mathutils.Euler = Euler
    reader.mathutils.Vector = lambda x=(0, 0, 0): np.array(x)
    reader.mathutils.Quaternion = lambda q=(1, 0, 0, 0): np.array(q[::-1])
    return reader


def transform(reader, points, node, prs):
    scale = node.get_first(0x96C).data[:3]
    angle = node.get_first(0x96B).data
    shift = node.get_first(0x96A).data
    vertices = Rotation.from_quat(angle).apply(np.array(points).reshape(-1, 3) * scale) + shift
    position, rotation, scaling = reader.get_references(prs)[:3]
    quaternion = (
        rotation.get_first(0x2504).data
        if reader.get_guid(rotation) == 0x442313
        else reader.get_rotation(rotation)
    )
    vertices = Rotation.from_quat(quaternion).apply(
        vertices * reader.get_scale(scaling)
    ) + reader.get_position(position)
    return vertices[:, [0, 2, 1]] * [1, 1, -1]


def read_evolution(path):
    reader = max_reader()
    source = reader.ImportMaxFile(str(path))
    for method in (
        reader.read_class_data,
        reader.read_config,
        reader.read_directory,
        reader.read_class_directory,
        reader.read_video_postqueue,
    ):
        method(source, str(path))
    reader.SCENE_LIST = reader.read_chunks(source, "Scene", reader.SceneChunk)
    nodes = [
        node
        for node in reader.SCENE_LIST[0].children
        if reader.get_node_parent(node)
        or (
            isinstance(node, reader.SceneChunk)
            and reader.get_guid(node) == 1
            and reader.get_super_id(node) == 1
        )
    ]
    geometry = Geometry()
    part = 0
    for node in nodes[3:]:
        prs, mesh, _, _ = reader.get_matrix_mesh_material(node)
        while reader.get_guid(mesh) in (0x2032, 0x2033):
            mesh = reader.get_references(mesh)[-1]
        data = mesh.get_first(0x08FE)
        if not data:
            continue
        for poly in reader.calc_point_3d(data.get_first(0x11A)):
            geometry.polygon(poly.points, part, len(geometry.vertices), poly.group or 0)
        points = reader.calc_point(data.get_first(0x100).data)
        geometry.vertices.extend(transform(reader, points, node, prs))
        part += 1
    if part != 127:
        raise ValueError("Unexpected Evolution X parts")
    return geometry


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("directory", type=Path)
    args = parser.parse_args()
    target = WORK / "source"
    target.mkdir(parents=True, exist_ok=True)
    for name, digest in SOURCE_DIGESTS.items():
        path = args.directory / name
        check_digest(path, digest)
        geometry = read_evolution(path) if path.suffix == ".max" else read_obj(path)
        geometry.save(target / (path.stem + ".npz"))


if __name__ == "__main__":
    main()
