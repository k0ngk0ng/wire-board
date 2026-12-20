import argparse
from pathlib import Path

import numpy as np
from scipy.spatial.transform import Rotation

import import_sources as source

BASE = Path(__file__).resolve().parents[3] / ".local/racing/cockpits/tmp"
INPUTS = {
    "model3": ("Model3/3d66.com_20202186.max", "56ffd35f582221177990a82febe35c146f5a7c52da77cc98f779b53798b9fc13", 161),
    "ae86": ("AE86红色.max", "afaaf7b39e808541c04666a44fe546e9bc8e660f5c4d6a734af0dd0ec9c3371e", 249),
}


def to_parent(reader, points, node):
    if reader.get_guid(node) != 1:
        return points
    prs = reader.get_matrix_mesh_material(node)[0]
    shift, rot, scale = reader.get_references(prs)[:3]
    quat = rot.get_first(0x2504).data if reader.get_guid(rot) == 0x442313 else reader.get_rotation(rot)
    local = points[:, [0, 2, 1]] * [1, -1, 1]
    transformed = Rotation.from_quat(quat).apply(local * reader.get_scale(scale)) + reader.get_position(shift)
    return transformed[:, [0, 2, 1]] * [1, 1, -1]


def read_max(path, expected):
    reader = source.max_reader()
    file = reader.ImportMaxFile(str(path))
    for method in (reader.read_class_data, reader.read_config, reader.read_directory, reader.read_class_directory, reader.read_video_postqueue):
        method(file, str(path))
    reader.SCENE_LIST = reader.read_chunks(file, "Scene", reader.SceneChunk)
    nodes = [node for node in reader.SCENE_LIST[0].children if reader.get_node_parent(node) or (
        isinstance(node, reader.SceneChunk) and reader.get_guid(node) == 1 and reader.get_super_id(node) == 1)]
    if len(nodes) != expected:
        raise ValueError("Unrecognized model hierarchy")
    geometry = source.Geometry()
    for part, node in enumerate(nodes):
        prs, mesh, _, _ = reader.get_matrix_mesh_material(node)
        if not mesh:
            continue
        while reader.get_guid(mesh) in (0x2032, 0x2033):
            mesh = reader.get_references(mesh)[-1]
        data = mesh.get_first(0x08FE)
        if not data:
            continue
        offset = len(geometry.vertices)
        if data.get_first(0x100):
            raw = reader.calc_point(data.get_first(0x100).data)
            for poly in reader.calc_point_3d(data.get_first(0x11A)):
                geometry.polygon(poly.points, part, offset, poly.group or 0)
        else:
            raw = reader.get_point_array(data.get_first(0x914).data)
            faces, mats = reader.get_mesh_polys(data.get_first(0x912).data)
            for indices, mat in zip(faces, mats, strict=True):
                geometry.polygon(indices, part, offset, mat)
        points = source.transform(reader, raw, node, prs)
        parent = reader.get_node_parent(node)
        while parent and reader.get_guid(parent) == 1:
            points = to_parent(reader, points, parent)
            parent = reader.get_node_parent(parent)
        geometry.vertices.extend(points)
    return geometry


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("directory", type=Path)
    args = parser.parse_args()
    source.WORK = BASE
    target = BASE / "source"
    target.mkdir(parents=True, exist_ok=True)
    for name, (filename, digest, count) in INPUTS.items():
        path = args.directory / filename
        source.check_digest(path, digest)
        model = read_max(path, count)
        model.save(target / (name + ".npz"))
    for name, digest in source.SOURCE_DIGESTS.items():
        path = args.directory / name
        source.check_digest(path, digest)
        geometry = source.read_evolution(path) if path.suffix == ".max" else source.read_obj(path)
        geometry.save(target / (path.stem + ".npz"))


if __name__ == "__main__":
    main()
