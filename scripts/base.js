/**
 * Efectos del sistema base que vienen sin automatizar.
 *
 * - supplement: suma en memoria el script que le falta a un objeto. Nunca se guarda en la ficha.
 * - facts(personaje): datos que esos scripts leen como (self.core.dato).
 * - El resto es lo que un script no puede hacer: marcas, posturas, Panic, curaciones guardadas.
 *
 * Los scripts salen de src/base/ee y el build los pone en base-scripts.js.
 * Este archivo no importa nada del sistema: main.js le pasa lo que necesita y test.cjs lo prueba igual.
 */
import { BASE_EFFECTS, BASE_STATUSES } from "./base-scripts.js";
import { effectN } from "./boi.js";

const OPEN = "# >>> efectos del sistema (Gordura)";
const CLOSE = "# <<< efectos del sistema (Gordura)";
const EMPTY_REGION = "# >>> synced effects\n# <<< synced effects";
const BLOCK = new RegExp(`\\s*${OPEN.replace(/[()]/g, "\\$&")}[\\s\\S]*?${CLOSE.replace(/[()]/g, "\\$&")}`, "g");
const HOSTS = ["weapon", "outfit", "augment", "skill", "tool"];

export const MARKS = ["Aid", "Analysis", "Assassination", "Encirclement", "Exploitation", "Fanaticism", "Subjugation", "Tending"];
/** Las Marks de overCLAW y su augment: funcionan con ese homebrew activo, aunque los efectos del sistema esten apagados. */
const CLAW_MARKS = { Dueling: "Target for Dueling", Spotter: "Target Spotter", Medic: "Medic’s Mark", Crippling: "Crippling Mark" };
const FRIENDLY = ["Aid", "Tending", "Medic"];
/** Las que dejan usar Reduce Status en el marcado: [marca, nombre en el menu]. */
const NURSES = [["Medic", "Medic's Mark"], ["Tending", "Tending"]];
const CRIPPLED = ["Burn", "Bleed", "Frostbite", "Smoke"];
const STANCES = ["Slasher Stance", "Slayer Stance"];
/** La del ataque extra (attack-flow.js). Stance Swap no la elige. */
const STRIKER = "Striker Stance";
const PANICS = ["Fight", "Flight", "Fawn", "Freeze"];
const TYPES = ["Blunt", "Slash", "Pierce"];
/** Lo que Fanaticism no deja bajar. */
export const LOCKED = ["Burn - Renewed Blaze", "Frostbite - Deep Chill", "Bleed - Hemorrhage"];
export const CHARGE_AMMO = "[R] Charge Ammo";
const STORE_LIMIT = 60;
const STORE_LABEL = "Regeneration Storage";

/** El texto guardado, sin lo que suma este modulo. */
export function strip(text) {
  const clean = String(text ?? "").replace(/\r\n?/g, "\n").replace(BLOCK, "").replace(/\s+$/, "");
  return clean.trim() === EMPTY_REGION ? "" : clean;
}
const same = (a, b) => !!a && !!b && a.uuid === b.uuid;
const inUse = (item) => (item.type === "augment" ? item.system?.active === true : item.system?.equipped === true);
const stackOf = (entry) => Math.max(1, Math.min(Math.max(1, Number(entry.stackMax ?? 5) || 5), Number(entry.stack ?? entry.count ?? 1) || 1));

/**
 * sys: lo mismo que recibe overclaw.js, mas
 *   enabled() si la opcion esta prendida; stamp(script, opciones) el del sistema;
 *   resist(actor, barra, tipo) { key, multiplier }; reducible(objetivo) { standard, pause } y pauseBudget(actor);
 *   targeted() los personajes que senala quien usa el menu;
 *   trail(actor) puntos en casillas del movimiento del turno; cell(actor) su lugar; whisper(actor, texto) aviso solo para sus duenos.
 */
export function createBase(moduleId, sys) {
  // ── Scripts en memoria ─────────────────────────────────────────────────────

  /** Efectos de un objeto que este modulo automatiza: los que el sistema todavia no hace. */
  function covered(item) {
    if (!HOSTS.includes(item?.type) || !sys.enabled()) return [];
    const kind = item.type === "tool" ? "skill" : item.type;
    const source = item._source?.system ?? item.system ?? {};
    const lines = new Set(strip(source.easyEffects).split("\n").map((line) => line.trim()));
    return (Array.isArray(source.effects) ? source.effects : Object.values(source.effects ?? {})).filter((entry) => {
      const effect = BASE_EFFECTS[`${entry?.appliesTo || kind}/${entry?.name}`];
      return effect && !String(entry.effectUuid ?? "").startsWith(`Compendium.${moduleId}.`)
        && !String(entry.easyEffectsTemplate ?? "").trim() && !lines.has(`# ${entry.name}`);
    }).map((entry) => ({ entry, ...BASE_EFFECTS[`${entry.appliesTo || kind}/${entry.name}`] }));
  }

  function blockFor(item) {
    if (item.type === "status") {
      const script = item.actor && sys.enabled() && BASE_STATUSES[item.name];
      return script && !strip(item._source?.system?.easyEffects).trim() ? [script] : [];
    }
    return covered(item).map(({ entry, note, script }) => {
      const text = script && sys.stamp(script, { mode: entry.mode === "negative" ? "negative" : "positive", n: stackOf(entry), procResult: entry.procResult ?? "none", procChoice: entry.procChoice ?? "none" })
        // En una derrota no hay "antes de los resultados".
        .replaceAll("[Clash Lose Before Results]", "[Clash Lose]");
      const missing = script && !text.trim() ? "# Elegí Win o Lose en este efecto para que funcione." : "";
      return [`# ${entry.name}`, note, missing, text].filter(Boolean).join("\n");
    });
  }

  /** Lo que tiene que leer el sistema en system.easyEffects, o null si no hay nada que sumar. */
  function supplement(item) {
    const blocks = blockFor(item);
    if (!blocks.length) return null;
    const own = strip(item._source?.system?.easyEffects);
    // La region vacia hace que el boton de sincronizar del sistema no tome este texto por una edicion a mano.
    return `${own.trim() ? own : EMPTY_REGION}\n\n${OPEN}\n# Lo suma el módulo: no se guarda en la ficha y lo que edites acá se pierde.\n\n${blocks.join("\n\n")}\n${CLOSE}`;
  }

  // ── Consultas ──────────────────────────────────────────────────────────────

  const nOf = (item, name) => covered(item).filter(({ entry }) => entry.name === name && entry.mode !== "negative").reduce((sum, { entry }) => sum + stackOf(entry), 0);
  const augmentN = (actor, name) => [...(actor?.items ?? [])].reduce((sum, item) => sum + (item.type === "augment" && inUse(item) ? nOf(item, name) : 0), 0);
  const value = (actor, name) => Number(actor?.system?.attributes?.[name]?.value) || 0;
  const top = (actor, name) => Number(actor?.system?.attributes?.[name]?.max) || 0;
  const read = (actor, key, empty) => { try { return JSON.parse(sys.flag(actor, key) || "null") ?? empty; } catch { return empty; } };
  const write = (actor, key, data) => sys.mark(actor, data === null ? { unset: [key] } : { set: { [key]: JSON.stringify(data) } });
  const fighters = (actor) => { const all = sys.fighters(actor); return all.some((a) => same(a, actor)) ? all : [actor, ...all]; };
  const within = (a, b, range) => { if (same(a, b)) return true; const d = sys.distance(a, b); return d !== null && d <= range; };
  const panicking = (actor) => [...actor.items].some((i) => i.type === "status" && /^Panic\b/.test(i.name) && !i.system?.pending && actor.getStatusStacks(i.name) > 0);

  const add = (actor, statusName, amount, from, later = false) => amount > 0 && sys.run(actor, later ? "addPendingStatusStacks" : "addStatusStacks",
    { statusName, amount, ...(later ? { arrival: "round" } : {}), originUuid: from?.uuid ?? null });
  const lose = (actor, statusName, amount) => amount > 0 && sys.run(actor, "removeStatusStacks", { statusName, amount });
  const hurt = (actor, pool, amount, attacker, sourceLabel) => amount > 0 && sys.run(actor, "applyDamage", { amount, options: { op: "full", pool, skipResistance: true, attacker, sourceLabel } });
  const heal = (actor, pool, amount, sourceLabel, healer = actor) => amount > 0 && sys.run(actor, "applyDamage", { amount, options: { op: "heal", pool, healer, sourceLabel } });

  async function pickOne(actor, list, prompt) {
    if (list.length < 2) return list[0] ?? null;
    const answer = await sys.choose(actor, prompt, list.map((a, i) => ({ id: `pick${i}`, label: a.name })));
    return list[Number(/^pick(\d+)$/.exec(answer ?? "")?.[1] ?? -1)] ?? null;
  }
  async function pickName(actor, prompt, names) {
    if (names.length < 2) return names[0] ?? null;
    const answer = await sys.choose(actor, prompt, names.map((label, i) => ({ id: `name${i}`, label })));
    return names[Number(/^name(\d+)$/.exec(answer ?? "")?.[1] ?? -1)] ?? null;
  }
  /** Un numero de 0 a max. Con mas de 10 pregunta primero la decena, para no llenar la pantalla de botones. */
  async function pickAmount(actor, prompt, max) {
    let [from, to] = [0, max];
    if (max > 10) {
      const spans = [];
      for (let start = 1; start <= max; start += 10) spans.push([start, Math.min(max, start + 9)]);
      const answer = await sys.choose(actor, prompt, [{ id: "none", label: "0" }, ...spans.map(([a, b], i) => ({ id: `span${i}`, label: a === b ? `${a}` : `${a} a ${b}` }))]);
      const span = spans[Number(/^span(\d+)$/.exec(answer ?? "")?.[1] ?? -1)];
      if (!span) return 0;
      [from, to] = span;
      if (from === to) return from;
    }
    const answer = await sys.choose(actor, prompt, Array.from({ length: to - from + 1 }, (_, i) => ({ id: `n${from + i}`, label: `${from + i}` })));
    return Number(/^n(\d+)$/.exec(answer ?? "")?.[1] ?? 0);
  }

  // ── Movimiento y clash en curso ────────────────────────────────────────────

  /** Ultimo tramo recto: de donde salio y cuantas casillas. points: { x, y, forced }. */
  function lastRun(points) {
    let way = null;
    let start = points.at(-1) ?? null;
    for (let i = points.length - 1; i > 0; i--) {
      if (points[i].forced) break;
      const step = { x: points[i].x - points[i - 1].x, y: points[i].y - points[i - 1].y };
      if (!step.x && !step.y) continue;
      if (way && (Math.abs(way.x * step.y - way.y * step.x) > 1e-6 || way.x * step.x + way.y * step.y <= 0)) break;
      way ??= step;
      start = points[i - 1];
    }
    const end = points.at(-1);
    return { start, end, squares: start && end ? Math.round(Math.max(Math.abs(end.x - start.x), Math.abs(end.y - start.y))) : 0 };
  }

  let current = null;
  const rival = (actor) => (same(current?.attacker, actor) ? current.defender : same(current?.defender, actor) ? current.attacker : null);
  const sideOf = (actor) => (same(current?.attacker, actor) ? "attacker" : same(current?.defender, actor) ? "defender" : null);
  const turnKey = (actor) => { const combat = sys.combatOf(actor); return combat ? `${combat.id}:${combat.round}:${combat.turn}` : ""; };

  function begin({ actor, clash, attacker, defender, usedItem, attackerItem }) {
    if (!clash || !attacker || !defender) return;
    if (current?.clash !== clash) {
      current = { clash, attacker, defender, weapon: null, used: {}, trades: [], hp: new Map([attacker, defender].map((a) => [a.uuid, value(a, "hp")])), healed: new Map(), run: { charge: 0, toward: 0 } };
      if (sys.enabled() && sys.isTurnOf(attacker)) {
        const points = sys.trail(attacker);
        const spent = read(attacker, "ranAt", {});
        const from = spent.turn === turnKey(attacker) ? Math.min(spent.at, Math.max(0, points.length - 1)) : 0;
        // Los puntos intermedios de una diagonal no son un cambio de direccion.
        const { start, end, squares } = lastRun(points.slice(from).filter((p, i, all) => !p.intermediate || i === 0 || i === all.length - 1));
        const goal = sys.cell(defender);
        const gap = (p) => Math.max(Math.abs(p.x - goal.x), Math.abs(p.y - goal.y));
        current.run = { charge: squares, toward: squares && goal ? Math.max(0, Math.min(squares, Math.round(gap(start) - gap(end)))) : 0 };
        current.points = points.length;
      }
    }
    const weapon = attackerItem ?? (same(actor, attacker) && usedItem?.type === "weapon" ? usedItem : null);
    if (weapon) current.weapon = weapon;
  }
  const weaponOf = (actor) => (sideOf(actor) === "attacker" && current.weapon) || [...actor.items].find((i) => i.type === "weapon" && inUse(i)) || null;
  const melee = (weapon) => !!weapon && weapon.system?.weaponType !== "ranged";

  /** Lone Fighter: nadie mas del bando actuo contra el rival en esta ronda ni en la anterior, y no hay aliados cerca. */
  function lone(actor) {
    const other = rival(actor);
    const weapon = other && weaponOf(actor);
    if (!melee(weapon) || sys.distance(actor, other) === null || !within(actor, other, Math.max(1, Number(weapon.system?.range) || 1))) return 0;
    const allies = sys.alliesOf(actor);
    if (allies.some((a) => within(actor, a, 2))) return 0;
    const engaged = read(other, "engaged", {});
    return allies.some((a) => engaged[a.uuid] >= sys.round(actor) - 1) ? 0 : 1;
  }

  const formula = (text, n) => text.replace(/[()[\]]/g, "").split("+").reduce((sum, part) => sum + part.split("*").reduce((all, one) => all * (one.trim() === "N" ? n : Number(one) || 0), 1), 0);
  /** Stacks de un estado que van a sumar los efectos de este personaje al ganar este clash, segun su texto. */
  function incoming(actor, status, verb) {
    const side = sideOf(actor);
    const link = new RegExp(`${verb} \\[?\\(?([\\dN+*() ]+)\\]? (?:stacks? of )?\\[\\[/status ${status}\\]\\](?! next)`, "gi");
    const stance = side === "attacker" || current?.stance === "counter" ? "attack" : "defense";
    const items = [...(current?.used[side] ?? []), ...[...actor.items].filter((i) => ["augment", "outfit"].includes(i.type) && inUse(i))];
    return items.flatMap((item) => item.system?.effects ?? [])
      .filter((e) => e.mode !== "negative" && /^onClash(Result)?$/.test(e.procOn ?? "") && e.procResult !== "lose" && ["", "none", stance].includes(e.procChoice ?? ""))
      .reduce((sum, e) => sum + [...String(e.positive ?? "").replace(/<[^>]+>/g, " ").matchAll(link)].reduce((all, [, text]) => all + formula(text, stackOf(e)), 0), 0);
  }

  function facts(actor) {
    return {
      /** Casillas en linea recta justo antes de un ataque cuerpo a cuerpo del turno propio. */
      get charge() { return sideOf(actor) === "attacker" && melee(weaponOf(actor)) ? current.run.charge : 0; },
      get toward() { return sideOf(actor) === "attacker" ? current.run.toward : 0; },
      get lone() { return lone(actor); },
      get fallen() { return sys.alliesOf(actor).filter((a) => top(a, "hp") > 0 && value(a, "hp") <= 0).length; },
      /** Posturas que tiene: 1 Slasher, 2 Slayer, 3 las dos. */
      get stances() { return STANCES.reduce((sum, name, i) => sum + (augmentN(actor, name) ? 2 ** i : 0), 0); },
      get poiseGain() { return incoming(actor, "Poise", "Gain"); },
      get poise() { return actor.getStatusStacks("Poise") + incoming(actor, "Poise", "Gain"); },
      get ruinGain() { return incoming(actor, "Ruin", "(?:Inflict|Apply)"); },
      get ruin() { return (rival(actor)?.getStatusStacks("Ruin") ?? 0) + incoming(actor, "Ruin", "(?:Inflict|Apply)"); },
      get turbulence() { return shifting.get(actor.uuid) ?? 0; },
      /** Lo que Fanaticism le saca a Reduce Status: la mitad, redondeada en contra. */
      get halved() { return Math.ceil(sys.reduceBudget(actor) / 2); },
    };
  }

  // ── Marcas ─────────────────────────────────────────────────────────────────

  /** Las marcas puestas por un personaje: [{ kind, brand, to, n, type }]. brand: puesta con Loaded Branding, es una fuente aparte. */
  const ledger = (actor) => read(actor, "marks", []);
  const nameOf = (kind) => `Mark [${kind}]`;
  const standing = (target, mark) => mark.to === target?.uuid && target.getStatusStacks(nameOf(mark.kind)) > 0;
  const works = (kind) => (CLAW_MARKS[kind] ? sys.isOn("overclaw") : sys.enabled());
  const kinds = () => [...MARKS, ...Object.keys(CLAW_MARKS)].filter(works);
  const effectOf = (kind) => CLAW_MARKS[kind] ?? `Target for ${kind}`;
  /** Estados de cada lado al empezar el clash, para Crippling Mark. */
  const before = new WeakMap();
  const grants = (item, kind) => (item.type !== "augment" || !inUse(item) ? 0 : (CLAW_MARKS[kind] ? effectN : nOf)(item, effectOf(kind)));
  const sources = (actor, kind) => [...(actor?.items ?? [])].reduce((sum, item) => sum + grants(item, kind), 0);
  const marksOn = (actor, target, kind) => (works(kind) && actor && target ? ledger(actor).find((m) => m.kind === kind && standing(target, m)) ?? null : null);
  const marked = (actor, target) => !!actor && !!target && ledger(actor).some((m) => works(m.kind) && standing(target, m));
  const targetOf = (actor, mark) => fighters(actor).find((a) => a.uuid === mark.to) ?? null;

  async function unmark(actor, mark) {
    const target = targetOf(actor, mark);
    if (target) await lose(target, nameOf(mark.kind), Math.min(mark.n, target.getStatusStacks(nameOf(mark.kind))));
  }
  async function place(actor, kind, target, brand = false) {
    const all = ledger(actor);
    const old = all.filter((m) => m.brand === brand && (brand || m.kind === kind));
    for (const mark of old) await unmark(actor, mark);
    const mark = { kind, brand, to: target.uuid, n: brand ? 1 : Math.max(1, sources(actor, kind)) };
    if (kind === "Analysis") mark.type = await analyse(actor, target);
    await write(actor, "marks", [...all.filter((m) => !old.includes(m)), mark]);
    await add(target, nameOf(kind), mark.n, actor);
    await sys.say(actor, `marca a ${target.name}: ${kind}.`);
  }

  /** Avisa una resistencia debil. Si no tiene, el objetivo elige con que tipo va a contar. */
  async function analyse(actor, target) {
    const all = ["hp", "st"].flatMap((pool) => TYPES.map((type) => ({ pool, type, ...sys.resist(target, pool, type.toLowerCase()) })));
    const worst = Math.max(...all.map((r) => r.multiplier));
    const weakest = all.filter((r) => r.multiplier === worst);
    if (worst > 1) {
      const { pool, type, key } = weakest[0];
      await sys.whisper(actor, `Analysis: ${target.name} tiene ${pool.toUpperCase()} ${type} en ${key[0].toUpperCase()}${key.slice(1)}.`);
      return "";
    }
    const types = [...new Set(weakest.map((r) => r.type))];
    const type = await pickName(target, "Analysis: ¿con qué tipo de daño vas a recibir Fragile?", types) ?? types[0];
    await sys.whisper(actor, `Analysis: ${target.name} no tiene resistencias Weak ni Fatal. Cuenta ${type}.`);
    return type;
  }

  /** A quienes se puede marcar: aliados con Aid y Tending, enemigos con el resto. */
  function markable(actor, kind) {
    const others = fighters(actor).filter((a) => !same(a, actor));
    const wanted = others.filter((a) => (sys.sideOf(a) === sys.sideOf(actor)) === FRIENDLY.includes(kind));
    return wanted.length ? wanted : others;
  }

  async function brand(actor, target, own) {
    const options = own ? kinds().filter((kind) => sources(actor, kind)) : kinds();
    if (!options.length) { await sys.say(actor, "no tiene ninguna Mark disponible."); return; }
    const kind = await pickName(actor, `¿Qué Mark ponerle a ${target.name}?`, options);
    if (kind) await place(actor, kind, target, !own);
  }
  async function shift(actor) {
    const live = ledger(actor).filter((m) => { const target = targetOf(actor, m); return target && standing(target, m); });
    if (!live.length) { await sys.say(actor, "no tiene una Mark puesta para pasar."); return; }
    const label = (m) => `${m.kind}: ${targetOf(actor, m).name}${m.brand ? " (Loaded Branding)" : ""}`;
    const name = await pickName(actor, "Target Shift: ¿qué Mark pasar?", live.map(label));
    const mark = live.find((m) => label(m) === name);
    if (!mark) return;
    const target = await pickOne(actor, markable(actor, mark.kind).filter((a) => a.uuid !== mark.to), "Target Shift: ¿a quién?");
    if (target) await place(actor, mark.kind, target, mark.brand);
  }

  const assassinate = (actor, target) => marksOn(actor, target, "Assassination") && hurt(target, "hp", 3, actor, "Target for Assassination");

  /** Lo que las Marks de overCLAW cambian en la tirada de quien ataca. Antes de cualquier espera: el dado se tira apenas vuelve este aviso. */
  function aim({ side, attacker, defender, attackerItem, clash }) {
    if (!clash || !attacker || !defender || !sys.isOn("overclaw")) return null;
    if (!before.has(clash)) before.set(clash, new Map([attacker, defender].map((a) => [a.uuid, CRIPPLED.map((name) => a.getStatusStacks(name))])));
    if (side !== "attacker" || clash.pmhbExtra) return null;
    const less = duel(attacker, protectedBy(clash, defender) ?? defender);
    const more = attackerItem?.system?.weaponType === "ranged" ? sys.alliesOf(attacker).filter((a) => !same(a, attacker) && marksOn(a, defender, "Spotter")).length : 0;
    if (!less && !more) return null;
    const bonuses = ((clash.bonuses ??= {}).attacker ??= {});
    bonuses.attackPower = (Number(bonuses.attackPower) || 0) - less + more;
    return sys.say(attacker, [less && `Target for Dueling: ${less} menos de Dice Power por no atacar a su rival de duelo.`, more && `Target Spotter: ${more} más de Dice Power contra ${defender.name}.`].filter(Boolean).join(" "));
  }
  /** Target for Dueling: cuanto pierden quien marco y su marcado al atacar a cualquier otro. Cuenta a quien iba el ataque, no quien lo intercepto. */
  function duel(attacker, aimed) {
    let less = 0;
    const all = fighters(attacker);
    for (const owner of all) {
      for (const mark of ledger(owner)) {
        const target = mark.kind === "Dueling" ? all.find((a) => standing(a, mark)) : null;
        const other = !target ? null : same(owner, attacker) ? target : same(target, attacker) ? owner : null;
        if (other && !same(other, aimed) && value(other, "hp") > 0) less += mark.n;
      }
    }
    return less;
  }
  /** Crippling Mark, como los [Status+] del sistema: 1 mas de cada estado que le subio al marcado durante el clash. */
  async function cripple({ clash, attacker, defender }) {
    const old = clash && before.get(clash);
    if (!old || !attacker || !defender) return;
    before.delete(clash);
    const work = [];
    for (const [owner, target] of [[attacker, defender], [defender, attacker]]) {
      // En los ataques de mas los estados van a la mitad: 1 no suma.
      if ((clash.pmhbExtra && same(owner, attacker)) || !marksOn(owner, target, "Crippling")) continue;
      CRIPPLED.forEach((name, i) => { if (target.getStatusStacks(name) > (old.get(target.uuid)?.[i] ?? 0)) work.push([target, name, owner]); });
    }
    for (const [target, name, owner] of work) await add(target, name, 1, owner);
  }

  // ── Posturas ───────────────────────────────────────────────────────────────

  async function takeStance(actor, name) {
    for (const other of [...STANCES, STRIKER]) if (other !== name) await lose(actor, other, actor.getStatusStacks(other));
    if (!actor.getStatusStacks(name)) await add(actor, name, 1, actor);
  }

  // ── Reduce Status ──────────────────────────────────────────────────────────

  const fanatic = (actor) => sys.enabled() && (actor?.getStatusStacks?.(nameOf("Fanaticism")) ?? 0) > 0;
  /** La ventana Reduce Status del sistema para quien tiene Fanaticism: sin los estados que no puede bajar. */
  function restrict(view) {
    if (!view?.pause) return view;
    const rows = view.pause.rows.filter((row) => !LOCKED.includes(row.name));
    if (rows.length === view.pause.rows.length) return view;
    const pauseItemId = rows.find((row) => row.checked)?.itemId ?? rows[0]?.itemId ?? null;
    const paused = view.submit?.mode === "pause";
    return {
      ...view, showModes: view.showModes && rows.length > 0, selection: { ...view.selection, pauseItemId },
      pause: rows.length ? { ...view.pause, rows: rows.map((row) => ({ ...row, checked: row.itemId === pauseItemId })) } : null,
      submit: !paused ? view.submit : rows.length ? { ...view.submit, pauseItemId } : { mode: "standard", pauseItemId: null, amounts: {} },
    };
  }

  /** Reduce Status con preguntas: elige estado y cantidad hasta gastar lo que puede. Devuelve cuanto bajo. */
  async function reduce(actor, target, limit = Infinity) {
    const { standard, pause } = sys.reducible(target);
    const locked = fanatic(actor);
    const hard = Math.min(limit, sys.pauseBudget(actor));
    const open = [...standard, ...(hard > 0 ? pause.filter((s) => !locked || !LOCKED.includes(s)) : [])];
    const budget = Math.min(limit, sys.reduceBudget(actor));
    let left = budget;
    while (left > 0) {
      const names = open.filter((s) => target.getStatusStacks(s) > 0 && (left === budget || standard.includes(s)));
      if (!names.length) break;
      const answer = await sys.choose(actor, `Reduce Status en ${target.name}: quedan ${left}.`, [
        ...names.map((name, i) => ({ id: `status${i}`, label: `${name} (${target.getStatusStacks(name)})` })), { id: "done", label: "Listo" }]);
      const name = names[Number(/^status(\d+)$/.exec(answer ?? "")?.[1] ?? -1)];
      if (!name) break;
      // Los que pausan a otro (Renewed Blaze...) se bajan solos y con su propio limite, como en la accion del sistema.
      if (pause.includes(name)) { const amount = Math.min(hard, target.getStatusStacks(name)); await lose(target, name, amount); return amount; }
      const amount = await pickAmount(actor, `${name}: ¿cuánto bajar?`, Math.min(left, target.getStatusStacks(name)));
      await lose(target, name, amount);
      left -= amount;
    }
    return budget - left;
  }

  // ── Regeneration Storage y Turbulence ──────────────────────────────────────

  const POOLS = ["hp", "st"];
  const storedKey = (pool) => `stored_${pool}`;
  const stored = (actor, pool) => Number(sys.flag(actor, storedKey(pool))) || 0;

  /** Antes de curar. true si se guardo y no hay que aplicar la curacion. */
  async function store(actor, amount, options) {
    const pool = [options.pool].flat().length === 1 ? [options.pool].flat()[0] : null;
    if (!POOLS.includes(pool) || !(amount > 0) || options.sourceLabel === STORE_LABEL || !sys.combatOf(actor)) return false;
    // La curacion de ST de un Evade sale del boton del chat y es la unica que no dice de donde viene.
    if (pool === "st" && !options.sourceLabel && !options.source && !options.item && !options.itemUuid && [undefined, actor.uuid].includes(options.healer?.uuid ?? options.healerUuid)) return false;
    const room = STORE_LIMIT - stored(actor, pool);
    if (room <= 0 || !augmentN(actor, `Regeneration Storage [${pool.toUpperCase()}]`)) return false;
    const saved = Math.min(room, Math.floor(amount * 1.5));
    const answer = await sys.choose(actor, `Va a recuperar ${amount} ${pool.toUpperCase()}. ¿Guardarlo? (${stored(actor, pool)} de ${STORE_LIMIT} guardados)`,
      [{ id: "heal", label: `Recuperar ${amount} ahora` }, { id: "store", label: `Guardar ${saved}` }]);
    if (answer !== "store") return false;
    await sys.mark(actor, { set: { [storedKey(pool)]: stored(actor, pool) + saved } });
    await sys.say(actor, `guarda ${saved} ${pool.toUpperCase()} (${stored(actor, pool)} de ${STORE_LIMIT}).`);
    return true;
  }
  /** Gasta lo que haga falta de lo guardado; lo que sobra queda. */
  async function release(owner, to, pool) {
    const amount = Math.min(stored(owner, pool), Math.max(0, top(to, pool) - value(to, pool)));
    if (amount <= 0) return 0;
    await sys.mark(owner, { set: { [storedKey(pool)]: stored(owner, pool) - amount } });
    await heal(to, pool, amount, STORE_LABEL, owner);
    return amount;
  }

  const turbulent = (actor, options) => options.op !== "heal" && !options.skipEasyEffects && [options.pool].flat().includes("st") && augmentN(actor, "Turbulence") > 0 && !panicking(actor) && value(actor, "sp") > 0;
  const shifting = new Map();
  /** Cuanto del dano de ST que viene se quiere recibir en SP. */
  async function turbulence(actor, amount, options) {
    const factor = { half: 0.5, double: 2 }[options.op] ?? 1;
    const { multiplier } = options.skipResistance || options.source ? { multiplier: 1 } : sys.resist(actor, "st", String(options.damageType ?? "").toLowerCase());
    const total = Math.floor(Math.floor(amount * factor) * multiplier) + (Number(options.afterResistance) || 0);
    if (total <= 0) return 0;
    return pickAmount(actor, `Turbulence: recibe ${total} de daño de ST (tiene ${value(actor, "st")}). ¿Cuánto pasar a SP? (tiene ${value(actor, "sp")})`, Math.min(total, value(actor, "sp")));
  }
  /** Aplica el dano: el script del augment le resta al ST lo elegido (self.core.turbulence) y despues va como dano de SP. */
  async function turn(actor, amount, options, apply) {
    const asked = await turbulence(actor, amount, options);
    if (!(asked > 0)) return apply();
    shifting.set(actor.uuid, asked);
    let applied;
    try { applied = await apply(); } finally { shifting.delete(actor.uuid); }
    await hurt(actor, "sp", prevented(applied, asked), null, "Turbulence");
    return applied;
  }
  /** Lo que de verdad se evito de ST, segun el detalle que devuelve el sistema: nunca mas de lo que habia. */
  function prevented(applied, asked) {
    const row = (applied?.breakdown ?? []).find((b) => b.key === "afterResistance" && b.pool === "st");
    return row ? Math.max(0, row.from + row.amount + asked) - Math.max(0, row.from + row.amount) : asked;
  }

  // ── Avisos del sistema ─────────────────────────────────────────────────────

  /** Panic forzado por Altered Psyche: el nombre del estado que corresponde. */
  function panicName(actor, statusName) {
    if (!/^Panic \[/.test(String(statusName)) || !sys.enabled()) return statusName;
    const kind = PANICS.find((one) => augmentN(actor, `Altered Psyche [${one}]`));
    return kind ? `Panic [${kind}]` : statusName;
  }

  /** Un personaje le puso un estado a otro. Se llama con quien lo puso esta vez: el estado solo recuerda al primero. */
  async function given(target, statusName, originUuid) {
    if (!originUuid || /^Mark \[/.test(statusName) || !sys.enabled() || !target.getStatusStacks(nameOf("Aid"))) return;
    const giver = fighters(target).find((a) => a.uuid === originUuid);
    if (giver && marksOn(giver, target, "Aid")) await heal(target, "hp", 3, "Target for Aid", giver);
  }

  async function clashStarted(payload) {
    begin(payload);
    const { side, attacker, defender, clash } = payload;
    if (!payload[side] || !current) return;
    current.stance = payload.retaliationType;
    current.used[side] = [payload[`${side}Item`], payload[`${side}Skill`]].filter(Boolean);
    const work = [];
    const extra = side === "attacker" && !!clash.pmhbExtra;
    const weapon = extra ? null : side === "attacker" ? payload.attackerItem : payload.retaliationType === "counter" ? payload.defenderItem : null;
    // overclaw.js ya cobra el Charge junto con el resto del Ammo.
    if (weapon && nOf(weapon, CHARGE_AMMO) && !sys.isOn("overclaw")) {
      const actor = payload[side];
      if (actor.getStatusStacks("Charge") >= 2) {
        // El sistema da desventaja por disparar sin municion: se compensa antes de la tirada.
        if (!payload[`${side}Ammo`]) { const bonuses = (clash.bonuses[side] ??= {}); bonuses.advantage = (Number(bonuses.advantage) || 0) + 1; }
        work.push(lose(actor, "Charge", 2));
      } else work.push(sys.say(actor, `no tiene 2 Charge para disparar ${weapon.name}.`));
    }
    if (side === "attacker" && !extra) {
      const saved = protectedBy(clash, defender);
      if (saved && marksOn(defender, saved, "Aid")) work.push(heal(saved, "hp", 5, "Target for Aid", defender));
      if (current.points) work.push(write(attacker, "ranAt", { turn: turnKey(attacker), at: current.points - 1 }));
      if (sys.combatOf(defender) && fighters(attacker).some((a) => augmentN(a, "Lone Fighter"))) {
        work.push(write(defender, "engaged", { ...read(defender, "engaged", {}), [attacker.uuid]: sys.round(attacker) }));
      }
    }
    await Promise.all(work);
  }
  /** A quien estaba dirigido el ataque que alguien intercepto con Protect. */
  function protectedBy(clash, defender) {
    const info = clash?.interception;
    if (!info || !defender) return null;
    return fighters(defender).find((a) => (info.originalTargetTokenId && sys.tokenOf(a)?.id === info.originalTargetTokenId) || (!info.originalTargetTokenId && a.id === info.originalTargetActorId)) ?? null;
  }

  async function clashResolved({ winner, loser, attacker, retaliationType, clash }) {
    // Los ataques de mas de una skill no repiten lo de quien ataca.
    if (clash?.pmhbExtra && same(winner, attacker)) return;
    if (marksOn(winner, loser, "Subjugation")) {
      await hurt(loser, "sp", 2, winner, "Target for Subjugation");
      await heal(winner, "sp", 2, "Target for Subjugation");
    }
    const mark = marksOn(winner, loser, "Analysis");
    const type = TYPES.find((one) => one.toLowerCase() === String(clash?.damageType ?? "").toLowerCase());
    if (!mark || !type || !(same(winner, attacker) || retaliationType === "counter")) return;
    if (mark.type ? mark.type === type : POOLS.some((pool) => sys.resist(loser, pool, type.toLowerCase()).multiplier > 1)) await add(loser, `${type} Fragile`, 2, winner, true);
  }

  async function attackConnected({ attacker, defender, clash }) {
    if (clash?.pmhbExtra && same(attacker, current?.attacker)) return;
    if (marksOn(attacker, defender, "Exploitation")) await add(attacker, "Charge", 2, attacker);
    await assassinate(attacker, defender);
  }
  const burstTriggered = ({ burstee, burster, attacker, statusName }) => (["Rupture", "Tremor"].includes(statusName) ? assassinate(burster ?? attacker, burstee) : null);

  async function trade() {
    if (!current) return;
    for (const one of [...current.trades]) {
      // Las curaciones del final del clash llegan un momento despues; mas tarde ya no cuentan.
      if (Date.now() > one.until) { current.trades.splice(current.trades.indexOf(one), 1); continue; }
      if ((current.healed.get(one.actor.uuid) ?? 0) < 2 * one.n) continue;
      current.trades.splice(current.trades.indexOf(one), 1);
      await add(one.target, "Bleed", one.n, one.actor);
    }
  }
  /** Lleva la cuenta del HP recuperado durante el clash. */
  function healthChanged(actor) {
    if (!current?.hp.has(actor.uuid)) return null;
    const [before, now] = [current.hp.get(actor.uuid), value(actor, "hp")];
    current.hp.set(actor.uuid, now);
    if (now <= before) return null;
    current.healed.set(actor.uuid, (current.healed.get(actor.uuid) ?? 0) + now - before);
    return trade();
  }

  async function procTriggered(payload) {
    const { procName, focus, proccer, proc, target, item } = payload;
    if (!sys.enabled()) return null;
    const amount = Number(proc.binds.amount) || 0;
    if (procName === "Bleed") {
      if (!item) return null;
      for (const one of fighters(focus)) if (!same(one, focus) && value(one, "hp") > 0 && augmentN(one, "Blood Cycler") && within(one, focus, 3)) await heal(one, "hp", 2, "Blood Cycler");
      return null;
    }
    if (procName === "Critical") return item ? assassinate(focus, target) : null;
    if (procName === "DevastatingHit") return assassinate(focus, target);
    if (procName === "Brand") return proccer && brand(proccer, focus, Number(proc.binds.own) > 0);
    if (procName === "Shift Mark") return shift(focus);
    if (procName === "Force Damage") return hurt(focus, "hp", amount > 0 ? await sys.roll(`${amount}d8`) : 0, proccer, "Force");
    if (procName === "Circle Throw") return circleThrow(proccer ?? target, focus, Number(proc.binds.squares) || 0);
    if (procName === "Trade Wounds") {
      if (!current || !proccer) return null;
      current.trades.push({ actor: proccer, target: focus, n: amount, until: Date.now() + 5000 });
      return trade();
    }
    if (procName === "Ward") {
      const saved = protectedBy(current?.clash, focus);
      if (!saved || !marked(focus, saved)) return sys.say(focus, "Bodyguard solo sirve al proteger con Protect a un objetivo marcado.");
      for (const [key, n] of Object.entries(proc.binds)) await add(saved, key.replace(/_/g, " "), Number(n), focus, true);
      return null;
    }
    if (procName === "Reenergize") {
      const spent = await pickAmount(focus, "Reenergize: ¿cuánto Overcharge consumir?", focus.getStatusStacks("Overcharge"));
      await lose(focus, "Overcharge", spent);
      return add(focus, "Charge", 8 * spent, focus);
    }
    if (procName === "Reduce Statuses") {
      const reduced = await reduce(focus, focus, amount || Infinity);
      return Number(proc.binds.smoke) > 0 ? add(focus, "Smoke", Math.floor(reduced / 2), focus) : null;
    }
    return null;
  }

  const WAYS = [["↖", -1, -1], ["↑", 0, -1], ["↗", 1, -1], ["←", -1, 0], ["→", 1, 0], ["↙", -1, 1], ["↓", 0, 1], ["↘", 1, 1]];
  async function circleThrow(actor, target, squares) {
    const arrow = await pickName(actor, `Circle Throw: ¿hacia dónde empujar a ${target.name}?`, WAYS.map(([one]) => one));
    const way = WAYS.find(([one]) => one === arrow);
    return way ? sys.push({ mover: target, from: actor, squares, way: { x: way[1], y: way[2] } }) : null;
  }

  /** Encirclement: antes de que lleguen los estados de la ronda siguiente. */
  async function endOfRound({ actor }) {
    if (!actor || !sys.enabled()) return;
    const mark = ledger(actor).find((m) => m.kind === "Encirclement" && targetOf(actor, m) && standing(targetOf(actor, m), m));
    if (!mark) return;
    const target = targetOf(actor, mark);
    for (const one of [actor, ...sys.alliesOf(actor)]) if (value(one, "hp") > 0 && within(one, target, 2)) await add(one, "Haste", 2, actor, true);
  }

  /** Unstoppable: solo el GM activo. */
  async function statusCreated(actor, name, combat) {
    if (!/^Panic\b/.test(name) || !combat?.started || !sys.enabled() || !augmentN(actor, "Unstoppable") || sys.flag(actor, "unstoppable") === combat.id || !actor.getStatusStacks(name)) return;
    await sys.mark(actor, { set: { unstoppable: combat.id } });
    await lose(actor, name, actor.getStatusStacks(name));
    await heal(actor, "sp", top(actor, "sp") - value(actor, "sp"), "Unstoppable");
    await sys.say(actor, "Unstoppable: sale de Panic y recupera todo el SP.");
  }

  /** Fin del combate, solo el GM activo: ofrece lo guardado y saca las marcas. */
  async function finish(combat) {
    const all = [...new Map(combat.combatants.filter((c) => c.actor).map((c) => [c.actor.uuid, c.actor])).values()];
    const find = (uuid) => all.find((a) => a.uuid === uuid);
    for (const actor of all) {
      for (const mark of ledger(actor)) {
        const target = find(mark.to);
        if (target) await lose(target, nameOf(mark.kind), Math.min(mark.n, target.getStatusStacks(nameOf(mark.kind))));
      }
      const unset = ["marks", "engaged", "ranAt", "unstoppable"].filter((key) => sys.flag(actor, key) !== undefined);
      if (unset.length) await sys.mark(actor, { unset });
    }
    if (!sys.enabled()) return;
    for (const actor of all) {
      for (const pool of POOLS) {
        const amount = stored(actor, pool);
        if (!amount) continue;
        const near = [actor, ...all.filter((a) => !same(a, actor) && sys.sideOf(a) === sys.sideOf(actor) && within(actor, a, 1))].filter((a) => value(a, pool) < top(a, pool));
        const answer = near.length ? await sys.choose(actor, `Terminó el combate: quedan ${amount} ${pool.toUpperCase()} guardados. ¿Quién los usa?`,
          [...near.map((a, i) => ({ id: `use${i}`, label: a.name })), { id: "drop", label: "Nadie" }]) : null;
        const to = near[Number(/^use(\d+)$/.exec(answer ?? "")?.[1] ?? -1)];
        if (to) await release(actor, to, pool);
        await sys.mark(actor, { unset: [storedKey(pool)] });
      }
    }
  }

  // ── Menu de acciones ───────────────────────────────────────────────────────

  async function pay(actor, consume) {
    if (!consume || !sys.combatOf(actor)) return true;
    if (value(actor, "reactions") < 1) return false;
    await sys.run(actor, "applyRuntimeResource", { nounId: "reaction", mode: "remove", amount: 1 });
    return true;
  }

  /** { id, family, label, item, action, reaction, ownTurn, detail, why, run }. action y reaction: cuantas cuesta. */
  function actionsOf(actor, { consume = true } = {}) {
    if (!actor) return [];
    const list = [];
    const source = (name) => [...actor.items].find((i) => i.type === "augment" && inUse(i) && nOf(i, name));
    const short = consume && sys.combatOf(actor) && value(actor, "reactions") < 1 ? "No le quedan Reactions" : null;
    for (const kind of kinds()) {
      const item = [...actor.items].find((i) => grants(i, kind));
      if (!item) continue;
      const mark = ledger(actor).find((m) => m.kind === kind && !m.brand);
      const now = mark && targetOf(actor, mark);
      list.push({ id: `mark-${kind}`, family: "Mark Target", label: now ? `${kind} (${now.name})` : kind, item, action: 1, ownTurn: true, detail: "Mark 1 Target",
        why: fighters(actor).length < 2 ? "No hay a quién marcar" : null,
        run: async () => { const list = markable(actor, kind); const aimed = (sys.targeted?.() ?? []).filter((a) => list.some((b) => same(a, b))); const target = aimed.length === 1 ? aimed[0] : await pickOne(actor, list, `${effectOf(kind)}: ¿a quién marcar?`); if (target) await place(actor, kind, target); return !!target; } });
    }
    for (const [kind, label] of NURSES) {
      const mark = ledger(actor).find((m) => m.kind === kind);
      const patient = mark && works(kind) && targetOf(actor, mark);
      if (!patient || !standing(patient, mark)) continue;
      const { standard, pause } = sys.reducible(patient);
      list.push({ id: kind.toLowerCase(), label: `${label}: Reduce Status (${patient.name})`, item: [...actor.items].find((i) => grants(i, kind)) ?? null, reaction: 1, ownTurn: true, detail: "Spend 1 Reaction",
        why: standard.length + pause.length ? short : "No tiene estados para bajar", run: async () => { if (!(await pay(actor, consume))) return false; await reduce(actor, patient); return true; } });
    }
    if (!sys.enabled()) return list;
    for (const name of [...STANCES, STRIKER]) {
      const item = source(name);
      if (item) list.push({ id: name, family: "Stance", label: name, item, reaction: 1, detail: "Spend 1 Reaction", why: actor.getStatusStacks(name) ? "Ya está activa" : short,
        run: async () => { if (!(await pay(actor, consume))) return false; await takeStance(actor, name); return true; } });
    }
    for (const owner of [actor, ...sys.alliesOf(actor).filter((a) => within(actor, a, 1))]) {
      for (const pool of POOLS) {
        const amount = stored(owner, pool);
        const item = amount && [...owner.items].find((i) => i.type === "augment" && nOf(i, `Regeneration Storage [${pool.toUpperCase()}]`));
        if (item) list.push({ id: `store-${pool}-${owner.uuid}`, family: STORE_LABEL, label: `${owner.name}: ${amount} ${pool.toUpperCase()}`, item, reaction: 1, detail: "Spend 1 Reaction",
          why: value(actor, pool) >= top(actor, pool) ? `Ya tiene todo el ${pool.toUpperCase()}` : short, run: async () => { if (!(await pay(actor, consume))) return false; await release(owner, actor, pool); return true; } });
      }
    }
    return list;
  }

  return {
    supplement, strip, covered, facts, marked, actionsOf, aim, cripple, panicName, given, store, turbulent, turn, fanatic, restrict, healthChanged, endOfRound, lastRun,
    hooks: { actorAction: (payload) => begin(payload), clashStarted, clashResolved, attackConnected, burstTriggered, procTriggered },
    gm: { statusCreated, finish },
  };
}
