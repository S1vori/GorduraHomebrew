/**
 * Hazards y Difficult Terrain: que hace cada tipo y cuando. El mapa (Regions, seleccion de casillas, dibujo) esta en
 * hazard-map.js.
 *
 * Este archivo no importa nada del sistema: main.js le pasa lo que necesita y test.cjs lo prueba igual.
 */
import { effectN } from "./boi.js";

const STATUS_ICON = (name) => `systems/projectmoonttrpg/assets/icons/Statuses/${name}.webp`;
/**
 * status: que aplica por casilla. die: cuanto. claw: solo existe con overCLAW. later: llega el turno siguiente.
 * img: el icono, si no es el del estado. kind: los que hacen otra cosa. "terrain" suma 1 SQR de costo por casilla.
 */
export const HAZARDS = {
  "Exposed Fire": { status: "Burn", color: "#e25822" },
  "Chilling Frost": { status: "Frostbite", color: "#5bc8f5" },
  "Broken Glass": { status: "Bleed", color: "#c1272d" },
  "Exhaust Fumes": { status: "Smoke", color: "#8a8a8a" },
  "Wild Thicket": { status: "Rupture", color: "#2fa36b" },
  "Unstable Ground": { status: "Tremor", color: "#c9a227" },
  "Oppressive Downpour": { status: "Sinking", color: "#2b5fb3" },
  "Cursed Ground": { status: "Ruin", color: "#6b3fa0" },
  "Clean Air": { status: "Poise", color: "#bfe9ff" },
  "Focusing Zone": { status: "Charge", color: "#3fd0d4" },
  "Net Trap": { status: "Bind", later: true, color: "#8b6b3d" },
  Cognitohazard: { status: "Frenzy", claw: true, color: "#d13fa8" },
  "Toxic Fumes": { status: "Poison", claw: true, color: "#7bbf2a" },
  "Exposed Electricity": { status: "Shock", claw: true, color: "#f5e04a" },
  "Hallucinogenic Gas": { status: "Terror", claw: true, color: "#4b2a6b" },
  "Red Mist": { status: "Bloodfeast", claw: true, color: "#7d0a12" },
  "The Spotlight": { status: "Style", die: "4", claw: true, color: "#fff3b0" },
  Concert: { status: "Rhythm", die: "1", claw: true, color: "#f08fc0" },
  "Sticky Floor": { kind: "terrain", color: "#b08d57", img: "icons/svg/net.svg" },
  "Difficult Terrain": { kind: "terrain", color: "#7a5c3e", img: "icons/svg/mountain.svg" },
  "Tear Gas": { kind: "tear", color: "#d8d29a", img: "icons/svg/blind.svg" },
  "Cleansing Gas": { kind: "cleanse", color: "#9ff0c8", img: "icons/svg/biohazard.svg" },
  "Thick Fog": { kind: "fog", color: "#c8d0d8", img: "icons/svg/eye.svg" },
};
for (const hazard of Object.values(HAZARDS)) hazard.img ??= STATUS_ICON(hazard.status);
const hasOwn = (name) => Object.hasOwn(HAZARDS, name);
export const isTerrain = (type) => hasOwn(type) && HAZARDS[type].kind === "terrain";
/** Los que se relacionan con un estado, en el orden en que se ofrecen. */
const STATUS_HAZARDS = Object.keys(HAZARDS).filter((name) => HAZARDS[name].status);
const hazardOf = (status) => STATUS_HAZARDS.find((name) => HAZARDS[name].status === status);

/** Lo que coloca cada objeto al usarlo: [tipo, lado del cuadrado, rondas, dado o valor]. Las rondas incluyen la de uso. */
const ranks = (name, type, sizes, rounds, more = () => ({})) => sizes.map((size, i) => [`${name} - Rank ${i + 1}`, { type, size, rounds: rounds[i], ...more(i) }]);
export const THROWN = Object.fromEntries([
  ...ranks("Incendiary Grenade", "Exposed Fire", [3, 3, 4, 4], [3, 4, 4, 5]),
  ...ranks("Frost Grenade", "Chilling Frost", [3, 3, 4, 4], [3, 4, 4, 5], () => ({ die: "1d4" })),
  ...ranks("Tear Gas Grenade", "Tear Gas", [3, 4, 5, 5], [3, 4, 4, 4], (i) => ({ value: i + 1 })),
  ...ranks("Smoke Grenade", "Exhaust Fumes", [3, 3, 4, 5], [3, 4, 4, 4]),
  ...ranks("Tangler Grenade", "Sticky Floor", [3, 5, 5, 6], [2, 2, 3, 4]),
  ["Molotov Cocktail (rank 0)", { type: "Exposed Fire", size: 3, rounds: 2 }],
  ["Cleanser", { type: "Cleansing Gas", size: 4, rounds: 0, value: 2 }],
  ["Caltrops", { type: "Broken Glass", count: 9, range: 3, rounds: 0 }],
]);
/** [R] Trailblazer: que Hazard deja cada bala. Con las demas se elige. */
const BULLETS = {
  "Flame Ammo": "Exposed Fire", "Propellant Ammo": "Exposed Fire", "Tiger Mark Rounds": "Exposed Fire", "Savage Tiger Mark Rounds": "Exposed Fire",
  "Quake Ammo": "Unstable Ground", "Corrosive Ammo": "Wild Thicket", "Shrapnel Ammo": "Broken Glass", "Cryo Ammo": "Chilling Frost",
  "Viral Load Ammo": "Toxic Fumes", "Static Discharge Ammo": "Exposed Electricity", "Nightmare Induction Ammo": "Hallucinogenic Gas",
  "Mental Override Ammo": "Cognitohazard", "Demoralizing Ammo": "Oppressive Downpour", "Precision Ammo": "Clean Air", Tranquilizer: "Net Trap",
};
/** Status Quo: [augment, stacks por casilla, alcance]. */
const STATUS_QUO = [["Status Quo Rank 1", 4, 2], ["Status Quo Rank 2", 3, 3]];
const CONVERTIBLE = ["Burn", "Frostbite", "Frenzy", "Poison", "Bleed", "Shock", "Terror", "Smoke"];
/** Lo que no es un tipo de Hazard en "proc Hazard on ... with". */
const OPTIONS = ["squares", "range", "radius", "cross", "rounds", "die", "value", "immune", "cap", "mends", "any", "renew", "combo", "frenzy"];
/** Lo que se paga del personaje de "on" por cada casilla colocada. */
const COSTS = { combo: "Combo", frenzy: "Frenzy" };

export const key = ({ i, j }) => `${i},${j}`;
/** Casillas entre una y un grupo: 0 si es una de ellas, 1 si toca alguna (en diagonal tambien). */
export const gap = (cell, group) => Math.min(Infinity, ...group.map((g) => Math.max(Math.abs(g.i - cell.i), Math.abs(g.j - cell.j))));
const unique = (cells) => [...new Map(cells.map((cell) => [key(cell), { i: cell.i, j: cell.j }])).values()];
/** Casillas de una forma. "from" es lo que ocupa quien la crea y "at" la casilla elegida. */
export function shapeCells(shape, size, { from = [], at = null } = {}) {
  const cells = [];
  if (shape === "square" && at) {
    const start = { i: at.i - Math.floor((size - 1) / 2), j: at.j - Math.floor((size - 1) / 2) };
    for (let i = 0; i < size; i++) for (let j = 0; j < size; j++) cells.push({ i: start.i + i, j: start.j + j });
  }
  const center = at && shape === "radius" ? [at] : from;
  if (shape === "radius") for (const c of center) for (let i = -size; i <= size; i++) for (let j = -size; j <= size; j++) cells.push({ i: c.i + i, j: c.j + j });
  if (shape === "cross") {
    for (const c of from) for (let n = 1; n <= size; n++) cells.push({ i: c.i + n, j: c.j }, { i: c.i - n, j: c.j }, { i: c.i, j: c.j + n }, { i: c.i, j: c.j - n });
    return unique(cells).filter((cell) => gap(cell, from) > 0);
  }
  if (shape === "line" && at && gap(at, from) > 0) {
    const near = from.reduce((best, one) => (gap(at, [one]) < gap(at, [best]) ? one : best));
    const way = { i: at.i - near.i, j: at.j - near.j };
    const longest = Math.max(Math.abs(way.i), Math.abs(way.j));
    for (let n = 1; cells.length < size; n++) {
      const cell = { i: near.i + Math.round((way.i * n) / longest), j: near.j + Math.round((way.j * n) / longest) };
      if (gap(cell, from) > 0) cells.push(cell);
    }
  }
  return unique(cells);
}
const plural = (n) => `${n} casilla${n === 1 ? "" : "s"}`;

/**
 * sys: lo de los demas archivos, mas
 * - zones(token): Hazards de su escena: { id, type, die, value, immune, cap, mends, by, combat, until, cells, has(casilla, donde) }.
 * - standing(token): { cells, elevation, level } de donde esta.
 * - dice(formula): tirada sin mensaje propio, { total }.
 * - report(personaje, lineas, tiradas): un solo mensaje de chat.
 * - pick({ actor, token, ... }): casillas que marca quien maneja al personaje, o null.
 * - create({ actor, token, type, cells, ... }) y renew({ actor, token, type, until }): los hace el GM. Devuelven si se pudo.
 */
export function createHazards(moduleId, sys) {
  const same = (a, b) => !!a && !!b && a.uuid === b.uuid;
  const stacks = (actor, status) => actor.getStatusStacks(status);
  const using = (actor, type) => [...(actor?.items ?? [])].filter((i) => i.type === type && (type === "augment" ? i.system?.active === true : i.system?.equipped === true));
  const augment = (actor, name) => (sys.isOn("overclaw") ? using(actor, "augment").find((i) => effectN(i, name) > 0) ?? null : null);
  const exists = (type) => hasOwn(type) && (!HAZARDS[type].claw || sys.isOn("overclaw"));
  /** El GM borra los vencidos un rato despues de que cambia la ronda: mientras tanto ya no cuentan. */
  const lasting = (actor, token, round) => { const combat = sys.combatOf(actor); return sys.zones(token).filter((z) => !combat || !expired([z], { id: combat.id, round: round ?? combat.round }).length); };
  const zonesFor = (actor, token, round) => (token ? lasting(actor, token, round).filter((z) => exists(z.type) && !z.immune.includes(actor.uuid)) : []);

  // ── Que ya se aplico en este turno (solo lo sabe el GM que lo procesa) ─────

  const seen = new Map();
  function seenBy(token, mark) {
    const saved = seen.get(token.uuid);
    if (saved?.mark === mark) return saved.cells;
    const cells = new Set();
    seen.set(token.uuid, { mark, cells });
    return cells;
  }
  /** En combate, el turno en curso. Fuera de combate, cada arrastre es un turno. */
  function turnMark(actor, move) {
    const combat = sys.combatOf(actor);
    return combat ? `${combat.id}:${combat.round}:${combat.turn}` : `move:${move}`;
  }

  // ── Aplicar ────────────────────────────────────────────────────────────────

  /** Lo que todavia puede recibir de un Hazard con tope por ronda. */
  async function room(actor, zone, amount) {
    if (!(zone.cap > 0) || !sys.combatOf(actor)) return amount;
    const id = `${zone.id}:${sys.round(actor)}`;
    const [saved, used] = String(sys.flag(actor, "hazardCap") ?? "").split("|");
    const before = saved === id ? Number(used) || 0 : 0;
    const allowed = Math.min(amount, Math.max(0, zone.cap - before));
    if (allowed) await sys.mark(actor, { set: { hazardCap: `${id}|${before + allowed}` } });
    return allowed;
  }
  function dieOf(actor, zone, moving) {
    const { status, die = "1d6" } = HAZARDS[zone.type];
    const base = String(zone.die || die);
    if (status === "Bleed" && sys.isOn("overclaw")) {
      const boots = using(actor, "tool").filter((i) => /^Heavy Duty Boots/.test(i.name));
      if (boots.some((i) => Number(i.system.rank) >= 2 || /Boots T2/.test(i.name))) return "0";
      if (boots.length) return "1";
    }
    return moving && /d/i.test(base) && augment(actor, "Careful Footwork [Meager]") ? "1d4" : base;
  }

  /** hits: [zona, cuantas casillas]. Todo sale en un solo mensaje. */
  async function apply(actor, hits, { moving }) {
    const [lines, rolls] = [[], []];
    for (const [zone, count] of hits) {
      const { status, kind, later } = HAZARDS[zone.type];
      if (kind === "tear") lines.push(`${zone.type}: −${zone.value || 1} a las Reactions mientras esté adentro.`);
      if (kind === "fog") lines.push(`${zone.type}: desventaja en las tiradas de Insight mientras esté adentro.`);
      if (kind === "cleanse") await cleanse(actor, zone, lines, rolls);
      if (!status) continue;
      const die = dieOf(actor, zone, moving);
      if (status === "Rhythm" && stacks(actor, "Rhythm") > 0) continue;
      let amount = Number(die) * (status === "Rhythm" ? 1 : count);
      if (Number.isNaN(amount)) {
        const roll = await sys.dice(Array(count).fill(die).join(" + "));
        rolls.push(roll);
        amount = roll.total;
      }
      amount = await room(actor, zone, Math.max(0, amount));
      const text = `${zone.type}: ${plural(count)}`;
      if (amount <= 0) { lines.push(`${text}, sin efecto.`); continue; }
      lines.push(status === "Rhythm" ? `${zone.type}: Rhythm 1st Movement.` : `${text}, ${amount} ${status}${later ? " el turno siguiente" : ""}.`);
      await sys.run(actor, later ? "addPendingStatusStacks" : "addStatusStacks", { statusName: status, amount, ...(later ? { arrival: "turn" } : {}), originUuid: zone.by || null });
    }
    if (lines.length) await sys.report(actor, lines, rolls);
  }

  /** Cleansing Gas: Fortitude con -X. Falla, 4d6 de ST; Partial, 2d6. */
  async function cleanse(actor, zone, lines, rolls) {
    const total = (Number(actor.system?.abilities?.for?.value) || 0) - (zone.value || 0);
    const check = await sys.dice(`2d6 ${total < 0 ? "-" : "+"} ${Math.abs(total)}`);
    rolls.push(check);
    const [result, dice] = check.total >= 10 ? ["Success", null] : check.total >= 7 ? ["Partial", "2d6"] : ["Failure", "4d6"];
    const damage = dice ? await sys.dice(dice) : null;
    if (damage) {
      rolls.push(damage);
      await sys.run(actor, "applyDamage", { amount: damage.total, options: { op: "full", pool: "st", skipResistance: true, sourceLabel: zone.type } });
    }
    lines.push(`${zone.type}: Fortitude ${check.total}, ${result}${damage ? `: ${damage.total} de daño de ST` : ""}.`);
  }

  // ── Movimiento y turnos ────────────────────────────────────────────────────

  /**
   * path: [{ cells, elevation, level }] desde donde salio. Cada paso aplica una vez por tipo si pisa una casilla que en este
   * turno todavia no lo afecto, asi un token grande no recibe una por cada casilla que ocupa.
   */
  async function moved({ actor, token, path, move }) {
    const log = seenBy(token, turnMark(actor, move));
    const zones = zonesFor(actor, token);
    const hits = new Map();
    for (let n = 1; n < path.length; n++) {
      const [before, here] = [path[n - 1], path[n]];
      const old = before.elevation === here.elevation && before.level === here.level ? new Set(before.cells.map(key)) : new Set();
      const fresh = here.cells.filter((cell) => !old.has(key(cell)));
      const [step, marks] = [new Set(), []];
      for (const zone of zones) {
        const { kind } = HAZARDS[zone.type];
        if (kind === "terrain") continue;
        const stepped = fresh.filter((cell) => zone.has(cell, here) && !log.has(`${zone.type}|${key(cell)}`));
        if (!stepped.length) continue;
        for (const cell of stepped) marks.push(`${zone.type}|${key(cell)}`);
        if (step.has(zone.type)) continue;
        step.add(zone.type);
        // Los que no son por casilla cuentan al entrar, una vez por turno.
        if (kind && (log.has(zone.type) || kind === "cleanse" && cleansed(actor) || hits.has(zone.type) || before.cells.some((cell) => zone.has(cell, before)))) continue;
        if (kind) marks.push(zone.type);
        const hit = hits.get(zone.type) ?? hits.set(zone.type, [zone, 0]).get(zone.type);
        hit[1] += 1;
      }
      for (const mark of marks) log.add(mark);
    }
    if (hits.size) await apply(actor, [...hits.values()], { moving: true });
    await overgrow({ actor, token, path });
  }

  /** Rampant Growth: lo que deja atras despues de un Dash. */
  async function overgrow({ actor, token, path }) {
    const [mark, left] = String(sys.flag(actor, "growth") ?? "").split("|");
    if (!(Number(left) > 0) || !sys.combatOf(actor) || mark !== turnMark(actor)) return;
    const cells = [];
    let steps = 0;
    for (let n = 1; n < path.length && steps < Number(left); n++, steps++) {
      const now = new Set(path[n].cells.map(key));
      cells.push(...path[n - 1].cells.filter((cell) => !now.has(key(cell))));
    }
    await sys.mark(actor, { set: { growth: `${mark}|${Number(left) - steps}` } });
    if (cells.length) await create({ actor, token, type: "Difficult Terrain", cells: unique(cells), rounds: 2 });
  }

  const here = (actor, token, round, at = token && sys.standing(token)) => (at ? zonesFor(actor, token, round).filter((z) => at.cells.some((cell) => z.has(cell, at))) : []);
  const oneEach = (zones) => [...new Map([...zones].reverse().map((z) => [z.type, z])).values()].reverse();
  /** round: la del turno que termino, que puede ser la anterior a la actual. */
  async function turnEnded(actor, round) {
    const token = sys.tokenOf(actor);
    if (!token) return;
    const zones = oneEach(here(actor, token, round)).filter((z) => HAZARDS[z.type].status);
    const [around, near] = [lasting(actor, token, round), new Map()];
    if (zones.length) await apply(actor, zones.map((z) => [z, 1]), { moving: false });
    // Natural Symphony: cura a los aliados que terminan pegados.
    const { cells } = sys.standing(token);
    for (const zone of around) {
      if (!zone.mends || !sys.alliesOf(actor).some((a) => a.uuid === zone.by)) continue;
      for (const cell of zone.cells) if (gap(cell, cells) === 1) near.set(key(cell), zone);
    }
    const [zone] = near.values();
    if (!zone) return;
    const roll = await sys.dice(Array(near.size).fill(zone.mends).join(" + "));
    await sys.report(actor, [`Natural Symphony: ${plural(near.size)} al lado, cura ${roll.total} HP.`], [roll]);
    await sys.run(actor, "applyDamage", { amount: roll.total, options: { op: "heal", pool: "hp", sourceLabel: "Natural Symphony" } });
  }
  // Queda anotado en el personaje: el inicio de turno lo procesa quien paso el turno, y el movimiento el GM.
  const cleansed = (actor) => !!sys.combatOf(actor) && sys.flag(actor, "cleansed") === turnMark(actor);
  async function turnStarted(actor) {
    const token = sys.tokenOf(actor);
    const zones = token ? oneEach(here(actor, token)).filter((z) => HAZARDS[z.type].kind === "cleanse") : [];
    if (!zones.length) return;
    await sys.mark(actor, { set: { cleansed: turnMark(actor) } });
    await apply(actor, zones.map((z) => [z, 1]), { moving: false });
  }
  /** 1 si esta dentro de un Hazard de ese tipo. */
  const inside = (actor, type) => { const token = sys.tokenOf(actor); return token && here(actor, token).some((z) => z.type === type) ? 1 : 0; };
  /** Tear Gas: cuanto pierde en las reacciones. */
  const tearGas = (actor) => { const token = actor && sys.tokenOf(actor); return token ? Math.max(0, ...here(actor, token).filter((z) => z.type === "Tear Gas").map((z) => z.value || 1)) : 0; };
  /** Municion con la que se tiro en cada clash: al resolverlo ya puede haberse gastado. */
  const loaded = new WeakMap();
  /** Corre antes de tirar: tiene que ser inmediato. */
  function clashStarted({ side, clash, defender, attackerAmmo }) {
    if (clash && attackerAmmo) loaded.set(clash, attackerAmmo);
    const less = side === "defender" && clash ? tearGas(defender) : 0;
    if (!less) return;
    const bonuses = ((clash.bonuses ??= {}).defender ??= {});
    for (const name of ["attackPower", "blockPower", "evadePower"]) bonuses[name] = (Number(bonuses[name]) || 0) - less;
  }
  const ignoresTerrain = (actor, immune) => !!actor && (immune.includes(actor.uuid) || !!augment(actor, "Careful Footwork [Meager]"));

  /** Los vencidos al empezar una ronda, o todos los de duracion limitada al terminar el combate. */
  const expired = (zones, combat, over = false) => zones.filter((z) => z.until > 0 && z.combat === combat.id && (over || combat.round > z.until));

  // ── Crear ──────────────────────────────────────────────────────────────────

  async function create({ actor, token, type, cells, rounds = 0, ...more }) {
    const combat = sys.combatOf(actor);
    const until = combat && rounds > 0 ? combat.round + rounds - 1 : 0;
    return sys.create({ actor, token, type, cells, until, combat: until ? combat.id : "", ...more });
  }
  /**
   * Coloca Hazards y devuelve cuantas casillas quedaron. types: los que se pueden elegir. Con "radius" o "cross" la forma sale
   * sola alrededor de quien es el centro; con "square" y "line" se elige donde; si no, son "count" casillas sueltas.
   */
  async function place({ actor, focus = actor, types, count = 1, range = Infinity, shape = "cells", size = 1, around = false, title = "", ...more }) {
    const list = types.filter(exists);
    const token = sys.tokenOf(focus);
    if (!list.length) return 0;
    if (!token || !sys.standing(token).cells.length) { await sys.say(actor, `${title || "Hazard"}: colocar ${list.length === 1 ? list[0] : "el Hazard"} a mano (${focus.name} no está en un mapa con casillas).`); return 0; }
    let left = shape === "cells" ? count : 1;
    let placed = 0;
    const totals = new Map();
    while (left > 0) {
      const type = list.length === 1 ? list[0] : await chooseType(actor, list, title, shape === "cells" ? left : 0);
      if (!type) break;
      const cells = around ? shapeCells(shape, size, { from: sys.standing(token).cells }) : await sys.pick({ actor, token, type, title, shape, size, range, count: left });
      if (!cells?.length) { if (list.length > 1 && !around) continue; break; }
      if (!(await create({ actor, token, type, cells, ...more }))) return placed;
      placed += cells.length;
      totals.set(type, (totals.get(type) ?? 0) + cells.length);
      left -= shape === "cells" ? cells.length : 1;
      if (list.length === 1) break;
    }
    if (placed) {
      const combat = sys.combatOf(actor);
      const until = combat && more.rounds > 0 ? ` hasta el fin de la ronda ${combat.round + more.rounds - 1}` : "";
      await sys.say(actor, `${title ? `${title}: ` : ""}${[...totals].map(([type, n]) => `${plural(n)} de ${type}`).join(", ")}${until}.`);
    }
    return placed;
  }
  async function chooseType(actor, list, title, left) {
    const answer = await sys.choose(actor, `${title ? `${title}: ` : ""}¿qué Hazard colocar?${left > 1 ? ` Quedan ${left} casillas.` : ""}`, list.map((type, i) => ({ id: `type${i}`, label: type })));
    return list[Number(/^type(\d+)$/.exec(answer ?? "")?.[1] ?? -1)] ?? null;
  }

  // Elegir casillas puede tardar: de a uno, y sin frenar lo demas del clash.
  let queue = Promise.resolve();
  const soon = (step) => { queue = queue.then(step).catch((error) => console.error(`${moduleId} | Hazards`, error)); return queue; };

  /**
   * proc Hazard on self with (4) as squares, (2) as range, (2) as rounds, (1) as Exposed_Fire: "on" es desde donde se mide.
   * radius o cross los pone solos alrededor. Con varios tipos (o any) se elige. immune: no afecta a quien lo usa.
   * renew: en vez de crear, estira los que ya estan hasta dentro de esas rondas. combo y frenzy: cuantos stacks saca de "on" por
   * cada casilla que se coloque.
   */
  function fromProc({ proccer, focus, proc, sourceItem }) {
    const actor = proccer ?? focus;
    const n = (name) => Math.max(0, Number(proc.binds[name]) || 0);
    const types = n("any") ? STATUS_HAZARDS : Object.keys(proc.binds).filter((name) => !OPTIONS.includes(name) && n(name)).map((name) => name.replace(/_/g, " "));
    const unknown = types.filter((type) => !hasOwn(type));
    if (unknown.length) throw new Error(`Hazard desconocido: ${unknown.join(", ")}`);
    if (n("renew")) return soon(() => renew(actor, types[0], n("renew")));
    const shape = n("radius") ? "radius" : n("cross") ? "cross" : "cells";
    if (shape === "cells" && !n("squares")) return null;
    return soon(async () => {
      const placed = await place({
        actor, focus, types, shape, size: n("radius") || n("cross") || 1, around: shape !== "cells", count: n("squares"), range: n("range") || 1, title: sourceItem?.name ?? "",
        rounds: n("rounds"), value: n("value"), die: n("die") ? `1d${n("die")}` : "", immune: n("immune") ? [actor.uuid] : [], cap: n("cap"), mends: n("mends") ? `${n("mends")}d6` : "",
      });
      for (const [name, statusName] of Object.entries(COSTS)) if (placed && n(name)) await sys.run(focus, "removeStatusStacks", { statusName, amount: placed * n(name) });
    });
  }
  async function renew(actor, type, rounds) {
    const [token, combat] = [sys.tokenOf(actor), sys.combatOf(actor)];
    if (!token || !combat || !lasting(actor, token).some((z) => z.type === type && z.until > 0 && z.combat === combat.id)) return;
    if (await sys.renew({ actor, token, type, combat: combat.id, until: combat.round + rounds })) await sys.say(actor, `${type}: dura hasta el fin de la ronda ${combat.round + rounds}.`);
  }

  // ── Objetos y municion ─────────────────────────────────────────────────────

  function throwRange(actor) {
    if (using(actor, "tool").some((i) => i.name === "Grenade Launcher")) return 15;
    const stat = (name) => Number(actor.system?.abilities?.[name]?.value) || 0;
    return Math.max(1, 3 + Math.max(stat("for"), stat("jus")));
  }
  function toolUsed({ actor, item }) {
    const thrown = sys.isOn("overclaw") && actor && Object.hasOwn(THROWN, item?.name ?? "") ? THROWN[item.name] : null;
    if (!thrown) return null;
    const { type, size, count = 1, range = throwRange(actor), ...more } = thrown;
    return soon(() => place({ actor, types: [type], title: item.name, shape: size ? "square" : "cells", size, count, range, ...more }));
  }

  /** El Hazard de una Hazard Ammo se elige al comprarla: la primera vez que se dispara lo pregunta y queda anotado. */
  async function typeOfAmmo(actor, ammo) {
    const saved = sys.flag(ammo, "hazard");
    if (exists(saved)) return saved;
    const type = await chooseType(actor, STATUS_HAZARDS.filter(exists), ammo.name, 0);
    // La ultima bala ya puede haberse borrado.
    if (type && actor.items.some((i) => i.uuid === ammo.uuid)) await sys.mark(ammo, { set: { hazard: type } });
    return type;
  }
  const shots = new WeakSet();
  /** Despues de los scripts y con el dado ya tirado. */
  function clashResolved({ clash, attacker, defender, winner, attackerItem, attackerSkill, defenderSkill }) {
    if (!clash || !attacker || shots.has(clash)) return null;
    shots.add(clash);
    const attackerAmmo = clash.pmhbExtra ? null : loaded.get(clash);
    const reach = Math.max(1, Number(attackerItem?.system?.range) || 1);
    if (sys.isOn("overclaw") && attackerAmmo?.name === "Hazard Ammo") {
      soon(async () => { const type = await typeOfAmmo(attacker, attackerAmmo); return type && place({ actor: attacker, types: [type], title: attackerAmmo.name, shape: "square", size: 2, range: reach, rounds: 2 }); });
    }
    const squares = Math.floor((Number(clash.attackerRoll) || 0) / 3);
    if (sys.isOn("overclaw") && !clash.pmhbExtra && effectN(attackerItem, "[R] Trailblazer") > 0 && squares > 0) {
      const known = BULLETS[attackerAmmo?.name];
      soon(async () => {
        const type = known ?? (attackerAmmo?.name === "Hazard Ammo" ? await typeOfAmmo(attacker, attackerAmmo) : null);
        return place({ actor: attacker, types: type ? [type] : STATUS_HAZARDS, title: "[R] Trailblazer", shape: "line", size: squares, range: Infinity, rounds: 2 });
      });
    }
    for (const [actor, skill] of [[attacker, attackerSkill], [defender, defenderSkill]]) if (actor && skill && !(clash.pmhbExtra && actor === attacker)) byproducts(actor, skill, same(winner, actor));
    return queue;
  }
  /** Charge Byproducts es un efecto del sistema, que todavia no tiene script. */
  function byproducts(actor, skill, won) {
    const effect = (skill.system?.effects ?? []).find((e) => e.name === "Overcharge - Charge Byproducts" && e.mode !== "negative");
    const n = effectN(skill, "Overcharge - Charge Byproducts");
    const when = effect?.procResult ?? "none";
    if (!(n > 0) || when === "win" && !won || when === "lose" && won || stacks(actor, "Overcharge") < n) return;
    soon(async () => {
      const answer = await sys.choose(actor, `Charge Byproducts: ¿gastar ${n} Overcharge para colocar ${2 * n} Hazards?`, [{ id: "yes", label: "Gastar" }, { id: "no", label: "No" }]);
      if (answer !== "yes" || stacks(actor, "Overcharge") < n) return;
      const placed = await place({ actor, types: ["Exposed Fire", "Broken Glass", "Exhaust Fumes", "Chilling Frost"], title: "Charge Byproducts", count: 2 * n, range: 1, rounds: 2, immune: [actor.uuid] });
      if (placed) await sys.run(actor, "removeStatusStacks", { statusName: "Overcharge", amount: n });
    });
  }

  // ── Acciones: Status Quo y Center of Attention ─────────────────────────────

  function actionsOf(actor) {
    if (!actor || !sys.isOn("overclaw")) return [];
    const list = [];
    for (const [name, cost, range] of STATUS_QUO) {
      const source = augment(actor, name);
      if (!source) continue;
      const ready = CONVERTIBLE.filter((status) => stacks(actor, status) >= cost);
      list.push({ id: `quo${cost}`, source, label: name, cost: 1, detail: `Convert ${cost} stacks into 1 Hazard square (${range} SQR)`, why: ready.length ? null : `Hacen falta ${cost} stacks de un estado`,
        execute: () => statusQuo(actor, source, name, cost, range) });
    }
    const source = augment(actor, "Center of Attention");
    const combat = sys.combatOf(actor);
    if (source) list.push({ id: "spotlight", source, label: "Center of Attention", cost: 0, detail: "3x3 The Spotlight (once per combat)", why: combat && sys.flag(source, "spotlight") === combat.id ? "Ya se usó en este combate" : null,
      execute: async () => {
        const placed = await place({ actor, types: ["The Spotlight"], title: "Center of Attention", shape: "square", size: 3, cap: 8 });
        if (placed && combat) await sys.mark(source, { set: { spotlight: combat.id } });
        return { ok: true };
      } });
    return list;
  }
  async function statusQuo(actor, source, name, cost, range) {
    for (;;) {
      const ready = CONVERTIBLE.filter((status) => stacks(actor, status) >= cost);
      if (!ready.length) break;
      const answer = await sys.choose(actor, `${name}: ¿qué estado convertir? ${cost} stacks por casilla.`, ready.map((status) => ({ id: status, label: `${status} (${stacks(actor, status)}): hasta ${Math.floor(stacks(actor, status) / cost)}` })));
      if (!ready.includes(answer)) break;
      const placed = await place({ actor, types: [hazardOf(answer)], title: name, count: Math.floor(stacks(actor, answer) / cost), range, rounds: 2, immune: [actor.uuid] });
      if (!placed) break;
      await sys.run(actor, "removeStatusStacks", { statusName: answer, amount: placed * cost });
    }
    return { ok: true };
  }
  /** Rampant Growth pregunta al hacer Dash y vale por las casillas que ese Dash agrega. */
  async function dashed(actor) {
    if (!sys.combatOf(actor) || !augment(actor, "Rampant Growth [Minor]")) return;
    const squares = 3 + (Number(actor.system?.abilities?.jus?.value) || 0) + (Number(actor.system?.attributes?.dash?.misc) || 0);
    const answer = await sys.choose(actor, "Rampant Growth: ¿dejar Difficult Terrain en las casillas que abandones?", [{ id: "yes", label: "Sí" }, { id: "no", label: "No" }]);
    if (answer === "yes") await sys.mark(actor, { set: { growth: `${turnMark(actor)}|${squares}` } });
  }

  return {
    moved, turnEnded, turnStarted, inside, clashStarted, ignoresTerrain, expired, place, soon, fromProc, toolUsed, clashResolved, actionsOf, dashed,
    /** Tipos que se pueden colocar ahora: los de overCLAW solo con ese homebrew. */
    available: () => Object.keys(HAZARDS).filter(exists),
    /** Quedar Staggered aca adentro dura una ronda mas. */
    longStagger: (actor) => inside(actor, "Cleansing Gas") === 1,
  };
}
