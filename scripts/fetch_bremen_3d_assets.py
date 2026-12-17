"""
Fetch & inspect free CC0 / Royalty-Free 3D models from BlenderKit's public API
into a local staging directory for normalization and optimization in Blender.
Saves full attribution metadata (`manifest.json`) for THIRD_PARTY_NOTICES.md.
"""

import json
import os
import urllib.parse
import urllib.request

STAGE_DIR = "/tmp/bremen_bk_raw"
os.makedirs(STAGE_DIR, exist_ok=True)

ASSETS = [
    # (local_key, assetBaseId, target_length_m, category[, preferred_fileType])
    ("car_mercedes_eqs", "a908edf8-1e65-4a46-aef1-bacfab5686fc", 4.95, "vehicle"),
    ("car_audi_etron_gt", "c3c28d91-3547-4b7b-9cc3-68d00d7a6993", 4.92, "vehicle"),
    ("car_audi_q3", "0452bb5a-57b3-4eb2-bcf3-ecec4720565c", 4.50, "vehicle"),
    ("car_bmw_m4", "ade0d0cf-a3ec-4c9c-b242-a7b6abb27a9d", 4.78, "vehicle"),
    ("car_tesla_x", "983e8f94-5a56-44a4-94d9-eed5e4cdcd6c", 5.02, "vehicle"),
    ("ev_charger", "da8bc49c-81de-413b-9bcb-34fba3ff9056", 2.15, "prop"),
    ("bike_city", "ef778d6c-78cc-49fd-9f34-2347c23fd915", 1.78, "bike"),
    ("bike_ebike", "8eb2f794-dcb4-4b53-86ee-ec48b3341168", 1.82, "bike"),
    ("bike_cargo", "98fc8a6b-5c18-4b3d-8135-41697f3df2d1", 2.45, "bike"),
    ("escooter", "79f39744-16e0-4957-9f7f-247f15089c67", 1.15, "prop"),
    ("dog_shepherd", "d45d4039-660e-460d-b6e6-b3c2a4742a6c", 1.05, "animal"),
    # Use resolution_1K .blend for park_bench so original wood/cast-iron PBR textures are preserved
    ("park_bench", "5b75d159-90ae-4588-a085-1ecb35c3056a", 1.85, "prop", "resolution_1K"),
    ("trash_bin", "72ffdfe0-8ea8-4c22-b6e2-bace8221ad0f", 0.95, "prop"),
]

HEADERS = {"User-Agent": "Mozilla/5.0"}
SCENE_UUID = "68aa891f-618c-48fe-9e3e-08a6d43021f6"

manifest = []

for spec in ASSETS:
    key, aid, target_len, cat = spec[:4]
    pref_ft = spec[4] if len(spec) > 4 else "gltf"
    print(f"\n--- {key} ({aid}) ---")
    q_url = f"https://www.blenderkit.com/api/v1/search/?query={urllib.parse.quote('asset_base_id:' + aid)}"
    try:
        with urllib.request.urlopen(urllib.request.Request(q_url, headers=HEADERS), timeout=15) as r:
            res = json.loads(r.read()).get("results", [])
        if not res:
            print("  NOT FOUND")
            continue
        item = res[0]
        name = item.get("name", key)
        lic = item.get("license", "unknown")
        author = (item.get("author") or {}).get("fullName", "Unknown")
        # Prefer requested fileType (default gltf), fall back to gltf / blend
        files = item.get("files", [])
        chosen = (
            next((f for f in files if f.get("fileType") == pref_ft), None)
            or next((f for f in files if f.get("fileType") == "gltf"), None)
            or next((f for f in files if f.get("fileType") == "blend"), None)
        )
        if not chosen or not chosen.get("downloadUrl"):
            print("  No downloadable gltf/blend found")
            continue

        dl_api = chosen["downloadUrl"] + f"?scene_uuid={SCENE_UUID}"
        with urllib.request.urlopen(urllib.request.Request(dl_api, headers=HEADERS), timeout=20) as dr:
            dl_info = json.loads(dr.read())
        file_url = dl_info.get("filePath")
        if not file_url:
            print("  No filePath returned:", dl_info)
            continue

        ext = ".glb" if ".glb" in file_url.lower() else (".zip" if ".zip" in file_url.lower() else ".blend")
        out_path = os.path.join(STAGE_DIR, f"{key}{ext}")
        if not os.path.exists(out_path) or os.path.getsize(out_path) < 1000:
            req = urllib.request.Request(file_url, headers=HEADERS)
            with urllib.request.urlopen(req, timeout=60) as fr, open(out_path, "wb") as fout:
                while True:
                    chunk = fr.read(1024 * 256)
                    if not chunk:
                        break
                    fout.write(chunk)

        size_mb = os.path.getsize(out_path) / (1024 * 1024)
        print(f"  OK: {name} | by {author} | {lic} | {ext} ({size_mb:.2f} MB)")
        manifest.append(
            {
                "key": key,
                "assetBaseId": aid,
                "name": name,
                "author": author,
                "license": lic,
                "category": cat,
                "targetLengthM": target_len,
                "fileType": chosen["fileType"],
                "rawPath": out_path,
                "sizeMB": round(size_mb, 2),
                "sourceUrl": f"https://www.blenderkit.com/asset-gallery-detail/{aid}/",
            }
        )
    except Exception as e:
        print(f"  ERR: {e}")

with open(os.path.join(STAGE_DIR, "manifest.json"), "w") as f:
    json.dump(manifest, f, indent=2)
print(f"\nDownloaded {len(manifest)}/{len(ASSETS)} assets to {STAGE_DIR}")
