/**
 * Convierte la ficha leida por sheet-reader.js en un personaje de Foundry y arma la ventana para importarla.
 *
 * Este archivo no importa nada del sistema: main.js le pasa lo que necesita y test.cjs lo prueba igual. Lo que hace falta
 * para volver a importar vive en flags del modulo:
 *   personaje: sheet { id, char, bio, answers, fields } (fields: huella de cada dato tal como se importo; los dos ultimos
 *              son listas de pares, porque Foundry parte las claves que tienen puntos)
 *   objeto:    sheet { slot, hash } (slot: su lugar en la ficha; hash: huella de lo importado)
 */
import { FORMS } from "./forms.js";
import { SHEET_TEXTS } from "./sheet-texts.js";
import { SheetError, openFile, openLink, pickTabs, readCharacter } from "./sheet-reader.js";

/** Nombre sin mayusculas, espacios ni simbolos. "+" y "[Type]" distinguen efectos. */
export const norm = (name) => String(name ?? "").toLowerCase().replace(/↑/g, "up").replace(/↓/g, "down").replace(/[^\p{L}\p{N}+]/gu, "");
const html = (text) => text.split("\n").map((line) => line.trim()).filter(Boolean).map((line) => `<p>${line.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</p>`).join("");
const own = (doc, moduleId) => doc?.flags?.[moduleId] ?? {};

/** El mismo efecto con otro nombre en la ficha (se compararon los textos). */
const ALIASES = {
  "weapon/[R] Focus Fire [Reloaded]": "[R] Focus Fire [Variant]", "weapon/[R] Smoke Cartridges [Reloaded]": "[R] Smoke Cartridges [Variant]",
  "augment/Target for Fantaticism": "Target for Fanaticism", "augment/Fanaticism Mark": "Target for Fanaticism", "augment/Analysis Mark": "Target for Analysis",
  "augment/Encirclement Mark": "Target for Encirclement", "augment/Tending Mark": "Target for Tending", "skill/[M] Smoke Overflow": "[M/D] Smoke Overflow",
};
const ALIAS = new Map(Object.entries(ALIASES).map(([key, name]) => { const [, host, from] = key.match(/^(\w+)\/(.+)$/); return [`${host}/${norm(from)}`, norm(name)]; }));
/** Donde buscar los efectos de cada objeto: las tools usan los de skill, y Multi-Hit de arma solo existe como skill. */
const HOSTS = { weapon: ["weapon", "skill"], outfit: ["outfit"], tool: ["skill"], augment: ["augment"], skill: ["skill"], awakened: ["skill", "weapon"] };
/** Condicion elegida en la ficha: [resultado, tirada, cuando se activa]. */
const WHEN = {
  "On CW": ["win", null, "onClashResult"], "On CL": ["lose", null, "onClashResult"], "CW with Atk": ["win", "attack", "onClashResult"], "CW with Def": ["win", "defense", "onClashResult"],
  "CL with Atk": ["lose", "attack", "onClashResult"], "CL with Def": ["lose", "defense", "onClashResult"], "On Atk": [null, "attack", "onClash"], "On Def": [null, "defense", "onClash"],
  "On Use": [null, null, "onUse"], "On Burst": [null, null, "onBurst"], "Always Active": [null, null, "alwaysActive"],
};
const BASE_FORMS = {
  form: { small: "small", medium: "medium", long: "long", sturdy: "sturdy", versatile: "versatile", hybrid: "hybrid", innate: "innate", lowcaliber: "lowCaliber", lowcal: "lowCaliber", highcaliber: "highCaliber", highcal: "highCaliber", reactive: "reactive", recoil: "recoil" },
  hand: { offensive1handed: "off1h", offensive2handed: "off2h", defensive1handed: "def1h", defensive2handed: "def2h" },
  outfit: { armored: "armored", swift: "swift", balanced: "balanced" },
};
/** Lo que el sistema no acepta en un arma ranged y en una melee: lo cambia solo por su forma de defecto. */
const NOT_FOR = { ranged: new Set(["small", "medium", "long", "sturdy", "versatile", "def1h", "def2h"]), melee: new Set(["lowCaliber", "highCaliber", "reactive", "recoil"]) };
const RESISTANCES = { 2: "fatal", 1.5: "weak", 1: "normal", 0.5: "endured", 0.25: "ineffective", 0: "immune" };
const SKILLS = { attack: "attack", block: "block", evasion: "evade", evade: "evade", statuse: "stat", action: "stat" };
const AWAKENED = { meleeattack: "Melee Attack", rangedattack: "Ranged Attack", massattack: "Mass Attack", block: "Block", evade: "Evade" };
const ICONS = { weapon: "icons/svg/sword.svg", outfit: "icons/svg/shield.svg", augment: "icons/svg/upgrade.svg", tool: "icons/svg/item-bag.svg", attack: "icons/svg/lightning.svg", block: "icons/svg/holy-shield.svg", evade: "icons/svg/wingfoot.svg", stat: "icons/svg/d20-black.svg" };
const TYPE_NAMES = { weapon: "Armas", outfit: "Outfits", tool: "Tools", augment: "Augments", skill: "Skills", ammunition: "Munición" };
const FIELDS = {
  name: "Nombre", "system.abilities.for.value": "Fortitude", "system.abilities.pru.value": "Prudence", "system.abilities.jus.value": "Justice", "system.abilities.cha.value": "Charm", "system.abilities.ins.value": "Insight", "system.abilities.tem.value": "Temperance",
  "system.attributes.level.value": "Nivel", "system.attributes.xp.value": "XP",
  ...Object.fromEntries(Object.entries({ occupation: "Occupation", age: "Age", height: "Height", birthplace: "Birthplace", residence: "Residence", description: "Description", background: "Background", personality: "Personality", ahn: "Ahn", relationships: "Relationships", notes: "Notes", notableHistory: "Notable History" })
    .map(([key, label]) => [`system.details.biography.${key}`, label])),
};
const KINDS = { weapon: "arma", outfit: "outfit", tool: "tool", augment: "augment", skill: "skill", awakened: "Awakened", inventory: "inventario" };
const read = (object, path) => path.split(".").reduce((o, key) => o?.[key], object);

/** Huella corta de un texto (FNV-1a). */
function hash(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}
const plain = (text) => String(text ?? "").replace(/<[^>]*>/g, " ").replace(/&\w+;/g, " ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const flatten = (text) => String(text ?? "").replace(/\s+/g, " ").trim();
const list = (value) => (Array.isArray(value) ? value : Object.values(value ?? {}));

/** Texto de un efecto para leerlo en la ventana: sin etiquetas ni enlaces y con los stacks puestos en lugar de N. */
export function effectText(text, stack) {
  return String(text ?? "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")
    .replace(/\[\[\/\w+\s+([^\]]+)\]\](?:\{([^}]*)\})?/g, (_, name, label) => label ?? name).replace(/@\w+\[[^\]]*\]\{([^}]*)\}/g, "$1")
    .replace(/\[(?:(\d+)\s*\*\s*)?N(?:\s*\*\s*(\d+))?(?:\s*([+-])\s*(\d+))?\]/g, (_, before = 1, after = 1, sign, plus = 0) => String(stack * before * after + (sign === "-" ? -plus : +plus)))
    .replace(/\s+/g, " ").replace(/ ([.,;:)])/g, "$1").trim();
}

/** Lo que define a un objeto. Equipar, prender, gastar usos o cambiar la imagen no cuenta como editarlo. */
export function fingerprint(item, moduleId) {
  const s = item.system ?? {};
  const forms = own(item, moduleId).forms ?? {};
  return hash(JSON.stringify([
    item.name, item.type, plain(s.description), ...[s.rank, s.lightCost].map((n) => Number(n) || 0), !!s.innate,
    ...["weaponType", "damageType", "formProperty", "handProperty", "outfitProperty", "skillType", "form", "toolKind", "inventoryTag"].map((key) => s[key] ?? ""),
    ...["form", "hand", "outfit"].map((key) => forms[key] || ""),
    ...["hp", "st"].flatMap((pool) => ["slash", "pierce", "blunt"].map((type) => s.resistances?.[pool]?.[type] ?? "")),
    list(s.effects).map((e) => [e.name, Number(e.stack) || 1, e.mode, e.procResult || "none", e.procChoice || "none"]),
  ]));
}

/** Compendios activos y apagados, ordenados para buscar por nombre. entries: { kind, name, type, uuid, img, system, active, label }. */
export function createCatalog(entries) {
  const effects = new Map();
  const items = new Map();
  const statuses = new Map();
  const put = (map, key, entry) => { (map.get(key) ?? map.set(key, []).get(key)).push(entry); };
  for (const entry of entries) {
    if (entry.type === "effect") put(effects, `${entry.system?.appliesTo ?? "weapon"}/${norm(entry.name)}`, entry);
    else if (entry.type === "status") put(statuses, norm(entry.name), entry);
    else put(items, norm(entry.name), entry);
  }
  return { effects, items, statuses };
}

/** Efecto de un compendio: { doc }, o { options } si la ficha no dice cual de sus variantes es, o { off } si esta apagado. */
export function matchEffect(catalog, host, name, when = "") {
  const wanted = WHEN[when]?.[2];
  let off = null;
  for (const type of HOSTS[host]) {
    const key = norm(name);
    const found = catalog.effects.get(`${type}/${ALIAS.get(`${type}/${key}`) ?? key}`) ?? [];
    const active = found.filter((e) => e.active);
    // Hay nombres repetidos: conviene el que se activa cuando dice la ficha.
    if (active.length) return { doc: active.find((e) => e.system.procOn === wanted) ?? active.find((e) => e.system.procOn !== "alwaysActive") ?? active[0] };
    off ??= found[0] ?? null;
  }
  if (off) return { off };
  const base = norm(name.replace(/\s*\[[^\]]*\]\s*$/, ""));
  const options = HOSTS[host].flatMap((type) => [...catalog.effects.entries()].filter(([key]) => key.startsWith(`${type}/${base}`)).map(([, entries]) => entries.find((e) => e.active)))
    .filter((e) => e && /\[[^\]]+\]$/.test(e.name) && norm(e.name.replace(/\s*\[[^\]]*\]$/, "")) === base);
  return options.length > 1 ? { options } : {};
}

/** Forma o mano de la ficha: { base, id } con la oficial y, si es de overCLAW, la nuestra. */
export function matchForm(slot, text, ranged = false) {
  const bare = text.replace(/^\[[MR/]+\]\s*/, "");
  const base = BASE_FORMS[slot][norm(bare)];
  if (base) return { base, id: "" };
  const fits = (form) => !form.type || form.type === (ranged ? "ranged" : "melee");
  const entries = Object.entries(FORMS[slot]).filter(([, form]) => fits(form));
  const same = (form, value) => norm(form.text.replace(/^\[[MR/]+\]\s*/, "")) === norm(value);
  const [id, form] = entries.find(([, one]) => same(one, bare)) ?? entries.find(([, one]) => same(one, bare.replace(/\s*\([^)]*\)$/, ""))) ?? [];
  return form ? { base: form.base, id } : null;
}

/**
 * sys: moduleId, script(efectos) como lo arma el sistema, join(script actual, script nuevo),
 * denied(objeto, actor), sanity() = { value, options: { id: formula } } y rank(nivel).
 */
export function createBuilder(sys) {
  const { moduleId } = sys;

  /** Convierte un efecto de la ficha en el que guarda un objeto del sistema. ask(clave, pregunta) devuelve la respuesta. */
  function buildEffect(e, item, host, { catalog, homebrewed, ask, warn }) {
    const where = `${item.name}, ${e.name}`;
    const negative = e.stack < 0;
    const stack = Math.max(1, Math.abs(Math.trunc(e.stack)) || 1);
    const [result, choice, procOn] = WHEN[e.when] ?? [null, null, "alwaysActive"];
    const match = matchEffect(catalog, host, e.name, e.when);
    let { doc } = match;
    // Lo que ayuda a contestar una pregunta: si es la version positiva o negativa, que hace y que escribio la persona.
    const about = (mode, texts) => ({
      title: `${item.name} (${KINDS[item.type]}): ${e.name} ×${stack}, versión ${mode === "negative" ? "negativa" : "positiva"}`,
      context: [...texts, e.when ? `La ficha dice: «${e.when}».` : "La ficha no dice cuándo se activa.",
        ...String(item.text ?? "").split("\n").filter((line) => norm(line).includes(norm(e.name))).slice(0, 3).map((line) => `En la descripción: «${line.trim().slice(0, 200)}»`)],
    });
    const key = `${item.type}/${item.key ?? item.name}/${e.name}`;
    if (match.options) {
      const picked = ask(`${key}/variante`, { ...about(negative ? "negative" : "positive", match.options.map((o) => `${o.name}: ${effectText(negative ? o.system.negative : o.system.positive, stack)}`)), label: "¿Qué variante es?", options: [["", "Sin elegir (queda solo el texto)"], ...match.options.map((o) => [o.name, o.name])] });
      doc = match.options.find((o) => o.name === picked);
    }
    const entry = {
      effectUuid: "", easyEffectsTemplate: "", name: e.name, cost: 0, stack, count: stack, mode: negative ? "negative" : "positive", appliesTo: HOSTS[host][0], canPositive: !negative, canNegative: negative, allowModeToggle: false,
      procOn, procResult: result ?? "none", procResultLocked: false, procChoice: choice ?? "none", procChoiceLocked: false, procStat: "any", procDice: "any", procAction: "any", procCondition: "",
      stackMax: Math.max(5, stack), positive: "", negative: "", macro: { uuid: "" },
    };
    if (!doc) {
      const text = homebrewed.get(norm(e.name)) ?? (match.off && { cost: Math.abs(Number(match.off.system.cost)) || 0, html: true, positive: match.off.system.positive, negative: match.off.system.negative })
        ?? [...HOSTS[host], host].map((type) => SHEET_TEXTS[`${type}/${norm(e.name)}`]).find(Boolean);
      if (text) {
        entry.cost = text.cost;
        for (const side of ["positive", "negative"]) entry[side] = text.html ? text[side] ?? "" : html(text[side] || "");
      }
      if (match.off) warn(`${where}: está en ${match.off.label}, que está apagado en este mundo. Queda con su texto, sin automatizar.`);
      else if (!match.options) warn(`${where}: no está en ningún compendio. ${text ? "Queda con el texto de la ficha, para resolver a mano" : "Queda solo el nombre: la ficha no trae su texto"}.`);
      return entry;
    }

    const s = doc.system;
    const script = String(s.easyEffects ?? "");
    const code = script.replace(/^\s*#.*$/gm, "");
    Object.assign(entry, {
      effectUuid: doc.uuid, easyEffectsTemplate: script, name: doc.name, cost: Math.abs(Number(s.cost) || 0), appliesTo: s.appliesTo, canPositive: s.canPositive !== false, canNegative: s.canNegative !== false,
      allowModeToggle: s.canPositive !== false && s.canNegative !== false, procOn: s.procOn ?? "alwaysActive", procStat: s.procStat ?? "any", procDice: s.procDice ?? "any", procAction: s.procAction ?? "any",
      procCondition: s.procCondition ?? "", procChoiceLocked: s.procChoiceLocked ?? false, stackMax: Math.max(Number(s.stackMax) || 5, stack), positive: s.positive ?? "", negative: s.negative ?? "", macro: { uuid: s.macro?.uuid ?? "" },
    });
    // Los que solo existen en negativo pueden venir con stacks positivos.
    if (!negative && s.canPositive === false && s.canNegative !== false) entry.mode = "negative";
    if (negative && s.canNegative === false) warn(`${where}: la ficha lo tiene en negativo, pero el efecto no lo admite.`);
    if (stack > (Number(s.stackMax) || 5)) warn(`${where}: tiene ${stack} stacks y el máximo es ${s.stackMax}.`);

    const fixed = s.procResult && s.procResult !== "none";
    const usesResult = /\bRESULT\b/.test(code);
    const clash = ["onClash", "onClashResult", "onEitherClashResult"].includes(entry.procOn);
    entry.procResult = fixed ? s.procResult : usesResult || clash ? result ?? "none" : "none";
    entry.procResultLocked = s.procResultLocked ?? (clash && !!fixed);
    entry.procChoice = s.procChoice && s.procChoice !== "none" ? s.procChoice : choice ?? "none";
    const does = [effectText(entry[entry.mode], stack)].filter(Boolean).map((text) => `Qué hace: ${text}`);
    if (usesResult && entry.procResult === "none") {
      entry.procResult = ask(`${key}/resultado`, { ...about(entry.mode, does), label: "¿Se aplica al ganar o al perder el clash?", options: [["", "Sin elegir (no se automatiza)"], ["win", "Clash Win"], ["lose", "Clash Lose"]] }) || "none";
    }
    if (entry.procChoice === "none" && code.split("\n").some((line) => /\bCHOICE\b/.test(line) && !/^\s*\[/.test(line))) {
      entry.procChoice = ask(`${key}/tirada`, { ...about(entry.mode, does), label: "¿Vale para atacar o para defender?", options: [["", "Sin elegir (no se automatiza)"], ["attack", "Attack"], ["defense", "Defense"]] }) || "none";
    }
    return entry;
  }

  /** Objeto de Foundry a partir de uno de la ficha, o null si no se puede importar. */
  async function buildItem(item, context) {
    const { catalog, warn } = context;
    const { type, mystery } = item;
    const lines = [item.text];
    const flags = { sheet: { slot: item.slot } };
    if (mystery) Object.assign(flags, { section: "ego", mystery });
    if (item.points?.[0] > 0 && item.points[1] > item.points[0]) warn(`${item.name}: usa ${item.points[1]} puntos y el máximo es ${item.points[0]}.`);

    let data;
    let before = "";
    const rank = Math.max(0, item.rank ?? 0);
    const oneDamage = (none) => {
      if (item.damage.length > 1) { lines.push(`Tipos de daño: ${item.damage.join(", ")}.`); warn(`${item.name}: tiene más de un tipo de daño y Foundry guarda uno. Queda ${item.damage[0]}.`); }
      return item.damage[0] ?? none;
    };
    const formOf = (slot, text, fallback) => {
      if (!text) return { base: fallback, id: "" };
      const form = matchForm(slot, text, item.ranged);
      if (!form) { warn(`${item.name}: no reconozco «${text}». Queda ${fallback}.`); lines.push(`Forma en la ficha: ${text}.`); }
      const kind = item.ranged ? "ranged" : "melee";
      if (form && type === "weapon" && NOT_FOR[kind].has(form.base)) {
        warn(`${item.name}: «${text}» no sirve para un arma ${kind}. Queda ${fallback}.`);
        lines.push(`Forma en la ficha: ${text}.`);
        return { base: fallback, id: "" };
      }
      if (/\(.+\/.+\)/.test(text)) lines.push(`Forma: ${text}.`);
      return form ?? { base: fallback, id: "" };
    };

    if (type === "weapon") {
      const [form, hand] = [formOf("form", item.form, item.ranged ? "lowCaliber" : "small"), formOf("hand", item.hand, "off1h")];
      flags.forms = { form: form.id, hand: hand.id };
      if (item.ammo) lines.push(`Munición: ${item.ammo}.`);
      data = { type, img: ICONS.weapon, system: { weaponType: item.ranged ? "ranged" : "melee", damageType: oneDamage("none"), formProperty: form.base, handProperty: hand.base } };
    } else if (type === "outfit") {
      const form = formOf("outfit", item.form, "none");
      flags.forms = { outfit: form.id };
      const resistances = Object.fromEntries(Object.entries(item.resistances).map(([pool, types]) => [pool, Object.fromEntries(Object.entries(types).map(([kind, text]) =>
        [kind, RESISTANCES[Number(text.match(/x\s*([\d.]+)/i)?.[1] ?? 1)] ?? "normal"]))]));
      data = { type, img: ICONS.outfit, system: { outfitProperty: form.base, resistances } };
    } else if (type === "tool") {
      const use = { consumable: "consumable", reusable: "reusable" }[norm(item.use)] ?? "none";
      const kind = { applied: "applied", standalone: "standalone" }[norm(item.applied)] ?? "market";
      if (kind === "applied") lines.push("Applied: falta elegir en la ventana del objeto si se aplica a un arma o a un outfit.");
      data = { type, img: ICONS.tool, system: { form: use, toolKind: kind, handProperty: { onehanded: "oneHanded", twohanded: "twoHanded" }[norm(item.hand)] ?? "handless", damageType: oneDamage(""), allowUse: use === "consumable", inventoryTag: item.tag ?? "tool", quantity: item.quantity ?? 1 } };
      if (mystery) data.system.compact = true;
    } else if (type === "augment") {
      if (item.kind && !/^others?$/i.test(item.kind)) lines.push(`Tipo: ${item.kind}.`);
      if (item.parts?.length) {
        lines.push(...item.parts.map(([label, n]) => `${label}: ${n}`));
        warn(`${item.name}: tiene ${mystery ? "funciones" : "partes"} con puntos que Foundry no calcula. Quedan en su descripción.`);
      }
      const template = mystery ? catalog.items.get(norm("Manifested Mystery"))?.find((t) => t.active) : null;
      data = { type, img: template?.img ?? ICONS.augment, system: { active: !mystery } };
    } else if (type === "skill") {
      const innate = /^innate:/i.test(item.kind);
      const kind = SKILLS[norm(item.kind.replace(/^innate:/i, ""))];
      if (!kind && item.kind) warn(`${item.name}: no reconozco el tipo «${item.kind}». Queda como Attack.`);
      if (/^action$/i.test(item.kind)) { lines.push("Tipo en la ficha: Action."); warn(`${item.name}: el sistema no tiene skills de tipo Action. Queda como Stat.`); }
      data = { type, img: ICONS[kind ?? "attack"], system: { skillType: kind ?? "attack", innate, lightCost: Math.max(1, item.light) } };
    } else if (type === "awakened") {
      const template = catalog.items.get(norm(`Awakened Mystery: ${AWAKENED[norm(item.kind)] ?? ""}`))?.find((t) => t.active);
      if (!template) { warn(`${item.name}: ${AWAKENED[norm(item.kind)] ? "falta la plantilla de Maxo's (¿está apagado?)" : `no hay plantilla para «${item.kind || "sin tipo"}»`}. No se importa.`); return null; }
      lines.push(`SP: ${item.sp || 10}.`);
      if (item.sp && item.sp !== 10) warn(`${item.name}: cuesta ${item.sp} SP y el módulo no lo cobra solo.`);
      before = String(template.system.easyEffects ?? "").trim();
      const { description: _d, effects: _e, slug: _s, easyEffects: _x, ...system } = structuredClone(template.system);
      data = { type: template.type, img: template.img, system };
      if (template.type === "weapon") data.system.damageType = oneDamage("none");
    } else {
      // Inventario: el objeto del compendio si existe; si no, uno con el texto de la ficha.
      const found = (catalog.items.get(norm(item.name)) ?? []).find((t) => t.active && (t.type === "tool" || t.type === "ammunition"));
      if (item.attachment) lines.push("Attachment.");
      const { description = "", effects = [], easyEffects = "", slug: _s, ...system } = structuredClone(found?.system ?? { form: "none", toolKind: "market", handProperty: "handless", rank: 0 });
      data = { type: found?.type ?? "tool", img: found?.img ?? ICONS.tool, system: { ...system, quantity: item.quantity } };
      if (data.type === "tool") data.system.inventoryTag = item.tag; else data.system.inventoryPool = item.tag === "stock" ? "stock" : "tool";
      return finish({ name: found?.name ?? item.name, ...data, system: { ...data.system, description: `${description}${html(lines.filter(Boolean).join("\n"))}`, effects: list(effects), easyEffects } });
    }

    const effects = item.effects.map((e) => buildEffect(e, item, type === "awakened" ? "awakened" : type, context));
    // Los "Estado+" miran lo que ya se aplico en el clash: van despues de los que aplican el estado.
    effects.sort((a, b) => a.name.endsWith("+") - b.name.endsWith("+"));
    const script = await sys.script(effects);
    return finish({ name: item.name, ...data, system: { ...data.system, rank, description: html(lines.filter(Boolean).join("\n")), effects, easyEffects: [before, script].filter(Boolean).join("\n\n") } });

    function finish(result) {
      result.flags = { [moduleId]: flags };
      flags.sheet.hash = fingerprint(result, moduleId);
      return result;
    }
  }

  /** Datos del personaje por su ruta en Foundry. Las Techniques y lo demas sin equivalente van a las notas. */
  function buildFields(sheet) {
    const fields = { "system.attributes.level.value": sheet.level, "system.attributes.xp.value": sheet.xp };
    if (sheet.name) fields.name = sheet.name;
    for (const [key, value] of Object.entries(sheet.abilities)) fields[`system.abilities.${key}.value`] = value;
    for (const [key, value] of Object.entries(sheet.bio ?? {})) fields[`system.details.biography.${key}`] = value;
    if (sheet.loose.length) {
      const notes = "system.details.biography.notes";
      fields[notes] = [fields[notes], ...sheet.loose.map(([title, texts]) => `— ${title} —\n${texts.join("\n")}`)].filter(Boolean).join("\n\n");
    }
    return fields;
  }

  function checkPools(sheet, warn) {
    const { for: fort, pru, cha } = sheet.abilities;
    const rank = sys.rank(sheet.level);
    if (sheet.rank && sheet.rank !== rank) warn(`La ficha dice Rank ${sheet.rank}; con nivel ${sheet.level} Foundry calcula ${rank}.`);
    const formulas = { cr: 15 + pru * 3, maxos1: 15 + rank * 3 + pru * 3, maxos2: 15 + pru * 6 };
    const { value, options } = sys.sanity();
    const balanced = norm(sheet.items.find((i) => i.type === "outfit")?.form) === "balanced" ? 1 : 0;
    const expected = { hp: 64 + fort * 8 + rank * 32, st: 20 + cha * 4 + rank * 4, sp: formulas[value] ?? formulas.cr, light: 3 + rank + balanced };
    for (const [pool, label] of [["hp", "HP"], ["st", "ST"], ["sp", "SP"], ["light", "Light"]]) {
      const wanted = sheet.max[pool];
      if (wanted === null || wanted === expected[pool]) continue;
      const other = pool === "sp" && Object.keys(formulas).find((id) => formulas[id] === wanted);
      warn(`${label} máximo: ${wanted} en la ficha, ${expected[pool]} en Foundry (sin contar el equipo).${other && options[other] ? ` Coincide si el GM elige «${options[other]}» en la configuración del sistema.` : ""}`);
    }
  }

  /**
   * Todo lo que hay que hacer para importar, sin tocar nada. answers son las respuestas ya dadas.
   * Devuelve { names, questions, warnings, fields, create, update, remove, kept, statuses, now, flags }.
   */
  async function plan({ sheet, catalog, actor = null, type = "character", source = {}, answers: given = null }) {
    const saved = own(actor, moduleId).sheet ?? null;
    const answers = { ...Object.fromEntries(saved?.answers ?? []), ...given };
    const imported = Object.fromEntries(saved?.fields ?? []);
    const used = {};
    const questions = [];
    const warnings = [];
    const warn = (text) => { if (!warnings.includes(text)) warnings.push(text); };
    const counts = {};
    const ask = (key, { options, initial = "", ...question }) => {
      counts[key] = (counts[key] ?? 0) + 1;
      const id = counts[key] > 1 ? `${key}/${counts[key]}` : key;
      const value = options.some(([option]) => option === answers[id]) ? answers[id] : initial;
      questions.push({ id, ...question, options, value });
      if (value !== "" || given?.[id] !== undefined) used[id] = value;
      return value;
    };
    /** Las preguntas sobre cambios se hacen cada vez: la respuesta vieja no sirve para un cambio nuevo. */
    const askNow = (id, question) => {
      const value = given?.[id] ?? question.initial;
      questions.push({ id, ...question, value });
      return value;
    };
    const context = { catalog, homebrewed: new Map(sheet.homebrewed.map((e) => [norm(e.name), e])), ask, warn };
    checkPools(sheet, warn);
    for (const text of sheet.notices ?? []) warn(text);
    for (const [title] of sheet.loose) warn(`${title}: el sistema no tiene esa sección. Queda en Notes, en la Bio.`);

    // Lo que la ficha dejo sin nombre: se pide, y si no se escribe nada queda el generico ("Arma 1").
    const names = [];
    const askName = (id, label, fallback) => {
      const value = String(answers[id] ?? "").trim();
      names.push({ id, label, placeholder: fallback, value });
      if (value) used[id] = value;
      return value || fallback;
    };
    const fields = buildFields(sheet);
    if (!sheet.name && !actor) fields.name = askName("nombre/personaje", "Personaje", "Personaje importado");
    const named = sheet.items.map((item) => {
      if (!item.unnamed) return item;
      const before = [...(actor?.items ?? [])].find((i) => own(i, moduleId).sheet?.slot === item.slot);
      const hint = item.effects.map((e) => `${e.name} ${e.stack}`).join(", ") || flatten(item.text) || item.form || item.damage?.join(", ");
      return { ...item, key: item.name, name: askName(`nombre/${item.slot}`, `${item.name}${hint ? ` (${hint.slice(0, 80)})` : ""}`, before?.name ?? item.name) };
    });

    // Un objeto del inventario con el nombre de una Tool de la ficha es esa misma Tool.
    const tools = new Map(named.filter((i) => i.type === "tool").map((i) => [norm(i.name), i]));
    const wanted = named.filter((i) => i.type !== "inventory" || !tools.has(norm(i.name))).map((i) => {
      const bag = i.type === "tool" && named.find((o) => o.type === "inventory" && norm(o.name) === norm(i.name));
      return bag ? { ...i, tag: bag.tag, quantity: bag.quantity, text: [i.text, bag.text].filter(Boolean).join("\n") } : i;
    });
    const target = actor ?? { type, items: [], flags: {} };
    const incoming = [];
    for (const item of wanted) {
      const data = await buildItem(item, context);
      if (!data) continue;
      const why = sys.denied(data, target);
      if (why) { warn(`${data.name}: no se importa porque el personaje ${why}.`); continue; }
      incoming.push(data);
    }

    // ── Objetos ──
    const existing = [...(actor?.items ?? [])].filter((i) => i.type !== "status").map((i) => ({ item: i, data: i._source ?? i, sheet: own(i, moduleId).sheet }));
    const left = new Set(existing);
    const pairs = new Map();
    const pair = (test) => { for (const data of incoming) if (!pairs.has(data)) { const hit = [...left].find((e) => test(data, e)); if (hit) { pairs.set(data, hit); left.delete(hit); } } };
    const slot = (data) => own(data, moduleId).sheet.slot;
    pair((d, e) => e.sheet && e.item.type === d.type && norm(e.data.name) === norm(d.name));
    pair((d, e) => e.sheet && e.item.type === d.type && e.sheet.slot === slot(d));
    pair((d, e) => !e.sheet && e.item.type === d.type && norm(e.data.name) === norm(d.name));

    const [create, update, remove, kept] = [[], [], [], []];
    const adopt = [["sheet", "Reemplazarlo por el de la ficha"], ["keep", "Dejar el que está"], ["both", "Tener los dos"]];
    const both = [["keep", "Dejar el de Foundry"], ["sheet", "Usar el de la ficha"]];
    for (const data of incoming) {
      const match = pairs.get(data);
      if (!match) { create.push(data); continue; }
      const { item } = match;
      const next = own(data, moduleId).sheet.hash;
      const now = fingerprint(match.data, moduleId);
      if (!match.sheet) {
        const answer = askNow(`objeto/${item.id}`, { label: `${item.name}: el personaje ya tiene uno que no vino de la ficha.`, options: adopt, initial: "sheet" });
        if (answer === "both") { create.push(data); kept.push(item.name); continue; }
        if (answer === "keep") { kept.push(item.name); continue; }
      } else if (now !== match.sheet.hash && now !== next) {
        const answer = askNow(`objeto/${item.id}`, { label: `${item.name}: se editó en Foundry${next === match.sheet.hash ? "" : " y también cambió en la ficha"}.`, options: both, initial: "keep" });
        if (answer === "keep") { kept.push(item.name); continue; }
      } else if (now === next && match.sheet.hash === next && match.sheet.slot === slot(data)) { kept.push(item.name); continue; }
      const { equipped: _q, active: _a, quantity: _n, usesRemaining: _u, ...system } = data.system;
      system.easyEffects = sys.join(String(match.data.system?.easyEffects ?? ""), data.system.easyEffects);
      update.push({ _id: item.id, name: data.name, system, flags: data.flags });
    }
    for (const { item, data, sheet: mark } of left) {
      if (!mark) { kept.push(item.name); continue; }
      const edited = fingerprint(data, moduleId) !== mark.hash;
      if (edited && askNow(`borrar/${item.id}`, { label: `${item.name}: ya no está en la ficha, pero se editó en Foundry.`, options: [["keep", "Conservarlo"], ["sheet", "Borrarlo"]], initial: "keep" }) === "keep") { kept.push(item.name); continue; }
      remove.push({ id: item.id, name: item.name });
    }
    // Lo nuevo entra equipado solo si el personaje no tenia nada puesto.
    const worn = (kind) => existing.some((e) => e.item.type === kind && e.data.system?.equipped);
    const hands = { off2h: 2, def2h: 2 };
    let free = worn("weapon") ? 0 : 2;
    let naked = !worn("outfit");
    for (const data of create) {
      const { section, forms } = own(data, moduleId);
      if (data.type === "outfit") { data.system.equipped = naked; naked = false; }
      if (data.type === "weapon") {
        const takes = FORMS.hand[forms?.hand]?.handless ? 0 : hands[data.system.handProperty] ?? 1;
        data.system.equipped = own(data, moduleId).mystery !== "awakened" && free > 0 && takes <= free;
        if (data.system.equipped) free -= takes;
      }
      if (data.type === "tool") data.system.equipped = data.system.handProperty === "handless" && !section;
    }

    // ── Datos del personaje ──
    const changes = {};
    const prints = {};
    const text = (value) => String(value ?? "").replace(/\r\n?/g, "\n").trim();
    const replaced = [];
    for (const [path, value] of Object.entries(fields)) {
      const before = actor ? read(actor._source ?? actor, path) : undefined;
      const print = imported[path];
      prints[path] = hash(text(value));
      if (!actor) { changes[path] = value; continue; }
      if (text(before) === text(value)) continue;
      if (print === undefined) {
        if (text(value) === "") { delete prints[path]; continue; }
        if (!["", "0"].includes(text(before))) replaced.push(FIELDS[path]);
      } else if (hash(text(before)) !== print) {
        const answer = askNow(`dato/${path}`, { label: `${FIELDS[path]}: se cambió en Foundry${print === prints[path] ? "" : " y también en la ficha"}.`, options: both, initial: "keep" });
        if (answer === "keep") { prints[path] = print; continue; }
      }
      changes[path] = value;
    }
    if (replaced.length) warn(`Se reemplaza lo que el personaje ya tenía en: ${replaced.join(", ")}.`);

    // ── Estados: solo al crear ──
    const statuses = [];
    if (!actor) for (const status of sheet.statuses) {
      const found = catalog.statuses.get(norm(status.name))?.find((s) => s.active);
      if (found) statuses.push({ name: found.name, stacks: status.stacks }); else warn(`Estado ${status.name} ×${status.stacks}: no está en los compendios activos. No se aplica.`);
    }
    return { names, questions, warnings, fields: changes, create, update, remove, kept, statuses, now: actor ? null : sheet.now, flags: { ...source, answers: Object.entries(used), fields: Object.entries({ ...imported, ...prints }) } };
  }

  return { plan, buildItem, buildEffect };
}

// ── Ventana ──────────────────────────────────────────────────────────────────

function el(tag, { class: className, text, on = {}, ...attributes } = {}, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  for (const [name, value] of Object.entries(attributes)) if (value !== false && value !== undefined) node.setAttribute(name, value === true ? "" : value);
  for (const [name, fn] of Object.entries(on)) node.addEventListener(name, fn);
  node.append(...children.filter(Boolean));
  return node;
}

/**
 * ui: dialog({ title, content, ok, wide, submit }) abre una ventana con ese nodo y devuelve lo que devuelva submit (o null si se cierra);
 * catalog(), canCreate(tipo), imagePicker() (null si no puede elegir archivos), notify(texto) y save({ actor, type, img, plan }), que guarda.
 */
export function createImporter(sys, ui) {
  const builder = createBuilder(sys);

  const row = (label, node, hint) => el("div", { class: "form-group" }, el("label", { text: label }), el("div", { class: "form-fields" }, node), hint && el("p", { class: "hint", text: hint }));
  const select = (options, value, change) => el("select", { on: { change: (event) => change?.(event.target.value) } }, ...options.map(([id, text]) => el("option", { value: id, text, selected: id === value })));

  /** Primera ventana: de donde sale la ficha. Devuelve el libro abierto y a que tipo de actor va, o null. */
  async function askSource(actor) {
    const saved = own(actor, sys.moduleId).sheet;
    const link = el("input", { type: "url", placeholder: "https://docs.google.com/spreadsheets/d/…", value: saved?.id ? `https://docs.google.com/spreadsheets/d/${saved.id}/edit` : "" });
    const file = el("input", { type: "file", accept: ".xlsx" });
    const kind = select([["character", "Personaje"], ["npc", "Enemigo"]].filter(([id]) => ui.canCreate(id)), "character");
    const content = el("div", { class: "pmhb-import" },
      row("Link de la ficha", link, "Tiene que estar compartida con «Cualquier persona con el enlace»."),
      row("O archivo de Excel", file, "En Google Sheets: Archivo > Descargar > Microsoft Excel (.xlsx)."), !actor && row("Crear como", kind));
    return ui.dialog({ title: actor ? `Importar ficha: ${actor.name}` : "Importar ficha", content, ok: "Leer la ficha", submit: async () => {
      const picked = file.files[0];
      const book = picked ? await openFile(await picked.arrayBuffer()) : await openLink(link.value);
      return { book, type: actor?.type ?? kind.value };
    } });
  }

  /** Si hay varias hojas de personaje o de Bio, pregunta cuales. */
  async function askTabs(book, actor) {
    const { chars, bios, char, bio } = pickTabs(book);
    if (!char) throw new SheetError("No encuentro ninguna hoja de personaje (CharSheet) en ese documento.");
    const saved = own(actor, sys.moduleId).sheet;
    const known = (tabs, name) => tabs.find((t) => t.name === name)?.key;
    const picked = { char: known(chars, saved?.char) ?? char.key, bio: known(bios, saved?.bio) ?? bio?.key ?? "" };
    if (chars.length === 1 && bios.length <= 1) return picked;
    const names = (tabs) => tabs.map((t) => [t.key, t.name]);
    const content = el("div", { class: "pmhb-import" }, row("Hoja del personaje", select(names(chars), picked.char, (value) => { picked.char = value; })),
      row("Hoja de Bio", select([["", "Ninguna"], ...names(bios)], picked.bio, (value) => { picked.bio = value; })));
    return ui.dialog({ title: "¿Qué hojas importar?", content, ok: "Seguir", submit: () => picked });
  }

  const names = (items) => { const total = new Map(); for (const { name } of items) total.set(name, (total.get(name) ?? 0) + 1); return [...total].map(([name, n]) => (n > 1 ? `${name} ×${n}` : name)).join(", "); };
  function preview(sheet, plan, answer, rename = answer) {
    const line = (label, text) => text && el("p", {}, el("strong", { text: `${label}: ` }), text);
    const groups = Object.entries(TYPE_NAMES).map(([type, label]) => line(label, names(plan.create.filter((i) => i.type === type)))).filter(Boolean);
    const section = (title, ...children) => children.some(Boolean) && el("fieldset", {}, el("legend", { text: title }), ...children);
    const changed = Object.keys(plan.fields).map((path) => FIELDS[path]);
    const a = sheet.abilities;
    const first = plan.now !== null;
    return el("div", { class: "pmhb-import-preview" },
      section(plan.fields.name || sheet.name || "Personaje", el("p", { text: `Nivel ${sheet.level} (${sheet.exp} EXP) · Fortitude ${a.for}, Prudence ${a.pru}, Justice ${a.jus}, Charm ${a.cha}, Insight ${a.ins}, Temperance ${a.tem}` }),
        !first && line("Datos que cambian", changed.join(", ")), first && line("Estados", plan.statuses.map((s) => `${s.name} ${s.stacks}`).join(", "))),
      section(first ? "Objetos" : "Objetos nuevos", ...groups),
      section("Objetos que ya tiene", line("Se actualizan", names(plan.update)), line("Se borran", names(plan.remove)), line("No se tocan", names(plan.kept.map((name) => ({ name }))))),
      section("Sin nombre en la ficha", plan.names.length > 0 && el("p", { class: "hint", text: "Escribí cómo se llaman. Lo que dejes vacío queda con el nombre en gris." }),
        ...plan.names.map((n) => el("div", { class: "pmhb-import-question" }, el("label", { text: n.label }), el("input", { type: "text", value: n.value, placeholder: n.placeholder, on: { input: (event) => rename(n.id, event.target.value) } })))),
      section("Para decidir", ...plan.questions.map((q) => el("div", { class: "pmhb-import-question" }, q.title && el("strong", { text: q.title }), ...(q.context ?? []).map((text) => el("p", { class: "hint", text })), el("label", { text: q.label }), select(q.options, q.value, (value) => answer(q.id, value))))),
      section(`Para revisar (${plan.warnings.length})`, plan.warnings.length > 0 && el("ul", {}, ...plan.warnings.map((text) => el("li", { text })))));
  }

  async function open(actor = null) {
    const source = await askSource(actor);
    if (!source) return null;
    const { book, type } = source;
    const tabs = await askTabs(book, actor);
    if (!tabs) return null;
    ui.notify("Leyendo la ficha…");
    const [sheet, catalog] = await Promise.all([readCharacter(book, tabs), ui.catalog()]);
    const name = (key) => book.tabs.find((t) => t.key === key)?.name ?? null;
    const answers = {};
    const make = () => builder.plan({ sheet, catalog, actor, type, answers, source: { id: book.id ?? own(actor, sys.moduleId).sheet?.id ?? null, char: name(tabs.char), bio: name(tabs.bio) } });
    let plan = await make();
    const body = el("div", { class: "pmhb-import" });
    const draw = () => body.replaceChildren(preview(sheet, plan, async (id, value) => { answers[id] = value; plan = await make(); draw(); },
      // Sin redibujar: se perderia el cursor.
      (id, value) => { answers[id] = value; }));
    draw();
    const image = actor ? null : ui.imagePicker();
    const content = el("div", {}, image && row("Imagen (opcional)", image, "El retrato de Google Sheets es un dibujo pegado y no se puede leer."), body);
    // Se vuelve a calcular al confirmar: el personaje pudo cambiar con la ventana abierta.
    return ui.dialog({ title: actor ? `Actualizar ${actor.name}` : "Revisar antes de importar", content, wide: true, ok: actor ? "Actualizar" : "Importar",
      submit: async () => ui.save({ actor, type, img: image?.value || null, plan: await make() }) });
  }

  return { open, builder, preview };
}
