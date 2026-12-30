/**
 * Lo de overCLAW que EasyEffects no puede hacer. Todo lo demas esta en src/overclaw/ee y tools/auto.cjs.
 *
 * - facts(personaje): datos que los scripts leen como (self.claw.dato) o (target.claw.dato).
 * - hooks.procTriggered: lo que los scripts piden con "proc Drink", "proc Area", "proc Discard"...
 * - El resto reacciona al clash, al dano y a la ronda.
 *
 * Este archivo no importa nada del sistema: main.js le pasa lo que necesita y test.cjs lo prueba igual.
 */
import { effectN } from "./boi.js";
import { CHARGE_AMMO } from "./base.js";

/** Augments, outfit y skills de NPC cuentan siempre que esten en uso; un arma, solo si esta equipada. */
const active = (item) => (item.type === "augment" ? item.system?.active === true : item.system?.equipped === true);
const kitOf = (actor, type) => [...(actor?.items ?? [])].filter((i) => i.type === type && active(i));
const sumN = (items, name, mode) => items.reduce((sum, item) => sum + effectN(item, name, mode), 0);
const effectsText = (item) => JSON.stringify(item.system?.effects ?? []);

/** Estados cuyo dano consultan los efectos ("si recibio 6 o mas de dano de Shock en este clash"). */
const WATCHED = ["Shock", "Bleed", "Terror", "Poison", "Burn", "Frostbite", "Frenzy"];
/** Armas que pagan con otro recurso: [estado, cuanto vale cada Ammo]. */
const CURRENCIES = {
  "[R] Energy Cells": ["Charge", 2], "[R] Smoke Cartridges [Variant]": ["Smoke", 2],
  [CHARGE_AMMO]: ["Charge", 2], "[R] Focus Fire [Variant]": ["Poise", 2], "[R] Coagulated Bullets [Variant]": ["Bloodfeast", 3],
};
/** Armas a distancia oficiales que no disparan balas. */
const NO_BULLETS = ["Smoke Cartridges", "Focus Fire", "Coagulated Bullets", "Adrenaline Ejector", "Stim Shot"].map((name) => `[R] ${name}`);
/** Cargadores: balas que entran, reacciones que cuesta llenarlo ("N" es por nivel) y si se puede meter una bala gratis por turno. */
const MAGAZINES = {
  "[R] Break Action": { size: 2, cost: 1, single: true }, "[Ammo] Cylinder": { size: 6, cost: 1, single: true },
  "[R] Internal Magazine": { size: 5, perN: true, cost: "N", single: true }, "[R] External Magazine": { size: 10, perN: true, cost: "N" },
  "[R] Big Bore": { size: 2, cost: "N" },
};
/** Efectos de una Lodge Tool que se repiten al empezar cada ronda sobre quien la tiene clavada. */
const LODGED = /^\[Lodge\] (?:Inflict|Gain|Increase) (.+)$/;
const REJUVENATE = ["HP", "ST", "SP"].map((pool) => `Rejuvenating Blood - ${pool}`);
/** Resistir un estado: [augment, estado, que da cada punto resistido, tope]. */
const RESISTED = [
  ["Restorative Warmth", "Burn", "hp"], ["Restorative Cold", "Frostbite", "st"], ["Restorative Conviction", "Frenzy", "sp", 5],
  ["Cauterized Wound", "Burn", "Healing Efficiency"], ["Hysteric Flesh", "Frenzy", "st"],
];
const LODGED_LATER = ["Rupture", "Tremor", "Sinking", "Thorns", "Paralysis", "Fortune", "Impair", "Protection", "Stagger Protection"];
/** Lo que cada skill de "Mix" convierte entre si. */
const DAMAGING = { hp: ["Burn", "Bleed", "Rupture", "Poison"], st: ["Frostbite", "Tremor", "Shock"], sp: ["Sinking", "Frenzy", "Terror"] };
/** Harmonize: [flag, lo que da en positivo, lo que da en negativo]. */
const HARMONIES = [["harmonyStrength", "Strength", "Feeble"], ["harmonyEndurance", "Endurance", "Disarm"], ["harmonyHaste", "Haste", "Bind"]];
const STATUS_FAMILIES = ["[Type] Protection"];

/**
 * sys: lo mismo que recibe boi.js, mas hazards (hazards.js), distance(a, b), combatOf(actor), fighters(actor) (todos los del combate o la escena),
 *      isTurnOf(actor), hasActed(actor), proc(datos), isOn(homebrew).
 */
export function createOverclaw(moduleId, sys) {
  const num = (doc, key) => Number(sys.flag(doc, key)) || 0;
  const value = (actor, name) => Number(actor?.system?.attributes?.[name]?.value) || 0;
  const same = (a, b) => !!a && !!b && a.uuid === b.uuid;
  const add = (actor, statusName, amount, from, later = false) => amount > 0 && sys.run(actor, later ? "addPendingStatusStacks" : "addStatusStacks",
    { statusName, amount, ...(later ? { arrival: "round" } : {}), originUuid: from?.uuid ?? null });
  const lose = (actor, statusName, amount) => amount > 0 && sys.run(actor, "removeStatusStacks", { statusName, amount });
  const hurt = (actor, pool, amount, options = {}) => amount > 0 && sys.run(actor, "applyDamage", { amount, options: { op: "full", pool, skipResistance: true, ...options } });
  const heal = (actor, pool, amount, label) => amount > 0 && sys.run(actor, "applyDamage", { amount, options: { op: "heal", pool, sourceLabel: label } });
  const augmentN = (actor, name, mode) => sumN(kitOf(actor, "augment"), name, mode);

  // ── Cuentas por ronda ──────────────────────────────────────────────────────

  /** Cuenta que vale para la ronda en curso y guarda la anterior: tres flags del personaje. */
  const tallyOf = (doc, key, round) => {
    const saved = num(doc, `${key}Round`);
    if (saved === round) return { now: num(doc, key), last: num(doc, `${key}Last`) };
    return { now: 0, last: saved === round - 1 ? num(doc, key) : 0 };
  };
  function tally(doc, key, amount, round) {
    const { now, last } = tallyOf(doc, key, round);
    return sys.mark(doc, { set: { [key]: now + amount, [`${key}Last`]: last, [`${key}Round`]: round } });
  }

  // ── Clash en curso ─────────────────────────────────────────────────────────

  /** Ultimo clash que resolvio este cliente. */
  let current = null;
  const rival = (actor) => (same(current?.attacker, actor) ? current.defender : same(current?.defender, actor) ? current.attacker : null);
  const sideOf = (actor) => (same(current?.attacker, actor) ? "attacker" : same(current?.defender, actor) ? "defender" : null);
  const rhythm = (actor) => actor?.getStatusStacks("Rhythm") ?? 0;

  function begin({ clash, attacker, defender }) {
    if (!clash || !attacker || current?.clash === clash) return;
    const combat = sys.combatOf(attacker);
    const round = sys.round(attacker);
    const resonance = rhythm(attacker) > 0 && rhythm(attacker) === rhythm(defender);
    current = {
      clash, attacker, defender, resonance, ammo: { attacker: 0, defender: 0 }, natural: null, plan: {}, round,
      stance: clash.isRecycledEvade ? "evade" : "",
      resonances: (combat ? tallyOf(combat, "resonances", round).now : 0) + (resonance ? 1 : 0),
    };
  }

  const fighters = (actor) => {
    const all = sys.fighters(actor);
    return all.some((a) => same(a, actor)) ? all : [actor, ...all];
  };

  // ── Bloodfeast: la reserva es la suma de los stacks de todos ───────────────

  let drinking = 0;
  const poolOf = (actors) => actors.reduce((sum, a) => sum + a.getStatusStacks("Bloodfeast"), 0);
  const blood = (actor) => Math.max(0, poolOf(fighters(actor)) - drinking);

  /** Saca Bloodfeast de la reserva: primero lo de quien lo usa, despues lo del resto. */
  async function drink(actor, amount) {
    if (amount <= 0 || blood(actor) < amount) return false;
    drinking += amount;
    let left = amount;
    const round = sys.round(actor);
    try {
      for (const one of [actor, ...fighters(actor).filter((a) => !same(a, actor))]) {
        const taken = Math.min(left, one.getStatusStacks("Bloodfeast"));
        if (taken <= 0) continue;
        await lose(one, "Bloodfeast", taken);
        drinking -= taken;
        left -= taken;
      }
    } finally { drinking -= left; }
    await tally(actor, "blooded", 1, round);
    if (amount >= 8) await tally(actor, "bloodMeals", 1, round);
    if (amount >= 32) await tally(actor, "bloodFeasts", 1, round);
    if (augmentN(actor, "Blood Replenisher")) await add(actor, "Bloodfeast", Math.floor(amount / 4), actor);
    return true;
  }

  // ── Datos para los scripts ─────────────────────────────────────────────────

  const took = (actor, name) => num(actor, `took:${name}`);
  /** "[3+N]", "2*N": sumas y productos con N. */
  const formula = (text, n) => text.split("+").reduce((sum, part) => sum + part.split("*").reduce((all, one) => all * (one.trim() === "N" ? n : Number(one) || 0), 1), 0);
  /** Stacks de un estado que aplica este ataque segun el texto de los efectos de su arma, su skill y sus augments. */
  function inflicting(actor, status) {
    const link = new RegExp(`(?:Inflict|Apply) \\[?([\\dN+* ]+)\\]? (?:stacks of )?\\[\\[/status ${status}\\]\\]`, "gi");
    return [...(current?.used?.[sideOf(actor)] ?? []), ...kitOf(actor, "augment")].flatMap((item) => item.system?.effects ?? []).filter((e) => e.mode !== "negative").reduce((sum, e) => {
      const n = effectN({ system: { effects: [e] } }, e.name);
      const found = [...String(e.positive ?? "").replace(/<[^>]+>/g, " ").matchAll(link)];
      return sum + (found.length ? found.reduce((all, [, text]) => all + formula(text, n), 0) : e.name === `Inflict ${status}` ? n : 0);
    }, 0);
  }
  /** "Hunger" y los augments que cambian su condicion: 0 no se cumple, 1 da 2N, 2 da 2+2N. */
  function hunger(actor) {
    const other = rival(actor);
    const both = (read) => read(actor) + (other ? read(other) : 0);
    if (augmentN(actor, "Scorchfield")) return [actor, other].some((a) => (a?.getStatusStacks("Burn") ?? 0) >= 5) ? 1 : 0;
    if (augmentN(actor, "Electrified Pool")) return both((a) => took(a, "Shock")) >= 2 ? 2 : 0;
    for (const [name, status] of [["Frozen Blood", "Frostbite"], ["Primal Bloodthirst", "Frenzy"]]) {
      if (augmentN(actor, name)) return [actor, other].some((a) => (a?.getStatusStacks(status) ?? 0) >= 4) ? 1 : 0;
    }
    if (augmentN(actor, "Terror And Starvation")) return both((a) => a.getStatusStacks("Terror")) >= 3 ? 2 : 0;
    return both((a) => took(a, "Bleed")) >= 3 ? 1 : 0;
  }

  /** Todo se calcula al leerlo: los scripts corren antes que los avisos del sistema. */
  function facts(actor) {
    const round = () => sys.round(actor);
    const count = (key, which = "now") => tallyOf(actor, key, round())[which];
    const others = () => fighters(actor).filter((a) => !same(a, actor));
    return {
      get distance() { const other = rival(actor); return (other && sys.distance(actor, other)) || 0; },
      get nearest() { return Math.min(99, ...others().map((a) => sys.distance(actor, a)).filter((d) => d > 0)); },
      get moved() { return count("moved"); },
      get movedLast() { return count("moved", "last"); },
      /** Resultado del dado propio en este clash, y si se tiro con ventaja o desventaja. */
      get roll() { return Number(current?.clash[`${sideOf(actor)}Roll`]) || 0; },
      get advantage() { const own = current?.clash.bonuses?.[sideOf(actor)]; return own?.advantage || own?.disadvantage ? 1 : 0; },
      get range() { return Math.max(1, Number(kitOf(actor, "weapon")[0]?.system?.range) || 1); },
      get damageType() { return String((sideOf(actor) && current.clash.damageType) || "").toLowerCase(); },
      get discarded() { return current?.discarded?.[sideOf(actor)] ?? 0; },
      get staggered() { return actor.getStatusStacks("Staggered") > 0 ? 1 : 0; },
      get acted() { return sys.hasActed(actor) ? 1 : 0; },
      get redirected() { return current?.clash.interception && same(current.defender, actor) ? 1 : 0; },
      get onesided() { return current && sideOf(actor) && current.clash.defenderReaction === false ? 1 : 0; },
      get natural() { return same(current?.attacker, actor) ? current.natural?.die ?? 0 : 0; },
      get naturalMax() { return same(current?.attacker, actor) && current.natural?.die === current.natural?.faces ? 1 : 0; },
      get tool() { return current && (sideOf(actor) === "attacker" ? current.clash.appliedTool : sideOf(actor) && current.clash.defenderAppliedTool) ? 1 : 0; },
      /** 1: el rival tiene Taunted de este personaje. 2: de otro. */
      get taunts() {
        const mark = tauntOn(rival(actor));
        return !mark ? 0 : !mark.system.origin || mark.system.origin === actor.uuid ? 1 : 2;
      },
      get marked() { return marks(actor, rival(actor)); },
      get resonance() { return current?.resonance && sideOf(actor) ? 1 : 0; },
      get resonances() { return current?.round === round() ? current.resonances : 0; },
      get ammo() { return current?.ammo[sideOf(actor)] ?? 0; },
      get ammoRound() { return count("ammo"); },
      get ammoLast() { return count("ammo", "last"); },
      get ammoCombat() { return num(actor, "ammoCombat"); },
      get blood() { return blood(actor); },
      get bloodMeals() { return count("bloodMeals"); },
      get bloodFeasts() { return count("bloodFeasts"); },
      get hunger() { return hunger(actor); },
      get misses() { return Math.max(0, count("actions") - count("bloodMeals")); },
      get blooded() { return count("blooded") > 0 ? 1 : 0; },
      get efficiencyLast() { return count("efficiency", "last"); },
      get ranged() { return kitOf(actor, "weapon").some((w) => w.system?.weaponType === "ranged") ? 1 : 0; },
      get nearestAlly() { return Math.min(99, ...sys.alliesOf(actor).map((a) => sys.distance(actor, a)).filter((d) => d > 0)); },
      get lastDiscard() { return num(actor, "lastDiscard"); },
      /** Se quedo sin reacciones por un Discard en la ronda anterior. */
      get emptied() { return num(actor, "emptied") > 0 && num(actor, "emptied") === round() - 1 ? 1 : 0; },
      get discards() { return count("discards"); },
      get discardsLast() { return count("discards", "last"); },
      get enemySmoke() { return others().filter((a) => sys.sideOf(a) !== sys.sideOf(actor)).reduce((sum, a) => sum + a.getStatusStacks("Smoke"), 0); },
      get prescript() { return num(actor, "prescriptTarget") && num(actor, "prescriptTarget") === round() ? 1 : 0; },
      get debuffs() {
        return ["Paralysis", "Healing Inefficiency", "Impair", "Fragile", "Feeble", "Disarm", "Bind"].filter((s) => actor.getStatusStacks(s) > 0).length
          + ([...actor.items].some((i) => i.type === "status" && /^Mark \[/.test(i.name)) ? 1 : 0);
      },
      /** El rival se defiende con Block o Evade. */
      get guarded() { return sideOf(actor) === "attacker" && ["block", "evade"].includes(current.stance) ? 1 : 0; },
      /** 1 si este personaje es quien ataca, no quien responde. */
      get attacking() { return sideOf(actor) === "attacker" ? 1 : 0; },
      /** Con que se defiende este personaje: block, evade, counter o "". */
      get reactingWith() { return sideOf(actor) === "defender" ? String(current.stance ?? "") : ""; },
      get panicking() { return [...actor.items].some((i) => i.type === "status" && /^Panic\b/.test(i.name) && !i.system?.pending) ? 1 : 0; },
      /** Taunted propio. 1: puesto por el rival. 2: por otro. */
      get provoked() { const mark = tauntOn(actor); return !mark ? 0 : !mark.system.origin || same({ uuid: mark.system.origin }, rival(actor)) ? 1 : 2; },
      get selfTaunt() { return tauntOn(actor)?.system.origin === actor.uuid ? 1 : 0; },
      /** Stacks de mas (o de menos) por cada 10 de Poison en la proxima activacion. */
      get venom() { return num(actor, "venom"); },
      get played() { return num(actor, "played"); },
      get playedAll() { return num(actor, "playedAll"); },
      get rhythmSkip() { return num(actor, "rhythmSkip"); },
      get cigar() { return num(actor, "cigar"); },
      get byHand() { return sys.attacksOn?.() ? 0 : 1; },
      /** Activaciones que todavia no bajan el estado: keep.Shock, keep.Terror, keep.Frenzy, keep.Rhythm. */
      keep: new Proxy({}, { get: (_, name) => (typeof name === "string" ? num(actor, `keep${name}`) : undefined) }),
      /** Dentro de ese Hazard: inside.Toxic_Fumes. */
      inside: new Proxy({}, { get: (_, name) => (typeof name === "string" ? sys.hazards?.inside(actor, name.replace(/_/g, " ")) ?? 0 : undefined) }),
      /** Stacks recibidos en la ronda. Solo se cuenta Poison. */
      gained: new Proxy({}, { get: (_, name) => (typeof name === "string" ? count(`gained${name}`) : undefined) }),
      inflicting: new Proxy({}, { get: (_, name) => (typeof name === "string" ? inflicting(actor, name) : undefined) }),
      took: new Proxy({}, { get: (_, name) => (typeof name === "string" ? took(actor, name) : undefined) }),
    };
  }

  const tauntOn = (actor) => [...(actor?.items ?? [])].find((i) => i.type === "status" && i.name === "Taunted" && Number(i.system?.stacks) > 0 && !i.system?.pending);
  /** 1 si el otro tiene una Mark puesta por este personaje (o por nadie en particular). */
  function marks(actor, other) {
    return other && sys.marked?.(actor, other) || other && [...other.items].some((i) => i.type === "status" && /^Mark(ed)?\b/.test(i.name) && Number(i.system?.stacks ?? 1) > 0
      && !i.system?.pending && (!i.system?.origin || i.system.origin === actor.uuid)) ? 1 : 0;
  }

  // ── Ammo ───────────────────────────────────────────────────────────────────

  /** Charge Ammo es del sistema: cuenta si esta prendida la opcion que automatiza sus efectos. */
  const currencies = () => Object.entries(CURRENCIES).filter(([name]) => name !== CHARGE_AMMO || sys.baseOn?.());
  /**
   * Cuanto Ammo gasta un lado en este clash. La primera bala la paga la municion elegida en el dialogo; sin municion, el
   * estado Ammo (o el recurso que use el arma) paga en su lugar y el disparo deja de ser en seco.
   */
  function planAmmo(payload, side) {
    const actor = payload[side];
    const weapon = side === "attacker" ? payload.attackerItem : payload.retaliationType === "counter" ? payload.defenderItem : null;
    if (!actor || weapon?.type !== "weapon") return null;
    const skill = payload[`${side}Skill`];
    const loaded = payload[`${side}Ammo`];
    const n = (name, mode) => effectN(weapon, name, mode);
    const s = (name, mode) => effectN(skill, name, mode);
    const ranged = weapon.system?.weaponType === "ranged" && !NO_BULLETS.some((name) => n(name));
    // Las que usan otro recurso en vez de balas tampoco disparan en seco.
    if (weapon.system?.weaponType === "ranged" && !ranged && !loaded) return { actor, status: "Ammo", amount: 0, spent: 0, dry: true, extra: {}, recycled: 0, resupply: 0 };
    const spends = ranged || n("[M] Ballistic (Variant)") || s("[M] Spend Ammo", "negative");
    if (!spends && !n("[M] Recoil") && !n("[M] Kickback") && !n("[M] Recoil", "negative") && !n("[M] Kickback", "negative")) return null;
    const [status, rate] = currencies().find(([name]) => n(name))?.[1] ?? ["Ammo", 1];
    let left = Math.floor((status === "Bloodfeast" ? blood(actor) : actor.getStatusStacks(status)) / rate);
    let pay = 0;
    const take = (wanted) => { const got = Math.min(wanted, left); left -= got; pay += got; return got; };

    let spent = 0;
    let dry = false;
    if (loaded && status === "Ammo") spent = 1;
    else if (ranged || n("[M] Ballistic (Variant)")) { spent = take(1); dry = ranged && !loaded && spent > 0; }
    const extra = {};
    for (const mode of ["positive", "negative"]) {
      for (const name of ["Recoil", "Kickback"]) {
        const wanted = n(`[M] ${name}`, mode);
        if (!wanted) continue;
        const got = take(wanted);
        const change = mode === "positive" ? got : got - wanted;
        extra[name === "Recoil" ? "power" : "max"] = (extra[name === "Recoil" ? "power" : "max"] ?? 0) + change;
        spent += got;
      }
    }
    extra.burst = take(n("[R] Burst Fire"));
    extra.magazine = take(s("[Ammo] Unload Magazine"));
    spent += extra.burst + extra.magazine + take(s("[Ammo] Maneuvering Fire")) + take(s("[M] Spend Ammo", "negative"));
    // Trigger Happy no cuenta para lo que mira cuanto Ammo se gasto.
    if (side === "attacker" && spent > 0) take(augmentN(actor, "Trigger Happy", "negative"));
    const fire = s("[Ammo] Concentrated Fire");
    const volume = s("[Ammo] Accuracy by Volume");
    if (fire && spent >= fire) extra.power = (extra.power ?? 0) + fire;
    if (volume && spent >= volume) extra.max = (extra.max ?? 0) + volume;
    return { actor, status, amount: pay * rate, spent, dry, extra, recycled: s("[Ammo] Efficient Recycling") ? spent : 0, resupply: s("Resupply") ? spent : 0 };
  }

  const usesAmmo = (weapon) => ![...NO_BULLETS, ...currencies().map(([name]) => name)].some((name) => effectN(weapon, name));
  /** El cargador mas grande del arma: { size, cost, single }, o null si no tiene. */
  function magazine(weapon) {
    const all = Object.entries(MAGAZINES).map(([name, { size, perN, cost, single = false }]) => {
      const n = effectN(weapon, name);
      return n > 0 ? { size: size * (perN ? n : 1), cost: cost === "N" ? n : cost, single } : null;
    }).filter(Boolean);
    return usesAmmo(weapon) && all.length ? all.reduce((best, one) => (one.size > best.size ? one : best)) : null;
  }
  const capacity = (weapon) => magazine(weapon)?.size ?? (usesAmmo(weapon) && weapon.system?.weaponType === "ranged" ? 1 : 0);
  /** Maximo de Ammo que puede tener: lo que entra en sus armas equipadas. 0 si ninguna tiene cargador, y entonces no hay maximo. */
  function ammoLimit(actor) {
    const weapons = kitOf(actor, "weapon");
    return weapons.some(magazine) ? weapons.reduce((sum, weapon) => sum + capacity(weapon), 0) : 0;
  }

  /** Marca del turno en curso, para lo que se puede hacer una vez por turno. "" fuera de combate. */
  function turnMark(actor) {
    const combat = sys.combatOf(actor);
    return combat ? `${combat.id}:${combat.round}:${combat.turn}` : "";
  }
  /** Como se paga un Discard: primero reacciones; cada accion vale por 2. null si no alcanza. */
  function discardPayment(actor, cost) {
    const reactions = Math.min(cost, value(actor, "reactions"));
    const actions = Math.ceil((cost - reactions) / 2);
    return actions <= value(actor, "actions") ? { reactions, actions } : null;
  }
  /**
   * Formas de recargar cada arma equipada: { weapon, single, amount, cost, why }. "why" dice por que ahora no se puede.
   * Con pay en false no mira el costo.
   */
  function reloads(actor, { pay = true } = {}) {
    const room = Math.max(0, ammoLimit(actor) - actor.getStatusStacks("Ammo"));
    const mark = turnMark(actor);
    return kitOf(actor, "weapon").flatMap((weapon) => {
      const mag = magazine(weapon);
      if (!mag) return [];
      const cost = mag.cost >= 2 && augmentN(actor, "Slight of Hand") ? mag.cost - 1 : mag.cost;
      const full = room ? null : "Ya tiene el máximo de Ammo";
      const all = [{ weapon, single: false, amount: mag.size, cost, why: full ?? (pay && mark && !discardPayment(actor, cost) ? "No alcanzan las reacciones" : null) }];
      if (mag.single) all.push({ weapon, single: true, amount: 1, cost: 0, why: full ?? (mark && sys.flag(weapon, "loadedOne") === mark ? "Ya cargó una bala en este turno" : null) });
      return all;
    });
  }
  /** Recarga un arma. El tope del estado hace que la que tenia balas quede llena y no de mas. */
  async function reload(actor, weapon, { single = false, pay = true } = {}) {
    const way = reloads(actor, { pay }).find((one) => one.weapon.id === weapon.id && one.single === single);
    if (!way || way.why) return { ok: false, reason: way?.why ?? "gone" };
    const mark = turnMark(actor);
    if (single && mark) await sys.mark(weapon, { set: { loadedOne: mark } });
    if (way.cost && pay && mark) {
      const { reactions, actions } = discardPayment(actor, way.cost);
      if (reactions) await sys.run(actor, "applyRuntimeResource", { nounId: "reaction", mode: "remove", amount: reactions });
      if (actions) await sys.run(actor, "applyRuntimeResource", { nounId: "action", mode: "remove", amount: actions });
      await sys.proc({ procName: "Discard", focusActor: actor, proccer: actor, target: actor, binds: { amount: way.cost } });
    }
    await add(actor, "Ammo", way.amount, actor);
    return { ok: true };
  }

  /** Cuantas balas le quedan con esa arma. Infinity si no gasta. */
  function shots(actor, weapon) {
    if (weapon?.system?.weaponType !== "ranged" || NO_BULLETS.some((name) => effectN(weapon, name))) return Infinity;
    const [status, rate] = currencies().find(([name]) => effectN(weapon, name))?.[1] ?? ["Ammo", 1];
    return Math.floor((status === "Bloodfeast" ? blood(actor) : actor.getStatusStacks(status)) / rate);
  }
  /** Gasta balas para los ataques de mas de una skill. Devuelve si alcanzaron. Con [R] Burst Fire cada ataque gasta tambien esas. */
  async function shoot(actor, weapon, amount) {
    const left = shots(actor, weapon);
    if (left === Infinity) return true;
    if (left < amount) return false;
    const [status, rate] = currencies().find(([name]) => effectN(weapon, name))?.[1] ?? ["Ammo", 1];
    const spent = Math.min(left, amount * (1 + effectN(weapon, "[R] Burst Fire")));
    await payAmmo({ actor, status, amount: spent * rate, spent, recycled: 0 }, null);
    return true;
  }
  async function payAmmo(plan, other) {
    const { actor, status, amount, spent, recycled } = plan;
    if (status === "Bloodfeast") await drink(actor, amount);
    else await lose(actor, status, amount);
    if (status === "Smoke" && other) await add(other, "Smoke", amount, actor);
    if (recycled) await add(actor, "Charge", recycled, actor);
    if (spent > 0) {
      await tally(actor, "ammo", spent, sys.round(actor));
      await sys.mark(actor, { set: { ammoCombat: num(actor, "ammoCombat") + spent } });
    }
  }

  // ── Clash ──────────────────────────────────────────────────────────────────

  /** Corre despues de los scripts y antes de tirar. Lo que cambia el dado tiene que ser inmediato. */
  function clashStarted(payload) {
    begin(payload);
    const { side } = payload;
    if (side !== "attacker" && side !== "defender" || !payload[side]) return null;
    // Los ataques de mas de una skill usan los bonos del primero: attack-flow.js los repone.
    if (side === "attacker" && payload.clash.pmhbExtra) {
      current.stance = payload.retaliationType;
      (current.used ??= {}).attacker = [payload.attackerItem, payload.attackerSkill].filter(Boolean);
      return null;
    }
    const bonuses = (payload.clash.bonuses[side] ??= {});
    const bump = (key, n) => { if (n) bonuses[key] = (Number(bonuses[key]) || 0) + n; };
    const work = [];
    const actor = payload[side];
    current.stance = payload.retaliationType;
    (current.used ??= {})[side] = [payload[`${side}Item`], payload[`${side}Skill`]].filter(Boolean);
    // Delayed Dice Max y Relentless: lo que dejo un clash anterior.
    const later = num(actor, "delayedMax");
    if (later) {
      for (const key of ["attackMax", "blockMax", "evadeMax"]) bump(key, later);
      work.push(sys.mark(actor, { unset: ["delayedMax"] }));
    }
    if (num(actor, "relentless") && num(actor, "relentless") === sys.round(actor)) bump("attackPower", 1);
    if (["guard", "hurtTimes", "stagger_Burn"].some((key) => sys.flag(actor, key) !== undefined)) work.push(sys.mark(actor, { unset: ["guard", "hurtTimes", "stagger_Burn"] }));
    const plan = planAmmo(payload, side);
    if (plan) {
      current.plan[side] = plan;
      current.ammo[side] = plan.spent;
      bump("attackPower", plan.extra.power);
      bump("attackMax", plan.extra.max);
      // El sistema da desventaja por disparar sin municion: aca si se pago.
      if (plan.dry) bump("advantage", 1);
      work.push(payAmmo(plan, side === "attacker" ? payload.defender : payload.attacker));
    }
    if (side === "attacker" && current.resonance) work.push(resonated(payload));
    work.push(prescriptStep(payload[side], payload, side));
    return Promise.all(work);
  }

  async function resonated({ attacker }) {
    const combat = sys.combatOf(attacker);
    if (combat) await tally(combat, "resonances", 1, sys.round(attacker));
    const near = { Heart: ["hp", 2], Muscles: ["st", 2], Mind: ["sp", 1] };
    for (const actor of fighters(attacker).filter((a) => !same(a, attacker))) {
      for (const [name, [pool, amount]] of Object.entries(near)) {
        const n = augmentN(actor, `Rhythmic Entrainment - ${name}`);
        if (n && within(actor, attacker, 3)) await heal(actor, pool, amount * n, `Rhythmic Entrainment - ${name}`);
      }
    }
  }
  const within = (a, b, range) => { const d = sys.distance(a, b); return d !== null && d <= range; };

  /** Dado del atacante, antes de sumar nada. */
  function attackRolled({ actor, roll, clash }) {
    if (current?.clash !== clash || !same(current.attacker, actor)) return;
    const die = roll?.dice?.[0];
    const result = die?.results?.find((r) => r.active !== false)?.result;
    if (result) current.natural = { die: result, faces: die.faces };
  }

  /** Corre despues de los scripts de Clash Win y Clash Lose. */
  async function clashResolved(payload) {
    if (current?.clash !== payload.clash) return;
    const { attacker, defender, winner } = payload;
    for (const side of payload.clash.pmhbExtra ? ["defender"] : ["attacker", "defender"]) {
      const [actor, other] = side === "attacker" ? [attacker, defender] : [defender, attacker];
      const plan = current.plan[side];
      if (plan && other && same(winner, actor)) {
        const shot = (amount, skipResistance, sourceLabel) => amount > 0 && sys.run(other, "applyDamage", { amount, options: {
          op: "full", pool: ["hp", "st"], damageType: payload.clash.damageType ?? null, skipResistance, attacker: actor, sourceLabel } });
        await shot(2 * plan.extra.burst, false, "Burst Fire");
        await shot(2 * plan.extra.magazine, true, "Unload Magazine");
      }
      const charge = current.charge?.[side] ?? 0;
      if (actor && same(winner, actor) && payload[`${side}Skill`] && augmentN(actor, "Feedback Loop")) await add(actor, "Charge", Math.min(16, Math.floor(charge / 2)), actor);
      if (side === "attacker" && actor && same(winner, actor)) for (const boss of [actor, ...sys.alliesOf(actor)]) if (augmentN(boss, "Commander’s Mark") && marks(boss, other)) await add(actor, "Poise", 1, boss);
      if (plan?.resupply) await add(actor, "Ammo", plan.resupply, actor);
      if (actor && (side === "attacker" || payload.retaliationType !== "onesided")) await combo(actor, same(winner, actor), payload, side);
      if (side === "attacker" && (same(winner, actor) || effectN(payload.attackerItem, "Truestrike") || effectN(payload.attackerSkill, "Spiteful Retribution"))) await lodge(payload);
    }
    for (const actor of [attacker, defender]) if (actor) await forgetDamage(actor);
    await scorch(payload);
  }

  /** Tremor Scorch: 1 al ponerse, 2 cuando termina ese clash; el siguiente del objetivo lo quema. */
  async function scorch({ clash, attacker, defender }) {
    const rolls = [Number(clash.attackerRoll) || 0, Number(clash.defenderRoll) || 0];
    for (const [i, actor] of [attacker, defender].entries()) {
      const step = num(actor, "scorch");
      if (step === 1) await sys.mark(actor, { set: { scorch: 2 } });
      if (step !== 2) continue;
      await sys.mark(actor, { unset: ["scorch"] });
      await add(actor, "Burn", Math.max(Math.abs(rolls[0] - rolls[1]), Math.floor(rolls[i] / 2)), actor);
    }
  }

  // ── Combo ──────────────────────────────────────────────────────────────────

  /** El estado no existe con 0 stacks y no puede sumarse solo: usa Combo quien tenga un efecto que lo nombre. */
  const usesCombo = (actor) => actor.getStatusStacks("Combo") > 0 || [...actor.items].some((i) => /\/status Combo\]/.test(effectsText(i)));
  async function combo(actor, won, payload, side) {
    if (!usesCombo(actor)) return;
    const round = sys.round(actor);
    const used = [payload[`${side}Item`], payload[`${side}Skill`]].filter(Boolean);
    const outfit = kitOf(actor, "outfit");
    const flipped = augmentN(actor, "Win By Losing") > 0;
    const keeps = used.some((i) => effectN(i, "Persistence") > 0) || sumN(outfit, "Steady Defence") > 0;
    const streak = won ? num(actor, "comboStreak") + 1 : 0;
    await sys.mark(actor, { set: { comboStreak: streak } });
    if (won !== flipped) {
      const more = won && streak > 1 ? Math.min(streak - 1, sumN(used, "Pummeling Momentum")) : 0;
      const room = Math.max(0, 3 - tallyOf(actor, "comboGained", round).now);
      const gained = Math.min(1 + more, room);
      if (!gained) return;
      await tally(actor, "comboGained", gained, round);
      await add(actor, "Combo", gained, actor);
    } else if (!keeps) await lose(actor, "Combo", Math.min(1, actor.getStatusStacks("Combo")));
  }

  // ── Dano y curacion ────────────────────────────────────────────────────────

  const total = (applied, pool) => (applied?.changes ?? []).filter((c) => !pool || c.pool === pool).reduce((sum, c) => sum + Math.abs(Number(c.delta) || 0), 0);
  const forgetDamage = (actor) => {
    const unset = [...WATCHED, "heal"].map((name) => `took:${name}`).filter((key) => sys.flag(actor, key) !== undefined);
    return unset.length ? sys.mark(actor, { unset }) : null;
  };

  /** Golden Time I, Burst y Dragon Punch: cambian el dano del ataque antes de las resistencias. */
  function beforeDamage(actor, amount, options) {
    if (!options.fromAttack || !(amount > 0)) return amount;
    // [R] Trailblazer: el ataque deja un Hazard en vez de hacer dano.
    if (same(current?.defender, actor) && current.used?.attacker?.some((item) => effectN(item, "[R] Trailblazer") > 0)) return 0;
    return Math.max(0, amount - num(actor, "guard")) * Math.max(1, num(actor, "hurtTimes"));
  }

  /** Lo que las skills de Poison dejan preparado para la proxima activacion. */
  async function envenomed(actor, amount) {
    const keys = ["venom", "taintST", "taintSP", "taintRuin", "taintHealing", "taintSpread"].filter((key) => sys.flag(actor, key) !== undefined);
    if (!keys.length) return;
    const has = (key) => keys.includes(key);
    await sys.mark(actor, { unset: keys });
    if (has("taintST")) await hurt(actor, "st", amount, { sourceLabel: "Staggering Toxin" });
    if (has("taintSP")) await hurt(actor, "sp", amount, { sourceLabel: "Depressing Bane" });
    if (has("taintHealing")) await add(actor, "Healing Inefficiency", Math.floor(amount / 2), actor);
    if (has("taintSpread")) for (const one of fighters(actor)) if (!same(one, actor) && within(actor, one, 1)) await add(one, "Poison", Math.floor(actor.getStatusStacks("Poison") / 2), actor);
    if (has("taintRuin")) {
      await add(actor, "Ruin", amount, actor);
      const worse = Math.floor(actor.getStatusStacks("Ruin") / 10);
      await lose(actor, "Ruin", 10 * worse);
      await add(actor, "Devastation", worse, actor);
    }
  }

  /** Despues de cada golpe o curacion, en el cliente que lo aplica. */
  async function damageTaken(actor, applied, options, requested = 0) {
    if (!sys.combatOf(actor)) return;
    const amount = total(applied);
    if (options.op !== "heal") {
      const label = options.source || options.sourceLabel;
      const resisted = Math.max(0, requested - amount);
      for (const [name, status, gives, max = Infinity] of RESISTED) {
        if (status !== label || resisted <= 0 || !augmentN(actor, name) || name === "Hysteric Flesh" && amount > 0) continue;
        if (gives.length === 2) await heal(actor, gives, Math.min(max, resisted), name);
        else await add(actor, gives, resisted, actor);
      }
      if (options.fromAttack && requested > 0) {
        const by = fighters(actor).find((a) => a.uuid === (options.attacker?.uuid ?? options.attacker ?? options.attackerUuid));
        if (amount === 0 && by) await add(by, "Terror", augmentN(actor, "Useless!"), actor);
        if (amount > 0) await add(actor, "Terror", augmentN(actor, "Useless!", "negative"), actor);
        if (total(applied, "hp") > 0) await allyHit(actor);
      }
    }
    if (amount <= 0) return;
    // Golden Time II: el HP no baja de lo que hizo el burst.
    const floor = num(actor, "floorUntil") >= sys.round(actor) ? num(actor, "floorHP") : 0;
    if (options.op !== "heal" && floor > value(actor, "hp") && total(applied, "hp") > 0) await heal(actor, "hp", Math.min(floor - value(actor, "hp"), total(applied, "hp")), "Golden Time II");
    if (options.op === "heal" && total(applied, "st") > 0 && sys.flag(actor, "bleedOnST") !== undefined) {
      await sys.mark(actor, { unset: ["bleedOnST"] });
      await add(actor, "Bleed", total(applied, "st"), actor);
    }
    if (options.op === "heal") {
      const hp = total(applied, "hp");
      if (hp > 0) await sys.mark(actor, { set: { "took:heal": took(actor, "heal") + hp } });
      return;
    }
    const label = options.source || options.sourceLabel;
    if (label === "Critical" || label === "Devastation") await nearbyDamage(actor, label, amount);
    if (WATCHED.includes(label)) {
      await sys.mark(actor, { set: { [`took:${label}`]: took(actor, label) + amount } });
      await nearbyDamage(actor, label, amount);
    }
    const by = [options.attacker?.uuid, options.attacker, options.attackerUuid].find((v) => typeof v === "string" && v);
    const stacks = actor.getStatusStacks("Style");
    // Style pasa a quien pega con un Attack Action, o sea en su turno.
    if (stacks > 0 && by && by !== actor.uuid && options.fromAttack && total(applied, "hp") > 0) {
      const attacker = fighters(actor).find((a) => a.uuid === by);
      if (!attacker || !sys.isTurnOf(attacker)) return;
      await lose(actor, "Style", stacks);
      await add(attacker, "Style", Math.floor(stacks / 2), actor);
    }
  }

  async function allyHit(actor) {
    for (const ally of sys.alliesOf(actor)) {
      const n = augmentN(ally, "Paramedic");
      const round = sys.round(ally);
      if (!n || tallyOf(ally, "paramedic", round).now >= n) continue;
      await tally(ally, "paramedic", 1, round);
      await add(ally, "Healing Efficiency", 2, ally);
    }
  }

  async function nearbyDamage(actor, label, amount) {
    // El dano de Critical y Devastation lleva el nombre del estado: lo hizo el rival.
    const striker = ["Critical", "Devastation"].includes(label) ? rival(actor) : null;
    if (striker && label === "Critical" && augmentN(striker, "Power Vacuum")) await add(striker, "Charge", amount, striker);
    if (striker && label === "Devastation" && augmentN(striker, "Open Arteries")) await add(actor, "Bleed", Math.min(8, amount), striker);
    if (label === "Poison") await envenomed(actor, amount);
    if (label === "Burn" && augmentN(actor, "Afterburn")) await add(actor, "Smoke", Math.floor(amount / 2), actor);
    if (label === "Bleed" && augmentN(actor, "Blood is Fuel")) await add(actor, "Charge", Math.floor(amount / 2), actor);
    if (label === "Bleed" && augmentN(actor, "Blood is Fuel (Variant)")) await add(actor, "Charge", 2, actor);
    if (label === "Terror" && rival(actor) && augmentN(rival(actor), "Your Pain Fuels Us")) await add(rival(actor), "Charge", 2, rival(actor));
    // Los dos de abajo solo valen para el dano del final de la ronda.
    if (label === "Frostbite" && num(actor, "roundEnd") && augmentN(actor, "Preservation")) await add(actor, "Protection", amount, actor, true);
    if (label === "Frenzy" && num(actor, "roundEnd") && augmentN(actor, "Zealotry")) {
      const pick = await sys.choose(actor, "Zealotry: ¿qué ganar la ronda siguiente?", ["Strength", "Endurance"].map((x) => ({ id: x, label: x })));
      if (pick) await add(actor, pick, 1, actor, true);
    }
    if (label !== "Shock" && label !== "Bleed") return;
    for (const holder of fighters(actor)) {
      const volts = label === "Shock" && !same(holder, actor) ? augmentN(holder, "Volt Absorber") : 0;
      if (volts && within(holder, actor, 3)) await add(holder, "Charge", 3 * volts, holder);
      if (label === "Bleed" && !same(holder, actor) && augmentN(holder, "Blood is Fixed") && within(holder, actor, 3)) await add(holder, "Charge", 2, holder);
      const spring = label === "Bleed" ? augmentN(holder, "Endless Spring of Blood") : 0;
      if (spring && amount >= spring && (same(holder, actor) || sys.sideOf(holder) !== sys.sideOf(actor) && within(holder, actor, 3))) {
        await add(holder, "Bloodfeast", spring, holder);
      }
    }
  }

  const healing = new Set();
  /**
   * Antes de curar HP: Healing Efficiency se puede gastar para curar mas ("Effective Heal"), y la skill con la que se cura puede
   * cambiar que hace. Devuelve cuanto HP curar.
   */
  async function beforeHeal(actor, amount, options) {
    const pools = [options.pool ?? "hp"].flat();
    if (!(amount > 0) || pools.join() !== "hp" || !sys.combatOf(actor) || healing.has(actor.uuid)) return amount;
    const healer = fighters(actor).find((a) => a.uuid === (options.healer?.uuid ?? options.healer ?? options.healerUuid)) ?? actor;
    const item = options.item?.type === "skill" ? options.item : options.itemUuid?.includes?.(".Item.") ? [...healer.items].find((i) => i.uuid === options.itemUuid && i.type === "skill") : null;
    const skill = item ?? (sideOf(healer) ? current.skills?.[sideOf(healer)] : null) ?? null;
    healing.add(actor.uuid);
    try {
      let result = amount;
      const bad = actor.getStatusStacks("Healing Inefficiency");
      const less = (mode) => augmentN(actor, "Healing Inefficiency Resistance", mode) + sumN(kitOf(actor, "outfit"), "Healing Inefficiency Resistance", mode);
      if (bad > 0) result = Math.max(1, result + Math.min(bad, less()) - less("negative"));
      if (actor.getStatusStacks("Healing Inefficiency") > 0) result = await ineffective(actor, healer, skill, result);
      let spent = 0;
      for (const holder of same(actor, healer) ? [actor] : [healer, actor]) {
        const stacks = holder.getStatusStacks("Healing Efficiency");
        if (stacks <= 0) continue;
        const amounts = augmentN(holder, "Long-term Treatment") ? [...new Set([stacks, Math.ceil(stacks / 2), Math.min(5, stacks)])] : [stacks];
        const answer = await sys.choose(holder, `${holder.name}: ¿usar Healing Efficiency para curar más a ${actor.name}?`,
          [...amounts.map((n) => ({ id: `use${n}`, label: `Curar ${n} más` })), { id: "keep", label: "Guardarla" }]);
        const use = Number(/^use(\d+)$/.exec(answer ?? "")?.[1]) || 0;
        if (use > 0) { await lose(holder, "Healing Efficiency", use); spent += use; }
      }
      return spent > 0 ? await effective(actor, healer, skill, result, spent) : result;
    } finally { healing.delete(actor.uuid); }
  }

  async function effective(actor, healer, skill, amount, spent) {
    const s = (name, mode) => effectN(skill, name, mode);
    let hp = amount + spent;
    if (augmentN(healer, "Flesh Behemoth") && spent >= 10) {
      hp += Math.min(15, healer.getStatusStacks("Frenzy"));
      await add(healer, "Frenzy", 2, healer);
    }
    if (s("Hex Reconstruction")) { hp += 2 * s("Hex Reconstruction"); await add(actor, "Ruin", s("Hex Reconstruction"), healer); }
    if (s("I Will Put You Back Together")) { const fear = healer.getStatusStacks("Terror"); hp += fear; await add(actor, "Terror", fear, healer, true); }
    if (s("Plagued Doctor")) { hp += took(healer, "Poison"); await add(actor, "Poison", Math.floor(healer.getStatusStacks("Poison") / 2), healer); }
    if (s("Incision", "negative")) await add(actor, "Bleed", s("Incision", "negative"), healer);
    if (s("Kritzkrieg")) await add(actor, "Critical", Math.floor(spent / 4), healer);
    if (s("Vaccinator") && spent >= 2) {
      const type = await sys.choose(healer, "Vaccinator: ¿qué tipo de Protection?", ["Blunt", "Slash", "Pierce"].map((t) => ({ id: t.toLowerCase(), label: t })));
      if (type) await add(actor, `${type[0].toUpperCase()}${type.slice(1)} Protection`, Math.floor(spent / 2), healer);
    }
    if (!same(actor, healer)) {
      for (const [name, status, bad] of [["Strength Stimulants", "Strength", "Feeble"], ["Endurance Stimulants", "Endurance", "Disarm"]]) {
        await add(actor, status, s(name), healer, true);
        await add(actor, bad, s(name, "negative"), healer, true);
      }
    }
    if (s("Nostalgic Sound") && rhythm(healer) > 0 && rhythm(healer) === num(skill, "clawMovement")) {
      const each = s("Nostalgic Sound") * Math.floor(spent / 5);
      for (const ally of sys.alliesOf(healer)) if (within(healer, ally, 3)) await heal(ally, "hp", each, "Nostalgic Sound");
    }
    // Las que cambian el HP por otra cosa reemplazan toda la curacion.
    if (s("Personal Trainer")) { await heal(actor, "st", spent, "Personal Trainer"); return 0; }
    if (s("Therapist")) { await heal(actor, "sp", Math.floor(spent / 2), "Therapist"); return 0; }
    if (s("Übercharge")) {
      for (const status of ["Protection", "Stagger Protection"]) await add(actor, status, Math.floor(spent / 2), healer, true);
      return 0;
    }
    if (s("Overheal")) { await sys.run(actor, "applyRuntimeResource", { nounId: "tempHp", mode: "add", amount: hp }); return 0; }
    return hp;
  }

  /** El estado ya descuenta su dano de la curacion; esto es lo que agregan otros efectos. */
  async function ineffective(actor, healer, skill, amount) {
    const stacks = actor.getStatusStacks("Healing Inefficiency");
    const s = (name) => effectN(skill, name);
    if (s("Sedative")) await add(actor, "Bind", s("Sedative"), healer, true);
    if (s("Muscle Decay")) await add(actor, "Feeble", s("Muscle Decay"), healer, true);
    if (s("Bone Decay")) await add(actor, "Disarm", s("Bone Decay"), healer, true);
    if (s("Smelling Salts")) await add(actor, "Haste", s("Smelling Salts"), healer, true);
    const swap = s("Emetogenic Medication") ? ["st", 2] : s("Psychedelic Drug") ? ["sp", 4] : null;
    if (swap) {
      await lose(actor, "Healing Inefficiency", stacks);
      await hurt(actor, swap[0], Math.floor(stacks / swap[1]), { attacker: healer, sourceLabel: "Healing Inefficiency" });
    }
    if (augmentN(healer, "Flesh Decay") && !same(actor, healer)) await add(actor, "Fragile", Math.min(10, Math.floor(stacks / 2)), healer);
    if (augmentN(healer, "Reclaim") && !same(actor, healer)) await heal(healer, "hp", Math.floor(stacks / 4), "Reclaim");
    if (augmentN(actor, "Triage") && !swap) {
      const lost = Math.floor(Math.max(0, stacks - amount) / 2);
      const near = sys.alliesOf(actor).filter((a) => within(actor, a, 1));
      if (lost > 0 && near.length) await heal(near.length === 1 ? near[0] : await pickOne(actor, near, `Triage: ¿a quién curar ${lost} HP?`), "hp", lost, "Triage");
    }
    if (s("Requiem") && current?.resonance) {
      const near = fighters(actor).filter((a) => !same(a, healer) && !same(a, actor) && within(healer, a, 3));
      const one = near.length ? await pickOne(healer, near, "Requiem: ¿a quién dañar?") : null;
      if (one) await hurt(one, "hp", s("Requiem") * Math.floor(stacks / 5), { attacker: healer, sourceLabel: "Requiem" });
    }
    return amount;
  }

  // ── Procs que piden los scripts ────────────────────────────────────────────

  async function pickOne(actor, list, prompt) {
    const answer = await sys.choose(actor, prompt, list.map((a, i) => ({ id: `pick${i}`, label: a.name })));
    return list[Number(/^pick(\d+)$/.exec(answer ?? "")?.[1] ?? -1)] ?? null;
  }

  /** Lo que se reparte: cada dato es un estado ("_" vale por espacio), una curacion, un dano (hurt_hp) o un estado a disparar (trigger_Burn). */
  async function hand(to, gifts, from, later, label) {
    for (const [key, raw] of Object.entries(gifts)) {
      const amount = Number(raw) || 0;
      if (amount <= 0) continue;
      const name = key.replace(/_/g, " ");
      const [, verb, what] = /^(hurt|trigger|set|take) (.+)$/.exec(name) ?? [];
      if (verb === "set") { await lose(to, what, to.getStatusStacks(what)); await add(to, what, amount, from); }
      else if (verb === "take") { const all = to.getStatusStacks(what); await lose(to, what, all); await add(from, what, all, to); }
      else if (name === "Pull") await sys.push({ mover: to, from, squares: amount, pull: true, damage: true });
      else if (name === "prescript") await sys.mark(to, { set: { prescriptNext: sys.round(to) + 1 } });
      else if (name === "nextAction") await sys.mark(to, { set: { nextAction: num(to, "nextAction") + amount } });
      else if (name === "Reaction") await sys.run(to, "applyRuntimeResource", { nounId: "reaction", mode: "add", amount });
      else if (verb === "hurt") await hurt(to, what, amount, { attacker: from, sourceLabel: label });
      else if (verb === "trigger") { if (to.getStatusStacks(what) > 0) await sys.proc({ procName: what, focusActor: to, proccer: from, target: to }); }
      else if (name === "light") await sys.run(to, "recoverPool", { noun: "light", amount });
      else if (["hp", "st", "sp"].includes(name)) await sys.run(to, "applyDamage", { amount, options: { op: "heal", pool: name, healer: from, sourceLabel: label } });
      else if (name === "Movement") await sys.run(to, "applyRuntimeResource", { nounId: "movement", mode: "add", amount });
      else if (name === "tempSt" || name === "tempHp") await sys.run(to, "applyRuntimeResource", { nounId: name, mode: "add", amount });
      else await add(to, name, amount, from, later);
    }
  }

  /**
   * proc Area on target with (2) as range, (1) as foes, (3) as Bind, (1) as nextRound: reparte algo a quienes esten a esa distancia
   * del centro. notRival saca al rival del clash, without a quienes ya tienen el estado, theirs pone el estado a nombre del rival, share reparte el total entre todos y
   * spendOwn saca del que lo da lo mismo que reparte. foes / friends / everyone eligen a quienes; center y me suman al centro y a quien lo usa; pick limita cuantos y pregunta.
   */
  async function area({ proccer, focus, proc, sourceItem }) {
    const actor = proccer ?? focus;
    const { range = 0, foes = 0, friends = 0, everyone = 0, center = 0, me = 0, pick = 0, nextRound = 0,
      notRival = 0, without = 0, theirs = 0, share = 0, spendOwn = 0, ...gifts } = proc.binds;
    const enemy = (a) => sys.sideOf(a) !== sys.sideOf(actor);
    let list = fighters(actor).filter((a) => {
      if (Number(notRival) && same(a, rival(actor))) return false;
      if (Number(without) && Object.keys(gifts).some((key) => a.getStatusStacks(key.replace(/_/g, " ")) > 0)) return false;
      if (same(a, focus)) return Number(center) > 0 || same(a, actor) && Number(me) > 0;
      if (same(a, actor)) return Number(me) > 0 && within(focus, a, Number(range));
      return (Number(everyone) || (enemy(a) ? Number(foes) : Number(friends))) && within(focus, a, Number(range));
    });
    const label = sourceItem?.name ?? "";
    if (Number(pick) > 0 && list.length > Number(pick)) {
      const chosen = [];
      while (chosen.length < Number(pick)) {
        const one = await pickOne(actor, list.filter((a) => !chosen.includes(a)), `${label}: elegí ${chosen.length + 1} de ${pick}`);
        if (!one) break;
        chosen.push(one);
      }
      list = chosen;
    }
    if (Number(share) && list.length) for (const key of Object.keys(gifts)) gifts[key] = Math.floor(Number(gifts[key]) / list.length);
    for (const one of list) await hand(one, gifts, Number(theirs) && rival(actor) ? rival(actor) : actor, Number(nextRound) > 0, label);
    if (Number(spendOwn) && list.length) for (const [key, n] of Object.entries(gifts)) await lose(actor, key.replace(/_/g, " "), Number(n));
  }

  /** Discard: el script ya gasto las reacciones; aca se anotan. */
  async function discard(actor, amount) {
    if (amount <= 0) return;
    if (sideOf(actor)) (current.discarded ??= {})[sideOf(actor)] = (current.discarded[sideOf(actor)] ?? 0) + amount;
    await tally(actor, "discards", amount, sys.round(actor));
    await sys.mark(actor, { set: { lastDiscard: amount, ...(value(actor, "reactions") <= 0 ? { emptied: sys.round(actor) } : {}) } });
    const best = augmentN(actor, "Best Choice");
    if (best) await heal(actor, "hp", 4 * best * amount, "Best Choice");
  }

  /** Pushing Augment: 2 de ST por casilla que falte y la mitad de los dados de Force. */
  async function shove({ focus, proccer, proc, target }) {
    const from = proccer && !same(proccer, focus) ? proccer : target;
    const { unspent } = await sys.push({ mover: focus, from, squares: Math.max(0, Number(proc.binds.squares) || 0), pull: false, damage: false });
    if (!(unspent > 0)) return;
    await hurt(focus, "st", 2 * unspent, { attacker: from, sourceLabel: "Pushing Augment" });
    if (unspent > 1) await hurt(focus, "hp", await sys.roll(`${Math.floor(unspent / 2)}d8`), { attacker: from, sourceLabel: "Force" });
  }

  /** Pasa todos los stacks de un estado a otro que dane lo mismo. */
  async function remix(actor, on, statuses) {
    const ask = async (prompt, list) => (list.length < 2 ? list[0] : list[Number(/^mix(\d)$/.exec(await sys.choose(actor, prompt, list.map((name, i) => ({ id: `mix${i}`, label: name }))) ?? "")?.[1] ?? -1)]);
    const from = await ask("¿Qué estado convertir?", statuses.filter((name) => on.getStatusStacks(name) > 0));
    const to = from && await ask(`¿En qué convertir ${from}?`, statuses.filter((name) => name !== from));
    if (!to) return;
    const stacks = on.getStatusStacks(from);
    await lose(on, from, stacks);
    await add(on, to, stacks, actor);
  }

  async function procTriggered(payload) {
    const { procName, focus, proccer, proc, target, attacker } = payload;
    const amount = Number(proc.binds.amount) || 0;
    if (procName === "Burn") return funnel(focus);
    if (procName === "Drink") return drink(focus, amount);
    if (procName === "Area") return area(payload);
    if (procName === "Shock" && num(focus, "staticRound") === sys.round(focus)) return add(focus, "Shock", num(focus, "static"), proccer ?? focus, true);
    if (procName === "Taunt" && Number(proc.binds.reach) > 0) {
      const near = sys.alliesOf(proccer).filter((a) => within(proccer, a, Number(proc.binds.reach)));
      const ally = near.length > 1 ? await pickOne(proccer, near, "Taunted: ¿hacia qué aliado?") : near[0];
      return ally ? add(focus, "Taunted", amount, ally) : null;
    }
    if (procName === "Fall") return hurt(focus, "hp", amount > 0 ? await sys.roll(`${amount}d8`) : 0, { attacker: proccer, sourceLabel: "Force" });
    if (procName === "Remix") return remix(proccer ?? focus, focus, DAMAGING[["hp", "st", "sp"].find((pool) => Number(proc.binds[`on_${pool}`]) > 0)] ?? []);
    if (procName === "DriveIn") { for (const tool of lodgedIn(focus).slice(0, amount)) await lodgedEffects(focus, tool); return null; }
    // Heroes Never Die: lo de todos los aliados, a uno solo.
    if (procName === "Pool") {
      const allies = sys.alliesOf(focus);
      const to = allies.length > 1 ? await pickOne(focus, allies, "¿A quién darle todo?") : allies[0];
      if (!to) return null;
      for (const key of Object.keys(proc.binds)) {
        const status = key.replace(/_/g, " ");
        for (const one of [focus, ...allies].filter((a) => !same(a, to))) {
          const stacks = one.getStatusStacks(status);
          await lose(one, status, stacks);
          await add(to, status, stacks, focus);
        }
      }
      return null;
    }
    if (procName === "SpreadTruth") {
      const reduced = Math.min(focus.getStatusStacks("Frenzy"), sys.reduceBudget(focus));
      await lose(focus, "Frenzy", reduced);
      const near = fighters(focus).filter((a) => !same(a, focus) && sys.sideOf(a) !== sys.sideOf(focus) && within(focus, a, amount));
      const to = near.length > 1 ? await pickOne(focus, near, "Spread Truth: ¿a quién?") : near[0];
      return to ? add(to, "Frenzy", Math.min(4 * amount, reduced), focus, true) : null;
    }
    if (procName === "Relodge") return relodge(proccer ?? focus, focus, amount);
    if (procName === "Taunt") return add(focus, "Taunted", amount, Number(proc.binds.itself) > 0 ? focus : Number(proc.binds.theirs) > 0 ? rival(focus) : proccer ?? focus, Number(proc.binds.nextRound) > 0);
    if (procName === "Discard") return discard(focus, amount);
    if (procName === "Shove") return shove(payload);
    // Con Boi's activo, boi.js ya atiende los empujones (y les suma Force+).
    if ((procName === "Force" || procName === "Pull") && !sys.isOn("boi")) {
      const from = proccer && !same(proccer, focus) ? proccer : [target, attacker, rival(focus)].find((a) => a && !same(a, focus));
      return from ? sys.push({ mover: focus, from, squares: Math.max(0, Number(proc.binds.squares) || 0), pull: procName === "Pull", damage: Number(proc.binds.hurt ?? 1) !== 0 }) : null;
    }
    return null;
  }

  // ── Lodge ──────────────────────────────────────────────────────────────────

  /** Pasa la primera Lodge Tool clavada en alguien a otro: el rival (range 0) o quien este a esa distancia. */
  async function relodge(actor, from, range) {
    const [tool, ...rest] = lodgedIn(from);
    const near = range > 0 ? fighters(actor).filter((a) => !same(a, from) && !same(a, actor) && sys.sideOf(a) !== sys.sideOf(actor) && within(from, a, range)) : [rival(actor)].filter(Boolean);
    const to = tool && (near.length > 1 ? await pickOne(actor, near, `¿A quién clavarle ${tool.name}?`) : near[0]);
    if (!to) return;
    await sys.mark(from, rest.length ? { set: { lodged: JSON.stringify(rest) } } : { unset: ["lodged"] });
    await lose(from, "Lodge", 1);
    await sys.mark(to, { set: { lodged: JSON.stringify([...lodgedIn(to), { ...tool, by: actor.uuid }]) } });
    await add(to, "Lodge", 1, actor);
  }

  const lodgedIn = (actor) => { try { return JSON.parse(sys.flag(actor, "lodged") || "[]"); } catch { return []; } };
  async function lodgedEffects(actor, tool) {
    if (num(actor, "lodgeBind") > 0) {
      await sys.mark(actor, { set: { lodgeBind: num(actor, "lodgeBind") - 1 } });
      await add(actor, "Bind", 1, { uuid: tool.by }, true);
    }
    for (const [name, n] of tool.effects) {
      if (name === "Regen HP" || name === "Regen ST" || name === "Regen SP") await heal(actor, name.slice(-2).toLowerCase(), n, tool.name);
      else await add(actor, name, n, { uuid: tool.by }, LODGED_LATER.includes(name));
    }
  }

  /** Flame Funnel: al activarse Burn en quien tiene clavada la herramienta. */
  function funnel(actor) {
    for (const tool of lodgedIn(actor)) {
      if (!tool.flames) continue;
      const owner = fighters(actor).find((a) => a.uuid === tool.by) ?? actor;
      sys.hazards?.soon(() => sys.hazards.place({ actor: owner, focus: actor, types: ["Exposed Fire"], title: "Flame Funnel", count: 2 * tool.flames, range: 2, rounds: 2 }));
    }
  }

  /** Una Lodge Tool que gana el clash queda clavada: actua ya y al empezar cada una de las 3 rondas siguientes. */
  async function lodge({ attacker, defender, attackerItem, appliedTool }) {
    const bullet = attackerItem?.system?.weaponType === "ranged";
    if (!defender || !appliedTool || !effectN(appliedTool, bullet ? "Lodged Bullets" : "Lodge")) return;
    const effects = (appliedTool.system.effects ?? []).filter((e) => e.mode !== "negative" && e.procResult !== "lose").map((e) => {
      const name = /^\[Lodge\] Regen (HP|ST|SP)$/.test(e.name) ? e.name.slice(8) : LODGED.exec(e.name)?.[1];
      return name && !STATUS_FAMILIES.includes(name) ? [name, effectN({ system: { effects: [e] } }, e.name)] : null;
    }).filter(Boolean);
    const flames = effectN(appliedTool, "[Lodge] Flame Funnel");
    const [round, outfits] = [sys.round(defender), kitOf(defender, "outfit")];
    const first = num(defender, "lodgedRound") !== round;
    const twice = first && sumN(outfits, "Tearaway Fabric", "negative") > 0;
    if (first) await sys.mark(defender, { set: { lodgedRound: round } });
    if (first && sumN(outfits, "Thick Plates")) { await sys.say(defender, `no deja que ${appliedTool.name} se le clave (Thick Plates).`); return; }
    const left = (bullet ? 2 : 3) + effectN(appliedTool, "[Lodge] Lingering") - effectN(appliedTool, "[Lodge] Lingering", "negative");
    const tool = { name: appliedTool.name, by: attacker.uuid, left, effects, ...(flames ? { flames } : {}) };
    await sys.mark(defender, { set: { lodged: JSON.stringify([...lodgedIn(defender), tool]) } });
    await add(defender, "Lodge", 1, attacker);
    // Las balas recien actuan al empezar la ronda siguiente.
    if (bullet) return;
    await lodgedEffects(defender, tool);
    if (twice) await lodgedEffects(defender, tool);
  }

  /** Al empezar la ronda. Sacar stacks de Lodge a mano desclava las mas viejas. */
  async function lodgeRound(actor) {
    const stacks = actor.getStatusStacks("Lodge");
    const all = lodgedIn(actor);
    if (!all.length) return;
    const tools = stacks > 0 ? all.slice(-stacks) : [];
    let wedged = num(actor, "wedged");
    for (const tool of tools) {
      await lodgedEffects(actor, tool);
      if (wedged > 0) wedged -= 1; else tool.left -= 1;
    }
    if (num(actor, "wedged") !== wedged) await sys.mark(actor, { set: { wedged } });
    const kept = tools.filter((t) => t.left > 0);
    await lose(actor, "Lodge", tools.length - kept.length);
    await sys.mark(actor, kept.length ? { set: { lodged: JSON.stringify(kept) } } : { unset: ["lodged"] });
  }

  // ── Prescript ──────────────────────────────────────────────────────────────

  const takesPrescripts = (actor) => augmentN(actor, "Prescript Taker") > 0;
  /** Objetivos por defecto del compendio. Una vez por ronda: da 1 Unlock y pasa a la etapa siguiente. */
  async function prescriptStep(actor, payload, side) {
    if (!takesPrescripts(actor)) return;
    const stage = actor.getStatusStacks("Prescript");
    const round = sys.round(actor);
    if (!stage || num(actor, "prescriptDone") === round) return;
    const other = side === "attacker" ? payload.defender : payload.attacker;
    const skill = payload[`${side}Skill`];
    const onTarget = other && facts(other).prescript === 1;
    const done = stage === 1 ? onTarget || !!skill : stage === 2 ? onTarget && !!skill : Number(skill?.system?.lightCost) >= 2;
    if (done) await prescriptDone(actor, round);
  }
  async function prescriptDone(actor, round) {
    await sys.mark(actor, { set: { prescriptDone: round } });
    const unlock = actor.getStatusStacks("Unlock");
    if (unlock < 3) await add(actor, "Unlock", 1, actor);
    if (unlock + 1 >= 3) await lose(actor, "Prescript", actor.getStatusStacks("Prescript"));
    else await add(actor, "Prescript", 1, actor);
    const cloth = sumN(kitOf(actor, "outfit"), "Prescript-Woven Fabric");
    await sys.run(actor, "applyRuntimeResource", { nounId: "tempHp", mode: "add", amount: Math.max(0, 4 * cloth - 4 * actor.getStatusStacks("Karmic Consequence")) });
    await sys.say(actor, "completa su Prescript y gana 1 Unlock.");
  }

  // ── Ronda y combate: solo el GM activo ─────────────────────────────────────

  /** Glaciate y Mass Hysteria: lo que quedo en el objetivo despues de bajar a la mitad pasa a quienes estan pegados. */
  async function spread(all, actor) {
    for (const status of ["Frostbite", "Frenzy"]) {
      if (sys.flag(actor, `spread_${status}`) === undefined) continue;
      await sys.mark(actor, { unset: [`spread_${status}`] });
      const stacks = actor.getStatusStacks(status);
      for (const one of all) if (!same(one, actor) && within(actor, one, 1)) await add(one, status, Math.min(stacks, Math.max(0, stacks - one.getStatusStacks(status))), actor);
    }
  }
  async function harmonize(all) {
    for (const [key, good, bad] of HARMONIES) {
      const users = all.filter((a) => num(a, key));
      for (const actor of users) {
        const n = num(actor, key);
        const joined = users.some((a) => !same(a, actor) && sys.sideOf(a) === sys.sideOf(actor));
        if (n > 0 && joined) await add(actor, good, n, actor);
        if (n < 0 && !joined) await add(actor, bad, -n, actor);
      }
      for (const actor of users) await sys.mark(actor, { unset: [key] });
    }
  }

  async function newRound(combat) {
    const all = [...new Map(combat.combatants.filter((c) => c.actor && !c.isDefeated).map((c) => [c.actor.uuid, c.actor])).values()];
    for (const actor of all) {
      if (combat.round === 1) {
        const unset = ["ammoCombat", "comboStreak", "lodged", "prescriptDone", "prescriptTarget", "lightByPrescript", "played", "playedAll", "cigar", "rod", "static", "staticRound", "relentless", "nextAction", "wedged", "lodgeBind", ...HARMONIES.map(([key]) => key)].filter((key) => sys.flag(actor, key) !== undefined);
        if (unset.length) await sys.mark(actor, { unset });
        if (takesPrescripts(actor) && !actor.getStatusStacks("Prescript")) await add(actor, "Prescript", 1, actor);
      } else {
        await lodgeRound(actor);
        if (takesPrescripts(actor) && actor.getStatusStacks("Prescript") > 0 && num(actor, "prescriptDone") !== combat.round - 1) await add(actor, "Karmic Consequence", 1, actor);
      }
      await forgetDamage(actor);
    }
    for (const actor of all) await spread(all, actor);
    await harmonize(all);
    const taker = all.find(takesPrescripts);
    if (!taker) return;
    const chosen = all.filter((a) => num(a, "prescriptNext") === combat.round);
    const foes = all.filter((a) => sys.sideOf(a) !== sys.sideOf(taker));
    if (!foes.length) return;
    const target = chosen[0] ?? foes[Math.min(foes.length, Math.max(1, await sys.roll(`1d${foes.length}`))) - 1];
    await sys.mark(target, { set: { prescriptTarget: combat.round } });
    await sys.say(target, "es el objetivo del Prescript esta ronda.");
    // Oracle's Support: un objetivo mas, al azar entre los que quedan.
    const rest = foes.filter((a) => !same(a, target));
    if (!rest.length || !all.some((a) => num(a, "oracle") === combat.round)) return;
    const extra = rest[Math.min(rest.length, Math.max(1, await sys.roll(`1d${rest.length}`))) - 1];
    await sys.mark(extra, { set: { prescriptTarget: combat.round } });
    await sys.say(extra, "también es objetivo del Prescript esta ronda.");
  }

  /** Staggered o Panic: se pierde todo el Style. Al salir de Staggered se corta el Rhythm. */
  async function statusCreated(actor, name) {
    // Wildfire: Staggered por este ataque.
    const range = name === "Staggered" ? num(actor, "stagger_Burn") : 0;
    if (range > 0) {
      await sys.mark(actor, { unset: ["stagger_Burn"] });
      const burn = actor.getStatusStacks("Burn");
      for (const one of fighters(actor)) if (!same(one, actor) && sys.sideOf(one) === sys.sideOf(actor) && within(actor, one, range)) await add(one, "Burn", Math.min(Math.floor(burn / 2), Math.max(0, burn - one.getStatusStacks("Burn"))), actor);
    }
    if (name === "Staggered" || /^Panic\b/.test(name)) await lose(actor, "Style", actor.getStatusStacks("Style"));
  }
  async function statusRemoved(actor, name) {
    if (name === "Staggered") await lose(actor, "Rhythm", rhythm(actor));
  }

  let kindred = false;
  let grounding = false;
  async function statusGained({ actor, statusName, amount }) {
    if (!actor || !(amount > 0)) return;
    if (statusName === "Shock" && !grounding) {
      grounding = true;
      try {
        for (const one of fighters(actor)) {
          const times = num(one, "rod");
          if (!times || same(one, actor) || !within(one, actor, num(one, "rodRange"))) continue;
          await sys.mark(one, { set: { rod: times - 1 } });
          await add(one, "Shock", amount, actor);
        }
      } finally { grounding = false; }
    }
    if (statusName === "Poison") await tally(actor, "gainedPoison", amount, sys.round(actor));
    if (statusName === "Healing Efficiency") await tally(actor, "efficiency", amount, sys.round(actor));
    if (statusName === "Healing Inefficiency" && augmentN(actor, "Electroshock Therapy")) await add(actor, "Charge", amount, actor);
    if (statusName === "Tremor" && augmentN(actor, "Kinetic Dynamo")) await add(actor, "Charge", Math.floor(amount / 2), actor);
    if (statusName !== "Bloodfeast" || kindred) return;
    await tally(actor, "blooded", 1, sys.round(actor));
    if (!augmentN(actor, "Lone Kindred")) return;
    // Lone Kindred: la mitad mas de lo que gane.
    kindred = true;
    try { await add(actor, "Bloodfeast", Math.floor(amount / 2), actor); } finally { kindred = false; }
  }
  /** Steam Engine: la mitad del Smoke que se gasta, o todo el que se pierde al terminar la ronda. */
  async function statusLost({ actor, statusName, amount }) {
    if (statusName === "Charge" && sideOf(actor)) (current.charge ??= {})[sideOf(actor)] = (current.charge?.[sideOf(actor)] ?? 0) + amount;
    if (statusName !== "Smoke" || !augmentN(actor, "Steam Engine")) return;
    await add(actor, "Charge", num(actor, "roundEnd") ? amount : Math.floor(amount / 2), actor);
  }

  // ── Action Skills ──────────────────────────────────────────────────────────

  const isActionSkill = (item) => item?.type === "skill" && (item.system?.effects ?? []).some((e) => /^\[AS\] /.test(e.name ?? ""));
  /** Usar una Action Skill desde la ficha: el sistema solo dispara [On Use] de una skill dentro de un clash. */
  async function useActionSkill(item, targets) {
    const actor = item.actor;
    const light = Math.max(0, Number(item.system?.lightCost) || 0);
    if (!actor || !isActionSkill(item)) return false;
    if (value(actor, "light") < light) { await sys.say(actor, `no tiene ${light} Light para usar ${item.name}.`); return false; }
    const answer = await sys.choose(actor, `${item.name}: ¿usarla? Cuesta 1 Action y ${light} Light.`, [{ id: "use", label: "Usar" }, { id: "skip", label: "Solo mostrarla" }]);
    if (answer !== "use" || !(await sys.payAction(actor, item))) return false;
    if (light) await sys.run(actor, "applyActorUpdate", { update: { "system.attributes.light.value": value(actor, "light") - light } });
    await sys.useItem({ actor, item, target: targets[0] ?? null });
    return true;
  }

  /** Overclock Ally Body: la Action de mas recien vale en el turno siguiente, despues de que el sistema las repone. */
  async function startOfTurn({ actor }) {
    const more = actor ? num(actor, "nextAction") : 0;
    if (!more) return;
    await sys.mark(actor, { unset: ["nextAction"] });
    await sys.run(actor, "applyRuntimeResource", { nounId: "action", mode: "add", amount: more });
  }

  return {
    facts, beforeHeal, beforeDamage, damageTaken, useActionSkill, isActionSkill, ammoLimit, reloads, reload, shots, shoot, drink,
    hooks: {
      actorAction: ({ actor, clash, attacker, defender, kind }) => {
        begin({ clash, attacker, defender });
        // Los scripts de [On Clash Start] corren antes que el aviso del clash: la defensa se sabe por esta declaracion.
        if (clash && current?.clash === clash && same(actor, defender)) current.stance = kind === "recycledEvade" ? "evade" : kind;
        return actor && REJUVENATE.reduce((n, name) => n + augmentN(actor, name, "negative"), 0) > 0 ? tally(actor, "actions", 1, sys.round(actor)) : null;
      },
      clashStarted: (payload) => {
        begin(payload);
        if (current) current.skills = { attacker: payload.attackerSkill, defender: payload.defenderSkill };
        return clashStarted(payload);
      },
      clashResolved, procTriggered, statusGained, statusLost, startOfTurn,
      tokenMoved: ({ actor, moved }) => (actor && moved?.squares > 0 ? tally(actor, "moved", Math.round(moved.squares), sys.round(actor)) : null),
    },
    attackRolled, area,
    gm: { newRound, statusCreated, statusRemoved },
  };
}
