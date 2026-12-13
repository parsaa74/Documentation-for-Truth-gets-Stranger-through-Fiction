#!/usr/bin/env python3
"""Fetch protected Bremen historical imagery for local research only.

The source metadata states that historical aerials and orthophotos are
fee-based and legally protected. Running this script does not grant publication
or redistribution rights. Obtain permission from GeoInformation Bremen before
using the downloaded files outside a local concept study.
"""

from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen

BASE_URL = "https://geodienste.bremen.de/wms_dop_lb"
BBOX = "8.881,53.0655,8.908,53.0815"
WIDTH, HEIGHT = 1600, 949
LAYERS = {
    1951: "luftbild_1951_HB",
    1962: "luftbild_1962_HB",
    1974: "luftbild_1974_HB",
    1987: "luftbild_1987_HB",
    2002: "DOP10_2002_HB",
    2017: "DOP10_2017_HB",
    2019: "DOP10_2019_HB",
}
OUTPUT = Path(__file__).parent / "assets"


def main() -> None:
    OUTPUT.mkdir(parents=True, exist_ok=True)
    print("LOCAL RESEARCH ONLY — publication/redistribution rights are not included.")
    for year, layer in LAYERS.items():
        query = urlencode({
            "SERVICE": "WMS",
            "REQUEST": "GetMap",
            "VERSION": "1.3.0",
            "LAYERS": layer,
            "STYLES": "",
            "CRS": "CRS:84",
            "BBOX": BBOX,
            "WIDTH": WIDTH,
            "HEIGHT": HEIGHT,
            "FORMAT": "image/jpeg",
            "TRANSPARENT": "FALSE",
        })
        request = Request(f"{BASE_URL}?{query}", headers={"User-Agent": "Galopprennbahn-local-research/1.0"})
        with urlopen(request, timeout=180) as response:
            content_type = response.headers.get_content_type()
            payload = response.read()
        if content_type != "image/jpeg":
            raise RuntimeError(f"{year}: WMS returned {content_type}, not image/jpeg")
        destination = OUTPUT / f"{year}.jpg"
        destination.write_bytes(payload)
        print(f"{year}: {destination} ({len(payload):,} bytes)")


if __name__ == "__main__":
    main()
