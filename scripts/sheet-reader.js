/**
 * Lee la ficha de personaje de Google Sheets (por link o como .xlsx) y la pasa a datos simples, sin nada de Foundry.
 *
 * Las celdas se buscan por posicion. En CharSheet las columnas ocultas BT, BU y BV marcan cada bloque (tipo, fila dentro
 * del bloque y numero), asi que se encuentran aunque la plantilla agregue filas. Se probo con las plantillas V1.5.1 y
 * V1.6.1: en la vieja, la Bio empieza una columna antes y los efectos no dicen cuando se activan. Lo prueba test.cjs.
 */

/** Error para mostrarle a la persona tal cual. */
export class SheetError extends Error {}

// ── Origen de los datos ──────────────────────────────────────────────────────

export function parseLink(text) {
  const match = String(text ?? "").trim().match(/^(?:https?:\/\/)?docs\.google\.com\/spreadsheets\/(?:u\/\d+\/)?d\/([\w-]{20,})(?:[/?#]|$)/);
  if (!match) return null;
  return { id: match[1], gid: String(text).match(/[?#&]gid=(\d+)/)?.[1] ?? null };
}

export function readCsv(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else if (ch !== "\r") cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

const PRIVATE = "No pude abrir la ficha. En Google Sheets, compartila con «Cualquier persona con el enlace», o descargala como Excel (.xlsx) y elegí el archivo.";
const KNOWN_TABS = [{ name: "BioSheet", key: "829104047" }, { name: "CharSheet", key: "1526869005" }];

/** Ficha compartida por link: { id, gid, tabs, read(key) }. */
export async function openLink(text, fetch = globalThis.fetch) {
  const link = parseLink(text);
  if (!link) throw new SheetError("Ese no es un link de Google Sheets. Tiene que empezar con https://docs.google.com/spreadsheets/d/");
  const get = async (path) => {
    let response;
    try { response = await fetch(`https://docs.google.com/spreadsheets/d/${link.id}/${path}`, { credentials: "omit" }); } catch { throw new SheetError(PRIVATE); }
    if (!response.ok) throw new SheetError(PRIVATE);
    return response;
  };
  const read = async (key) => {
    const response = await get(`export?format=csv&gid=${key}`);
    if (!/text\/csv/.test(response.headers.get("content-type") ?? "")) throw new SheetError(PRIVATE);
    return readCsv(await response.text());
  };
  // La lista de hojas sale de la vista web. Si Google la cambia, quedan las dos de la plantilla.
  let tabs = [];
  try {
    const page = await (await get("htmlview")).text();
    tabs = [...page.matchAll(/items\.push\(\{name: ("(?:[^"\\]|\\.)*"),[^}]*?gid: "(\d+)"/g)]
      .map(([, name, key]) => ({ name: JSON.parse(name.replace(/\\x([0-9a-f]{2})/gi, "\\u00$1").replace(/\\'/g, "'")), key }));
  } catch { /* se prueba con las conocidas */ }
  return { id: link.id, gid: link.gid, tabs: tabs.length ? tabs : KNOWN_TABS, read };
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decode = (text) => text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) =>
  (hex ? String.fromCodePoint(parseInt(hex, 16)) : dec ? String.fromCodePoint(Number(dec)) : ENTITIES[name] ?? all)).replace(/\r\n?/g, "\n");
const attribute = (tag, name) => tag.match(new RegExp(`(?:^|\\s)${name}="([^"]*)"`))?.[1];

/** Abre un ZIP y devuelve una funcion que descomprime un archivo por su nombre. */
function unzip(buffer) {
  const view = new DataView(buffer);
  let end = buffer.byteLength - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new SheetError("Ese archivo no es un Excel (.xlsx).");
  const files = new Map();
  let at = view.getUint32(end + 16, true);
  for (let left = view.getUint16(end + 10, true); left > 0; left--) {
    const name = new TextDecoder().decode(new Uint8Array(buffer, at + 46, view.getUint16(at + 28, true)));
    files.set(name, { method: view.getUint16(at + 10, true), size: view.getUint32(at + 20, true), offset: view.getUint32(at + 42, true) });
    at += 46 + view.getUint16(at + 28, true) + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return async (name) => {
    const file = files.get(name);
    if (!file) return null;
    const start = file.offset + 30 + view.getUint16(file.offset + 26, true) + view.getUint16(file.offset + 28, true);
    const stream = new Blob([new Uint8Array(buffer, start, file.size)]).stream();
    return new Response(file.method === 0 ? stream : stream.pipeThrough(new DecompressionStream("deflate-raw"))).text();
  };
}

export function columnIndex(letters) {
  let n = 0;
  for (const ch of letters) n = n * 26 + ch.charCodeAt(0) - 64;
  return n - 1;
}

/** Archivo .xlsx: igual que openLink, sin id. Solo descomprime las hojas que se piden (la de efectos es enorme). */
export async function openFile(buffer) {
  const file = unzip(buffer);
  const [workbook, links] = [await file("xl/workbook.xml"), await file("xl/_rels/workbook.xml.rels")];
  if (!workbook || !links) throw new SheetError("Ese archivo no es un Excel (.xlsx).");
  const targets = new Map([...links.matchAll(/<Relationship\s([^>]*)>/g)].map(([, tag]) => [attribute(tag, "Id"), attribute(tag, "Target")]));
  const tabs = [...workbook.matchAll(/<sheet\s([^>]*)>/g)].filter(([, tag]) => !/hidden/i.test(attribute(tag, "state") ?? "")).map(([, tag]) => ({
    name: decode(attribute(tag, "name") ?? ""), key: `xl/${targets.get(attribute(tag, "r:id"))?.replace(/^\/?(xl\/)?/, "")}`,
  }));
  let shared = null;
  const texts = (xml) => [...xml.matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)].map(([, t]) => decode(t)).join("");
  const read = async (key) => {
    shared ??= [...((await file("xl/sharedStrings.xml")) ?? "").matchAll(/<si>([\s\S]*?)<\/si>/g)].map(([, si]) => si);
    const xml = await file(key);
    if (!xml) throw new SheetError("Al Excel le falta una de las hojas.");
    const rows = [];
    for (const [, tag, body] of xml.matchAll(/<c\s([^>]*[^/>])>([\s\S]*?)<\/c>/g)) {
      const [, letters, number] = attribute(tag, "r").match(/^([A-Z]+)(\d+)$/);
      const type = attribute(tag, "t");
      const raw = body.match(/<v(?:\s[^>]*)?>([^<]*)<\/v>/)?.[1];
      let value = type === "inlineStr" ? texts(body) : raw === undefined ? "" : type === "s" ? texts(shared[Number(raw)] ?? "") : decode(raw);
      if (type === "b") value = value === "1" ? "TRUE" : "FALSE";
      else if ((!type || type === "n") && value !== "") value = String(Number(value));
      const row = (rows[Number(number) - 1] ??= []);
      row[columnIndex(letters)] = value;
    }
    return rows;
  };
  return { id: null, gid: null, tabs, read };
}

/** Hojas que pueden ser de un personaje y la que conviene proponer. */
export function pickTabs({ tabs, gid }) {
  const template = /^(sheet setup|import charsheet|backup import|homebrewed effects|\[?loc\b)/i;
  const bios = tabs.filter((t) => /bio/i.test(t.name));
  const chars = tabs.filter((t) => !template.test(t.name) && !bios.includes(t));
  const char = chars.find((t) => t.key === gid) ?? chars.find((t) => /^charsheet$/i.test(t.name)) ?? chars[0] ?? null;
  const rest = (name) => name.toLowerCase().replace(/bio|char|sheet|copy of|copia de|[\s_-]/g, "");
  const bio = bios.find((t) => t.key === gid) ?? (char && bios.find((t) => rest(t.name) === rest(char.name))) ?? bios[0] ?? null;
  return { chars, bios, char, bio };
}

// ── De las celdas a los datos ────────────────────────────────────────────────

const PLACEHOLDER = /^(-{2,}|\((weapon|outfit|tool|augmentation|skill|awakening|permanent|manifested|technique|special item) name\)|\d+ (effect )?slots|loading\.\.\.|#(n\/a|ref!|value!|name\?|div\/0!|num!|null!|error!))$/i;
const flat = (text) => text.replace(/\s+/g, " ").trim();
const number = (text) => Number(String(text).replace(",", ".")) || 0;

/** Las celdas por letra de columna. `shift` corre todas: cuantas columnas mas a la derecha estan. */
function grid(rows, shift = 0) {
  const at = (column, row) => String(rows[row - 1]?.[(typeof column === "number" ? column : columnIndex(column)) + shift] ?? "").trim();
  const value = (column, row) => { const text = at(column, row); return PLACEHOLDER.test(text) ? "" : text; };
  return { at, value, line: (column, row) => flat(value(column, row)), num: (column, row) => number(at(column, row)), checked: (column, row) => at(column, row).toUpperCase() === "TRUE", length: rows.length };
}

/** Efectos en parejas de filas: nombre arriba; abajo, los stacks y dos columnas despues la condicion. */
function readEffects(cells, columns, row, count) {
  const effects = [];
  for (let i = 0; i < count; i++) {
    for (const column of columns) {
      const name = cells.line(column, row + i * 2);
      if (!name) continue;
      effects.push({ name, stack: cells.num(column, row + i * 2 + 1) || 1, when: cells.line(column + 2, row + i * 2 + 1).replace(/^'$/, "") });
    }
  }
  return effects;
}

/** Puntos gastados y maximos que calcula la propia ficha: [maximo, gastados]. */
const points = (cells, column, row) => [cells.num(column, row), cells.num(column, row + 1)];
const DAMAGE = ["slash", "pierce", "blunt"];
const rankOf = (text) => (/^ex$/i.test(text) ? 5 : Math.trunc(number(text)));
const damage = (cells, column, row) => DAMAGE.filter((_, i) => cells.checked(column, row + i * 2));
const resistances = (cells, hp, st, row) => Object.fromEntries([["hp", hp], ["st", st]].map(([pool, column]) =>
  [pool, Object.fromEntries(DAMAGE.map((type, i) => [type, cells.line(column, row + i * 2)]))]));

/** Un bloque por tipo. `label`: rotulo que tiene su primera fila (BU vale 0 en mas de una). `c` corre las columnas de la mitad derecha. Cada uno devuelve lo que tiene ese espacio de la ficha. */
const BLOCKS = {
  W: { label: ["J", "Melee"], shifts: [0, 33], read: (s, r, c) => ({ type: "weapon", name: s.line(c("B"), r), ranged: s.checked(c("N"), r + 1) && !s.checked(c("N"), r), form: s.line(c("T"), r), hand: s.line(c("T"), r + 1),
    ammo: s.line(c("Z"), r), damage: damage(s, c("D"), r + 2), effects: readEffects(s, [c("F"), c("M")], r + 2, 10), text: s.value(c("T"), r + 2), rank: rankOf(s.at(c("AG"), r + 3)), points: points(s, c("AG"), r + 6) }) },
  O: { label: ["Z", "Def"], shifts: [0], read: (s, r, c) => ({ type: "outfit", name: s.line(c("B"), r), form: s.line(c("BB"), r), resistances: resistances(s, c("D"), c("H"), r + 2),
    effects: readEffects(s, [c("L"), c("S")], r + 2, 10), text: s.value(c("Z"), r + 2), rank: rankOf(s.at(c("BN"), r + 3)), points: points(s, c("BN"), r + 6) }) },
  T: { label: ["J", "D"], shifts: [0, 33], read: (s, r, c) => ({ type: "tool", name: s.line(c("B"), r), applied: s.line(c("O"), r), use: s.line(c("O"), r + 1), hand: s.line(c("W"), r), damage: damage(s, c("B"), r + 2),
    effects: readEffects(s, [c("D"), c("K")], r + 2, 10), text: s.value(c("R"), r + 2), rank: rankOf(s.at(c("AG"), r + 3)), points: points(s, c("AG"), r + 6) }) },
  A: { label: ["AD", "Type"], shifts: [0], read: (s, r, c) => ({ type: "augment", name: s.line(c("B"), r), kind: s.line(c("AF"), r), effects: readEffects(s, [c("AF"), c("AM")], r + 2, 10), text: s.value(c("B"), r + 2),
    parts: [["AT", "AZ"], ["BD", "BM"]].flatMap(([label, value]) => Array.from({ length: 20 }, (_, i) => [s.line(c(label), r + 2 + i), s.num(c(value), r + 2 + i)])).filter(([label, n]) => label && n),
    rank: rankOf(s.at(c("AD"), r + 3)), points: points(s, c("AD"), r + 6) }) },
  S: { label: ["R", "Light"], shifts: [0, 32], read: (s, r, c) => ({ type: "skill", name: s.line(c("D"), r), light: s.num(c("T"), r), kind: s.line(c("AA"), r), effects: readEffects(s, [c("D"), c("K")], r + 2, 10),
    text: s.value(c("R"), r + 2), rank: rankOf(s.at(c("AH"), r + 3)), points: points(s, c("AH"), r + 6) }) },
};
const NOUN = { weapon: "Arma", outfit: "Outfit", tool: "Tool", augment: "Augment", skill: "Skill", inventory: "Objeto" };

/** Maxo's: la etiqueta de la columna B dice que es cada bloque de doce filas. */
function readMysteries(s, from) {
  const items = [];
  const starts = [];
  for (let r = from; r <= s.length; r++) if (/^(AWAKENING|PERMANENT|MANIFESTED)$/.test(s.at("B", r))) starts.push(r);
  for (const r of starts) {
    const label = s.at("B", r);
    const base = { name: s.line("D", r), rank: rankOf(s.at("BN", r + 3)), points: points(s, "BN", r + 6) };
    const c = columnIndex;
    if (label === "AWAKENING") {
      items.push({ ...base, type: "awakened", mystery: "awakened", kind: s.line("AA", r), sp: s.num("BF", r), damage: damage(s, "F", r + 2), effects: readEffects(s, [c("H"), c("O")], r + 2, 5), text: s.value("V", r + 2) });
    } else if (label === "MANIFESTED") {
      items.push({ ...base, type: "augment", mystery: "manifested", kind: "", parts: Array.from({ length: 10 }, (_, i) => [s.line("R", r + 2 + i), s.num("AA", r + 2 + i)]).filter(([, n]) => n),
        effects: readEffects(s, [c("D"), c("K")], r + 2, 5), text: s.value("AD", r + 2) });
    } else if (/^melee$/i.test(s.at("V", r))) {
      items.push({ ...base, type: "weapon", mystery: "permanent", ranged: s.checked("AA", r + 1) && !s.checked("AA", r), form: s.line("BD", r), hand: s.line("BD", r + 1), ammo: "", damage: damage(s, "F", r + 2),
        effects: readEffects(s, [c("H"), c("O")], r + 2, 5), text: s.value("V", r + 2) });
    } else if (/^def$/i.test(s.at("AB", r))) {
      items.push({ ...base, type: "outfit", mystery: "permanent", form: s.line("BD", r), resistances: resistances(s, "F", "J", r + 2), effects: readEffects(s, [c("N"), c("U")], r + 2, 5), text: s.value("AB", r + 2) });
    } else {
      items.push({ ...base, type: "tool", mystery: "permanent", applied: s.line("AV", r), use: s.line("AV", r + 1), hand: s.line("BD", r), damage: damage(s, "D", r + 2),
        effects: readEffects(s, [c("F"), c("M")], r + 2, 5), text: s.value("T", r + 2) });
    }
  }
  return items;
}

/** Rotulos de las secciones sin equivalente: todo lo demas que aparezca ahi lo escribio la persona. */
const LABELS = new Set(["special aka homebrew", "mystery (ego)", "mystery effects", "mystery appearance & description", "name", "manifested ideology", "activation condition", "manifestation type", "notes", "light", "skill type",
  "rank", "for combat", "mys", "legal", "illegal", "pts", "technique", "true", "false", "d", "+", "---"]);
function readLoose(rows, from, to) {
  const found = [];
  for (let r = from; r < to; r++) {
    for (const cell of (rows[r - 1] ?? []).slice(0, columnIndex("BP"))) {
      const text = String(cell ?? "").trim();
      if (!text || PLACEHOLDER.test(text) || LABELS.has(text.toLowerCase()) || /^[-+\d.,\s]+$/.test(text) || /^mystery (effects|appearance)/i.test(text)) continue;
      found.push(text);
    }
  }
  return found;
}

function readInventory(s, name, text, from, to, tag) {
  const list = [];
  for (let r = from; r <= to; r += 2) {
    const [title, description] = [s.line(name, r), s.value(text, r)];
    if (!title && !description) continue;
    const [, bare, times] = title.match(/^(.+?)\s*[x×]\s*(\d+)$/i) ?? [null, title, 1];
    list.push({ type: "inventory", tag, name: bare, quantity: Math.max(1, Number(times)), text: description, attachment: tag === "tool" && s.checked("AC", r), effects: [] });
  }
  return list;
}

const BIO = { occupation: ["G", 5], age: ["F", 6], height: ["N", 6], birthplace: ["F", 7], residence: ["N", 7], description: ["F", 8], background: ["F", 14], personality: ["F", 20], notes: ["F", 28], notableHistory: ["F", 40] };

/** Dinero escrito a mano: "1,500", "150k", "1.5M". */
function readMoney(text) {
  const [, amount, unit] = text.match(/([\d.,]*\d)\s*(k|m|mil|mill[oó]n(?:es)?)\b/i) ?? [];
  const sign = /^\s*-/.test(text) ? -1 : 1;
  if (unit) return sign * Math.round(number(amount) * (/^(k|mil)$/i.test(unit) ? 1e3 : 1e6));
  return sign * Number(text.replace(/\D/g, "")) || 0;
}

/** Nombre y Bio, o null si la hoja no es la de la ficha. */
function readBio(rows) {
  const s = [0, -1].map((shift) => grid(rows, shift)).find((one) => /^occupation$/i.test(one.at("B", 5)) && /^background$/i.test(one.at("B", 14)));
  if (!s) return null;
  const bio = Object.fromEntries(Object.entries(BIO).map(([key, [column, row]]) => [key, s.value(column, row)]));
  bio.ahn = readMoney(s.value("F", 26));
  // La clave de letras esta debajo de la tabla: S = Support, F = Family...
  const end = Array.from({ length: s.length }, (_, i) => i + 1).find((r) => /^interaction reading key$/i.test(s.at("AH", r))) ?? 44;
  const key = (letter, meaning) => new Map(Array.from({ length: 10 }, (_, i) => [s.at(letter, end + 3 + i), s.at(meaning, end + 3 + i)]).filter(([k, v]) => k && v));
  const groups = [["Approval", ["AK", "AL"], key("AH", "AI")], ["Relationship", ["AM", "AN"], key("AK", "AL")], ["Interaction", ["AO", "AP"], key("AP", "AQ")]];
  const lines = [];
  for (let r = 6; r < end; r++) {
    const marks = groups.map(([label, columns, meanings]) => [label, columns.map((c) => s.line(c, r)).filter(Boolean).map((letter) => meanings.get(letter) ?? letter).join(", ")]).filter(([, text]) => text);
    const [who, relation, thoughts] = [s.line("AH", r), s.value("AQ", r), s.value("AU", r)];
    if (!who && !relation && !thoughts && !marks.length) continue;
    lines.push([`${who || "?"}${relation ? ` — ${relation}` : ""}`, marks.map(([label, text]) => `${label}: ${text}`).join(" · "), thoughts].filter(Boolean).join("\n"));
  }
  bio.relationships = lines.join("\n\n");
  return { name: s.line("G", 4), bio };
}

/** Hoja "Homebrewed Effects": efectos que escribio la persona. */
function readHomebrewed(rows) {
  const s = grid(rows ?? []);
  const list = [];
  for (let r = 3; r <= s.length; r++) {
    const name = s.line("B", r);
    if (!name || !(s.at("F", r) || s.at("I", r) || s.at("J", r))) continue;
    list.push({ name, cost: Math.abs(s.num("F", r)), max: Math.max(1, s.num("G", r)), positive: [s.value("I", r), s.value("K", r)].filter(Boolean).join("\n"), negative: s.value("J", r) });
  }
  return list;
}

export function parseSheet({ char, bio = null, homebrewed = null }) {
  const s = grid(char);
  const first = Array.from({ length: s.length }, (_, i) => i + 1).filter((r) => {
    const block = s.at("BU", r) === "0" && BLOCKS[s.at("BT", r)];
    return block && s.at(block.label[0], r) === block.label[1];
  });
  if (!/^fortitude$/i.test(s.at("R", 7)) || !/^exp$/i.test(s.at("R", 23)) || !/^health$/i.test(s.at("AG", 5)) || !first.length) {
    throw new SheetError("La hoja elegida no tiene el formato de la ficha (CharSheet): no encuentro Fortitude, EXP y Health en su lugar.");
  }
  const profile = (bio && readBio(bio)) ?? { name: "", bio: null };
  const notices = bio && !profile.bio ? ["La hoja de Bio tiene un formato que no conozco. Se importa todo lo demás."] : [];
  const exp = Math.max(0, Math.trunc(s.num("U", 23)));
  const amount = (column, row) => (/^-?\d+(\.\d+)?$/.test(s.at(column, row)) ? s.num(column, row) : null);

  const items = [];
  const seen = {};
  const add = (item) => {
    const noun = item.mystery ? "Mystery" : NOUN[item.type];
    const group = item.mystery ?? (item.type === "inventory" ? `inventory-${item.tag}` : item.type);
    const slot = (seen[group] = (seen[group] ?? 0) + 1);
    // El Awakened vacio ya trae un tipo elegido y, en la V1.5, un efecto de muestra.
    const sample = item.type === "awakened" && item.effects.every((e) => e.name === "Charge - Burn" && e.stack === 1);
    const filled = item.type === "awakened" ? !sample || item.damage.length : item.effects.length || item.form || item.damage?.length;
    if (!item.name && !item.text && !filled) return;
    items.push({ ...item, name: item.name || `${noun} ${slot}`, unnamed: !item.name, slot: `${group}-${slot}` });
  };
  for (const row of first) {
    const { shifts, read } = BLOCKS[s.at("BT", row)];
    for (const shift of shifts) add(read(s, row, (letters) => columnIndex(letters) + shift));
  }
  const row = (test) => Array.from({ length: s.length }, (_, i) => i + 1).find((r) => test.test(s.at("B", r))) ?? 0;
  const [special, maxo, technique] = [row(/^special aka homebrew$/i), row(/^maxo's abnormal/i), row(/^technique$/i)];
  if (maxo) readMysteries(s, maxo).forEach(add);
  readInventory(s, "B", "F", 28, 46, "tool").concat(readInventory(s, "AG", "AK", 28, 34, "narrative"), readInventory(s, "AG", "AK", 40, 46, "stock")).forEach(add);

  const statuses = [];
  for (let r = 14; r <= 23; r++) for (const [name, stacks] of [["AG", "AO"], ["AR", "AZ"]]) if (s.line(name, r)) statuses.push({ name: s.line(name, r), stacks: Math.max(1, s.num(stacks, r)) });
  return {
    name: profile.name, bio: profile.bio, notices, exp, level: Math.floor(exp / 8), xp: exp % 8, rank: s.num("U", 21),
    abilities: { for: s.num("R", 13), pru: s.num("W", 13), jus: s.num("AB", 13), cha: s.num("R", 20), ins: s.num("W", 20), tem: s.num("AB", 20) },
    max: { hp: amount("AO", 5), st: amount("AZ", 5), sp: amount("AO", 7), light: amount("AZ", 7) },
    now: { hp: amount("AL", 5), st: amount("AW", 5), sp: amount("AL", 7), light: amount("AW", 7) },
    statuses, items, homebrewed: readHomebrewed(homebrewed),
    loose: [["Special / Homebrew", special ? readLoose(char, special, maxo || special + 39) : []], ["Techniques", technique ? readLoose(char, technique, technique + 24) : []]].filter(([, texts]) => texts.length),
  };
}

/** Lee del libro las hojas elegidas. */
export async function readCharacter(book, { char, bio }) {
  const homebrewed = book.tabs.find((t) => /^homebrewed effects$/i.test(t.name));
  // La primera sola: del Excel deja lista la tabla de textos que usan las otras.
  const main = await book.read(char);
  const [second, third] = await Promise.all([bio ? book.read(bio) : null, homebrewed ? book.read(homebrewed.key).catch(() => null) : null]);
  return parseSheet({ char: main, bio: second, homebrewed: third });
}
