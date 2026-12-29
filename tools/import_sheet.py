"""Efectos que ofrece la ficha de Google Sheets y ningun compendio trae: guarda su costo y su texto en scripts/sheet-texts.js.

  python -I -X utf8 tools/import_sheet.py loc.csv [loc2.csv ...]

Los CSV son la hoja oculta de efectos de la ficha: .../export?format=csv&gid=1194672514
"""
import csv
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
COLUMNS = {"weapon": 4, "outfit": 7, "augment": 13, "skill": 16, "tool": 10}  # E, H, N, Q y K; al lado, el detalle.
SKIP = {"---", "Example Uno", "Functional part"}


def norm(name):
    """Igual que norm() de scripts/importer.js."""
    return re.sub(r"[^\w+]|_", "", name.lower().replace("↑", "up").replace("↓", "down"))


def main(files):
    have = {}
    for effect in json.loads((ROOT / "src/srd-index.json").read_text("utf-8"))["effects"]:
        have.setdefault(effect["appliesTo"], set()).add(norm(effect["name"]))
    for homebrew in ("overclaw", "boi", "maxo"):
        for effect in json.loads((ROOT / f"src/{homebrew}/effects.json").read_text("utf-8")):
            have.setdefault(effect["appliesTo"], set()).add(norm(effect["name"]))
    have["tool"] = set(have["skill"])  # las tools usan los efectos de skill
    found = {}
    for file in files:
        with open(file, encoding="utf-8", newline="") as handle:
            rows = list(csv.reader(handle))
        for host, column in COLUMNS.items():
            for row in rows:
                name, detail = (" ".join(row[column].split()), row[column + 1]) if len(row) > column + 1 else ("", "")
                if name in SKIP or not detail.startswith("/Cost/") or norm(name) in have[host]:
                    continue
                data = dict(re.findall(r"/(\w+)/(.*?)/?🝳", detail, re.S))
                if host == "tool" and f"skill/{norm(name)}" in found:
                    continue
                if not data.get("Cost", "").lstrip("-").isdigit():
                    continue
                text = "\n".join(filter(None, (data.get(k, "").strip() for k in ("DescriptionPlus", "DescriptionProc"))))
                found[f"{host}/{norm(name)}"] = {
                    "cost": int(data["Cost"]), "max": int(data.get("Max") or 1), "positive": text,
                    "negative": data.get("DescriptionMinus", "").strip()}
    body = "".join(f"  {json.dumps(k, ensure_ascii=False)}: {json.dumps(v, ensure_ascii=False)},\n" for k, v in sorted(found.items()))
    header = ("// Generado por tools/import_sheet.py: efectos que ofrece la ficha de Google Sheets y ningun compendio trae.\n"
              "// La clave es tipo/nombre normalizado. Se importan con su texto, para resolver a mano.\n")
    (ROOT / "scripts/sheet-texts.js").write_text(f"{header}export const SHEET_TEXTS = {{\n{body}}};\n", "utf-8", newline="\n")
    print(len(found), "efectos")


main(sys.argv[1:])
