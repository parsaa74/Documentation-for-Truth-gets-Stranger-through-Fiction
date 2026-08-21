"""Fetch the ECMWF EC46 control-member outlook used by the exhibition scene.

EC46 is a sub-seasonal area outlook, not a deterministic local forecast. Run
this again closer to opening, then replace it with an operational forecast once
18–24 September enters that forecast's supported date range.
"""
from datetime import datetime
from pathlib import Path
import json
from urllib.request import urlopen

URL = (
    "https://seasonal-api.open-meteo.com/v1/seasonal"
    "?latitude=53.07258&longitude=8.89055"
    "&hourly=temperature_2m,relative_humidity_2m,precipitation,cloud_cover,"
    "wind_speed_10m,wind_direction_10m,weather_code"
    "&timezone=Europe%2FBerlin&start_date=2026-09-18&end_date=2026-09-24"
)
VARIABLES = [
    "temperature_2m", "relative_humidity_2m", "precipitation", "cloud_cover",
    "wind_speed_10m", "wind_direction_10m", "weather_code",
]
OUTPUT = Path(__file__).resolve().parents[1] / "assets/weather/bremen-ec46-2026-09-18-24.json"


def main():
    with urlopen(URL, timeout=60) as response:
        source = json.load(response)
    hourly = source["hourly"]
    data = [
        {"time": timestamp, **{variable: hourly[variable][index] for variable in VARIABLES}}
        for index, timestamp in enumerate(hourly["time"])
    ]
    output = {
        "source": "Open-Meteo Seasonal Forecast API / ECMWF EC46",
        "source_url": URL,
        "retrieved_at": datetime.now().astimezone().isoformat(timespec="seconds"),
        "forecast_type": "ECMWF EC46 control-member sub-seasonal scenario",
        "grid": {
            "latitude": source["latitude"], "longitude": source["longitude"],
            "elevation_m": source["elevation"], "resolution_km": 36,
        },
        "timezone": source["timezone"],
        "interval_hours": 6,
        "units": {variable: source["hourly_units"][variable] for variable in VARIABLES},
        "limitations": (
            "Not an operational deterministic forecast. ECMWF EC46 has 51 ensemble members; "
            "the 36 km data are not bias-corrected and should be read as an area outlook. "
            "Refresh closer to the exhibition."
        ),
        "data": data,
    }
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(json.dumps(output, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote {len(data)} six-hour intervals to {OUTPUT}")


if __name__ == "__main__":
    main()
