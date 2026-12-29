"""Convierte "Maxo's Abnormal Mystery Research" en los JSON de src/maxo/.

Uso:  python tools/import_maxo.py

Lee tres archivos escritos a partir del PDF:
  source.md    reglas y tablas de efectos
  enemies.md   comportamiento y eventos de los enemigos de ejemplo
  sheets.json  fichas de esos enemigos (atributos, equipo y efectos)
"""
import json
import re

from import_overclaw import ROOT, Linker, key, to_html, write_json

OUT = ROOT / "src" / "maxo"
SOURCE = "Maxo's Abnormal Mystery Research"
FOLDERS = {
    "Mystery Effects": ["Mystery", "Mystery Effects"],
    "Activation Requirements": ["Mystery", "Activation Requirements"],
    "Fathom Extra Effects": ["Fathom", "Fathom Extra Effects"],
    "Fathom Building Blocks": ["Fathom", "Fathom Building Blocks"],
}
# Estados con version propia: el sistema no deja elegir el estado dentro de un efecto.
CHOSEN = {
    "Potency+": ["Bleed", "Burn", "Frostbite", "Rupture", "Tremor", "Sinking", "Ruin"],
    "Intensity+": ["Charge", "Smoke", "Combo", "Poise", "Style"],
}


# Estados que el documento describe como una lista de efectos: titulo -> icono del sistema.
STATUSES = {"Partial Manifestation": "Remembrance Strength", "Partial Distortion": "Panic"}


def cells(line):
    return [c.strip().replace("<br>", "\n") for c in line.strip().strip("|").split("|")]


def parse_effect_cost(raw):
    """(costo por punto, escala con N, es negativo); None si el documento no pone precio."""
    m = re.fullmatch(r"(-?)(?:(\d+)\*N|(\d+)|N)", raw)
    if not m:
        return None
    return int(m[2] or m[3] or 1), not m[3], bool(m[1])


def make_effect(name, raw, text, heading, link, report):
    cost = parse_effect_cost(raw)
    if cost is None:
        report.append(f"{name}: el documento no le pone costo ({raw}); quedó en 0")
        cost = (0, False, False)
    amount, scales, negative = cost
    cap = re.search(r"\(Max (\d)\)", text)
    stack_max = int(cap[1]) if cap else 20 if "NO MAX" in text else 5 if scales else 1
    chosen = re.search(r"\[(.+)\]$", name)
    if chosen:
        text = re.sub(r"ONE CHOSEN \w+ status", chosen[1], text.split("\n")[0])
    body = to_html(text, link, scales)
    return {
        "uid": f"{FOLDERS[heading][0]}/{key(name)}",
        "name": name,
        "folder": FOLDERS[heading],
        "source": SOURCE,
        "appliesTo": "augment",
        "subtypeWhitelist": ["regular"],
        "cost": amount,
        "stackMax": stack_max,
        "canPositive": not negative,
        "canNegative": negative,
        "positive": "" if negative else body,
        "negative": body if negative else "",
        "tags": [FOLDERS[heading][0]],
        "customNotes": f"Tabla: {heading}. Costo original: {raw}. Va en un augment aparte para el Mystery.",
        "procOn": "alwaysActive", "procResult": "none", "procChoice": "none", "procAction": "any",
    }


def import_effects(lines, link, report):
    effects, heading = [], ""
    for line in lines:
        if line.startswith("#"):
            heading = line.strip("# ")
        elif line.startswith("|") and heading in FOLDERS:
            name, raw, text = cells(line)
            if name in ("Effect Name", "---"):
                continue
            for full in [name] + [f"{name} [{status}]" for status in CHOSEN.get(name, [])]:
                effects.append(make_effect(full, raw, text, heading, link, report))
    return effects


def inner(html):
    """Contenido sin el parrafo que lo envuelve."""
    return re.sub(r"^<p>|</p>$", "", html)


def import_rules(lines, link):
    """Una pagina de diario por cada titulo de primer nivel."""
    pages, table = [], []

    def flush():
        if table:
            rows = ""
            for i, row in enumerate(table):
                if i != 1:
                    tag = "td" if i else "th"
                    rows += "<tr>" + "".join(f"<{tag}>{inner(to_html(c, link))}</{tag}>" for c in cells(row)) + "</tr>"
            pages[-1]["content"] += f"<table><tbody>{rows}</tbody></table>"
            table.clear()

    for line in lines:
        if line.startswith("|"):
            table.append(line)
            continue
        flush()
        if line.startswith("# "):
            pages.append({"name": line[2:], "content": ""})
        elif line.startswith("#"):
            marks, title = line.split(" ", 1)
            pages[-1]["content"] += f"<h{len(marks)}>{title}</h{len(marks)}>"
        elif line.strip().startswith("• "):
            depth = (len(line) - len(line.lstrip())) // 2
            pages[-1]["content"] += f'<p style="margin-left:{1 + 2 * depth}em">• {inner(to_html(line.strip()[2:], link))}</p>'
        elif line.strip():
            pages[-1]["content"] += to_html(line, link)
    flush()
    return pages


def import_statuses(lines, link):
    """Partial Manifestation y Partial Distortion: la lista que sigue a cada titulo."""
    found, heading = {name: [] for name in STATUSES}, ""
    for line in lines:
        if line.startswith("#"):
            heading = line.strip("# ")
        elif heading in found and line.strip().startswith("• "):
            depth = (len(line) - len(line.lstrip())) // 2
            found[heading].append(f'<p style="margin-left:{2 * depth}em">{inner(to_html(line.strip()[2:], link))}</p>')
    missing = [name for name, body in found.items() if not body]
    if missing:
        raise SystemExit(f"source.md no describe: {', '.join(missing)}")
    return [{"uid": key(name), "name": name, "icon": STATUSES[name], "description": "".join(body), "stackMax": 1} for name, body in found.items()]


def import_enemies(text):
    """{enemigo: {seccion: texto}}"""
    enemies = {}
    for block in re.split(r"^# ", text, flags=re.M)[1:]:
        name, rest = block.split("\n", 1)
        parts = re.split(r"^## (.+)$", rest, flags=re.M)[1:]
        enemies[name.strip()] = {title.rstrip("?"): body.strip() for title, body in zip(parts[::2], parts[1::2])}
    return enemies


def main():
    lines = (OUT / "source.md").read_text(encoding="utf-8").splitlines()
    srd = json.loads((ROOT / "src" / "srd-index.json").read_text(encoding="utf-8"))
    claw = json.loads((ROOT / "src" / "overclaw" / "statuses.json").read_text(encoding="utf-8"))
    link = Linker(sorted(set(srd["statuses"]) | {s["name"] for s in claw}))
    report = []
    effects = import_effects(lines, link, report)
    pages = import_rules([line for line in lines if not line.startswith("<!--")], link)

    story = import_enemies((OUT / "enemies.md").read_text(encoding="utf-8"))
    sheets = json.loads((OUT / "sheets.json").read_text(encoding="utf-8"))
    if [s["name"] for s in sheets] != list(story):
        raise SystemExit("enemies.md y sheets.json no tienen los mismos enemigos")

    statuses = import_statuses(lines, link)
    write_json("statuses.json", statuses, OUT)
    write_json("effects.json", effects, OUT)
    write_json("journal.json", pages, OUT)
    write_json("actors.json", [{**sheet, "story": story[sheet["name"]]} for sheet in sheets], OUT)
    out = ["# Informe de importación de Maxo's Abnormal Mystery Research", "",
           "Lo genera `tools/import_maxo.py`. Las diferencias de las fichas con el PDF las escribe el build en",
           "[maxo-enemies.md](maxo-enemies.md).", "",
           f"- Efectos importados: {len(effects)}, {sum(map(len, CHOSEN.values()))} de ellos versiones por estado de Potency+ e Intensity+",
           f"- Estados importados: {len(statuses)}", f"- Enemigos importados: {len(sheets)}", f"- Páginas de reglas: {len(pages)}", "", "## Para revisar a mano", ""]
    out += [f"- {x}" for x in report] or ["Ninguno."]
    (ROOT / "docs" / "maxo-import.md").write_text("\n".join(out) + "\n", encoding="utf-8", newline="\n")
    print("\n".join(out))


if __name__ == "__main__":
    main()
