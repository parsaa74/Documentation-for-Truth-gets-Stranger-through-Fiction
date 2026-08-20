"""Convert one extracted CityGML Building element to a centered GLB.

Run with Blender:
  blender --background --python scripts/citygml_to_glb.py -- source.gml output.glb
"""
from pathlib import Path
import json
import sys
import xml.etree.ElementTree as ET

import bpy
from mathutils import Vector
from mathutils.geometry import tessellate_polygon

GML = "{http://www.opengis.net/gml}"
BLDG = "{http://www.opengis.net/citygml/building/1.0}"


def arguments():
    args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    if len(args) != 2:
        raise SystemExit("Expected: source.gml output.glb")
    return Path(args[0]).resolve(), Path(args[1]).resolve()


def surface_type(polygon, parents):
    node = polygon
    while node in parents:
        node = parents[node]
        name = node.tag.rsplit("}", 1)[-1]
        if name in {"WallSurface", "RoofSurface", "GroundSurface", "ClosureSurface"}:
            return name
    return "Surface"


def parse(source):
    root = ET.parse(source).getroot()
    parents = {child: parent for parent in root.iter() for child in parent}
    building_id = root.attrib.get(GML + "id", source.stem)
    measured_height = root.findtext(BLDG + "measuredHeight")
    polygons = []
    all_points = []

    for polygon in root.iter(GML + "Polygon"):
        exterior = polygon.find(".//" + GML + "exterior")
        if exterior is None:
            continue
        pos_list = exterior.find(".//" + GML + "posList")
        if pos_list is None or not pos_list.text:
            continue
        dimension = int(pos_list.attrib.get("srsDimension", "3"))
        values = [float(value) for value in pos_list.text.split()]
        points = [values[i:i + dimension] for i in range(0, len(values), dimension)]
        if len(points) > 1 and points[0][:3] == points[-1][:3]:
            points.pop()
        points = [point[:3] for point in points if len(point) >= 3]
        if len(points) < 3:
            continue
        category = surface_type(polygon, parents)
        polygons.append((category, points))
        all_points.extend(points)

    if not all_points:
        raise RuntimeError("No polygon coordinates found")
    minimum = [min(point[axis] for point in all_points) for axis in range(3)]
    maximum = [max(point[axis] for point in all_points) for axis in range(3)]
    center = [(minimum[0] + maximum[0]) / 2, (minimum[1] + maximum[1]) / 2, minimum[2]]
    return root, building_id, measured_height, polygons, minimum, maximum, center


def material(name, color, roughness):
    value = bpy.data.materials.new(name)
    value.diffuse_color = (*color, 1.0)
    value.use_nodes = True
    bsdf = value.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*color, 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    return value


def build_mesh(category, polygons, center, material_value):
    vertices = []
    triangles = []
    for points in polygons:
        ring = [Vector((point[0] - center[0], point[1] - center[1], point[2] - center[2])) for point in points]
        for triangle in tessellate_polygon([ring]):
            start = len(vertices)
            # Blender 5.2 returns ring indices; earlier versions return Vectors.
            vertices.extend(tuple(ring[vertex] if isinstance(vertex, int) else vertex) for vertex in triangle)
            triangles.append((start, start + 1, start + 2))
    if not triangles:
        return None
    mesh = bpy.data.meshes.new(category)
    mesh.from_pydata(vertices, [], triangles)
    mesh.update(calc_edges=True)
    obj = bpy.data.objects.new(category, mesh)
    obj.data.materials.append(material_value)
    bpy.context.collection.objects.link(obj)
    return obj


def main():
    source, output = arguments()
    output.parent.mkdir(parents=True, exist_ok=True)
    root, building_id, measured_height, polygons, minimum, maximum, center = parse(source)

    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    materials = {
        "WallSurface": material("White concrete walls", (0.72, 0.73, 0.70), 0.84),
        "RoofSurface": material("Roof", (0.31, 0.34, 0.32), 0.92),
        "GroundSurface": material("Base", (0.24, 0.27, 0.25), 1.0),
        "ClosureSurface": material("Closure", (0.48, 0.50, 0.47), 0.9),
        "Surface": material("Surface", (0.62, 0.64, 0.61), 0.9),
    }
    grouped = {}
    for category, points in polygons:
        grouped.setdefault(category, []).append(points)
    objects = [build_mesh(category, values, center, materials.get(category, materials["Surface"])) for category, values in grouped.items()]
    objects = [obj for obj in objects if obj]

    for obj in objects:
        obj["source_building_id"] = building_id
        obj["source_crs"] = "ETRS89 / UTM zone 32N + DHHN2016"
        obj["source_file"] = source.name
        if measured_height:
            obj["measured_height_m"] = float(measured_height)

    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects:
        obj.select_set(True)
    if objects:
        bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.export_scene.gltf(
        filepath=str(output),
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_yup=True,
        export_materials="EXPORT",
        export_cameras=False,
        export_lights=False,
        export_extras=True,
    )

    metadata = {
        "building_id": building_id,
        "source": str(source),
        "source_crs": "urn:adv:crs:ETRS89_UTM32*DE_DHHN2016_NH",
        "utm_bbox": {"minimum": minimum, "maximum": maximum},
        "local_origin_utm": center,
        "dimensions_m": [maximum[i] - minimum[i] for i in range(3)],
        "measured_height_m": float(measured_height) if measured_height else None,
        "surfaces": {key: len(value) for key, value in grouped.items()},
        "output": str(output),
    }
    output.with_suffix(".json").write_text(json.dumps(metadata, indent=2), encoding="utf-8")
    print("CITYGML_EXPORT", json.dumps(metadata))


if __name__ == "__main__":
    main()
