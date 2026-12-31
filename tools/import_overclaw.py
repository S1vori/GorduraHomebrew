"""Convierte la planilla de overCLAW (.xlsx) en los JSON de src/overclaw/.

Uso:  python tools/import_overclaw.py "ruta/a/CLAW 1.1.xlsx"

Solo usa la libreria estandar. Se puede volver a correr cuando salga una version
nueva de la planilla: los IDs dependen del tipo y el nombre, asi que los efectos
que ya se usan en fichas conservan su enlace.
"""
import collections
import html
import json
import re
import sys
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "src" / "overclaw"
SOURCE = "OverCLAW"

M = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
R = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"

# Efectos oficiales que el sistema ya trae con otro nombre o divididos en varios.
SRD_ALIASES = {
    ("augment", "Overcharged Drive"): "Overcharged Drive [Strength/Endurance]",
    ("augment", "Remembrance"): "Remembrance [Strength/Endurance]",
    ("augment", "Altered Psyche [Type]"): "Altered Psyche [Fight/Flight/Fawn/Freeze]",
    ("augment", "Regeneration Storage"): "Regeneration Storage [HP/ST]",
    ("augment", "Target for Fantaticism"): "Target for Fanaticism",
    ("skill", "Goading Strike"): "Goaded Strike",
    ("skill", "Increase Critical"): "Gain Critical",
    ("skill", "[M] Smoke Overflow"): "[M/D] Smoke Overflow",
}
# Filas que son texto de ayuda, no efectos comprables.
SKIP_ROWS = {("augment", "Functional part")}

STATUS_MAX = {"Aggro": 5, "Taunted": 3, "Unlock": 3, "Karmic Consequence": 10, "Rhythm": 5, "Prescript": 3}
# Estados que no estan en la hoja: los usa el codigo del modulo.
OWN_STATUSES = [
    {"uid": "markdueling", "name": "Mark [Dueling]", "icon": "Mark",
     "description": "<p>If this character or whoever Marked them attacks anyone else, decrease the Dice Power of that attack by the number of stacks.</p>", "stackMax": 0},
    {"uid": "markspotter", "name": "Mark [Spotter]", "icon": "Mark", "description": "<p>Allies of whoever Marked this character gain +1 Dice Power when attacking it with a Ranged weapon.</p>", "stackMax": 0},
    {"uid": "markmedic", "name": "Mark [Medic]", "icon": "Mark", "description": "<p>During their turn, whoever Marked this character can spend 1 Reaction to use Reduce Status on it regardless of distance.</p>", "stackMax": 0},
    {"uid": "markcrippling", "name": "Mark [Crippling]", "icon": "Mark", "description": "<p>When whoever Marked this character inflicts [[/status Burn]], [[/status Bleed]], [[/status Frostbite]] or [[/status Smoke]] on it in a Clash, inflict 1 extra of each.</p>", "stackMax": 0},
]
STATUS_ICON = {"Healing Efficiency": "Heal Efficiency", "Healing Inefficiency": "Heal Inefficiency"}
STATUS_NO_ICON = {"Ammo", "Lodge"}
# Palabras que en las reglas casi siempre son verbos: no se convierten en enlace.
NO_LINK = {"Discard", "Lodge", "Defeated", "Staggered"}


def read_xlsx(path):
    z = zipfile.ZipFile(path)
    strings = ["".join(t.text or "" for t in si.iter(M + "t"))
               for si in ET.fromstring(z.read("xl/sharedStrings.xml"))]
    rels = {r.get("Id"): r.get("Target") for r in ET.fromstring(z.read("xl/_rels/workbook.xml.rels"))}
    book = {}
    for sheet in ET.fromstring(z.read("xl/workbook.xml")).iter(M + "sheet"):
        target = rels[sheet.get(R + "id")].lstrip("/")
        root = ET.fromstring(z.read(target if target.startswith("xl/") else "xl/" + target))
        rows = []
        for row in root.iter(M + "row"):
            cells = {}
            for c in row.iter(M + "c"):
                v = c.find(M + "v")
                if c.get("t") == "s" and v is not None:
                    text = strings[int(v.text)]
                elif c.get("t") == "inlineStr":
                    text = "".join(t.text or "" for t in c.iter(M + "t"))
                else:
                    text = v.text if v is not None else ""
                text = (text or "").replace("\r\n", "\n").strip()
                if text:
                    cells[re.match("[A-Z]+", c.get("r")).group()] = text
            if cells:
                rows.append({"row": int(row.get("r")), **cells})
        book[sheet.get("name")] = rows
    return book


def one_line(text):
    return re.sub(r"\s+", " ", text or "").strip()


def key(name):
    name = name.lower().replace("↑", "up").replace("↓", "down").replace("+", "plus")
    name = re.sub(r"-$", "minus", name)
    return re.sub(r"[^a-z0-9]", "", name)


ATOM = r"(?:\d+ ?\* ?)?\d*N(?: ?\* ?\d+)?"
N_EXPR = re.compile(rf"(?<![\w\[])(?:\d+ ?[+\-] ?)?{ATOM}(?: ?[+\-/] ?\d+(?!\d*d\d))?(?=d\d|\b)")
PURE_N = re.compile(rf"(?:\d+ ?[+\-] ?)?{ATOM}(?: ?[+\-/] ?\d+)?")


def norm_expr(expr):
    return re.sub(r"(\d)N", r"\1*N", expr.replace(" ", ""))


def expand_n(text):
    """El sistema calcula lo que va entre corchetes: 2N -> [2*N]."""
    out = []
    for part in re.split(r"(\[[^\[\]]*\])", text):
        if part.startswith("["):
            inner = part[1:-1].strip()
            out.append(f"[{norm_expr(inner)}]" if PURE_N.fullmatch(inner) else part)
        else:
            out.append(N_EXPR.sub(lambda m: f"[{norm_expr(m.group())}]", part))
    return "".join(out)


class Linker:
    def __init__(self, names):
        names = [n for n in names if "[" not in n and n not in NO_LINK]
        names.sort(key=len, reverse=True)
        self.rx = re.compile(r"(?<![\w\-/])(" + "|".join(map(re.escape, names)) + r")(?![\w\-])")

    def __call__(self, text):
        parts = re.split(r"(\[[^\[\]]*\])", text)
        return "".join(p if p.startswith("[") else self.rx.sub(r"[[/status \1]]", p) for p in parts)


def to_html(text, link=None, with_n=False):
    text = (text or "").strip()
    if not text or text == "--":
        return ""
    text = html.escape(text, quote=False)
    if with_n:
        text = expand_n(text)
    else:
        # Costo fijo: ahi N no es el nivel del efecto y el sistema calcularia [N] como 1.
        text = re.sub(r"\[([^\[\]]*)\]", lambda m: f"({m[1]})" if PURE_N.fullmatch(m[1].strip()) else m[0], text)
    if link:
        text = link(text)
    paragraphs = [p.strip().replace("\n", "<br>") for p in re.split(r"\n\s*\n", text) if p.strip()]
    return "".join(f"<p>{p}</p>" for p in paragraphs)


def parse_cost(raw):
    """Devuelve (costo por punto, si escala con N) o None si no se entiende."""
    m = re.fullmatch(r"(\d*)N", raw)
    if m:
        return int(m.group(1) or 1), True
    if re.fullmatch(r"\d+(\.0)?", raw):
        return int(float(raw)), False
    return None


def parse_proc(raw, applies):
    text = one_line(raw).lower()
    proc = {"procOn": "alwaysActive", "procResult": "none", "procChoice": "none", "procAction": "any"}
    choice = "none"
    if re.search(r"attack/defense|defensive/ ?offensive|offensive/defensive", text):
        choice = "none"
    elif re.search(r"with \[?attack\]?$|offensive", text):
        choice = "attack"
    elif re.search(r"with \[?(block|evade|defensive|evade/block|block/evade|block or evade)\]?$|defensive", text):
        choice = "defense"

    if text in ("", "always active") or text.startswith("always active"):
        return proc
    if "burst" in text:
        proc["procOn"] = "onBurst"
    elif text.startswith("on use") or re.match(r"on \[stat\] use", text):
        proc["procOn"] = "onUse"
    elif text == "on hit":
        proc.update(procOn="onClashResult", procResult="win", procChoice="attack")
    elif "clash" in text:
        result = "win" if re.search(r"\bwin\b", text) else "lose" if re.search(r"\blose\b", text) else "none"
        if "either" in text:
            proc["procOn"] = "onEitherClashResult"
        elif result != "none" or ("result" in text and applies == "skill"):
            proc["procOn"] = "onClashResult"
        else:
            proc["procOn"] = "onClash"
        proc.update(procResult=result, procChoice=choice)
    elif "attack/defense" in text:
        # Igual que el SRD: condicional que se compra por separado para ataque o defensa.
        proc.update(procOn="onClash", procAction="action")
    return proc


def stack_max(text, scales):
    if not scales:
        return 1
    caps = re.findall(r"\([Mm]ax\.? ?([1-6])\)", text or "")
    return int(caps[-1]) if caps else 5


def weapon_types(name, section):
    prefix = re.match(r"\[([^\]]+)\]", name)
    tag = prefix.group(1) if prefix else ""
    if tag in ("M", "M Ammo") or section == "Melee-only":
        return ["melee"]
    if tag in ("R", "Ammo") or section == "Ranged-only":
        return ["ranged"]
    return ["melee", "ranged"]


def is_header(row):
    return row.get("B") == "Effect Name" or row.get("A") == "Name"


def import_effects(book, srd, link, report):
    sheets = [
        ("Weapon Effects", "weapon", "Weapon"),
        ("Outfit Effects", "outfit", "Outfit"),
        ("Augment Effects", "augment", "Augment"),
        ("Functional Parts", "augment", "Functional Parts"),
        ("Skill Effects", "skill", "Skill"),
        ("Specialty Tool Effects", "skill", "Lodge Tools"),
    ]
    official = {(e["appliesTo"], key(e["name"])): e for e in srd["effects"]}
    effects, seen = [], collections.Counter()
    for sheet, applies, group in sheets:
        functional, lodge = group == "Functional Parts", group == "Lodge Tools"
        section = "General"
        for row in book[sheet]:
            filled = [k for k in row if k != "row"]
            if is_header(row):
                continue
            if len(filled) == 1:
                if row["row"] > 1:
                    section = one_line(re.sub(r"\(.*", "", row[filled[0]].split("\n")[0])).strip("- ")
                continue
            name, tag = one_line(row.get("B")), (row.get("A") or "").strip("[]")
            where = f"{sheet}, fila {row['row']}"
            if (applies, name) in SKIP_ROWS:
                report["skipped"].append(f"{name} ({where}): fila informativa")
                continue
            text = row.get("E") if functional else row.get("D")
            negative = "" if functional else (row.get("E") or "")
            if re.match(r"cannot be negative", negative, re.I) or negative == "--":
                negative = ""
            only_negative = bool(re.match(r"cannot be positive", text or "", re.I))
            if only_negative:
                text = ""
            cost = parse_cost(row.get("C", ""))
            if cost is None:
                report["warnings"].append(f"{name} ({where}): costo \"{row.get('C')}\" sin traducir; quedó en 0")
                cost = (0, False)
            amount, scales = cost

            if tag == "CR" and not functional:
                base = official.get((applies, key(name)))
                if base:
                    report["official"] += 1
                    if base["cost"] != amount:
                        report["cost_diff"].append(
                            f"{name} [{applies}]: sistema {base['cost']}, overCLAW {row.get('C')}")
                    continue
                if (applies, name) in SRD_ALIASES:
                    report["official"] += 1
                    report["aliases"].append(f"{name} [{applies}] → {SRD_ALIASES[applies, name]}")
                    continue
                report["missing_cr"].append(f"{name} [{applies}]")

            buyable = row.get("D", "") if functional else ""
            with_n = scales or "Scalable" in buyable
            cap = 5 if re.search("Scalable|Repeatable", buyable) else stack_max(text or negative, scales)
            proc_raw = "" if functional else row.get("F", "")
            tags = [section]
            required = one_line(row.get("G" if not functional else "F")).strip("[]")
            if required:
                tags.append("Requiere: " + required)
            if lodge:
                tags.append("Lodge Tool")
                name = "[Lodge] " + name
            notes = [f"Hoja: {where}."]
            if proc_raw:
                notes.append(f"Proc original: {one_line(proc_raw)}.")
            if buyable:
                notes.append(f"Compra: {buyable}.")
            if required:
                notes.append(f"Requiere la regla opcional: {required}.")

            uid = f"{group}/{key(name)}"
            seen[uid] += 1
            if seen[uid] > 1:
                report["warnings"].append(f"{name} ({where}): nombre repetido en su categoría")
                uid += f"#{seen[uid]}"
            effects.append({
                "uid": uid,
                "name": name,
                "folder": [group, section],
                "source": SOURCE if tag in ("HB", "HBE", "") else f"{SOURCE} ({tag})",
                "appliesTo": applies,
                "subtypeWhitelist": weapon_types(name, section) if applies == "weapon" else ["regular"],
                "cost": amount,
                "stackMax": cap,
                "canPositive": not only_negative,
                "canNegative": bool(negative),
                "positive": to_html(text, link, with_n),
                "negative": to_html(negative, link, with_n),
                "tags": tags,
                "customNotes": " ".join(notes),
                **parse_proc(proc_raw, applies),
            })
    return effects


def import_statuses(book, link):
    statuses = []
    for row in book["Status Effects"]:
        if row.get("A") != "[HB]":
            continue
        name = row["C"]
        hazard = row.get("E", "--")
        description = to_html(row.get("D"), link)
        if hazard != "--":
            description += f"<p><strong>Hazard:</strong> {html.escape(hazard, quote=False)}</p>"
        statuses.append({
            "uid": key(name),
            "name": name,
            "icon": None if name in STATUS_NO_ICON else STATUS_ICON.get(name, name),
            "description": description,
            "stackMax": STATUS_MAX.get(name, 0),
        })
    return statuses + OWN_STATUSES


def parse_price(raw):
    m = re.search(r"([\d.,]+) ?k\b", raw or "", re.I)
    return int(float(m.group(1).replace(",", "")) * 1000) if m else 0


def import_items(book, link):
    items, section, inherited, note = [], "General", "", ""
    seen = collections.Counter()
    for row in book["Item List"]:
        filled = [k for k in row if k != "row"]
        if is_header(row):
            continue
        if len(filled) == 1:
            title = row[filled[0]]
            if row["row"] > 1 and "\n" not in title and len(title) < 90 and not title.startswith("This item"):
                section, inherited, note = one_line(re.sub(r"\(.*\)", "", title)), "", ""
            elif row["row"] > 3:
                note = title
            continue
        name = one_line(row.get("A"))
        if not name:
            continue
        tier = re.fullmatch(r"(?:Tier|Rank) (\d)", name)
        if tier:
            name = f"{section} - {name}"
            if tier.group(1) == "1":
                inherited = row.get("B", "")
        desc = row.get("B", "")
        if tier and desc in ("", "--"):
            desc = inherited
        body = to_html(desc, link)
        if row.get("C", "--") != "--":
            body += "<p><strong>Efecto</strong></p>" + to_html(row["C"], link)
        if row.get("D"):
            body += "<p><strong>Costo</strong></p>" + to_html(row["D"])
        if note.startswith("This item"):
            body += to_html(note)
        everything = " ".join([note if note.startswith("This item") else "", *(row.get(k, "") for k in "BCD")])
        uid = f"{key(section)}/{key(name)}"
        seen[uid] += 1
        if seen[uid] > 1:
            uid += f"#{seen[uid]}"
        ammo = "Bullets" in section
        items.append({
            "uid": uid,
            "name": name,
            "folder": [section],
            "type": "ammunition" if ammo else "tool",
            "description": body,
            "rank": int(tier.group(1)) if tier else 1,
            "form": "reusable" if re.search("reusable", everything, re.I) else
                    "consumable" if re.search("consumable", everything, re.I) or "Grenade" in section
                    or section == "Flashbang" else "none",
            "price": parse_price(row.get("D")) if ammo else 0,
        })
    return items


def table_page(rows, columns, link):
    """Arma una pagina HTML a partir de filas; las filas de un solo dato son titulos."""
    out, open_table = [], False
    for row in rows:
        filled = [k for k in row if k != "row"]
        if len(filled) == 1:
            if open_table:
                out.append("</tbody></table>")
                open_table = False
            text = row[filled[0]]
            out.append(f"<h2>{html.escape(text)}</h2>" if "\n" not in text and len(text) < 90 else to_html(text, link))
            continue
        if not open_table:
            out.append("<table><tbody>")
            open_table = True
        cells = "".join(f"<td>{to_html(row.get(c), link)}</td>" for c in columns)
        out.append(f"<tr>{cells}</tr>")
    if open_table:
        out.append("</tbody></table>")
    return "".join(out)


def import_journal(book, link):
    def body(sheet, first):
        return [r for r in book[sheet] if r["row"] >= first and not is_header(r)]
    item_notes = [r for r in book["Item List"] if len(r) == 2 and r["row"] > 1 and "\n" in r.get("A", "")]
    return [
        {"name": "Objetos: reglas generales", "content": table_page(item_notes, "A", link)},
        {"name": "Reglas y reglas opcionales", "content": table_page(body("Rules & Optional Rulings", 3), "AB", link)},
        {"name": "Equipment Forms", "content": table_page(body("Equipment Forms", 3), "ABCD", link)},
        {"name": "Techniques y pesca", "content": table_page(body("Misc Effects", 3), "ABCDF", link)},
        {"name": "Enemy Compendium", "content": table_page(body("Enemy Compendium", 2), "ABC", link)},
        {"name": "Créditos", "content": table_page(book["Info"], "A", None)},
    ]


def write_json(name, data, out=OUT):
    out.mkdir(parents=True, exist_ok=True)
    (out / name).write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    book = read_xlsx(sys.argv[1])
    srd = json.loads((ROOT / "src" / "srd-index.json").read_text(encoding="utf-8"))
    hb_names = [r["C"] for r in book["Status Effects"] if r.get("A") == "[HB]"]
    link = Linker(sorted(set(srd["statuses"]) | set(hb_names)))
    report = {"official": 0, "skipped": [], "warnings": [], "cost_diff": [], "aliases": [], "missing_cr": []}

    effects = import_effects(book, srd, link, report)
    statuses = import_statuses(book, link)
    items = import_items(book, link)
    write_json("effects.json", effects)
    write_json("statuses.json", statuses)
    write_json("items.json", items)
    write_json("journal.json", import_journal(book, link))

    lines = ["# Informe de importación de overCLAW", "",
             f"Comparado con el sistema {srd['systemVersion']}. Lo genera `tools/import_overclaw.py`.", "",
             f"- Efectos importados: {len(effects)}",
             f"- Estados importados: {len(statuses)}",
             f"- Objetos y municiones importados: {len(items)}",
             f"- Efectos oficiales omitidos porque el sistema ya los trae: {report['official']}"]
    for title, field in [("Costo distinto al del sistema (se usa el del sistema)", "cost_diff"),
                         ("Oficiales que el sistema trae con otro nombre", "aliases"),
                         ("Oficiales que faltan en el sistema (se importaron)", "missing_cr"),
                         ("Para revisar a mano", "warnings"), ("Filas omitidas", "skipped")]:
        lines += ["", f"## {title}", ""] + ([f"- {x}" for x in report[field]] or ["Ninguno."])
    (ROOT / "docs").mkdir(exist_ok=True)
    (ROOT / "docs" / "overclaw-import.md").write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")
    print("\n".join(lines))


if __name__ == "__main__":
    main()
