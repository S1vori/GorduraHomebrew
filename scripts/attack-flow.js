/**
 * Attack Replacement en la mesa. Cada ataque es un clash comun del sistema:
 *
 * 1. Quien ataca publica su tarjeta. Su cliente ve que reemplazo trae la skill, pide los objetivos y lo anota en el mensaje.
 * 2. Al resolverse el principal, ese mismo cliente publica los demas, sin gastar nada.
 * 3. El clash corre en el cliente de quien se defiende. Mientras dura un ataque secundario, los objetos del atacante muestran en
 *    memoria un script recortado (replacements.js, quiet). Nunca se guarda en la ficha.
 *
 * Tambien estan aca los ataques de mas (Killzone, Striker Stance, Losing Grip, Feel The Heat) y el Delay de Bombardment.
 * Este archivo no importa nada del sistema: main.js le pasa lo que necesita y test.cjs lo prueba igual.
 */
import { effectN } from "./boi.js";
import { gap } from "./hazards.js";
import { HALF, RELAY, REPLACEMENTS, boxCells, counterHits, diagonalCells, hitBy, lineCells, mainOf, pick, prune, quiet } from "./replacements.js";

const COLOR = "#e0b040";
/** Avisos de los scripts para hacerlo a mano: con esto prendido sobran. */
const BY_HAND = /\[Attack Replacement \/ |: (?:segundo )?Reroll-Hit \(\d+\)\. |: (?:Volley Attack|Raging Demon)\. /;
const DICE = [["attackPower", "attackPower"], ["attackMax", "attackMax"], ["attackAmount", "attackAmount"]];

/**
 * sys: lo de los demas archivos, mas
 * - enabled(), mine(mensaje), canAct(personaje), resolve(actorId, tokenId), message(id), messages().
 * - map: { ready(token), standing(token), units(token), blocked(token) -> (casilla, casilla), choose(pedido), pick(pedido) }.
 * - system: { initiateAttack, updateAttackCard, parse, execute, attackDice(actor, arma, bonos, skill), consumeAmmo(municion, actor) }.
 * - target(actor, tokenId): lo que pide el sistema del objetivo. shots(actor, arma) y shoot(actor, arma, n): Ammo de overCLAW.
 * - drink(actor, n): consume de la reserva de Bloodfeast. move(actor, casilla). resist(actor, pool, tipo). warn(texto).
 */
export function createAttackFlow(moduleId, sys) {
  const num = (value) => Number(value) || 0;
  const same = (a, b) => !!a && !!b && a.uuid === b.uuid;
  const stateOf = (message) => message?.flags?.projectmoonttrpg?.clashState ?? null;
  const dataOf = (message) => message?.flags?.[moduleId]?.attack ?? null;
  const write = (message, data) => message.update({ [`flags.${moduleId}.attack`]: data });
  const augments = (actor) => [...(actor?.items ?? [])].filter((i) => i.type === "augment" && i.system?.active === true);
  const augmentN = (actor, name) => augments(actor).reduce((sum, item) => sum + effectN(item, name), 0);
  const rangeOf = (weapon) => Math.max(1, num(weapon?.system?.range) || 1);
  const ranged = (weapon) => weapon?.system?.weaponType === "ranged";
  const pool = (actor, name) => num(actor?.system?.attributes?.[name]?.value);

  function contextOf(actor, weapon, target) {
    const stacks = (name) => actor.getStatusStacks(name);
    return {
      range: rangeOf(weapon), stacks, combo: Math.min(6, stacks("Combo")), foe: target?.getStatusStacks("Frenzy") ?? 0,
      blood: sys.isOn("overclaw") ? num(actor.claw?.blood) : stacks("Bloodfeast"),
      shots: sys.isOn("overclaw") ? sys.shots(actor, weapon) : undefined,
      revolver: weapon?.flags?.[moduleId]?.forms?.hand === "revolver1h",
    };
  }

  // ── Elegir a quienes ───────────────────────────────────────────────────────

  /** Los demas personajes de la escena: { id, actor, name, cells, distance, ally }. */
  const unitsOf = (actor) => {
    const token = sys.tokenOf(actor);
    return token ? sys.map.units(token).filter((u) => u.id !== token.id).map((u) => ({ ...u, ally: sys.sideOf(u.actor) === sys.sideOf(actor) })) : [];
  };
  const names = (units) => units.map((u) => u.name).join(", ");

  /** De una lista, cuando no hay mapa. */
  async function listed(actor, units, count, text) {
    const chosen = [];
    while (chosen.length < count) {
      const left = units.filter((u) => !chosen.includes(u));
      if (!left.length) break;
      const answer = await sys.choose(actor, `${text}${chosen.length ? ` Elegidos: ${names(chosen)}.` : ""}`, [
        ...left.map((u) => ({ id: `u${units.indexOf(u)}`, label: u.name })), { id: "done", label: "Listo" }]);
      const one = units[Number(/^u(\d+)$/.exec(answer ?? "")?.[1] ?? -1)];
      if (!one) return answer === "done" ? chosen : null;
      chosen.push(one);
    }
    return chosen;
  }
  /** Hasta count personajes. null: se cancelo. */
  async function chooseUnits(actor, units, count, name) {
    if (!units.length || count < 1) return [];
    const text = `elegí hasta ${count} objetivo${count === 1 ? "" : "s"} más`;
    const token = sys.tokenOf(actor);
    if (!sys.map.ready(token)) return listed(actor, units, count, `${name}: ${text}.`);
    const ids = await sys.map.choose({ type: name, color: COLOR, text, count, from: sys.map.standing(token).cells, groups: units.map(({ id, cells }) => ({ id, cells })) });
    return ids && units.filter((u) => ids.includes(u.id));
  }

  /** Marca el area y devuelve { hits, center, cells }, o null si se cancelo. */
  async function chooseArea(actor, name, rule, c, bends) {
    const token = sys.tokenOf(actor);
    const units = unitsOf(actor);
    const { everyone } = rule;
    if (rule.kind === "status") return { hits: units.filter((u) => u.actor.getStatusStacks(rule.status) > 0) };
    if (!sys.map.ready(token)) {
      const open = units.filter((u) => everyone || !u.ally);
      const hits = await listed(actor, open, open.length, `${name}: ¿a quiénes alcanza?`);
      return hits && { hits };
    }
    const from = sys.map.standing(token).cells;
    const blocked = sys.map.blocked(token);
    if (rule.kind === "reach") return { hits: units.filter((u) => (everyone || !u.ally) && u.distance <= c.range) };
    if (rule.kind === "cross") return { hits: hitBy(units, diagonalCells(from, rule.size(c), blocked), { everyone }) };
    if (rule.kind === "line") {
      const size = rule.size(c);
      const steps = bends + 1;
      const area = (points) => path(from, points, size, blocked);
      const found = await sys.map.choose({ type: name, color: COLOR, from, area, steps, text: `elegí hacia dónde va la línea de ${size}${bends ? `, con hasta ${bends} cambios de dirección` : ""}` });
      return found && { hits: hitBy(units, found.cells, { everyone }), cells: found.cells };
    }
    let [width, height] = rule.box;
    if (width !== height) {
      const turn = await sys.choose(actor, `${name}: ¿cómo va el área?`, [{ id: "wide", label: `${width} de ancho y ${height} de alto` }, { id: "tall", label: `${height} de ancho y ${width} de alto` }]);
      if (!turn) return null;
      if (turn === "tall") [width, height] = [height, width];
    }
    const found = await sys.map.choose({ type: name, color: COLOR, from, range: c.range, text: `elegí el centro del área de ${width}x${height}`, area: (points) => (points.length ? boxCells([width, height], points.at(-1)) : []) });
    return found && { hits: hitBy(units, found.cells, { everyone }), center: found.points.at(-1), cells: found.cells };
  }
  /** Linea con quiebres: cada tramo sale de donde termino el anterior, y entre todos no pasan de size. */
  function path(from, points, size, blocked) {
    const cells = [];
    let start = from;
    for (const [i, at] of points.entries()) {
      const last = i === points.length - 1;
      const left = size - cells.length;
      const leg = lineCells(start, at, last ? left : Math.min(left, gap(at, start)), blocked);
      cells.push(...leg);
      if (!leg.length || cells.length >= size) break;
      start = [leg.at(-1)];
    }
    return cells;
  }

  // ── Declarar ───────────────────────────────────────────────────────────────

  const seen = new Set();
  const declaring = new Map();
  /** La tarjeta recien publicada, en el cliente de quien ataca. */
  function posted(message) {
    if (seen.has(message.id) || dataOf(message)) return null;
    seen.add(message.id);
    const work = declare(message).catch(sys.fail("Attack Replacement"));
    declaring.set(message.id, work);
    return work.finally(() => declaring.delete(message.id));
  }

  async function declare(message) {
    const state = stateOf(message);
    const actor = sys.resolve(state.attackerActorId, state.attackerTokenId);
    const weapon = actor?.items.get(state.attackerItemId);
    if (!weapon) return;
    const skill = state.attackerSkillId ? actor.items.get(state.attackerSkillId) : null;
    const target = sys.resolve(state.targetActorId, state.targetTokenId);
    const c = contextOf(actor, weapon, target);
    const found = skill && pick(skill, c);
    if (!found) {
      const reroll = Math.min(2, effectN(weapon, "Reroll-Hit") + effectN(skill, "Reroll-Hit"));
      if (reroll) await write(message, { role: "main", name: "Reroll-Hit", reroll, targets: [] });
      return;
    }
    // Sin su condicion es un ataque comun: solo se devuelve el -2 que ya resto el script.
    const plain = { role: "main", name: null, adjust: found.adjust + (found.name && found.rule.penalty ? 2 : 0), targets: [], kind: null, pay: [], ammo: false, choosing: false, finale: false, shots: 0 };
    if (!found.name) { await write(message, plain); return; }
    const { name, rule, n, adjust } = found;
    if (rule.star && sys.isOn("overclaw") && await delay({ message, state, actor, weapon, skill, name, c })) return;
    // Se anota antes de preguntar: quien se defiende puede contestar mientras tanto.
    const data = { role: "main", name, kind: rule.kind, adjust, pay: found.pay, targets: [], ammo: rule.ammo === true, mode: rule.main ? "main" : "half" };
    if (rule.kind === "volley") { await write(message, { ...data, volley: true }); return; }
    if (rule.finale) data.finale = true;
    if (rule.shots) data.shots = rule.shots - 1;
    if (rule.discards) { await write(message, { ...data, discards: n }); return; }
    await write(message, { ...data, choosing: true });
    const plan = await aim({ actor, state, name, rule, c: { ...c, n }, bends: found.bends });
    if (!plan) { await write(message, plain); return; }
    Object.assign(data, plan.change);
    if (plan.main && plan.main.id !== state.targetTokenId) await retarget(message, plan.main);
    await write(message, { ...data, choosing: false });
  }

  const entry = (unit, mode) => ({ tokenId: unit.id, actorId: unit.actor?.id ?? null, name: unit.name, ...(mode ? { mode } : {}) });
  /** { main, change }: el principal y lo que se suma a lo anotado. null: se cancelo. */
  async function aim({ actor, state, name, rule, c, bends = 0 }) {
    const first = { tokenId: state.targetTokenId, actorId: state.targetActorId, name: state.targetName };
    if (rule.kind === "same") {
      const targets = Array(rule.extra(c)).fill(first);
      const split = sys.isOn("overclaw") && (augmentN(actor, "Crowd Fighter 2") ? "full" : augmentN(actor, "Crowd Fighter") ? "half" : null);
      if (split) {
        const open = unitsOf(actor).filter((u) => !u.ally && u.id !== first.tokenId && u.distance <= c.range);
        const more = await chooseUnits(actor, open, targets.length, `${name} (Crowd Fighter)`) ?? [];
        more.forEach((unit, i) => { targets[i] = entry(unit, split); });
      }
      return { main: null, change: { targets, sequential: true } };
    }
    if (rule.kind === "targets") {
      const reach = rule.reach(c);
      const open = unitsOf(actor).filter((u) => !u.ally && u.id !== first.tokenId && u.distance <= reach);
      const more = await chooseUnits(actor, open, rule.extra(c), name);
      if (!more) return null;
      return { main: null, change: { targets: more.map((u) => entry(u)), ...(rule.combo ? { pay: [{ status: "Combo", amount: 2 * (more.length + 1) }] } : {}) } };
    }
    const area = await chooseArea(actor, name, rule, c, bends);
    if (!area) return null;
    const { hits, center = null, cells } = area;
    if (!hits.length) sys.warn(`${name}: no alcanza a nadie. Queda solo el ataque al objetivo elegido.`);
    const main = mainOf(hits, { chosen: state.targetTokenId, center, first: rule.kind === "line" });
    return { main, change: { targets: hits.filter((u) => u !== main).map((u) => entry(u)), ...(rule.moves && cells ? { cells } : {}) } };
  }

  /** El principal del area no siempre es el objetivo que se eligio al atacar. */
  async function retarget(message, unit) {
    const state = stateOf(message);
    if (state.phase !== "pending") return;
    const to = sys.target(sys.resolve(state.attackerActorId, state.attackerTokenId), unit.id);
    if (!to) return;
    await sys.system.updateAttackCard(message.id, { ...structuredClone(state), targetActorId: to.targetActorId, targetTokenId: to.targetTokenId, targetCombatantId: to.targetCombatantId, targetName: to.targetName, targetImg: to.targetImg });
  }

  // ── Los demas ataques ──────────────────────────────────────────────────────

  let stamp = null;
  /** Lo anotado va en el mensaje desde que se crea. */
  function creating(message) {
    if (!stamp || !Object.hasOwn(message.flags?.projectmoonttrpg ?? {}, "clashState") && message.content !== "<!-- temp -->") return;
    message.updateSource({ [`flags.${moduleId}.attack`]: stamp });
    stamp = null;
  }
  let launches = Promise.resolve();
  /** Publica una tarjeta que no gasta Action. Devuelve su estado, o null si el sistema no la dejo salir. */
  function launch({ actor, tokenId, weapon, to, data, templateData = {} }) {
    const work = launches.then(async () => {
      const target = sys.target(actor, to.tokenId, to.actorId);
      if (!target) return null;
      stamp = data;
      try {
        const done = await sys.system.initiateAttack({ actor, actorId: actor.id, tokenId, item: weapon, itemId: weapon.id, skipAttackerEconomy: true, ...target,
          templateData: { attackerTokenId: tokenId, damageType: weapon.system?.damageType, ...templateData, consumeSkillLight: false, consumeAmmo: false, attackerConsume: false } });
        return done?.ok ? done.state : null;
      } finally { stamp = null; }
    });
    launches = work.catch(() => null);
    return work;
  }

  /** Ataque numero index de un reemplazo. */
  async function follow(main, index) {
    const [state, data] = [stateOf(main), dataOf(main)];
    const to = data.targets[index];
    const actor = sys.resolve(state.attackerActorId, state.attackerTokenId);
    const weapon = actor?.items.get(state.attackerItemId);
    if (!to || !weapon) return false;
    if (data.ammo && !(await shoot(actor, weapon, state, 1))) { await sys.say(actor, `${data.name}: sin Ammo, no salen más ataques.`); return false; }
    const skill = state.attackerSkillId ? actor.items.get(state.attackerSkillId) : null;
    const ammo = state.attackerAmmoId ? actor.items.get(state.attackerAmmoId) : null;
    const count = `${index + 2}/${data.targets.length + 1}`;
    // Counter contra varios golpes: el mismo Counter sigue valiendo, hasta la cantidad de ataques que tenga.
    const paid = state.retaliationType === "counter" && (state.defenderEconomyCommitments ?? []).find((one) => one.kind === "counter");
    const rival = paid && to.tokenId === state.retaliatorTokenId ? sys.resolve(state.retaliatorActorId, state.retaliatorTokenId) : null;
    const reply = rival && state.retaliatorSkillId ? rival.items.get(state.retaliatorSkillId) : null;
    const again = reply && index < counterHits(reply, contextOf(rival, rival.items.get(state.retaliationItemId), actor));
    const sub = {
      role: "sub", main: main.id, index, name: data.name, count, mode: to.mode ?? data.mode ?? "half", bag: state.clashBonuses?.attacker?.pmhb ?? null,
      ...(to.force !== undefined ? { force: to.force } : {}), ...(again ? { again: { skill: reply.id, actor: rival.uuid } } : {}),
    };
    const made = await launch({ actor, tokenId: state.attackerTokenId, weapon, to, data: sub, templateData: {
      skillId: skill?.id ?? null, skillName: `${skill?.name ?? data.name} (${count})`, ammoId: ammo?.id ?? null, ammoName: ammo?.name ?? null, dryFire: state.attackerDryFire === true, damageType: state.damageType } });
    if (made && again) await sys.system.updateAttackCard(made.attackMessageId, { ...structuredClone(made), defenderEconomyCommitments: [structuredClone(paid)] });
    return !!made;
  }
  /** Una bala por ataque: de Ammo o, si se tiro con una municion del inventario, de ella. */
  async function shoot(actor, weapon, state, amount) {
    if (await sys.shoot(actor, weapon, amount)) return true;
    const ammo = state.attackerAmmoId ? actor.items.get(state.attackerAmmoId) : null;
    if (num(ammo?.system?.quantity) < amount) return false;
    for (let i = 0; i < amount; i++) await sys.system.consumeAmmo(ammo, actor);
    return true;
  }
  async function next(main, from) {
    const { targets } = dataOf(main);
    for (let i = from; i < targets.length; i++) if (await follow(main, i)) return true;
    return false;
  }

  const handled = new Set();
  /** Una tarjeta termino, en el cliente que la publico. */
  async function finished(message) {
    if (handled.has(message.id)) return;
    handled.add(message.id);
    await declaring.get(message.id);
    const data = dataOf(message);
    if (!data || data.done) return;
    await write(message, { ...data, done: true });
    if (data.role === "sub") {
      const main = sys.message(data.main);
      if (!main || !dataOf(main)) return;
      if (dataOf(main).sequential && await next(main, data.index + 1)) return;
      await settle(main);
      return;
    }
    if (data.role !== "main") return;
    const state = stateOf(message);
    const actor = sys.resolve(state.attackerActorId, state.attackerTokenId);
    if (!actor) return;
    let { targets, sequential = false } = data;
    const first = { tokenId: state.targetTokenId, actorId: state.targetActorId, name: state.targetName };
    if (data.discards) {
      const discarded = num(state.clashBonuses?.attacker?.pmhb?.discarded);
      targets = Array(REPLACEMENTS[data.name].extra({ n: data.discards, discarded })).fill(first);
      sequential = true;
    }
    if (data.reroll) targets = await rerolls(actor, state, data.reroll, first);
    if (targets !== data.targets) await write(message, { ...dataOf(message), targets, sequential });
    if (data.cells) move(actor, data).catch(sys.fail(data.name));
    if (sequential) { if (!(await next(message, 0))) await settle(message); return; }
    let any = false;
    for (let i = 0; i < targets.length; i++) any = await follow(message, i) || any;
    if (!any) await settle(message);
  }

  /** Reroll-Hit: 6 o mas; si sale, el segundo pide 8 o mas. Mismo resultado con -2. */
  async function rerolls(actor, state, times, first) {
    const targets = [];
    const weapon = actor.items.get(state.attackerItemId);
    for (let i = 0; i < times; i++) {
      const die = await sys.roll("1d10");
      if (die < 6 + 2 * i) { await sys.say(actor, `Reroll-Hit (${die}): no repite el ataque.`); break; }
      const open = unitsOf(actor).filter((u) => !u.ally && u.id !== first.tokenId && u.distance <= rangeOf(weapon));
      const answer = open.length ? await sys.choose(actor, `Reroll-Hit (${die}): ¿a quién va el ataque repetido?`, [{ id: "same", label: first.name || "El mismo objetivo" }, ...open.map((u, n) => ({ id: `u${n}`, label: u.name }))]) : "same";
      const other = open[Number(/^u(\d+)$/.exec(answer ?? "")?.[1] ?? -1)];
      targets.push({ ...(other ? entry(other) : first), mode: "none", force: num(state.attackRollTotal) - 2 });
    }
    return targets;
  }

  /** Whirlwind y Overspeed: moverse a una casilla libre de la zona. */
  async function move(actor, { name, cells }) {
    const token = sys.tokenOf(actor);
    if (!sys.map.ready(token)) return;
    const taken = unitsOf(actor);
    const own = sys.map.standing(token).cells;
    const free = cells.filter((cell) => gap(cell, own) > 0 && !taken.some((u) => gap(cell, u.cells) === 0));
    if (!free.length) return;
    const ids = await sys.map.choose({ type: name, color: "#60c080", text: "podés moverte a una casilla de la zona, o cancelar", count: 1, from: own, groups: free.map((cell) => ({ id: `${cell.i},${cell.j}`, cells: [cell] })) });
    const [i, j] = (ids?.[0] ?? "").split(",").map(Number);
    if (ids?.length) await sys.move(actor, { i, j });
  }

  /** Cuando ya no queda ninguna tarjeta de un reemplazo. */
  async function settle(main) {
    const data = dataOf(main);
    if (!data.finale || data.settled) return;
    const cards = sys.messages().filter((m) => dataOf(m)?.main === main.id);
    if (cards.some((m) => !["resolved", "closed"].includes(stateOf(m)?.phase))) return;
    await write(main, { ...data, settled: true });
    const state = stateOf(main);
    const actor = sys.resolve(state.attackerActorId, state.attackerTokenId);
    if (!actor) return;
    await sys.choose(actor, "The Finale: apliquen el daño de todas las tarjetas. Después de esto, quien atacó queda Staggered.", [{ id: "done", label: "Ya está aplicado" }]);
    for (const { tokenId, actorId } of [{ tokenId: state.targetTokenId, actorId: state.targetActorId }, ...data.targets]) {
      const one = sys.resolve(actorId, tokenId);
      const stacks = one?.getStatusStacks("Rhythm") ?? 0;
      if (stacks) await sys.run(one, "removeStatusStacks", { statusName: "Rhythm", amount: stacks });
    }
    await sys.mark(actor, { set: { finaleWeak: sys.combatOf(actor)?.id ?? "" }, unset: ["finale"] });
    await sys.run(actor, "applyDamage", { amount: pool(actor, "st"), options: { op: "full", pool: "st", skipResistance: true, sourceLabel: "The Finale" } });
    await weaken(actor);
  }
  async function weaken(actor) {
    for (const statusName of ["Feeble", "Disarm"]) {
      const amount = 3 - actor.getStatusStacks(statusName);
      if (amount > 0) await sys.run(actor, "addStatusStacks", { statusName, amount, originUuid: actor.uuid });
    }
  }
  /** The Finale: Feeble y Disarm vuelven a 3 en cada ronda del mismo combate. Lo hace el GM. */
  async function newRound(combat, actors) {
    for (const actor of actors) if (sys.flag(actor, "finaleWeak") && sys.flag(actor, "finaleWeak") === combat.id) await weaken(actor);
  }
  /** The Finale: las respuestas a ese ataque no lo dejan en 0 de HP ni de ST. */
  const shielded = (actor, options) => options.fromAttack === true && options.op !== "heal" && sys.flag(actor, "finale") !== undefined;
  async function shield(actor, amount, options, apply) {
    const done = [];
    for (const name of [options.pool ?? "hp"].flat()) {
      const { multiplier = 1 } = options.skipResistance ? {} : sys.resist(actor, name, options.damageType) ?? {};
      const cap = Math.floor((pool(actor, name) - 1) / (Math.max(1, num(multiplier)) * (options.op === "double" ? 2 : 1)));
      if (Math.min(amount, cap) > 0) done.push(await apply(Math.min(amount, cap), { ...options, pool: name }));
    }
    return done.reduce((all, one) => ({ ...one, changes: [...(all?.changes ?? []), ...(one?.changes ?? [])] }), done[0] ?? null);
  }

  // ── El clash, en el cliente de quien se defiende ───────────────────────────

  const rolling = new Map();
  /** Los objetos de estos personajes muestran el script recortado: uuid del personaje -> tarjetas en curso. */
  const hushed = new Map();
  const relays = new Map();
  const arms = new Map();
  const originals = new WeakMap();

  function hush(card) {
    for (const uuid of card.quiet) hushed.set(uuid, [...(hushed.get(uuid) ?? []), card]);
    for (const uuid of card.quiet) refresh(card.actors.get(uuid));
  }
  function release(card) {
    if (!rolling.delete(card.id)) return;
    clearTimeout(card.timer);
    if (card.fixed) delete card.fixed.getRollData;
    for (const uuid of card.quiet) {
      const left = (hushed.get(uuid) ?? []).filter((one) => one !== card);
      if (left.length) hushed.set(uuid, left);
      else hushed.delete(uuid);
      refresh(card.actors.get(uuid));
    }
  }
  function refresh(actor) {
    for (const doc of [actor, ...actor.items]) {
      if (originals.has(doc)) { doc.system.easyEffects = originals.get(doc).text; if (originals.get(doc).light !== undefined) doc.system.lightCost = originals.get(doc).light; }
      originals.delete(doc);
      prepared(doc, actor);
    }
  }
  /** Cada vez que Foundry arma de nuevo el objeto (o el personaje) en memoria. */
  function prepared(doc, owner = doc.actor ?? null) {
    const cards = hushed.size && owner ? hushed.get(owner.uuid) : null;
    if (!cards) { originals.delete(doc); return; }
    const card = cards[0];
    const back = card.data.again && owner.uuid === card.data.again.actor;
    if (back && doc.id !== card.data.again.skill) return;
    // Si no se armo de nuevo sigue estando el recortado: el original es el que ya se guardo.
    const old = originals.get(doc);
    const text = old && doc.system?.easyEffects === old.short ? old.text : doc.system?.easyEffects ?? "";
    const light = !back ? undefined : old && doc.system.lightCost === 0 ? old.light : doc.system.lightCost;
    if (!text.trim() && !back) return;
    if (back) doc.system.lightCost = 0;
    const own = doc === owner || doc.type === "status";
    const mode = back ? "use" : own && card.data.mode === "main" ? "half" : card.data.mode;
    const short = quiet(text, doc.uuid, mode);
    relays.set(doc.uuid, { item: doc === owner ? null : doc, owner, blocks: short.relays });
    originals.set(doc, { text, light, short: short.text });
    doc.system.easyEffects = short.text;
  }
  /** Lo que va a guardarse en la ficha nunca es el script recortado. */
  const leaks = (doc, text) => typeof text === "string" && (text.includes(RELAY) || originals.has(doc) && text.trim() === originals.get(doc).short.trim() && text.trim() !== originals.get(doc).text.trim());

  /** Lo que un script le da a un personaje, antes de que el sistema lo busque: { name, amount }, o null si no hay que darlo. */
  async function status(target, name, amount) {
    if (typeof name !== "string" || !name.startsWith("pmhb-")) return { name, amount };
    if (name.startsWith(HALF)) return num(amount) >= 2 ? { name: name.slice(HALF.length), amount: Math.floor(num(amount) / 2) } : null;
    const [uuid, index] = name.slice(RELAY.length).split("|");
    const source = relays.get(uuid);
    if (source?.blocks[index]) await replay(source, source.blocks[index], target);
    return null;
  }
  async function replay({ item, owner }, text, target) {
    const card = (hushed.get(owner.uuid) ?? []).find((one) => same(one.payload?.attacker, owner) && same(one.payload?.defender, target));
    const ast = sys.system.parse(text);
    const [block] = ast.blocks;
    if (!block) return;
    // Otro clash del mismo atacante que justo corre al mismo tiempo: ese va entero.
    if (card) block.statements = block.statements.map((one) => prune(one, card.data.mode === "full")).filter(Boolean);
    const clash = card?.clash ?? null;
    await sys.system.execute(ast, block.trigger, {
      self: owner, target, attacker: owner, defender: target, ally: null, item, clashStance: "attack", attackerSkill: card?.payload.attackerSkill ?? null,
      clash: clash && /lose/i.test(block.trigger) ? { ...clash, margin: num(clash.defenderRoll) - num(clash.attackerRoll) } : clash,
    });
  }

  /** Quien se defiende eligio como: en su cliente empieza el clash. */
  function started(message) {
    const [state, data] = [stateOf(message), dataOf(message)];
    if (!data || rolling.has(message.id)) return;
    const rival = sys.resolve(state.retaliatorActorId, state.retaliatorTokenId);
    const attacker = sys.resolve(state.attackerActorId, state.attackerTokenId);
    if (!rival || !attacker || !sys.canAct(rival)) return;
    const card = { id: message.id, state, data, quiet: [], actors: new Map([[attacker.uuid, attacker], [rival.uuid, rival]]) };
    if (data.role === "sub") card.quiet.push(attacker.uuid);
    if (data.again?.actor === rival.uuid && rival !== attacker) card.quiet.push(rival.uuid);
    card.timer = setTimeout(() => release(card), 600_000);
    card.timer?.unref?.();
    rolling.set(message.id, card);
    hush(card);
  }
  /** Se resolvio o volvio a esperar respuesta. El clash que corre aca suelta sus scripts recien al terminar. */
  function stopped(message, resolved) {
    const card = rolling.get(message.id);
    if (card && !(resolved && card.clash)) release(card);
  }
  const cardOf = (clash) => (clash ? [...rolling.values()].find((card) => card.clash === clash) : null);

  /** Va antes que los avisos de cada homebrew: clash.pmhbExtra les dice que este ataque no es el principal. */
  function clashFirst({ clash, attacker, defender, attackerItem, defenderItem, side }) {
    if (attacker) arms.set(attacker.uuid, attackerItem);
    if (defender) arms.set(defender.uuid, defenderItem);
    if (side === "defender" || !clash || cardOf(clash)) return;
    const fits = ({ state, clash: taken }) => !taken && state.attackerActorId === attacker?.id && state.retaliatorActorId === defender?.id && state.attackerItemId === attackerItem?.id
      && (!attacker.token || attacker.token.id === state.attackerTokenId) && (!defender.token || defender.token.id === state.retaliatorTokenId);
    const card = [...rolling.values()].find(fits);
    if (!card) return;
    card.clash = clash;
    if (card.data.role === "sub") clash.pmhbExtra = card.data.mode;
  }
  /** Bonos fijos de la ficha: si cambian entre un ataque y otro, el secundario igual usa los del primero. */
  function fixedMods(actor, weapon, skill) {
    const bags = [actor?.system?.attributes?.easyEffectsMods, weapon?.system?.alwaysActiveCombatMods, skill?.system?.alwaysActiveCombatMods];
    return Object.fromEntries(DICE.map(([key]) => [key, bags.reduce((sum, bag) => sum + num(bag?.[key]), 0)]));
  }
  /** Va despues de todos los demas y antes del dado: tiene que ser inmediato. */
  function clashLast(payload) {
    const { clash, attacker, attackerItem, attackerSkill, side } = payload;
    const card = side === "attacker" ? cardOf(clash) : null;
    if (!card) return null;
    card.payload = payload;
    const { data } = card;
    const bag = (clash.bonuses.attacker ??= {});
    const mods = fixedMods(attacker, attackerItem, attackerSkill);
    if (data.role === "sub") {
      if (data.bag) {
        for (const key of Object.keys(bag)) if (!(key in data.bag.dice)) delete bag[key];
        Object.assign(bag, structuredClone(data.bag.dice));
        for (const [key] of DICE) bag[key] = num(bag[key]) + num(data.bag.mods[key]) - mods[key];
      }
      if (data.force !== undefined) fix(card, attacker, data.force);
      return null;
    }
    bag.attackPower = num(bag.attackPower) + num(data.adjust);
    if (data.volley) bag.attackAmount = num(bag.attackAmount) + Math.max(1, num(/^(\d+)d/.exec(sys.system.attackDice(attacker, attackerItem, bag, attackerSkill))?.[1]));
    if (data.role !== "main") return null;
    const { regenHP, regenST, ...dice } = bag;
    bag.pmhb = { dice: structuredClone(dice), mods, discarded: num(sys.isOn("overclaw") && attacker.claw?.discarded) };
    const work = (data.pay ?? []).map(({ status: statusName, amount }) => (statusName === "Bloodfeast" ? sys.drink(attacker, amount) : sys.run(attacker, "removeStatusStacks", { statusName, amount })));
    if (data.shots) work.push(shoot(attacker, attackerItem, card.state, data.shots));
    if (data.finale) work.push(sys.mark(attacker, { set: { finale: 1 } }));
    return Promise.all(work);
  }
  /** Reroll-Hit usa el resultado del primer ataque: el dado se tira igual y despues se corrige el total (fixRoll). */
  function fix(card, actor, total) {
    const { getRollData } = actor;
    card.fixed = actor;
    actor.getRollData = function (...args) { return { ...getRollData?.apply(this, args), pmhbTotal: total }; };
  }
  const clashEnded = ({ clash, winner, attacker, retaliationType }) => {
    const card = cardOf(clash);
    if (card && !same(winner, attacker) && retaliationType !== "counter") release(card);
  };
  const attackConnected = ({ clash }) => { const card = cardOf(clash); if (card) release(card); };

  // ── Ataques de mas ─────────────────────────────────────────────────────────

  const foes = (actor, weapon, not = null) => unitsOf(actor).filter((u) => !u.ally && !same(u.actor, not) && pool(u.actor, "hp") > 0 && u.distance <= rangeOf(weapon));
  const once = async (actor, key) => {
    const round = sys.combatOf(actor) ? sys.round(actor) : 0;
    if (round && num(sys.flag(actor, key)) === round) return false;
    if (round) await sys.mark(actor, { set: { [key]: round } });
    return true;
  };
  const spent = (actor, key) => !!sys.combatOf(actor) && num(sys.flag(actor, key)) === sys.round(actor);
  async function pickFoe(actor, list, prompt) {
    const answer = await sys.choose(actor, prompt, [...list.map((u, i) => ({ id: `u${i}`, label: u.name })), { id: "no", label: "No atacar" }]);
    return list[Number(/^u(\d+)$/.exec(answer ?? "")?.[1] ?? -1)] ?? null;
  }
  async function more(actor, weapon, unit, name, adjust) {
    const ammo = ranged(weapon) ? [...actor.items].find((i) => i.type === "ammunition" && num(i.system?.quantity) > 0) ?? null : null;
    const made = await launch({ actor, tokenId: sys.tokenOf(actor)?.id ?? null, weapon, to: entry(unit), data: { role: "extra", name, adjust },
      templateData: { skillName: name, ammoId: ammo?.id ?? null, ammoName: ammo?.name ?? null, dryFire: ranged(weapon) && !ammo } });
    if (made && ammo) await sys.system.consumeAmmo(ammo, actor);
    return !!made;
  }

  /** Despues de cada golpe, en el cliente que aplico el dano. before: { hp, st } de antes. */
  async function struck(target, options, before) {
    if (!sys.enabled() || options.op === "heal" || !options.fromAttack || !sys.combatOf(target)) return;
    const actor = sys.fighters(target).find((a) => a.uuid === (options.attacker?.uuid ?? options.attacker ?? options.attackerUuid));
    const weapon = options.attackerItem;
    if (!actor || same(actor, target) || weapon?.type !== "weapon") return;
    const fell = (name) => before[name] > 0 && pool(target, name) <= 0;
    if (!fell("hp") && !fell("st")) return;
    if (fell("st") && (options.sourceItems ?? []).some((i) => effectN(i, "Feel The Heat")) && actor.getStatusStacks("Style") >= 24) {
      const [unit] = unitsOf(actor).filter((u) => same(u.actor, target));
      if (unit && await pickFoe(actor, [unit], "Feel The Heat: ¿gastar 12 Style para atacar otra vez al mismo objetivo?")) {
        await sys.run(actor, "removeStatusStacks", { statusName: "Style", amount: 12 });
        await more(actor, weapon, unit, "Feel The Heat", 0);
      }
    }
    const zone = augments(actor).flatMap((i) => i.system?.effects ?? []).filter((e) => e.name === "Killzone" && e.mode !== "negative");
    // El de Boi's pide un arma High Caliber y otro objetivo.
    const strict = zone.length > 0 && zone.every((e) => /High Caliber/i.test(JSON.stringify(e)));
    if (!zone.length || !ranged(weapon) || strict && weapon.system?.formProperty !== "highCaliber" || pool(actor, "reactions") < 1) return;
    const unit = await pickFoe(actor, foes(actor, weapon, strict ? target : null), "Killzone: ¿gastar 1 Reaction para disparar otra vez?");
    if (!unit) return;
    if (await more(actor, weapon, unit, "Killzone", 0)) await sys.run(actor, "applyRuntimeResource", { nounId: "reaction", mode: "remove", amount: 1 });
  }

  /** Striker Stance: un ataque mas al sacar un Critical, una vez por ronda. */
  async function critical(actor, weapon) {
    if (!sys.enabled() || !actor?.getStatusStacks("Striker Stance") || spent(actor, "strikerRound")) return;
    const held = [...actor.items].filter((i) => i.type === "weapon" && i.system?.equipped === true);
    const arm = weapon?.type === "weapon" ? weapon : held[0];
    const list = arm ? foes(actor, arm) : [];
    const unit = list.length ? await pickFoe(actor, list, `Striker Stance: ¿otro ataque con ${arm.name}? Va con -2 de Dice Power y sin skill.`) : null;
    if (unit && await once(actor, "strikerRound")) await more(actor, arm, unit, "Striker Stance", -2);
  }
  /** Arma con la que cada uno esta en un clash: un Critical no dice con cual fue. */
  const armOf = (actor) => arms.get(actor?.uuid) ?? null;

  /** Losing Grip, para el menu de acciones: null si no lo tiene. */
  function grip(actor) {
    if (!sys.enabled() || !augmentN(actor, "Losing Grip")) return null;
    const weapons = [...actor.items].filter((i) => i.type === "weapon" && i.system?.equipped === true);
    const why = actor.getStatusStacks("Frenzy") < 10 ? "Hacen falta 10 de Frenzy" : spent(actor, "gripRound") ? "Ya se usó en esta ronda" : weapons.length ? null : "No tiene un arma en mano";
    return { item: augments(actor).find((i) => effectN(i, "Losing Grip")), why, async run() {
      let [weapon] = weapons;
      if (weapons.length > 1) weapon = weapons[Number(/^w(\d+)$/.exec(await sys.choose(actor, "Losing Grip: ¿con qué arma atacaste?", weapons.map((w, i) => ({ id: `w${i}`, label: w.name }))) ?? "")?.[1] ?? -1)];
      if (!weapon) return false;
      const list = foes(actor, weapon);
      if (!list.length) { sys.warn(`Losing Grip: no hay enemigos al alcance de ${weapon.name}.`); return false; }
      const unit = await pickFoe(actor, list, "Losing Grip: ¿a quién atacar? Va con -2 de Dice Power y sin skill.");
      if (!unit || !(await more(actor, weapon, unit, "Losing Grip", -2))) return false;
      await once(actor, "gripRound");
      await sys.run(actor, "addStatusStacks", { statusName: "Frenzy", amount: 2, originUuid: actor.uuid });
      return true;
    } };
  }

  // ── Bombardment 2x2 y 3x3 ──────────────────────────────────────────────────

  /** Si se demora el Shooting Star: paga ahora y el area cae al empezar su proximo turno. */
  async function delay({ message, state, actor, weapon, skill, name, c }) {
    const sizes = [2, 3].filter((n) => augmentN(actor, `Bombardment ${n}x${n}`));
    const token = sys.tokenOf(actor);
    if (!sizes.length || !sys.combatOf(actor) || !sys.map.ready(token) || state.skipAttackerEconomy) return false;
    const answer = await sys.choose(actor, `${name}: ¿demorarlo hasta tu próximo turno?`, [...sizes.map((n) => ({ id: `d${n}`, label: `Bombardment ${n}x${n}` })), { id: "no", label: "Disparar ahora" }]);
    const size = Number(/^d(\d)$/.exec(answer ?? "")?.[1]) || 0;
    if (!size) return false;
    const light = num(skill.system?.lightCost);
    if (pool(actor, "light") < light) { sys.warn(`${actor.name} no tiene ${light} Light para demorar ${skill.name}.`); return false; }
    let center = null;
    if (size === 3) {
      const found = await sys.map.choose({ type: "Bombardment 3x3", color: COLOR, from: sys.map.standing(token).cells, range: 2 * c.range, text: "elegí el centro del área", area: (points) => (points.length ? boxCells([3, 3], points.at(-1)) : []) });
      if (!found) return false;
      center = found.points.at(-1);
    }
    if (stateOf(sys.message(message.id))?.phase !== "pending") return false;
    if (!(await sys.payAction(actor, skill))) return false;
    if (light) await sys.run(actor, "applyActorUpdate", { update: { "system.attributes.light.value": pool(actor, "light") - light } });
    await sys.mark(actor, { set: { delayedShot: JSON.stringify({ weapon: weapon.id, skill: skill.id, size, center, round: sys.round(actor), ammo: state.attackerAmmoId ?? null, dry: state.attackerDryFire === true, damageType: state.damageType }) } });
    await message.delete();
    await sys.say(actor, `demora ${skill.name}: el Bombardment ${size}x${size} cae al empezar su próximo turno.`);
    return true;
  }
  /** Empieza el turno de un personaje, en el cliente que lo paso. */
  async function turnStarted(actor) {
    const saved = sys.flag(actor, "delayedShot");
    if (!saved || !sys.enabled()) return;
    await sys.mark(actor, { unset: ["delayedShot"] });
    const { weapon: weaponId, skill: skillId, size, center, ammo: ammoId, dry, damageType } = JSON.parse(saved);
    const [weapon, skill, token] = [actor.items.get(weaponId), actor.items.get(skillId), sys.tokenOf(actor)];
    if (!weapon || !skill || !token) return;
    const name = `Bombardment ${size}x${size}`;
    const cells = center ? boxCells([size, size], center)
      : await sys.map.pick({ actor, token, type: name, color: COLOR, text: `elegí dónde cae el área de ${size}x${size}`, shape: "square", size, range: 2 * rangeOf(weapon) });
    const hits = cells ? hitBy(unitsOf(actor), cells) : [];
    if (!hits.length) { await sys.say(actor, `${name}: no alcanza a nadie.`); return; }
    const main = mainOf(hits, { center });
    const { adjust } = pick(skill, contextOf(actor, weapon, main.actor)) ?? { adjust: 0 };
    const ammo = ammoId ? actor.items.get(ammoId) : null;
    if (ammo) await sys.system.consumeAmmo(ammo, actor);
    await launch({ actor, tokenId: token.id, weapon, to: entry(main), templateData: { skillId, skillName: `${skill.name} (${name})`, ammoId: ammo?.id ?? null, ammoName: ammo?.name ?? null, dryFire: dry, damageType },
      data: { role: "main", name, kind: "area", adjust, pay: [], mode: "half", targets: hits.filter((u) => u !== main).map((u) => entry(u)) } });
  }

  // ── Lo que se ve ───────────────────────────────────────────────────────────

  /** Texto para la tarjeta, o null. */
  function note(message) {
    const data = dataOf(message);
    if (!data?.name) return null;
    if (data.role === "extra") return data.adjust ? `${data.name}: ${data.adjust} de Dice Power.` : `${data.name}.`;
    if (data.role === "sub") {
      return [`${data.name}, ataque ${data.count}.`, data.mode === "half" ? "Los estados que aplica van a la mitad." : "", data.force !== undefined ? `Resultado fijo: ${data.force}.` : "",
        data.again ? "Repetir el mismo Counter no gasta Reaction ni Light." : ""].filter(Boolean).join(" ");
    }
    if (data.choosing) return `${data.name}: eligiendo objetivos.`;
    if (data.discards) return `${data.name}: un ataque más por cada Reaction descartada.`;
    if (data.reroll) return "Reroll-Hit: puede repetir el ataque.";
    if (data.volley) return `${data.name}: el doble de dados.`;
    if (!data.targets.length) return `${data.name}: sin más objetivos.`;
    return data.sequential && data.targets.every((t) => t.tokenId === data.targets[0].tokenId) && !data.targets[0].mode ? `${data.name}: ${data.targets.length + 1} ataques.` : `${data.name}: también a ${data.targets.map((t) => t.name).join(", ")}.`;
  }
  const byHand = (content) => sys.enabled() && BY_HAND.test(String(content ?? ""));

  /** Cambio de una tarjeta de ataque, en todos los clientes. */
  function updated(message) {
    const state = stateOf(message);
    if (!state?.attackMessageId || !sys.enabled()) return null;
    if (state.phase === "rolling") started(message);
    else stopped(message, state.phase !== "pending");
    if (!sys.mine(message)) return null;
    if (state.phase === "pending") return posted(message);
    if (state.phase !== "resolved" || !(dataOf(message) || declaring.has(message.id))) return null;
    return finished(message).catch(sys.fail("Attack Replacement"));
  }

  return { updated, creating, prepared, leaks, status, clashFirst, clashLast, clashEnded, attackConnected, struck, critical, armOf, grip, turnStarted, newRound, shielded, shield, note, byHand, path };
}

/** El total fijo de Reroll-Hit, sobre una tirada ya hecha. terms: las clases de Foundry para sumar o restar la diferencia. */
export function fixRoll(roll, { OperatorTerm, NumericTerm }) {
  const total = roll.data?.pmhbTotal;
  if (total === undefined || !roll._evaluated || roll._total === total) return roll;
  const change = total - roll._total;
  const [operator, number] = [new OperatorTerm({ operator: change < 0 ? "-" : "+" }), new NumericTerm({ number: Math.abs(change) })];
  operator._evaluated = number._evaluated = true;
  roll.terms.push(operator, number);
  roll._total = total;
  roll.resetFormula?.();
  return roll;
}
