/**
 * Arma los enemigos de src/<homebrew>/actors.json: resuelve cada efecto en los compendios, completa su script como lo
 * hace el sistema al equiparlo y anota en docs/<homebrew>-enemies.md lo que no coincide con el documento original.
 *
 * Un efecto se escribe "Nombre x3 win neg =4": stacks, resultado (win/lose), tirada (attack/defense), negativo y costo
 * por stack si no es el del compendio. Prefijos: "{C} " efecto de la lista de Maxo (mced.json), "#" efecto que ningun
 * compendio trae, "@" estado aplicado al objetivo (win) o al personaje (lose).
 */
const fs = require("fs");
const path = require("path");

const ICONS = {
  weapon: "icons/svg/sword.svg", outfit: "icons/svg/shield.svg", augment: "icons/svg/upgrade.svg", tool: "icons/svg/item-bag.svg",
  attack: "icons/svg/lightning.svg", block: "icons/svg/holy-shield.svg", evade: "icons/svg/wingfoot.svg",
};
/** Costo por stack de aplicarse un estado a uno mismo o al objetivo, y si recien llega la ronda siguiente. */
const STATUS_COST = { Bind: [3, true], Disarm: [6, true], Feeble: [6, true], Charge: [1, false] };
const MISSING = {
  "{C} ": "Efecto de la lista de Maxo que ya no tiene definición: se resuelve a mano.",
  "#": "El sistema no trae este efecto y el PDF no incluye su texto: se resuelve a mano.",
};

const html = (text) => text.split("\n").map((line) => `<p>${line.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</p>`).join("");

function parseEffect(text) {
  const [, prefix = "", name, tail] = text.match(/^(\{C\} |#|@)?(.+?)((?: x\d+| win| lose| attack| defense| neg| =\d+)*)$/);
  const words = tail.trim().split(" ");
  const number = (mark) => { const w = words.find((x) => x.startsWith(mark)); return w ? Number(w.slice(1)) : null; };
  return {
    prefix, name, stack: number("x") ?? 1, cost: number("="), negative: words.includes("neg"),
    result: words.find((w) => w === "win" || w === "lose") ?? "none",
    choice: words.find((w) => w === "attack" || w === "defense") ?? "none",
  };
}

/** Efectos del compendio (o escritos a mano) tal como los guarda un objeto del sistema. */
function resolveEffect(text, item, find, listed) {
  const e = parseEffect(text);
  const entry = {
    effectUuid: "", easyEffectsTemplate: "", name: e.name, cost: e.cost ?? 0, stackMax: Math.max(5, e.stack), stack: e.stack,
    count: e.stack, mode: e.negative ? "negative" : "positive", appliesTo: item.type, canPositive: !e.negative,
    canNegative: e.negative, procOn: "alwaysActive", procResult: e.result, procResultLocked: false, procChoice: e.choice,
    procChoiceLocked: false, procStat: "any", procDice: "any", procAction: "any", procCondition: "", positive: "", negative: "",
    macro: { uuid: "" },
  };
  if (e.prefix === "@") {
    const [cost, nextRound] = STATUS_COST[e.name];
    const self = e.result === "lose";
    const when = nextRound ? " next round" : "";
    const side = self ? "negative" : "positive";
    return { ...entry, name: `${self ? "Gain" : "Inflict"} ${e.name}`, cost, mode: side, canPositive: !self, canNegative: self,
      procOn: "onClashResult", [side]: `<p>${self ? "Gain" : "Inflict"} [N] [[/status ${e.name}]]${when}.</p>`,
      easyEffectsTemplate: `[Clash ${self ? "Lose" : "Win"}]\n${self ? "gain" : "inflict"} N ${e.name}${when} on ${self ? "self" : "target"};` };
  }
  const own = listed[e.name];
  if (e.prefix && own) {
    return { ...entry, [entry.mode]: html([own.text, own.note].filter(Boolean).join("\n")), easyEffectsTemplate: own.ee ?? "",
      listed: true, known: e.cost !== null };
  }
  if (e.prefix) return { ...entry, [entry.mode]: html(item.texts?.[e.name] ?? MISSING[e.prefix]), known: e.cost !== null };

  // Un Awakened es una skill con dados propios, y Multi-Hit de arma usa el efecto de skill.
  const doc = find(item.type, e.name) ?? (item.type === "weapon" ? find("skill", e.name) : null);
  if (!doc) throw new Error(`${item.name}: ningun compendio tiene el efecto ${item.type}/${e.name}`);
  const s = doc.system;
  if (!s[e.negative ? "canNegative" : "canPositive"]) throw new Error(`${item.name}: ${e.name} no admite ${entry.mode}`);
  if (e.stack > s.stackMax) throw new Error(`${item.name}: ${e.name} admite hasta ${s.stackMax}`);
  return {
    ...entry, effectUuid: doc.uuid, name: doc.name, cost: e.cost ?? Math.abs(Number(s.cost)), stackMax: s.stackMax,
    appliesTo: s.appliesTo, canPositive: s.canPositive, canNegative: s.canNegative, procOn: s.procOn, procStat: s.procStat,
    procDice: s.procDice, procAction: s.procAction, procCondition: s.procCondition, positive: s.positive, negative: s.negative,
    procResult: e.result !== "none" ? e.result : s.procResult, procChoice: e.choice !== "none" ? e.choice : s.procChoice ?? "none",
    template: s.easyEffects, source: doc.source,
  };
}

function bake(item, entries, stamp) {
  const chunks = [];
  for (const { template, easyEffectsTemplate, name, mode, stack, procResult, procChoice } of entries) {
    const source = (template || easyEffectsTemplate || "").trim();
    // Los efectos que resuelve el JavaScript del modulo solo tienen comentarios: no dejan nada en el objeto.
    if (!source.replace(/^\s*#.*$/gm, "").trim()) continue;
    const text = stamp(source, { mode, n: stack, procResult, procChoice }).trim();
    if (!text) throw new Error(`${item.name}: ${name} queda sin script; falta indicar win o lose`);
    chunks.push(`# ${name}\n${text}`);
  }
  const synced = chunks.length ? `# >>> synced effects\n${chunks.join("\n\n")}\n# <<< synced effects` : "";
  const own = item.awakened ? awakenedScript(item) : item.ee ?? "";
  return [own, synced].filter(Boolean).join("\n\n");
}

/** El arma a dos manos suma 2 en el sistema; un Awakened Mystery no. */
function awakenedScript({ awakened }) {
  return `[Always Active]\nset dice formula to ${awakened}-2;\npower up attack (self.rank);`;
}

/** Dados que va a mostrar la ficha, para compararlos con los del documento. */
function expectedDice(item, rank, [, , , , ins, tem], entries) {
  const total = (name) => entries.filter((e) => e.name === name)
    .reduce((sum, e) => sum + (e.mode === "negative" ? -e.stack : e.stack), 0);
  const die = (faces, bonus) => `1d${faces}${bonus < 0 ? "-" : "+"}${Math.abs(bonus)}`;
  if (item.type === "outfit") return [die(10, tem + (item.form === "armored")), die(12, ins + (item.form === "swift"))];
  if (item.awakened) return die(Number(item.awakened.slice(2)), rank * 2);
  const hands = { off1h: 1, off2h: 2 }[item.hand] ?? 0;
  const faces = 10 + (["medium", "highCaliber"].includes(item.form) ? 2 : 0) + total("Dice Max Up");
  return die(faces, rank + hands + total("Dice Power Up"));
}

function itemSystem(item, rank) {
  if (item.type === "weapon") {
    return { weaponType: item.kind, damageType: item.damage, formProperty: item.form, handProperty: item.hand, rank, equipped: !item.stowed };
  }
  if (item.type === "outfit") {
    const resistances = { hp: {}, st: {} };
    for (const pool of ["hp", "st"]) {
      for (const type of ["slash", "pierce", "blunt"]) resistances[pool][type] = item.weak?.includes(`${pool}.${type}`) ? "weak" : "normal";
    }
    return { outfitProperty: item.form, rank, resistances, equipped: true };
  }
  if (item.type === "augment") return { rank, active: !item.inactive };
  if (item.type === "skill") return { skillType: item.kind, rank, lightCost: item.light ?? 1 };
  return { rank, form: item.form, equipped: true, allowUse: item.form === "consumable", quantity: item.uses ?? 1,
    stackPerSlot: item.uses ?? 1 };
}

function describe(item) {
  const lines = [];
  if (item.awakened) lines.push("Awakened Mystery. SP: 10. Equiparlo para usarlo y guardarlo después.");
  if (item.mystery) lines.push(`${item.mystery}.`);
  if (item.text) lines.push(item.text);
  if (item.note) lines.push(item.note);
  return lines.length ? html(lines.join("\n")) : "";
}

/** Texto del GM: el documento no trae los puntajes de complejidad ni de fuerza. */
function gmBrief({ badge, art, story }) {
  const section = (titles) => titles.filter((t) => story[t]).map((t) => `${t.toUpperCase()}\n${story[t]}`).join("\n\n");
  return {
    complexityGm: 0, complexityPlayers: 0, strength: "", designIntention: badge, recommendedBehavior: story.Behaviors ?? "",
    lore: section(["Opening Event", "Combat Event", "Combat Event 1", "Combat Event 2", "Undistorting", "Fathom Visuals"]),
    notes: `${section(["Management Preferences", "Adjustments"])}\n\nArte original del PDF: ${art}.`,
  };
}

function buildActors({ id, title, author }, { root, pack, makeId, base, template, find, stamp, stats }) {
  const actors = JSON.parse(fs.readFileSync(path.join(root, "src", id, "actors.json"), "utf8"));
  const listFile = path.join(root, "src", id, "mced.json");
  const listed = fs.existsSync(listFile) ? JSON.parse(fs.readFileSync(listFile, "utf8")) : {};
  const doc = [`# Enemigos de ${title}`, "", "Lo genera el build. Compara cada ficha con la del PDF."];

  for (const a of actors) {
    const rank = Math.floor(a.level / 3) + 1;
    const [fort, pru, jus, cha] = a.abilities;
    const actorId = makeId(`${pack.name}/${a.name}`);
    const custom = [];
    const borrowed = [];
    const notes = [];

    const items = a.items.map((item, i) => {
      // Los "Estado+" miran lo que ya se aplico en el clash: van despues de los que aplican el estado.
      const entries = (item.effects ?? []).map((text) => resolveEffect(text, item, find, listed));
      entries.sort((x, y) => x.name.endsWith("+") - y.name.endsWith("+"));
      for (const e of entries) {
        if (!e.effectUuid && !e.easyEffectsTemplate && !e.listed) custom.push(`${e.name} (${item.name})`);
        if (e.source && e.source !== "srd") borrowed.push(`${e.name} (${e.source})`);
      }
      if (item.dice) {
        const got = expectedDice(item, rank, a.abilities, entries);
        const labels = item.type === "outfit" ? ["bloqueo", "evasión"] : ["dado"];
        [got].flat().forEach((dice, n) => {
          const wanted = [item.dice].flat()[n];
          if (dice !== wanted) notes.push(`${item.name}: ${labels[n]} ${dice} en Foundry, ${wanted} en el PDF.`);
        });
      }
      if (item.pts) {
        const sum = (mode) => entries.filter((e) => e.mode === mode).reduce((t, e) => t + e.cost * e.stack, 0);
        const got = [sum("positive"), sum("negative")];
        const unknown = entries.filter((e) => e.known === false).map((e) => e.name);
        if (got.join() !== item.pts.join()) {
          notes.push(`${item.name}: ${got[0]}/-${got[1]} puntos en Foundry, ${item.pts[0]}/-${item.pts[1]} en el PDF`
            + `${unknown.length ? ` (sin contar ${unknown.join(", ")})` : ""}.`);
        }
      }
      const { templates, ...defaults } = structuredClone(template.Item[item.type]);
      return {
        _id: makeId(`${pack.name}/${a.name}/${i}/${item.name}`), name: item.name, type: item.type,
        img: ICONS[item.kind] ?? ICONS[item.type], effects: [], folder: null, sort: (i + 1) * 100000,
        ownership: { default: 0 }, flags: {}, _stats: stats,
        system: {
          ...defaults, ...base(author, item.name, title, describe(item)), ...itemSystem(item, rank),
          effects: entries.map(({ template: _t, source: _s, known: _k, listed: _l, ...entry }) => entry), easyEffects: bake(item, entries, stamp),
        },
      };
    });

    const hpBase = 64 + fort * 8 + rank * 32;
    const stBase = 20 + cha * 4 + rank * 4;
    const spBase = 15 + pru * 3;
    const lightBase = 3 + rank;
    if (stBase !== a.st) notes.push(`ST ${stBase} en Foundry, ${a.st} en el PDF.`);
    if (lightBase !== a.light) notes.push(`Light ${lightBase} en Foundry, ${a.light} en el PDF.`);
    const spMisc = a.sp === null ? -spBase : 0;
    const pool = (value, maxBase, maxMisc = 0) => ({ value, temp: 0, min: 0, maxBase, maxMisc, max: maxBase + maxMisc });

    const { templates: _b, ...npc } = structuredClone(template.Actor.npc);
    const common = structuredClone(template.Actor.templates.base);
    const system = {
      ...common, ...npc, homebrew: { author, source: title },
      attributes: {
        ...common.attributes, ...npc.attributes, hp: pool(a.hp, hpBase, a.hp - hpBase), st: pool(a.st, stBase),
        sp: pool(a.sp ?? 0, spBase, spMisc), light: { value: a.light, min: 0, maxBase: lightBase, maxMisc: 0, max: lightBase },
        level: { ...common.attributes.level, value: a.level },
      },
      abilities: Object.fromEntries(["for", "pru", "jus", "cha", "ins", "tem"].map((key, i) =>
        [key, { value: a.abilities[i], min: -1, mod: 0, debility: false }])),
      details: { ...common.details, ...npc.details, gmBrief: gmBrief(a) },
    };
    pack.actor(actorId, {
      _id: actorId, name: a.name, type: "npc", img: a.img, system, effects: [], folder: null, sort: 0, ownership: { default: 0 },
      flags: {}, _stats: stats,
      prototypeToken: {
        name: a.name, actorLink: false, width: a.size ?? 1, height: a.size ?? 1, texture: { src: a.img }, disposition: -1,
        bar1: { attribute: "attributes.hp" }, bar2: { attribute: "attributes.st" },
      },
    }, items);

    doc.push("", `## ${a.name}`, "", `- HP ${a.hp} como en el PDF. Con sus atributos, la fórmula actual del sistema daría ${hpBase}.`);
    if (a.sp === null) doc.push("- Sin SP: el daño de SP que reciba se le aplica a HP, a mano.");
    doc.push(...notes.map((n) => `- ${n}`));
    if (borrowed.length) doc.push(`- Usa efectos de otros compendios del módulo: ${[...new Set(borrowed)].join(", ")}.`);
    if (custom.length) doc.push(`- **Efectos que se resuelven a mano o ya no tienen texto (la ficha explica cada uno):** ${custom.join(", ")}.`);
  }
  fs.writeFileSync(path.join(root, "docs", `${id}-enemies.md`), `${doc.join("\n")}\n`);
}

module.exports = { buildActors };
