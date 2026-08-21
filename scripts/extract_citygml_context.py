"""Extract nearby buildings from a Bremen CityGML tile.

The output remains CityGML and can be converted with citygml_to_glb.py:

  python scripts/extract_citygml_context.py TILE.gml context.gml
  blender --background --python scripts/citygml_to_glb.py -- context.gml context.glb
"""
from copy import deepcopy
from pathlib import Path
import argparse
import json
import math
import xml.etree.ElementTree as ET

GML = "{http://www.opengis.net/gml}"
CORE = "{http://www.opengis.net/citygml/1.0}"
BLDG = "{http://www.opengis.net/citygml/building/1.0}"
TOWER_ID = "DEHB01ALp0000SXw"
TOWER_UTM = (492676.423, 5880339.965)


def coordinates(building):
    points = []
    for pos_list in building.iter(GML + "posList"):
        if not pos_list.text:
            continue
        dimension = int(pos_list.attrib.get("srsDimension", "3"))
        values = [float(value) for value in pos_list.text.split()]
        points.extend((values[index], values[index + 1]) for index in range(0, len(values), dimension))
    for pos in building.iter(GML + "pos"):
        if pos.text:
            values = [float(value) for value in pos.text.split()]
            if len(values) >= 2:
                points.append((values[0], values[1]))
    return points


def extract(source, output, radius):
    city = ET.Element(CORE + "CityModel", {GML + "id": "commentator-tower-context"})
    selected = []
    for _, building in ET.iterparse(source, events=("end",)):
        if building.tag != BLDG + "Building":
            continue
        points = coordinates(building)
        building_id = building.attrib.get(GML + "id", "")
        if points:
            xs, ys = zip(*points)
            center = ((min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2)
            distance = math.dist(center, TOWER_UTM)
            if distance <= radius and building_id != TOWER_ID:
                member = ET.SubElement(city, CORE + "cityObjectMember")
                member.append(deepcopy(building))
                selected.append({"id": building_id, "distance_m": round(distance, 3)})
        building.clear()

    ET.register_namespace("core", CORE[1:-1])
    ET.register_namespace("gml", GML[1:-1])
    ET.register_namespace("bldg", BLDG[1:-1])
    output.parent.mkdir(parents=True, exist_ok=True)
    ET.ElementTree(city).write(output, encoding="utf-8", xml_declaration=True)
    metadata = {
        "source": source.name,
        "official_dataset": "3D-Gebaeudemodell LoD2 Land Bremen",
        "dataset_url": "https://www.metaver.de/trefferanzeige?docuuid=226971C2-6677-4B79-95F3-C5311F1275C8",
        "tile": source.name,
        "center_utm": TOWER_UTM,
        "radius_m": radius,
        "excluded_building": TOWER_ID,
        "building_count": len(selected),
        "buildings": selected,
    }
    output.with_suffix(".selection.json").write_text(json.dumps(metadata, indent=2), encoding="utf-8")
    print(json.dumps(metadata, indent=2))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--radius", type=float, default=250)
    args = parser.parse_args()
    extract(args.source.resolve(), args.output.resolve(), args.radius)


if __name__ == "__main__":
    main()
