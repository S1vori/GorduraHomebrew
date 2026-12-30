/**
 * Lo de Boi's Homebrew que EasyEffects no puede hacer. Todo lo demas esta en src/boi/ee y tools/auto.cjs.
 *
 * Este archivo no importa nada del sistema: main.js le pasa lo que necesita y test.cjs lo prueba igual.
 */
export const MARK = "Vengeance's Mark";
const EFFECT = "marked for vengeance";
const FLAG = "vengeance";

/**
 * Marked For Vengeance: al empezar cada ronda, marca a quien mas dano hizo a los aliados en la anterior.
 *
 * Un script solo se entera del dano propio y no sabe comparar personajes. Cada golpe queda anotado en un flag de
 * quien lo recibe, porque quien aplica el dano siempre puede editarlo; la marca la mueve el GM activo.
 */
export function createVengeance(moduleId, { announce = async () => {} } = {}) {
  const alive = (combatant) => !combatant.isDefeated && Number(combatant.actor.system?.attributes?.hp?.value) > 0;
  const hasEffect = (actor) => actor.items.some((item) => item.type === "augment" && item.system?.active === true
    && (item.system.effects ?? []).some((e) => e.mode !== "negative" && String(e.name ?? "").trim().toLowerCase() === EFFECT));

  /** Un combatiente por personaje. */
  function fighters(combat) {
    const byActor = new Map();
    for (const combatant of combat.combatants) if (combatant.actor && !byActor.has(combatant.actor.uuid)) byActor.set(combatant.actor.uuid, combatant);
    return [...byActor.values()];
  }
  const holders = (combat) => fighters(combat).filter((c) => hasEffect(c.actor));
  const side = (combatant) => combatant.token?.disposition ?? null;
  const areEnemies = (a, b) => side(a) != null && side(b) != null && side(a) !== side(b);
  const hitsOn = (actor, combat) => {
    const saved = actor.getFlag(moduleId, FLAG);
    return saved?.combat === combat.id ? saved.hits ?? [] : [];
  };

  /** Dano de HP de cada enemigo a los aliados de quien tiene el efecto (sin contarlo a el), de mayor a menor. */
  function ranking(combat, round) {
    const all = fighters(combat);
    const scores = new Map();
    for (const holder of all.filter((c) => hasEffect(c.actor))) {
      const allies = all.filter((c) => c !== holder && !areEnemies(c, holder));
      for (const enemy of all.filter((c) => areEnemies(c, holder))) {
        const total = allies.flatMap((c) => hitsOn(c.actor, combat))
          .filter((hit) => hit.round === round && hit.by === enemy.actor.uuid).reduce((sum, hit) => sum + hit.amount, 0);
        if (total > 0) scores.set(enemy, Math.max(total, scores.get(enemy) ?? 0));
      }
    }
    // En un empate la marca se queda donde estaba.
    const marked = (c) => (c.actor.getStatusStacks(MARK) > 0 ? 1 : 0);
    return [...scores].map(([combatant, total]) => ({ combatant, total }))
      .sort((a, b) => b.total - a.total || marked(b.combatant) - marked(a.combatant));
  }

  async function moveTo(combat, { combatant, total }, round) {
    const had = combatant.actor.getStatusStacks(MARK) > 0;
    for (const other of fighters(combat)) {
      const stacks = other === combatant ? 0 : other.actor.getStatusStacks(MARK);
      if (stacks > 0) await other.actor.removeStatusStacks(MARK, stacks);
    }
    if (had) return;
    await combatant.actor.addStatusStacks(MARK, 1);
    await announce(combatant, total, round);
  }

  /** Empieza una ronda: la marca pasa a quien mas dano hizo en la anterior. Si nadie lastimo a un aliado, no cambia. */
  async function newRound(combat) {
    const round = Number(combat.round) - 1;
    if (round < 1) return;
    const top = ranking(combat, round).find(({ combatant }) => alive(combatant));
    if (top) await moveTo(combat, top, round);
  }

  /** Si el marcado ya no puede pelear, la marca pasa al siguiente. */
  async function passOn(combat) {
    const round = Number(combat.round) - 1;
    if (round < 1 || !holders(combat).length) return;
    if (!fighters(combat).some((c) => c.actor.getStatusStacks(MARK) > 0 && !alive(c))) return;
    if (fighters(combat).some((c) => c.actor.getStatusStacks(MARK) > 0 && alive(c))) return;
    const next = ranking(combat, round).find(({ combatant }) => alive(combatant));
    if (next) await moveTo(combat, next, round);
  }

  async function finish(combat) {
    const marks = holders(combat).length > 0;
    for (const { actor } of fighters(combat)) {
      const stacks = marks ? actor.getStatusStacks(MARK) : 0;
      if (stacks > 0) await actor.removeStatusStacks(MARK, stacks);
      if (actor.getFlag(moduleId, FLAG)) await actor.unsetFlag(moduleId, FLAG);
    }
  }

  const hpLost = (applied) => (applied?.changes ?? []).filter((c) => c.pool === "hp" || c.pool === "tempHp").reduce((sum, c) => sum + c.delta, 0);

  async function note(actor, applied, options, combats) {
    const by = [options.attacker?.uuid, options.attacker, options.attackerUuid].find((v) => typeof v === "string" && v);
    const amount = options.op === "heal" ? 0 : hpLost(applied);
    if (!by || amount <= 0) return;
    const combat = combats().find((c) => c.started && fighters(c).some((f) => f.actor.uuid === actor.uuid));
    if (!combat || !holders(combat).length) return;
    const recent = hitsOn(actor, combat).filter((hit) => hit.round >= combat.round - 1);
    await actor.setFlag(moduleId, FLAG, { combat: combat.id, hits: [...recent, { round: combat.round, by, amount }] });
  }

  /** "Revert" en el chat: ese golpe deja de contar. */
  async function forget(actor, applied) {
    const saved = actor.getFlag(moduleId, FLAG);
    const amount = applied?.isHealing ? 0 : hpLost(applied);
    const index = amount > 0 ? (saved?.hits ?? []).findLastIndex((hit) => hit.amount === amount) : -1;
    if (index >= 0) await actor.setFlag(moduleId, FLAG, { ...saved, hits: saved.hits.toSpliced(index, 1) });
  }

  /** Anota cada golpe sin cambiar el resultado; un error aca nunca corta el dano del sistema. */
  function patch(ActorClass, combats) {
    const { applyDamage, undoDamage } = ActorClass.prototype;
    ActorClass.prototype.applyDamage = async function (amount, options = {}) {
      const applied = await applyDamage.call(this, amount, options);
      try { await note(this, applied, options ?? {}, combats); } catch (error) { console.error(`${moduleId} | Vengeance's Mark`, error); }
      return applied;
    };
    ActorClass.prototype.undoDamage = async function (applied) {
      const result = await undoDamage.call(this, applied);
      try { await forget(this, applied); } catch (error) { console.error(`${moduleId} | Vengeance's Mark`, error); }
      return result;
    };
  }

  return { patch, newRound, passOn, finish, ranking };
}

const norm = (name) => String(name ?? "").trim().toLowerCase();

/** N de un efecto en un objeto, sumando repetidos; 0 si no lo tiene. */
export function effectN(item, name, mode = "positive") {
  return (item?.system?.effects ?? []).filter((e) => norm(e.name) === norm(name) && (e.mode === "negative") === (mode === "negative"))
    .reduce((sum, e) => sum + Math.max(1, Number(e.stack ?? e.count ?? 1) || 1), 0);
}
/** Lo mismo entre los augments activos de un personaje. */
const augmentN = (actor, name, mode) => [...(actor?.items ?? [])].filter((i) => i.type === "augment" && i.system?.active === true)
  .reduce((sum, item) => sum + effectN(item, name, mode), 0);

/** Condiciones de Shin que se cumplen con 9 o mas stacks. Dos estados: el tipo se elige al equipar (flag "shinType"). */
const HEARTS = {
  "Passionate Heart": ["Burn", "Frostbite"], "Bleeding Heart": ["Bleed"], "Shaken Heart": ["Rupture", "Tremor"],
  "Sinking Heart": ["Sinking"], "Showdown Stance": ["Poise", "Critical"], "Shattered Mirror": ["Ruin", "Devastation"],
  "Golden Fumes": ["Smoke"], "Shiny Battery": ["Charge"], "Withering Heart": ["Frenzy"], "Electrocuted Heart": ["Shock"],
  "Fearful Heart": ["Terror"],
};
const CHOSEN = ["Passionate Heart", "Shaken Heart"];
/** Modificadores que reemplazan la condicion base (5 SP o menos). */
const CONDITIONS = ["Memory of that Day", "A Star Will Fall", "Undomitable Spirit", "Unrelenting Spirit", "Unstoppable Spirit",
  "Remembrance Spirit", "Fated Script", ...Object.keys(HEARTS)];
const TRACKED = ["Locked Potential", "[M] Chained Potential", "Unlock"];

/**
 * sys: { run(actor, op, datos), flag(doc, nombre), mark(doc, { set, unset }), choose(actor, texto, opciones), roll(formula),
 *        push({ mover, from, squares, pull, damage, stay }) -> { moved, unspent }, say(actor, texto), combatOf(actor), sideOf(actor, combat) }
 */
export function createBoi(moduleId, sys) {
  const pool = (actor, name) => actor.system?.attributes?.[name] ?? {};
  const value = (actor, name) => Number(pool(actor, name).value) || 0;
  const num = (doc, key) => Number(sys.flag(doc, key)) || 0;
  const add = (actor, statusName, amount, from) => amount > 0 && sys.run(actor, "addStatusStacks", { statusName, amount, originUuid: from?.uuid ?? null });
  const hurt = (actor, name, amount, options = {}) => amount > 0 && sys.run(actor, "applyDamage", { amount, options: { op: "full", pool: name, skipResistance: true, ...options } });
  const heal = (actor, name, amount, label) => amount > 0 && sys.run(actor, "applyDamage", { amount, options: { op: "heal", pool: name, sourceLabel: label } });

  /** Ultimo clash visto en este cliente: un burst no dice que skill lo provoco. */
  let current = null;
  const skillOf = (actor) => (!current || !actor ? null : current.attacker?.uuid === actor.uuid ? current.attackerSkill
    : current.defender?.uuid === actor.uuid ? current.defenderSkill : null);
  const rival = (actor) => (current?.attacker?.uuid === actor?.uuid ? current?.defender : current?.attacker) ?? null;
  const tilted = (actor) => (actor ? actor.getStatusStacks("Tilted") + (actor.getPendingStatusStacks?.("Tilted") ?? 0) : 0);

  // ── Clash ──────────────────────────────────────────────────────────────────

  /** Corre despues de los scripts y antes de tirar, por cada lado. Todo lo que cambia el dado tiene que ser inmediato. */
  function clashStarted(payload) {
    const { side } = payload;
    if (side !== "attacker" && side !== "defender") return null;
    if (side === "attacker" || current?.clash !== payload.clash) current = { ...payload, forced: new Set(), tilted: {}, mang: {} };
    const actor = payload[side];
    // En los ataques de mas de una skill (attack-flow.js) quien ataca ya uso todo en el primero.
    if (!actor || side === "attacker" && payload.clash.pmhbExtra) return null;
    const bonuses = (payload.clash.bonuses[side] ??= {});
    const power = (n, ...dice) => { for (const die of dice) bonuses[`${die}Power`] = (Number(bonuses[`${die}Power`]) || 0) + n; };
    const work = [];

    // Mang vale para la skill en uso: sin skill, los stacks quedan para la proxima.
    const mang = payload[`${side}Skill`] ? actor.getStatusStacks("Mang") : 0;
    if (mang > 0) { current.mang[side] = mang; power(2 * mang, "attack"); }

    // Singleton - Binding Chains guarda la ronda + 1 en que se aplico.
    const chained = num(actor, "bindingChains");
    if (chained) {
      if (sys.round(actor) + 1 - chained <= 1) power(-2, "attack", "block", "evade");
      work.push(sys.mark(actor, { unset: ["bindingChains"] }));
    }
    if (num(actor, "engravedHatred")) work.push(sys.mark(actor, { unset: ["engravedHatred"] }));

    if (side === "defender" || !payload.defender) {
      for (const who of ["attacker", "defender"]) current.tilted[who] = tilted(payload[who]);
    }
    return Promise.all(work);
  }

  /** Corre despues de los scripts de Clash Win y Clash Lose. */
  async function clashResolved(payload) {
    if (current?.clash !== payload.clash) return;
    const skills = { attacker: payload.attackerSkill, defender: payload.defenderSkill };
    for (const side of ["attacker", "defender"]) {
      const [actor, other] = side === "attacker" ? [payload.attacker, payload.defender] : [payload.defender, payload.attacker];
      const mang = current.mang[side];
      if (mang) {
        const attacks = side === "attacker" || payload.retaliationType === "counter";
        if (attacks && other && payload.winner?.uuid === actor.uuid) {
          await sys.run(other, "applyDamage", { amount: 3 * mang, options: {
            op: "full", pool: ["hp", "st"], damageType: payload.clash.damageType ?? null, skipResistance: false, attacker: actor, sourceLabel: "Mang" } });
        }
        const half = actor.getStatusStacks("Shin") > 0 && !num(actor, "shinCareless");
        await hurt(actor, "sp", mang * (half ? 5 : 10), { sourceLabel: "Mang" });
        await sys.run(actor, "removeStatusStacks", { statusName: "Mang", amount: mang });
      }
      const plus = side === "attacker" && payload.clash.pmhbExtra ? 0 : effectN(skills[side], "Tilted+");
      for (const who of plus ? ["attacker", "defender"] : []) {
        if (tilted(payload[who]) > (current.tilted[who] ?? 0)) {
          const now = payload[who].getStatusStacks("Tilted") > 0;
          if (now) await add(payload[who], "Tilted", plus, actor);
          else await sys.run(payload[who], "addPendingStatusStacks", { statusName: "Tilted", amount: plus, arrival: "round", originUuid: actor.uuid });
        }
      }
    }
  }

  // ── Forced movement y Tilted ───────────────────────────────────────────────

  /** Force+ suma una vez por objetivo en cada clash. */
  function extraForce(source, mover) {
    const extra = source ? effectN(skillOf(source), "Force+") : 0;
    if (!extra || current.forced.has(mover.uuid)) return 0;
    current.forced.add(mover.uuid);
    return extra;
  }

  async function forced(actor, { proccer, proc, attacker, target }) {
    const from = proccer && proccer.uuid !== actor.uuid ? proccer : [target, attacker, rival(actor)].find((a) => a && a.uuid !== actor.uuid);
    if (!from) return null;
    const squares = Math.max(0, Number(proc.binds.squares) || 0) + extraForce(proccer, actor);
    return sys.push({ mover: actor, from, squares, pull: proc.name === "Pull", damage: Number(proc.binds.hurt ?? 1) !== 0 });
  }

  async function tiltedBurst({ burstee, burster, attacker, burst }) {
    const by = attacker ?? burster ?? rival(burstee);
    const source = by && by.uuid !== burstee.uuid ? by : rival(burstee);
    const skill = skillOf(source);
    const has = (name) => effectN(skill, name) > 0;
    const amount = Number(burst.amount) || 0;
    if (amount <= 0) return;
    const resisted = Math.max(0, amount - augmentN(burstee, "Tilted Resistance"));
    const total = resisted + (source ? extraForce(source, burstee) : 0);
    const shatter = has("Tilted Shatter");
    const { moved, unspent, rolled } = await sys.push({ mover: burstee, from: source, squares: shatter ? amount : total, damage: true, stay: shatter });
    if (has("Tilted Reversal")) await heal(source, "hp", moved, "Tilted Reversal");
    if (has("Tilted Crater") && unspent > 0 && burstee.getStatusStacks("Tremor") >= 4) {
      await hurt(burstee, "st", await sys.roll(`${unspent}d8`), { attacker: source, sourceLabel: "Tilted Crater" });
    }
    if (has("Tilted Icebreaker")) await add(burstee, "Frostbite", rolled ?? 0, source);
    if (has("Tilted Psychopomp") && moved === 0) await add(burstee, "Tilted", Math.floor(amount / 2), source);
    if (has("Tilted Tower") && amount >= 2) {
      await add(burstee, "Ruin", 3, source);
      await add(burstee, "Devastation", 1, source);
    }
  }

  // ── Procs que piden los scripts ────────────────────────────────────────────

  async function electricJustice(actor, { target }) {
    const highest = Math.max(0, ...[...(target?.items ?? [])].filter((i) => i.type === "status" && !i.system?.pending).map((i) => Number(i.system?.stacks) || 0));
    await add(actor, "Charge", Math.min(12, highest), actor);
  }

  async function procTriggered(payload) {
    const { focus, procName } = payload;
    if (procName === "Force" || procName === "Pull") return forced(focus, payload);
    if (procName === "Electric Justice") return electricJustice(focus, payload);
    return null;
  }

  // ── Skills usadas en la batalla ────────────────────────────────────────────

  const discounts = new Map();
  function skillUseStart({ actor, skillItem }) {
    const discount = num(actor, "nextSkillDiscount");
    if (!discount) return null;
    discounts.set(actor.uuid, Math.min(discount, Number(skillItem?.system?.lightCost) || 0));
    return sys.mark(actor, { unset: ["nextSkillDiscount"] });
  }

  const skillsOf = (actor) => [...actor.items].filter((i) => i.type === "skill");
  async function skillUseEnd({ actor, skillItem }) {
    const discount = discounts.get(actor.uuid);
    discounts.delete(actor.uuid);
    if (discount) await sys.run(actor, "recoverPool", { noun: "light", amount: discount });

    const next = num(actor, "mangNext");
    if (next) {
      await sys.mark(actor, { unset: ["mangNext"] });
      await add(actor, "Mang", Math.min(next, Math.max(1, value(actor, "rank"))), actor);
    }

    if (![...actor.items].some((i) => TRACKED.some((name) => effectN(i, name)))) return;
    const known = skillsOf(actor).map((i) => i.id);
    const used = new Set(String(sys.flag(actor, "usedSkills") || "").split(",").filter((id) => known.includes(id)));
    used.add(skillItem.id);
    await sys.mark(actor, { set: {
      usedSkills: [...used].join(","), uniqueSkills: used.size, skillsUsed: num(actor, "skillsUsed") + 1, skillCount: known.length } });
    if (augmentN(actor, "Unlock") && used.size >= known.length && !num(actor, "unlockUsed")) {
      await sys.mark(actor, { set: { unlockUsed: 1 } });
      const light = Math.max(0, value(actor, "rank") + (Number(actor.system?.abilities?.pru?.value) || 0));
      await sys.run(actor, "recoverPool", { noun: "light", amount: light });
      await sys.say(actor, `Unlock: usó todas sus skills y recupera ${light} Light.`);
    }
  }

  const COMBAT_FLAGS = ["usedSkills", "uniqueSkills", "skillsUsed", "unlockUsed", "nextSkillDiscount", "mangNext", "bindingChains", "engravedHatred", "multiplyRound"];
  async function combatStart({ actor }) {
    if (!actor) return;
    const unset = COMBAT_FLAGS.filter((key) => sys.flag(actor, key) !== undefined);
    await sys.mark(actor, { set: { skillCount: skillsOf(actor).length }, unset });
  }
  async function combatEnd({ actor }) {
    if (!actor) return;
    const unset = [...COMBAT_FLAGS, "skillCount"].filter((key) => sys.flag(actor, key) !== undefined);
    if (unset.length) await sys.mark(actor, { unset });
  }

  /** Singleton: al recuperar Light la skill se puede volver a usar. */
  async function lightRecovered(actor) {
    for (const item of skillsOf(actor)) if (num(item, "singletonUsed")) await sys.mark(item, { unset: ["singletonUsed"] });
  }

  // ── Multiply ───────────────────────────────────────────────────────────────

  const rolling = new Set();
  async function statusGained({ actor, statusName, amount }) {
    if (!actor || !(amount > 0) || rolling.has(actor.uuid) || !augmentN(actor, "Multiply")) return;
    const round = sys.round(actor);
    if (round < 1 || num(actor, "multiplyRound") === round) return;
    rolling.add(actor.uuid);
    try {
      const answer = await sys.choose(actor, `Multiply: ${actor.name} ganó ${amount} ${statusName}. ¿Tirar?`,
        [{ id: "roll", label: "Tirar 1d10" }, { id: "wait", label: "Esperar otro estado" }]);
      if (answer !== "roll") return;
      await sys.mark(actor, { set: { multiplyRound: round } });
      const die = await sys.roll("1d10");
      if (die <= 3) await sys.run(actor, "removeStatusStacks", { statusName, amount });
      else await add(actor, statusName, die <= 6 ? amount : 2, actor);
      const result = die <= 3 ? "no lo gana" : die <= 6 ? "lo gana otra vez" : "gana 2 stacks más";
      await sys.say(actor, `Multiply (${statusName}): sacó ${die}, ${result}.`);
    } finally { rolling.delete(actor.uuid); }
  }

  // ── Engraved Hatred ────────────────────────────────────────────────────────

  /** El dano se aplica despues, desde el chat: el flag vale 1 + el Poise que ya dio este clash. */
  async function damageTaken(actor, applied, options) {
    const saved = num(actor, "engravedHatred");
    if (!saved || options.op === "heal" || !(options.fromAttack || options.attacker || options.attackerUuid)) return;
    const lost = Object.fromEntries((applied?.changes ?? []).map((c) => [c.pool, c.delta]));
    const most = Math.max(0, (lost.hp ?? 0) + (lost.tempHp ?? 0), (lost.st ?? 0) + (lost.tempSt ?? 0));
    if (most + 1 <= saved) return;
    await sys.mark(actor, { set: { engravedHatred: most + 1 } });
    await add(actor, "Poise", most + 1 - saved, actor);
  }

  // ── Shin ───────────────────────────────────────────────────────────────────

  const FLAG = "shin";
  const usesShin = (actor) => augmentN(actor, "Shin (心)") > 0 && !augmentN(actor, "Potential", "negative") && !augmentN(actor, "Potential");
  const saved = (actor, combat) => {
    const state = actor.getFlag(moduleId, FLAG);
    return state?.combat === combat.id ? state : { combat: combat.id, given: 0, round: {}, until: {}, used: {} };
  };

  /** Condiciones que se miran una sola vez, al empezar la ronda. */
  function atRoundStart(actor, combat) {
    const has = (name) => augmentN(actor, name) > 0;
    const allies = combat.combatants.filter((c) => c.actor && c.actor.uuid !== actor.uuid && sys.sideOf(c.actor, combat) === sys.sideOf(actor, combat));
    return {
      base: !CONDITIONS.some(has) && value(actor, "sp") <= 5,
      memory: has("Memory of that Day") && value(actor, "hp") * 2 < (Number(pool(actor, "hp").max) || 0),
      remembrance: has("Remembrance Spirit") && allies.some((c) => value(c.actor, "hp") <= 0),
    };
  }

  /** Condiciones que valen mientras se cumplan. */
  function shinCount(actor, combat, state) {
    const met = [state.round.base, state.round.memory, state.round.remembrance,
      state.until.undomitable >= combat.round, state.until.unstoppable >= combat.round];
    if (augmentN(actor, "A Star Will Fall")) {
      met.push(combat.combatants.some((c) => c.actor && !c.isDefeated && sys.sideOf(c.actor, combat) !== sys.sideOf(actor, combat)
        && value(c.actor, "rank") > value(actor, "rank")));
    }
    if (augmentN(actor, "Fated Script")) met.push(num(actor, "bladeUnlockAt") > 0 && num(actor, "uniqueSkills") >= num(actor, "bladeUnlockAt"));
    for (const [name, statuses] of Object.entries(HEARTS)) {
      for (const item of [...actor.items].filter((i) => i.type === "augment" && i.system?.active === true && effectN(i, name))) {
        const type = CHOSEN.includes(name) ? num(item, "shinType") : 0;
        met.push((type ? [statuses[type - 1]] : statuses).some((s) => actor.getStatusStacks(s) >= 9));
      }
    }
    const limit = augmentN(actor, "Limitless") ? 1 + augmentN(actor, "Limitless") : 1;
    return Math.min(limit, met.filter(Boolean).length);
  }

  /** Suma o saca solo la diferencia con lo que ya dio, asi no pisa lo que se cargue a mano. */
  async function settleShin(actor, combat, state) {
    const wanted = shinCount(actor, combat, state);
    const change = wanted - state.given;
    if (change > 0) await add(actor, "Shin", change, actor);
    if (change < 0) await sys.run(actor, "removeStatusStacks", { statusName: "Shin", amount: -change });
    const next = { ...state, given: wanted };
    if (JSON.stringify(next) !== JSON.stringify(actor.getFlag(moduleId, FLAG))) await actor.setFlag(moduleId, FLAG, next);
  }

  async function shinRound(combat) {
    for (const { actor } of combat.combatants) {
      if (actor && usesShin(actor)) await settleShin(actor, combat, { ...saved(actor, combat), round: atRoundStart(actor, combat) });
    }
  }

  async function shinCheck(combat) {
    if (!combat?.started) return;
    for (const { actor } of combat.combatants) if (actor && usesShin(actor)) await settleShin(actor, combat, saved(actor, combat));
  }

  /** Undomitable (Staggered) y Unstoppable (Panic): una vez por combate se levanta y gana Shin hasta el final de la ronda siguiente. */
  async function statusCreated(actor, name, combat) {
    if (!combat?.started || !usesShin(actor)) return;
    const [key, effect, bar] = name === "Staggered" ? ["undomitable", "Undomitable Spirit", "st"]
      : /^Panic\b/.test(name) ? ["unstoppable", "Unstoppable Spirit", "sp"] : [];
    const state = saved(actor, combat);
    if (!key || state.used[key] || !augmentN(actor, effect)) return;
    await sys.run(actor, "removeStatusStacks", { statusName: name, amount: Math.max(1, actor.getStatusStacks(name)) });
    await heal(actor, bar, (Number(pool(actor, bar).max) || 0) - value(actor, bar), effect);
    await settleShin(actor, combat, { ...state, used: { ...state.used, [key]: true }, until: { ...state.until, [key]: combat.round + 1 } });
    await sys.say(actor, `${effect}: se recupera y gana Shin hasta el final de la próxima ronda.`);
  }

  const LINK = "[[/status Shin]]";
  /** Lineas de un modificador, con N puesto y sin lo que ya no hace falta leer. */
  function shinLines(entry) {
    const n = Math.max(1, Number(entry.stack ?? entry.count ?? 1) || 1);
    const text = String((entry.mode === "negative" ? entry.negative : entry.positive) || "").replace(/&nbsp;/g, " ").replace(/\[(?:(\d+)\+)?N\]/g, (_, plus) => String(n + (Number(plus) || 0)));
    const lines = text.split(/<br\s*\/?>|<\/?p[^>]*>/).map((line) => line.replace(/^[\s•]+/, "").replace(/^W(?:hile|hen) you have \[\[\/status Shin\]\]\s*[:,]\s*/, "").trim())
      .filter((line) => line && !/^Replaces |^Type chosen|instead:$/.test(line)).map((line) => line[0].toUpperCase() + line.slice(1));
    return lines.length ? lines : [`${entry.name}${n > 1 ? ` ×${n}` : ""}`];
  }

  /** Descripcion del estado para quien lo tiene: sus condiciones y lo que le hace con los stacks de ahora. null si no usa Shin. */
  function describeShin(actor) {
    const kit = [...actor.items].filter((i) => i.type === "augment" && i.system?.active === true)
      .flatMap((item) => (item.system.effects ?? []).map((entry) => ({ item, entry })));
    const has = (name) => kit.some(({ entry }) => norm(entry.name) === norm(name));
    if (!has("Shin (心)")) return null;
    const stacks = Math.max(1, actor.getStatusStacks("Shin"));

    const conditions = [];
    const effects = [];
    for (const { item, entry } of kit) {
      let lines = shinLines(entry);
      const heart = CHOSEN.find((name) => norm(name) === norm(entry.name));
      if (heart) {
        const [one, other] = HEARTS[heart];
        const type = HEARTS[heart][num(item, "shinType") - 1];
        const either = `[[/status ${one}]] or [[/status ${other}]]`;
        lines = lines.map((line) => (type ? line.replace(either, `[[/status ${type}]]`) : line));
      }
      if (norm(entry.name) === norm("A Specific Present")) {
        const side = { attack: "Attack", defense: "Defence" }[entry.procChoice];
        if (side) lines = lines.map((line) => line.replace("Attack or Defence", side));
      }
      if (CONDITIONS.some((name) => norm(name) === norm(entry.name))) conditions.push(...lines);
      else if (/^(?:<p>)?\s*W(?:hile|hen) you have \[\[\/status Shin\]\]/.test(entry.positive ?? "")) effects.push(...lines);
    }
    if (!conditions.length) conditions.push(`At the start of the round, if you are at 5 or less SP, gain ${LINK}.`);

    // Las mismas reglas que shin.ee.
    const base = [];
    const half = has("Half-Assed");
    if (!["Vulnerable", "A Certain Future", "A Bloody Past", "A Specific Present"].some(has)) {
      base.push(half ? "Take -1 HP damage and ST damage after resistance from attacks, no matter the stacks." : `Take -${Math.min(3, stacks)} HP damage and ST damage after resistance from attacks (-1 per stack, Max 3).`);
    }
    if (!half && !has("Careless")) base.push("Reduce SP cost of generated [[/status Mang]] stacks by half (from 10 to 5 per stack).");
    if (has("Draining Memories")) base.push(`At Round End, lose ${5 * stacks} SP (5 per stack). This can cause you to panic.`);
    else {
      const prudence = Math.max(1, Number(actor.system?.abilities?.pru?.value) || 0);
      const regained = half ? Math.floor(prudence / 2) : prudence;
      if (regained) base.push(`At Round End, regain ${regained} SP.`);
    }

    const list = (lines) => `<ul>${lines.map((line) => `<li>${line}</li>`).join("")}</ul>`;
    const limit = 1 + augmentN(actor, "Limitless");
    return [has("Potential") ? "<p><strong>Potential:</strong> not awakened yet, so you do not gain Shin.</p>" : "",
      `<p><strong>Conditions</strong> (up to ${limit} ${limit > 1 ? "stacks, one per condition" : "stack"}):</p>${list(conditions)}`,
      `<p><strong>While you have Shin:</strong></p>${list([...base, ...effects])}`,
      "<p>If you no longer meet the conditions to have a stack, lose the corresponding amount.</p>"].join("");
  }

  async function shinFinish(combat) {
    for (const { actor } of combat.combatants) {
      const state = actor?.getFlag(moduleId, FLAG);
      if (!state) continue;
      if (state.given > 0) await sys.run(actor, "removeStatusStacks", { statusName: "Shin", amount: state.given });
      await actor.unsetFlag(moduleId, FLAG);
    }
  }

  return {
    // Corren en el cliente que resuelve el clash.
    hooks: {
      clashStarted, clashResolved, procTriggered, skillUseStart, skillUseEnd, combatStart, combatEnd, statusGained,
      burstTriggered: (payload) => (payload.statusName === "Tilted" ? tiltedBurst(payload) : null),
    },
    damageTaken, lightRecovered,
    // Los corre solo el GM activo.
    shin: { newRound: shinRound, check: shinCheck, finish: shinFinish, statusCreated, describe: describeShin },
  };
}
