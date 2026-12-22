"""Build the SkinFair online model store (9.10): catalog.json + model files to upload as one GitHub release.

    python ml/tools/build_store.py --out store/ --base https://github.com/NEXxUS-07/SkinFair/releases/download/model-store \
        models/catalog/catalog.json [more catalogue json files...]

Each entry of the input catalogues (with "file" next to its catalog.json) is copied to --out with its checksum, and
gets a "url" under --base. Upload every file in --out to the release tagged "model-store"; the servers read
<base>/catalog.json (settings.MODEL_STORE_URL) once a day and tell the super admins about newer versions.
"""
import argparse
import hashlib
import json
import shutil
from pathlib import Path


def sha(p: Path) -> str:
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("catalogs", nargs="+", type=Path)
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--base", required=True)
    a = ap.parse_args()
    a.out.mkdir(parents=True, exist_ok=True)
    entries = []
    for c in a.catalogs:
        for e in json.loads(c.read_text())["entries"]:
            src = c.parent / e.pop("file")
            name = src.name
            shutil.copy(src, a.out / name)
            e.update(url=f"{a.base.rstrip('/')}/{name}", sha256=sha(src), size_mb=round(src.stat().st_size / 1048576, 1))
            entries.append(e)
    (a.out / "catalog.json").write_text(json.dumps({"name": "SkinFair online model store", "entries": entries}, indent=1))
    print(f"{len(entries)} models -> {a.out}")


if __name__ == "__main__":
    main()
