import struct
import subprocess
from pathlib import Path

import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components


LENSES = {
    "octavia": [([107], 1, .833, "tail", "rear-led")],
    "evo10": [([15], 1, .895, "silver", "tail"), ([15], 1, .936, "tail", "rear-led")],
    "spyderrs": [([885, 886], 1, .690, "tail", "rear-led")],
    "model3": [([10], 1, .724, "glass", "lamp")],
    "ae86": [([28], 0, -.590, "tail", "rear-led"), ([28], 0, .590, "rear-led", "tail")],
}


def clip_polygon(points, axis, cut, sign):
    result = []
    for j, end in enumerate(points):
        start = points[j - 1]
        a = (start[axis] - cut) * sign
        b = (end[axis] - cut) * sign
        if a * b < 0:
            result.append(start + (end - start) * (a / (a - b)))
        if b >= 0:
            result.append(end)
    return result


def exterior(ident, vertices, data, materials):
    faces, refs = data["triangles"], data["refs"]
    normals = None
    if data["normal_indices"].size:
        vectors = data["normals"].astype(float)
        if ident == "octavia":
            vectors = vectors[:, [2, 1, 0]] * [1, 1, -1]
        normals = vectors[data["normal_indices"]]
    for parts, axis, cut, below, above in LENSES[ident]:
        selected = np.flatnonzero(np.isin(refs, parts))
        spans = vertices[faces[selected], axis]
        crossed = selected[(spans.min(1) < cut) & (spans.max(1) > cut)]
        if not len(crossed):
            continue
        points, triangles, directions, kinds, objects = [], [], [], [], []
        for i in crossed:
            corners = vertices[faces[i]]
            if normals is not None:
                corners = np.column_stack([corners, normals[i]])
            for sign, kind in ((-1, below), (1, above)):
                polygon = clip_polygon(corners, axis, cut, sign)
                offset = len(vertices) + len(points)
                points.extend(p[:3] for p in polygon)
                for j in range(1, len(polygon) - 1):
                    triangles.append((offset, offset + j, offset + j + 1))
                    objects.append(refs[i])
                    kinds.append(kind)
                    if normals is not None:
                        directions.append([polygon[0][3:], polygon[j][3:], polygon[j + 1][3:]])
        keep = np.ones(len(faces), dtype=bool)
        keep[crossed] = False
        vertices = np.vstack((vertices, points))
        faces = np.vstack((faces[keep], triangles))
        materials = np.concatenate((materials[keep], kinds))
        refs = np.concatenate((refs[keep], objects))
        if normals is not None:
            normals = np.concatenate((normals[keep], directions))
    return vertices, faces, materials, normals


def normalize(vectors):
    lengths = np.linalg.norm(vectors, axis=1)
    directions = vectors / np.maximum(lengths[:, None], 1e-18)
    directions[lengths < 1e-18] = [0, 1, 0]
    return directions


def join(rows):
    key = np.ascontiguousarray(rows).view(np.dtype((np.void, rows.dtype.itemsize * rows.shape[1]))).reshape(-1)
    return np.unique(key, return_index=True, return_inverse=True)[1:]


def smooth_regions(points, faces):
    triangles = points[faces]
    normals = normalize(np.cross(triangles[:, 1] - triangles[:, 0], triangles[:, 2] - triangles[:, 0]))
    start = faces.reshape(-1).astype(np.int64)
    end = faces[:, [1, 2, 0]].reshape(-1).astype(np.int64)
    key = np.minimum(start, end) * len(points) + np.maximum(start, end)
    order = np.argsort(key, kind="stable")
    pairs = np.flatnonzero(np.diff(key[order]) == 0)
    left, right = order[pairs], order[pairs + 1]
    cosine = np.einsum("ij,ij->i", normals[left // 3], normals[right // 3])
    keep = (cosine > np.cos(np.deg2rad(36))) & (start[left] == end[right])
    left, right = left[keep], right[keep]
    edges, other = np.r_[left, right], np.r_[right, left]
    dest = other - other % 3 + (other + 1) % 3
    graph = coo_matrix((np.ones(len(edges), dtype="uint8"), (edges, dest)), shape=(len(start), len(start)))
    count, indices = connected_components(graph, directed=False)
    positions = np.zeros((count, 3))
    positions[indices] = points[start]
    sums = np.zeros_like(positions)
    mapping = indices.reshape(-1, 3)
    for j in range(3):
        u = normalize(triangles[:, (j + 1) % 3] - triangles[:, j])
        v = normalize(triangles[:, (j + 2) % 3] - triangles[:, j])
        angle = np.arccos(np.clip(np.einsum("ij,ij->i", u, v), -1, 1))
        np.add.at(sums, mapping[:, j], normals * angle[:, None])
    return positions, mapping, normalize(sums)


def surface_mesh(vertices, triangles, normals):
    used, ids = np.unique(triangles, return_inverse=True)
    positions = vertices[used]
    first, mapping = join(np.rint(positions * 1e6).astype(np.int32))
    points = positions[first]
    faces = mapping[ids.reshape(-1, 3)]
    valid = (faces[:, 0] != faces[:, 1]) & (faces[:, 1] != faces[:, 2]) & (faces[:, 0] != faces[:, 2])
    faces = faces[valid]
    if normals is None:
        return smooth_regions(points, faces)
    directions = normals[valid].reshape(-1, 3)
    pairs = np.column_stack((faces.reshape(-1), np.rint(directions * 1e5))).astype(np.int32)
    corners, remap = join(pairs)
    return points[faces.reshape(-1)[corners]], remap.reshape(-1, 3), normalize(directions[corners])


def reduce_faces(ident, part, level, target, points, faces, normals):
    data = (struct.pack("<II", len(points), target) + points.astype("<f4").tobytes()
            + normals.astype("<f4").tobytes() + faces.astype("<u4").tobytes())
    tool = Path(__file__).with_name("compact-mesh.mjs")
    result = subprocess.run(["node", str(tool), ident, part, level], check=True, input=data, stdout=subprocess.PIPE)
    return np.frombuffer(result.stdout, dtype="<u4").reshape(-1, 3)


def remap_vertices(points, faces, normals):
    used, first, ids = np.unique(faces, return_index=True, return_inverse=True)
    order = np.argsort(first)
    selected = used[order]
    return points[selected], np.argsort(order)[ids.reshape(-1, 3)], normals[selected]


def compact(ident, part, target, vertices, triangles, normals=None):
    points, faces, directions = surface_mesh(vertices, triangles, normals)
    reduced = reduce_faces(ident, part, "near", target, points, faces, directions)
    return remap_vertices(points, reduced, directions)


def batches(points, faces, normals):
    if len(points) < 65536:
        yield points, faces, normals
        return
    start = 0
    while start < len(faces):
        end = min(start + 76000, len(faces))
        while True:
            section = remap_vertices(points, faces[start:end], normals)
            if len(section[0]) < 65536:
                break
            end = start + max(16000, (end - start) * 63000 // len(section[0]))
        yield section
        start = end
