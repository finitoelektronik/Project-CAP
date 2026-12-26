"""Build a data-free package for one module in modules/<id>/ (format cap-module/v1).

Pemakaian: python scripts/cap_build_module_package.py <id> [--extra scripts/berkas.py] [--note "keterangan"]
Versi dan judul dibaca dari modules/<id>/module.json. Folder migrations/ (perbaikan data manual) tidak pernah ikut.
"""
import argparse
import hashlib
import json
import re
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SKIP_DIRS = {"migrations", "node_modules", "__pycache__"}
SKIP_SUFFIXES = {".db", ".sqlite", ".zip", ".bak", ".log", ".env"}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("module")
    parser.add_argument("--extra", action="append", default=[], help="berkas tambahan milik modul, misalnya di scripts/ atau public/")
    parser.add_argument("--note", default="")
    options = parser.parse_args()
    if not re.fullmatch(r"[a-z][a-z0-9_]{1,80}", options.module):
        raise SystemExit("ID modul tidak valid.")
    base = ROOT / "modules" / options.module
    info = json.loads((base / "module.json").read_text(encoding="utf-8"))
    if info["id"] != options.module:
        raise SystemExit("id pada module.json tidak sama dengan nama folder.")
    sources = [path for path in sorted(base.rglob("*")) if path.is_file()
               and not SKIP_DIRS.intersection(path.relative_to(base).parts) and path.suffix.lower() not in SKIP_SUFFIXES]
    for name in options.extra:
        path = (ROOT / name).resolve()
        if path.parent not in (ROOT / "scripts", ROOT / "public") or not path.is_file():
            raise SystemExit(f"Berkas tambahan harus berada di scripts/ atau public/: {name}")
        sources.append(path)
    contents = {path.relative_to(ROOT).as_posix(): path.read_bytes() for path in sources}
    manifest = {
        "format": "cap-module/v1",
        "id": options.module,
        "title": info.get("title", options.module),
        "version": info["version"],
        "description": options.note,
        "permissions": [info.get("permission", options.module)],
        "files": [{"source": f"payload/{name}", "target": name, "sha256": hashlib.sha256(data).hexdigest()} for name, data in contents.items()],
        "migrations": [],
    }
    slug = "-".join(part.capitalize() for part in options.module.split("_"))
    output = ROOT / "release" / f"CAP-Modul-{slug}-{info['version']}.zip"
    with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("cap-module.json", json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")
        for name, data in contents.items():
            archive.writestr(f"payload/{name}", data)
    print(output)
    for name in contents:
        print("  ", name)


if __name__ == "__main__":
    main()