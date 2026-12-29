/**
 * Imagenes elegidas a mano para los documentos de los compendios.
 *
 *   images/<homebrew>/<tipo>/<nombre>.webp   archivos propios; se copian dentro del modulo
 *   src/images.json                          imagenes que ya traen Foundry o el sistema: { "overclaw/estados/frenzy": "icons/..." }
 *
 * capture() pasa a esos dos lugares lo que se cambio desde Foundry en los compendios instalados.
 */
const fs = require("fs");
const path = require("path");

const EXTENSIONS = [".webp", ".png", ".jpg", ".jpeg", ".svg", ".gif", ".avif"];
const KINDS = { status: "estados", weapon: "armas", outfit: "outfits", skill: "skills", augment: "augments", tool: "objetos", ammunition: "objetos", npc: "enemigos" };

/** Nombre de archivo de un documento: "[Ammo] Burn" -> ammo-burn, "Potency+" -> potency-plus. */
function imageSlug(name) {
  return name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/\+/g, " plus ").replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

/** Los efectos van en la carpeta de lo que modifican; las plantillas y objetos, en "objetos". */
function kindOf(doc, pack) {
  if (doc.type === "effect") return KINDS[doc.system.appliesTo];
  return pack.endsWith("-items") ? "objetos" : KINDS[doc.type];
}

function loadImages(root, moduleId) {
  const dir = path.join(root, "images");
  const listFile = path.join(root, "src", "images.json");
  const references = fs.existsSync(listFile) ? JSON.parse(fs.readFileSync(listFile, "utf8")) : {};
  const files = new Map();
  const problems = [];
  for (const entry of fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true, withFileTypes: true }) : []) {
    if (!entry.isFile() || entry.name === "LEEME.md") continue;
    const relative = path.relative(dir, path.join(entry.parentPath ?? entry.path, entry.name)).replace(/\\/g, "/");
    const ext = path.extname(relative);
    const parts = relative.slice(0, -ext.length).split("/");
    if (!EXTENSIONS.includes(ext.toLowerCase()) || parts.length !== 3) { problems.push(`images/${relative}: va en images/<homebrew>/<tipo>/ y tiene que ser una imagen`); continue; }
    // Se acepta el nombre tal cual ("Blade's Art.png") o ya simplificado.
    const key = [parts[0], parts[1], imageSlug(parts[2])].join("/");
    if (files.has(key)) problems.push(`images/${relative}: hay dos imagenes para ${key}`);
    files.set(key, relative);
  }
  const used = new Map();
  return {
    find(homebrew, kind, name) {
      const key = `${homebrew}/${kind}/${imageSlug(name)}`;
      const found = files.has(key) ? `modules/${moduleId}/images/${files.get(key).split("/").map(encodeURIComponent).join("/")}` : references[key];
      if (found) used.set(key, name);
      return found;
    },
    /** Copia los archivos y avisa de los que no corresponden a nada. */
    finish(dist) {
      for (const [key, relative] of files) {
        const target = path.join(dist, "images", relative);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.copyFileSync(path.join(dir, relative), target);
        if (!used.has(key)) problems.push(`images/${relative}: ningun documento se llama asi`);
      }
      for (const key of Object.keys(references)) if (!used.has(key)) problems.push(`src/images.json: ningun documento corresponde a ${key}`);
      return { total: used.size, problems };
    },
  };
}

/**
 * Compara los compendios instalados con los recien armados. Solo mira documentos editados en Foundry
 * (el build los deja con fecha 0), para no confundir una version vieja con un cambio.
 */
async function capture({ root, moduleId, moduleDir, appDir, packs, readPack }) {
  const listFile = path.join(root, "src", "images.json");
  const references = fs.existsSync(listFile) ? JSON.parse(fs.readFileSync(listFile, "utf8")) : {};
  const data = path.resolve(moduleDir, "..", "..");
  const result = { saved: [], problems: [], edited: 0 };
  for (const pack of packs) {
    const from = path.join(moduleDir, "packs", pack.name);
    if (!fs.existsSync(from)) continue;
    for (const [recordKey, doc] of await readPack(from)) {
      if (!/^!(items|actors)!/.test(recordKey) || !(doc._stats?.modifiedTime > 0)) continue;
      result.edited++;
      const built = pack.records.get(recordKey);
      if (!built || !doc.img || doc.img === built.img) continue;
      const homebrew = pack.name.split("-")[0];
      const key = `${homebrew}/${kindOf(built, pack.name)}/${imageSlug(built.name)}`;
      let relative = doc.img;
      try { relative = decodeURIComponent(doc.img); } catch { /* ya estaba sin codificar */ }
      relative = relative.replace(/^\/+/, "").split("?")[0];
      const own = path.resolve(data, relative);
      const inside = own.startsWith(data + path.sep) && fs.existsSync(own);
      const fromCore = fs.existsSync(path.join(appDir, "public", relative));
      const isUrl = /^[a-z]+:/i.test(doc.img);
      if (!isUrl && !inside && !fromCore) { result.problems.push(`${built.name}: no se encontro ${doc.img}`); continue; }
      if (inside && !EXTENSIONS.includes(path.extname(own).toLowerCase())) { result.problems.push(`${built.name}: ${doc.img} no es una imagen`); continue; }

      const base = path.join(root, "images", ...key.split("/"));
      const content = inside && !relative.startsWith("systems/projectmoonttrpg/") ? fs.readFileSync(own) : null;
      // La nueva reemplaza a la anterior, tenga la extension o el nombre que tenga.
      if (fs.existsSync(path.dirname(base))) {
        for (const f of fs.readdirSync(path.dirname(base))) {
          if (imageSlug(path.parse(f).name) === path.basename(base)) fs.rmSync(path.join(path.dirname(base), f));
        }
      }
      delete references[key];
      if (content) {
        fs.mkdirSync(path.dirname(base), { recursive: true });
        fs.writeFileSync(base + path.extname(own).toLowerCase(), content);
      } else {
        references[key] = doc.img;
        if (isUrl) result.problems.push(`${built.name}: usa una imagen de internet (${doc.img}); si esa pagina la borra, se pierde`);
      }
      result.saved.push(built.name);
    }
  }
  if (result.saved.length) {
    const sorted = Object.fromEntries(Object.entries(references).sort(([a], [b]) => a.localeCompare(b)));
    if (Object.keys(sorted).length || fs.existsSync(listFile)) fs.writeFileSync(listFile, `${JSON.stringify(sorted, null, 1)}\n`);
  }
  return result;
}

module.exports = { loadImages, capture, kindOf, imageSlug };
