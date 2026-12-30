/**
 * Arma el modulo en la carpeta de salida y lo valida. Se ejecuta con build.ps1, que usa el Node
 * y las librerias que trae Foundry.
 *
 *   build.cjs <carpeta app de Foundry> <carpeta del sistema> <salida | --srd-index>
 *   build.cjs <carpeta app de Foundry> <carpeta del sistema> --capture <modulo instalado>
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { pathToFileURL } = require("url");

const [appDir, systemDir, output, installed] = process.argv.slice(2);
const { baseScripts, cellFor, isAutomated, loadHandwritten, loadManual, loadNotes, legend, noteFor } = require("./auto.cjs");
const { buildActors } = require("./actors.cjs");
const { loadImages, capture, kindOf } = require("./images.cjs");
/** El sistema 0.2.0 usa "foundry" al cargarse; aca solo hacen falta sus funciones de texto. */
const anything = () => new Proxy(function () {}, {
  get: (_, key) => (key === Symbol.toPrimitive ? () => "" : key === "prototype" ? {} : anything()), apply: () => anything(), construct: () => ({}),
});
for (const name of ["foundry", "CONFIG", "CONST", "Hooks"]) globalThis[name] ??= anything();
const { ClassicLevel } = require(path.join(appDir, "node_modules", "classic-level"));

const ROOT = path.resolve(__dirname, "..");
const SRC = path.join(ROOT, "src");
const manifest = readJson(path.join(ROOT, "module.json"));
const systemManifest = readJson(path.join(systemDir, "system.json"));
const DIST = path.join(output, manifest.id);
const HOMEBREWS = [
  { id: "overclaw", title: "OverCLAW", author: "Team overCLAW" },
  { id: "boi", title: "Boi's Homebrew", author: "Boi" },
  { id: "maxo", title: "Maxo's Abnormal Mystery Research", author: "Sygian Maksym" },
];
const images = loadImages(ROOT, manifest.id);
const TEMPLATE = readJson(path.join(systemDir, "template.json"));
/** Imagen por defecto de los Mystery. La pestaña E.G.O usa la misma para los Permanent. */
const EGO_IMG = "systems/projectmoonttrpg/assets/icons/limbus_assets/Basic%20Effects/Sinking/The%20Uninvited.webp";
const STATUS_ICONS = "systems/projectmoonttrpg/assets/icons/Statuses";

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
}

/** ID estable de 16 caracteres: el mismo contenido conserva su UUID entre builds. */
function makeId(seed) {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const hash = crypto.createHash("sha256").update(seed).digest();
  return Array.from(hash.subarray(0, 16), (b) => chars[b % chars.length]).join("");
}

function slug(text) {
  return text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

const stats = {
  coreVersion: "14.371",
  systemId: "projectmoonttrpg",
  systemVersion: systemManifest.version,
  createdTime: 0,
  modifiedTime: 0,
  lastModifiedBy: null,
};

class Pack {
  constructor(name, type) {
    this.name = name;
    this.type = type;
    this.records = new Map();
    this.sort = 0;
  }

  put(key, doc) {
    if (this.records.has(key)) throw new Error(`${this.name}: ID repetido ${key} (${doc.name})`);
    this.records.set(key, doc);
  }

  folder(names) {
    let parent = null;
    let trail = "";
    for (const name of names) {
      trail += `/${name}`;
      const _id = makeId(`${this.name}/folder${trail}`);
      if (!this.records.has(`!folders!${_id}`)) {
        this.put(`!folders!${_id}`, {
          _id, name, type: this.type, folder: parent, sorting: "m", sort: this.sort += 100,
          color: null, description: "", flags: {}, _stats: stats,
        });
      }
      parent = _id;
    }
    return parent;
  }

  item(uid, { name, type, img, folder = [], system, flags = {} }) {
    const _id = makeId(`${this.name}/${uid}`);
    this.put(`!items!${_id}`, {
      _id, name, type, img, system, effects: [], folder: this.folder(folder), sort: this.sort += 100,
      ownership: { default: 0 }, flags, _stats: stats,
    });
  }

  actor(_id, doc, items) {
    this.put(`!actors!${_id}`, { ...doc, items: items.map((i) => i._id) });
    for (const item of items) this.put(`!actors.items!${_id}.${item._id}`, item);
  }

  journal(name, pages) {
    const _id = makeId(`${this.name}/${name}`);
    const pageIds = pages.map((page, i) => {
      const pageId = makeId(`${this.name}/${name}/${page.name}`);
      this.put(`!journal.pages!${_id}.${pageId}`, {
        _id: pageId, name: page.name, type: "text", title: { show: true, level: 1 },
        text: { format: 1, content: page.content }, sort: (i + 1) * 100000,
        ownership: { default: -1 }, flags: {}, system: {}, _stats: stats,
      });
      return pageId;
    });
    this.put(`!journal!${_id}`, {
      _id, name, pages: pageIds, folder: null, sort: 0, ownership: { default: 0 }, flags: {}, _stats: stats,
    });
  }

  async write() {
    const db = new ClassicLevel(path.join(DIST, "packs", this.name), { keyEncoding: "utf8", valueEncoding: "json" });
    await db.open();
    await db.batch([...this.records].map(([key, value]) => ({ type: "put", key, value })));
    await db.compactRange("!", "~");
    let count = 0;
    for await (const _ of db.keys()) count++;
    await db.close();
    if (count !== this.records.size) throw new Error(`${this.name}: se escribieron ${count} de ${this.records.size}`);
    return count;
  }
}

/** Automatizacion opcional: src/<homebrew>/ee/<tipo>/<slug>.ee */
function loadScripts(homebrew, kind) {
  const dir = path.join(SRC, homebrew, "ee", kind);
  if (!fs.existsSync(dir)) return new Map();
  return new Map(fs.readdirSync(dir).filter((f) => f.endsWith(".ee"))
    .map((f) => [f.slice(0, -3), fs.readFileSync(path.join(dir, f), "utf8").replace(/\r\n/g, "\n").trim()]));
}

const statusCell = (id, name, script) => [noteFor(id, `status/${name}`, !!script), legend(script ?? ""), script].filter(Boolean).join("\n");

function base(author, name, source, description = "") {
  return {
    name: "", description, slug: slug(name), homebrewDependencies: [], subtype: "regular", subsubtype: "regular",
    homebrew: { author, source },
  };
}

function statusIcon(icon) {
  if (!icon) return "icons/svg/aura.svg";
  const file = path.join(systemDir, "assets", "icons", "Statuses", `${icon}.webp`);
  if (!fs.existsSync(file)) throw new Error(`Falta el icono de estado ${file}`);
  return `${STATUS_ICONS}/${encodeURIComponent(icon)}.webp`;
}

/** Compendios de un homebrew a partir de src/<id>/. Los estados y los objetos son opcionales. */
function buildHomebrew({ id, title, author }) {
  const read = (file, missing) => {
    const full = path.join(SRC, id, file);
    return missing && !fs.existsSync(full) ? missing : readJson(full);
  };
  const statusData = read("statuses.json", []);
  const icons = new Map(readJson(path.join(SRC, "srd-index.json")).statusIcons);
  for (const s of statusData) icons.set(s.name, images.find(id, "estados", s.name) ?? s.img ?? statusIcon(s.icon));

  /** Icono del primer estado que menciona el efecto; si no hay, uno segun donde se aplica. */
  const effectIcon = (e) => {
    const linked = `${e.positive} ${e.negative}`.match(/\[\[\/status ([^\]]+)\]\]/)?.[1];
    return icons.get(linked) ?? {
      weapon: "icons/svg/sword.svg", outfit: "icons/svg/shield.svg",
      augment: "icons/svg/upgrade.svg", skill: "icons/svg/lightning.svg",
    }[e.appliesTo];
  };

  const unused = new Set();
  const take = (scripts, name) => { unused.delete(slug(name)); return scripts.get(slug(name)) ?? ""; };

  const statuses = new Pack(`${id}-statuses`, "Item");
  const statusScripts = loadScripts(id, "status");
  for (const k of statusScripts.keys()) unused.add(k);
  for (const s of statusData) {
    statuses.item(s.uid, {
      name: s.name, type: "status", img: icons.get(s.name),
      system: {
        ...base(author, s.name, title, s.description), stacks: 1, stackMax: s.stackMax, priority: 5, pending: false,
        arrival: "", shelved: false, origin: "", showHoverDetails: true,
        proc: {
          turnStart: false, startOfRound: false, endOfRound: false, actionOrReaction: false, attackerBurst: false,
          onHitWhenActorHas: false, onHitWhenTargetHas: false, alwaysActive: false, skillEffect: false,
        },
        reduceStatus: { type: "none", blocks: [] }, customNotes: "", easyEffects: statusCell(id, s.name, take(statusScripts, s.name)),
      },
    });
  }

  const effects = new Pack(`${id}-effects`, "Item");
  const effectData = read("effects.json");
  for (const key of loadHandwritten(id).keys()) {
    const matches = effectData.filter((e) => `${e.appliesTo}/${e.name}` === key).length;
    if (matches !== 1) throw new Error(`${id}/ee/effects.ee: "${key}" coincide con ${matches} efectos`);
  }
  const known = new Set([...statusData.map((s) => `status/${s.name}`), ...effectData.map((e) => `${e.appliesTo}/${e.name}`), "skill/[Lodge] *"]);
  for (const [file, keys] of [["externo", loadNotes(id).keys()], ["manual", loadManual(id).keys()]]) {
    for (const key of keys) if (!known.has(key)) throw new Error(`${id}/ee/${file}.txt: no existe "${key}"`);
  }
  for (const e of effectData) {
    effects.item(e.uid, {
      name: e.name, type: "effect", img: effectIcon(e), folder: e.folder,
      system: {
        ...base(author, e.name, e.source), cost: e.cost, stackMax: e.stackMax, appliesTo: e.appliesTo,
        subtypeWhitelist: e.subtypeWhitelist, subsubtypeWhitelist: ["regular"], tags: e.tags.map((name) => ({ name })),
        canPositive: e.canPositive, canNegative: e.canNegative, procOn: e.procOn, procResult: e.procResult,
        procResultLocked: e.procResult !== "none", procChoice: e.procChoice, procChoiceLocked: e.procChoice !== "none",
        procStat: "any", procDice: "any", procAction: e.procAction, procCondition: "", positive: e.positive,
        negative: e.negative, macro: { uuid: "" }, customNotes: e.customNotes, easyEffects: cellFor(id, e),
      },
    });
  }

  const items = new Pack(`${id}-items`, "Item");
  for (const i of read("items.json", [])) {
    const common = base(author, i.name, title, i.description);
    if (i.system) {
      const { templates, ...defaults } = structuredClone(TEMPLATE.Item[i.type]);
      const img = i.mystery ? EGO_IMG : { weapon: "icons/svg/sword.svg", skill: "icons/svg/lightning.svg", augment: "icons/svg/upgrade.svg" }[i.type];
      items.item(i.uid, { name: i.name, type: i.type, folder: i.folder, img, system: { ...defaults, ...common, ...i.system },
        flags: i.mystery ? { [manifest.id]: { section: "ego", mystery: i.mystery } } : {} });
      continue;
    }
    items.item(i.uid, {
      name: i.name, type: i.type, folder: i.folder,
      img: i.type === "ammunition" ? "icons/svg/target.svg" : "icons/svg/item-bag.svg",
      system: i.type === "ammunition"
        ? { ...common, ammoType: "standard", damageType: "slash", quantity: 1, inventoryPool: "tool", price: i.price,
          effects: [], easyEffects: "" }
        : { ...common, rank: i.rank, form: i.form, handProperty: "handless", toolKind: "market", applyTo: "",
          challengeStat: "for", quantity: 1, usesMax: 3, usesRemaining: 3, allowUse: false, inventoryTag: "tool",
          slotCost: 1, stackPerSlot: 1, unique: false, compact: false, equipped: false,
          packing: { accepts: "none", capacity: 0, used: 0, free: 0 }, damageType: "", customNotes: "", effects: [],
          easyEffects: "" },
    });
  }

  const journal = new Pack(`${id}-journal`, "JournalEntry");
  journal.journal(id === "overclaw" ? "overCLAW" : title, read("journal.json"));

  if (unused.size) throw new Error(`Scripts sin estado correspondiente: ${[...unused].join(", ")}`);
  return [statuses, effects, items, journal].filter((pack) => pack.records.size);
}

/** Enemigos: usan los efectos del sistema y los de todos los homebrews ya armados. */
async function buildEnemies(homebrew, packs) {
  const { stampEffectEasyEffects } = await import(pathToFileURL(path.join(systemDir, "module", "easy-effects", "sync-from-effects.js")).href);
  const index = new Map();
  const add = (source, uuid, doc) => {
    const key = `${doc.system.appliesTo}/${doc.name}`;
    if (!index.has(key)) index.set(key, { uuid, source, name: doc.name, system: doc.system });
  };
  for (const doc of await readSystemPack("effects-pmttrpg-srd")) {
    if (doc.type === "effect") add("srd", `Compendium.${stats.systemId}.effects-pmttrpg-srd.Item.${doc._id}`, doc);
  }
  for (const { id, title } of HOMEBREWS) {
    const pack = packs.find((p) => p.name === `${id}-effects`);
    for (const [key, doc] of pack.records) {
      if (key.startsWith("!items!")) add(id === homebrew.id ? "srd" : title, `Compendium.${manifest.id}.${pack.name}.Item.${doc._id}`, doc);
    }
  }
  const pack = new Pack(`${homebrew.id}-enemies`, "Actor");
  buildActors(homebrew, {
    root: ROOT, pack, makeId, base, template: TEMPLATE, stats, stamp: stampEffectEasyEffects,
    find: (kind, name) => index.get(`${kind}/${name}`),
  });
  return pack;
}

/** Revisa cada documento con el parser y el template del propio sistema. */
async function validate(packs) {
  const load = (file) => import(pathToFileURL(path.join(systemDir, "module", "easy-effects", file)).href);
  const { parse } = await load("parser.js");
  const { evaluateNumericExpression } = await load("numeric-expr.js");
  const template = TEMPLATE.Item;
  const errors = [];
  const summary = { documentos: 0, scripts: 0, efectosAutomatizados: 0, formulasN: 0, enemigos: 0 };

  for (const pack of packs) {
    for (const [key, doc] of pack.records) {
      if (doc.folder && !pack.records.has(`!folders!${doc.folder}`)) errors.push(`${doc.name}: carpeta inexistente`);
      if (key.startsWith("!actors!")) {
        summary.enemigos++;
        const missing = doc.items.filter((item) => !pack.records.has(`!actors.items!${doc._id}.${item}`));
        if (missing.length) errors.push(`${doc.name}: faltan ${missing.length} objetos`);
      }
      if (!/^!(actors\.)?items!/.test(key)) continue;
      summary.documentos++;
      const allowed = new Set([...Object.keys(template.templates.base), ...Object.keys(template[doc.type])]);
      for (const field of Object.keys(doc.system)) {
        if (!allowed.has(field)) errors.push(`${doc.name}: el sistema no conoce el campo ${field}`);
      }
      for (const field of allowed) {
        if (field !== "templates" && !(field in doc.system)) errors.push(`${doc.name}: falta el campo ${field}`);
      }
      // Las plantillas de efectos se completan al equiparlas: las revisa test.cjs.
      if (["effect", "status"].includes(doc.type) && !doc.system.easyEffects) errors.push(`${doc.name}: la celda de EasyEffects queda vacia`);
      if (doc.type === "effect") { if (!doc.system.easyEffects.startsWith("# Manual")) summary.efectosAutomatizados++; }
      else if (doc.system.easyEffects) {
        summary.scripts++;
        try { parse(doc.system.easyEffects); }
        catch (error) { errors.push(`${doc.name}: ${error.message}`); }
      }
      const text = [doc.system, ...(doc.system.effects ?? [])].map((e) => `${e.positive ?? ""}${e.negative ?? ""}`).join("");
      for (const [, expr] of text.matchAll(/\[([\dN+\-*/ ]*N[\dN+\-*/ ]*)\]/g)) {
        summary.formulasN++;
        if (evaluateNumericExpression(expr, { effectN: 2 }) == null) errors.push(`${doc.name}: no se puede calcular [${expr}]`);
      }
    }
  }
  if (errors.length) throw new Error(`Validacion fallida:\n- ${errors.join("\n- ")}`);
  return summary;
}

async function readSystemPack(name) {
  return (await readPack(path.join(systemDir, "packs", name))).map(([, doc]) => doc);
}

/** Contenido de un compendio como [clave, documento]. Lee una copia: Foundry los bloquea mientras esta abierto. */
async function readPack(from) {
  const tmp = fs.mkdtempSync(path.join(require("os").tmpdir(), "pmttrpg-srd-"));
  for (const f of fs.readdirSync(from)) if (f !== "LOCK") fs.copyFileSync(path.join(from, f), path.join(tmp, f));
  const db = new ClassicLevel(tmp, { keyEncoding: "utf8", valueEncoding: "json" });
  await db.open();
  const docs = await db.iterator().all();
  await db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  return docs;
}

/** Guarda nombres y costos oficiales para que el importador sepa que omitir. */
async function writeSrdIndex() {
  const index = { systemVersion: systemManifest.version, statuses: [], statusIcons: [], effects: [] };
  for (const name of ["status-pmttrpg-srd", "effects-pmttrpg-srd"]) {
    for (const doc of await readSystemPack(name)) {
      if (doc.type === "status") { index.statuses.push(doc.name); index.statusIcons.push([doc.name, doc.img]); }
      if (doc.type === "effect") index.effects.push({ name: doc.name, appliesTo: doc.system.appliesTo, cost: Number(doc.system.cost) });
    }
  }
  index.statuses.sort();
  index.statusIcons.sort((a, b) => a[0].localeCompare(b[0]));
  index.effects.sort((a, b) => a.appliesTo.localeCompare(b.appliesTo) || a.name.localeCompare(b.name));
  fs.writeFileSync(path.join(SRC, "srd-index.json"), `${JSON.stringify(index, null, 1)}\n`);
  console.log(`Indice del sistema ${index.systemVersion}: ${index.statuses.length} estados, ${index.effects.length} efectos`);
}

/** Lista de efectos con script, para saber cuales siguen siendo manuales. */
function writeAutomatedDoc() {
  const kinds = [["weapon", "Armas"], ["outfit", "Outfits"], ["augment", "Augments"], ["skill", "Skills"]];
  const out = ["# Efectos automatizados", "", "Lo genera el build. Al final de cada homebrew están los que se resuelven a mano; el README explica por qué."];
  for (const { id, title } of [{ id: "base", title: "Efectos del sistema que completa el módulo" }, ...HOMEBREWS]) {
    const all = readJson(path.join(SRC, id, "effects.json"));
    const auto = all.filter((e) => isAutomated(id, e));
    out.push("", `## ${title}: ${auto.length} de ${all.length}`, "");
    for (const [kind, label] of kinds) {
      const names = auto.filter((e) => e.appliesTo === kind).map((e) => e.name);
      if (names.length) out.push(`- **${label} (${names.length}):** ${names.join(", ")}.`);
    }
    if (id === "base") {
      // Estos ya traen script en el sistema; el modulo suma los ataques que pedian hacer a mano.
      const { effects } = readJson(path.join(SRC, "srd-index.json"));
      const names = fs.readFileSync(path.join(ROOT, "scripts", "replacements.js"), "utf8");
      const system = effects.filter((e) => e.name === "Striker Stance" || (e.appliesTo === "skill" && (names.includes(`"${e.name}": {`) || names.includes(`\n  ${e.name}: {`)))).map((e) => e.name);
      out.push(`- **Ataques de más (${system.length}):** ${system.join(", ")}.`);
      continue; // el resto de los del sistema no son de este modulo
    }
    out.push("", `### ${title}: siguen a mano`, "");
    for (const [kind, label] of kinds) {
      const names = all.filter((e) => e.appliesTo === kind && !auto.includes(e)).map((e) => e.name);
      if (names.length) out.push(`- **${label} (${names.length}):** ${names.join(", ")}.`);
    }
  }
  fs.writeFileSync(path.join(ROOT, "docs", "efectos-automatizados.md"), `${out.join("\n")}\n`);
}

/** Texto de cada forma de equipo, sacado de la pagina de reglas de overCLAW. */
function writeFormTexts() {
  const page = readJson(path.join(SRC, "overclaw", "journal.json")).find((p) => p.name === "Equipment Forms").content;
  const plain = (html) => html.replace(/<br\s*\/?>|<\/p>\s*<p>/g, "\n").replace(/<[^>]+>/g, "")
    .replace(/\[\[\/status ([^\]]+)\]\]/g, "$1").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&").trim();
  const texts = {};
  for (const [, title, body] of page.matchAll(/<h2>(.*?)<\/h2>(.*?)(?=<h2>|$)/gs)) {
    const slot = /Outfit/.test(title) ? "outfit" : /Hand/.test(title) ? "hand" : "form";
    for (const [, row] of body.matchAll(/<tr>(.*?)<\/tr>/gs)) {
      const cells = [...row.matchAll(/<td>(.*?)<\/td>/gs)].map((m) => plain(m[1]));
      if (cells[1]) texts[`${slot}/${cells[1].replace(/\s+/g, " ")}`] = [cells[2], cells[3]].filter(Boolean).join("\n");
    }
  }
  fs.writeFileSync(path.join(ROOT, "scripts", "form-texts.js"),
    `// Lo genera el build a partir de src/overclaw/journal.json.\nexport const FORM_TEXTS = ${JSON.stringify(texts, null, 1)};\n`);
}

/** Imagenes elegidas para cada documento. Las de los estados ya se usaron para los efectos que los mencionan. */
function applyImages(packs) {
  for (const pack of packs) {
    for (const [key, doc] of pack.records) {
      if (!/^!(items|actors)!/.test(key)) continue;
      const img = images.find(pack.name.split("-")[0], kindOf(doc, pack.name), doc.name);
      if (!img) continue;
      doc.img = img;
      if (doc.prototypeToken?.texture) doc.prototypeToken.texture.src = img;
    }
  }
}

async function captureImages(packs) {
  const { saved, problems, edited } = await capture({ root: ROOT, moduleId: manifest.id, moduleDir: installed, appDir, packs, readPack });
  console.log(saved.length ? `Imagenes nuevas guardadas (${saved.length}): ${saved.join(", ")}` : "Sin imagenes nuevas en los compendios instalados.");
  if (edited > saved.length) console.log(`Hay ${edited - saved.length} documentos editados en Foundry sin imagen nueva. Al instalar se pierden esos cambios.`);
  if (problems.length) console.log(`Para revisar:\n- ${problems.join("\n- ")}`);
}

async function main() {
  if (output === "--srd-index") return writeSrdIndex();
  const packs = HOMEBREWS.flatMap(buildHomebrew);
  for (const homebrew of HOMEBREWS) {
    if (fs.existsSync(path.join(SRC, homebrew.id, "actors.json"))) packs.push(await buildEnemies(homebrew, packs));
  }
  applyImages(packs);
  if (output === "--capture") return captureImages(packs);
  const declared = manifest.packs.map((p) => p.name).sort().join();
  if (declared !== packs.map((p) => p.name).sort().join()) throw new Error(`module.json declara otros compendios: ${declared}`);
  if (!manifest.download.includes(`/v${manifest.version}/`)) throw new Error("module.json: el link de descarga no corresponde a la version");
  const summary = await validate(packs);

  writeAutomatedDoc();
  writeFormTexts();
  fs.writeFileSync(path.join(ROOT, "scripts", "base-scripts.js"), baseScripts());
  fs.rmSync(DIST, { recursive: true, force: true });
  fs.mkdirSync(path.join(DIST, "packs"), { recursive: true });
  fs.copyFileSync(path.join(ROOT, "module.json"), path.join(DIST, "module.json"));
  for (const dir of ["scripts", "styles"]) fs.cpSync(path.join(ROOT, dir), path.join(DIST, dir), { recursive: true });
  for (const pack of packs) console.log(`${pack.name}: ${await pack.write()} registros`);
  console.log("Validado:", JSON.stringify(summary));
  const { total, problems } = images.finish(DIST);
  console.log(`Imagenes propias: ${total}${problems.length ? `\nPara revisar:\n- ${problems.join("\n- ")}` : ""}`);
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; });
