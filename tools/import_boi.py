"""Convierte el texto de "Boi's Homebrew Effects List" en los JSON de src/boi/.

Uso:  python tools/import_boi.py [archivo.md]

Sin argumento lee src/boi/source.md: el texto del Google Doc tal como lo devuelve
la API de Google Drive (Markdown con tablas).
"""
import collections
import html
import json
import re
import sys

from import_overclaw import (ROOT, Linker, key, one_line, parse_cost, parse_proc, stack_max, to_html, weapon_types,
                             write_json)

OUT = ROOT / "src" / "boi"
SOURCE = "Boi's Homebrew"

# Titulo de la tabla en el documento -> (donde se aplica, carpeta).
TABLES = {
    "Weapon Effect Table": ("weapon", "Weapon"),
    "Outfit Effect Table": ("outfit", "Outfit"),
    "Skill Effect Table": ("skill", "Skill"),
    "Augmentation Effect Table": ("augment", "Augment"),
    # El sistema no tiene objetos Shin: van como efectos de un augment aparte.
    "Shin (心) Effect Table": ("augment", "Shin"),
}
# Filas de la tabla de estados que son reglas y no algo que se acumule en un personaje.
RULES_NOT_STATUSES = {"Random Effect", "Forced Movement"}
# Suponen las balas de las reglas base. Se usan las de Ammo ReLoaded, que trae overCLAW.
REPLACED_BY_AMMO_RELOADED = {"Ammo", "Ammo Supply", "Additional Supplies", "Belt Feeder", "Clean Kill", "Loaded Salvo"}
STATUS_MAX = {"Vengeance's Mark": 1, "Shin": 5, "Mang": 5, "Immobilized": 1, "Stunned": 1}
STATUS_ICON = {
    "Vengeance's Mark": "icons/svg/skull.svg", "Blade's Art": "icons/svg/sword.svg",
    "Shin": "icons/svg/angel.svg", "Mang": "icons/svg/fire.svg", "Tilted": "icons/svg/falling.svg",
    "Immobilized": "icons/svg/net.svg", "Stunned": "icons/svg/daze.svg",
}


def clean(cell):
    """Saca el formato Markdown y repone los saltos de linea que el documento pierde."""
    text = cell.replace("&#10;", "\n").replace("\\", "").replace("**", "").replace("’", "'")
    text = re.sub(r"\[([^\[\]]+)\]\(https?://[^)]*\)", r"\1", text)
    text = re.sub(r"(?<=[a-z\])][.:])(?=\(?[A-Z])", "\n", text)
    text = re.sub(r"(?<=['a-z]\])(?=[A-Z][a-z])", "\n", text)
    text = re.sub(r"[ \t\xa0]+", " ", text)
    text = re.sub(r" *\n *", "\n", text)
    return re.sub(r"(^|\n|: )- (?=[A-Z])", lambda m: m[1].replace(": ", ":\n") + "• ", text).strip()


def parse_document(source):
    """Lista de bloques ("text", texto) o ("table", filas) en orden."""
    blocks = []
    for line in source.splitlines():
        if line.startswith("|"):
            cells = [clean(c) for c in re.split(r"(?<!\\)\|", line)[1:-1]]
            if all(re.fullmatch(r":?-+:?", c) for c in cells):
                continue
            if not blocks or blocks[-1][0] != "table":
                blocks.append(("table", []))
            if any(cells):
                blocks[-1][1].append(cells)
        elif line.strip(" *#"):
            blocks.append(("text", line.strip()))
        elif blocks and blocks[-1][0] == "table":
            blocks.append(("text", ""))
    return [b for b in blocks if b[1]]


def cost_variants(raw):
    """Devuelve [(sufijo, costo, escala, solo negativo, nivel)]; "2/4/6" da tres variantes."""
    text = raw.replace("*", "").replace(" ", "")
    if re.fullmatch(r"\d+(/\d+)+", text):
        return [(f" {i + 1}", int(c), False, False, i) for i, c in enumerate(text.split("/"))]
    text = re.sub(r"\+X$", "", text)
    negative = text.startswith("-")
    cost = parse_cost(text.lstrip("+-"))
    return [("", *cost, negative, None)] if cost else None


def pick_level(text, level):
    if level is None:
        return text
    return re.sub(r"\d+(?:/\d+)+", lambda m: m.group().split("/")[level], text)


def import_effects(tables, link, others, report):
    effects, seen = [], collections.Counter()
    for title, rows in tables.items():
        applies, group = TABLES[title]
        section = "General"
        for cells in rows:
            name, raw_cost, positive, negative, proc_raw = (cells + [""] * 5)[:5]
            name = one_line(name)
            if name == "Effect Name" or not name:
                continue
            if name in REPLACED_BY_AMMO_RELOADED:
                report["skipped"].append(f"{name} [{applies}]")
                continue
            if not any((raw_cost, positive, negative, proc_raw)):
                if len(name) < 70 and "cannot be used" not in name:
                    section = name
                continue
            # Functional Parts y Shin traen el proc en la columna de efecto negativo.
            if not proc_raw and re.match(r"(on |always active)", negative, re.I):
                negative, proc_raw = "", negative
            if re.match(r"cannot be negative", negative, re.I):
                negative = ""
            only_negative = bool(re.match(r"cannot be positive", positive, re.I))
            if re.match(r"cannot be negative", positive, re.I) and negative:
                only_negative = True
                report["warnings"].append(f"{name}: el documento tiene las columnas cruzadas; quedó como solo negativo")
            if only_negative:
                positive = ""

            variants = cost_variants(raw_cost)
            if variants is None:
                report["warnings"].append(f"{name} [{group}]: sin costo en el documento; quedó en 0")
                variants = [("", 0, False, False, None)]
            for suffix, amount, scales, negative_cost, level in variants:
                pos, neg = pick_level(positive, level), pick_level(negative, level)
                if negative_cost:
                    pos, neg = "", pos
                pos = re.sub(r"\(Max (\d) N\)", r"(Max \1)", pos)
                full = f"{name}{suffix}"
                body = pos or neg
                cap = re.search(r"max of (\d) overall", body) if scales else None
                uid = f"{group}/{key(full)}"
                seen[uid] += 1
                if seen[uid] > 1:
                    report["warnings"].append(f"{full} [{group}]: nombre repetido")
                    uid += f"#{seen[uid]}"
                for other, names in others.items():
                    if (applies, key(full)) in names:
                        report["shared"].append(f"{full} [{applies}]: también está en {other}")
                notes = [f"Tabla: {title}."]
                if proc_raw:
                    notes.append(f"Proc original: {one_line(proc_raw)}.")
                if group == "Shin":
                    notes.append(f"Costo original: {raw_cost}. Usa los puntos de Shin, no los de augments.")
                if "Mang" in section:
                    notes.append("No se puede usar en Tools.")
                effects.append({
                    "uid": uid,
                    "name": full,
                    "folder": [group, section],
                    "source": SOURCE,
                    "appliesTo": applies,
                    "subtypeWhitelist": weapon_types(name, section) if applies == "weapon" else ["regular"],
                    "cost": amount,
                    "stackMax": int(cap[1]) if cap else stack_max(body, scales),
                    "canPositive": bool(pos),
                    "canNegative": bool(neg),
                    "positive": to_html(pos, link, scales),
                    "negative": to_html(neg, link, scales),
                    "tags": [section] + (["Shin"] if group == "Shin" else []),
                    "customNotes": " ".join(notes),
                    **parse_proc(proc_raw, applies),
                })
    return effects


def import_statuses(rows, link, report):
    statuses, rules = [], []
    for cells in rows:
        name, text = one_line(cells[1]), cells[2]
        if name == "Status Effects":
            continue
        name = re.sub(r" \(.\)$", "", name)
        if name in REPLACED_BY_AMMO_RELOADED:
            report["skipped"].append(f"{name} [estado]")
            continue
        description = to_html(text.replace(" (See)", "").replace("(See)", ""), link)
        if name in RULES_NOT_STATUSES:
            rules.append(f"<h2>{html.escape(name, quote=False)}</h2>{description}")
            continue
        statuses.append({
            "uid": key(name), "name": name, "img": STATUS_ICON[name], "description": description,
            "stackMax": STATUS_MAX.get(name, 0),
        })
    return statuses, rules


def shin_page(blocks, link):
    """Texto y tablas de reglas entre el titulo de Shin y su tabla de efectos."""
    out, inside = [], False
    for kind, value in blocks:
        if kind == "text" and "Shin (心) Effect Table" in value:
            inside = True
            continue
        if not inside:
            continue
        if kind == "table":
            if value[0][0] == "Effect Name":
                break
            rows = "".join("<tr>" + "".join(f"<td>{html.escape(c, quote=False)}</td>" for c in row) + "</tr>" for row in value)
            out.append(f"<table><tbody>{rows}</tbody></table>")
        elif value.startswith("- "):
            out.append(to_html("• " + clean(value[2:]), link))
        else:
            out.append(to_html(clean(value), link))
    return "".join(out)


def main():
    path = sys.argv[1] if len(sys.argv) > 1 else OUT / "source.md"
    with open(path, encoding="utf-8") as file:
        blocks = parse_document(file.read())

    tables, status_rows, title = {}, [], ""
    for kind, value in blocks:
        if kind == "text":
            found = next((t for t in TABLES if t in value), None)
            title = "status" if "CUSTOM STATUS" in value else found or title
        elif title == "status":
            status_rows += value
        elif title and value[0][0] == "Effect Name":
            tables[title] = value
    if set(tables) != set(TABLES) or not status_rows:
        sys.exit(f"El documento cambió de formato. Tablas encontradas: {sorted(tables)}")

    srd = json.loads((ROOT / "src" / "srd-index.json").read_text(encoding="utf-8"))
    claw = {n: json.loads((ROOT / "src" / "overclaw" / f"{n}.json").read_text(encoding="utf-8"))
            for n in ("effects", "statuses")}
    own = [re.sub(r" \(.\)$", "", one_line(r[1])) for r in status_rows]
    own = [n for n in own if n not in RULES_NOT_STATUSES and n != "Status Effects"]
    link = Linker(sorted(set(srd["statuses"]) | {s["name"] for s in claw["statuses"]} | set(own)))
    others = {"el sistema": {(e["appliesTo"], key(e["name"])) for e in srd["effects"]},
              "overCLAW": {(e["appliesTo"], key(e["name"])) for e in claw["effects"]}}
    report = {"warnings": [], "shared": [], "skipped": []}

    effects = import_effects(tables, link, others, report)
    statuses, rules = import_statuses(status_rows, link, report)
    for status in statuses:
        if status["name"] in {s["name"] for s in claw["statuses"]}:
            report["shared"].append(f"{status['name']} [estado]: también está en overCLAW")
    write_json("effects.json", effects, OUT)
    write_json("statuses.json", statuses, OUT)
    write_json("journal.json", [
        {"name": "Shin y Ego Shards", "content": shin_page(blocks, link)},
        {"name": "Random y Forced Movement", "content": "".join(rules)},
    ], OUT)

    lines = ["# Informe de importación de Boi's Homebrew", "", "Lo genera `tools/import_boi.py`.", "",
             f"- Efectos importados: {len(effects)}", f"- Estados importados: {len(statuses)}"]
    for heading, field in [("Omitidos: usan las reglas base de munición y no Ammo ReLoaded", "skipped"),
                           ("Para revisar a mano", "warnings"),
                           ("Mismo nombre que en otro compendio (se importaron igual)", "shared")]:
        lines += ["", f"## {heading}", ""] + ([f"- {x}" for x in report[field]] or ["Ninguno."])
    (ROOT / "docs" / "boi-import.md").write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")
    print("\n".join(lines))


if __name__ == "__main__":
    main()
