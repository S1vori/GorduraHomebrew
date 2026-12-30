/**
 * Lo del Mystery de Maxo's que EasyEffects no puede hacer. Todo lo demas esta en src/maxo/ee.
 *
 * - facts(personaje): los scripts lo leen como (self.mystery.speed).
 * - denied / pay: activar el augment del Mystery en combate es manifestarlo. Primero se revisan todos los requisitos juntos,
 *   y recien si alcanza se paga todo.
 * - hooks: el Awakened de un solo uso de Partial Manifestation, y Potency+ e Intensity+, que miran que estados se aplicaron en el clash.
 *
 * Este archivo no importa nada del sistema: main.js le pasa lo que necesita y test.cjs lo prueba igual.
 */
import { effectN } from "./boi.js";

/** El orden es el de los dialogos de src/maxo/ee/effects.ee: el flag guarda la posicion, desde 1. */
const CHOICES = {
  "Potency+": ["potency", ["Burn", "Bleed", "Frostbite", "Rupture", "Tremor", "Sinking", "Ruin", "Poison", "Shock", "Frenzy", "Terror"]],
  "Intensity+": ["intensity", ["Charge", "Smoke", "Poise", "Critical", "Combo", "Style", "Bloodfeast", "Ammo", "Healing Efficiency"]],
};

/** [respuesta, texto, plantilla de src/maxo/items.json] */
const AWAKENED = [
  ["melee", "Melee Attack", "Awakened Mystery: Melee Attack"], ["ranged", "Ranged Attack", "Awakened Mystery: Ranged Attack"],
  ["mass", "Mass Attack", "Awakened Mystery: Mass Attack"], ["block", "Block", "Awakened Mystery: Block"], ["evade", "Evade", "Awakened Mystery: Evade"],
];

/**
 * sys: lo mismo que recibe boi.js, mas combatOf(actor), setActive(item, activo), createMystery(actor, plantilla, flags),
 * updateItem(item, cambios) y deleteItem(item).
 */
export function createMaxo(moduleId, sys) {
  const pool = (actor, name) => ({ value: 0, max: 0, ...actor.system.attributes[name] });
  const cost = (item, name) => effectN(item, name, "negative");
  const percent = (actor) => (100 * pool(actor, "hp").value) / Math.max(1, pool(actor, "hp").max);
  const manifested = (actor) => [...(actor?.items ?? [])].filter((i) => i.type === "augment" && i.system?.active === true);

  const facts = (actor) => ({
    /** (Speed + Haste) - Bind. Sin iniciativa no hay ventaja para nadie. */
    get speed() {
      const own = sys.combatOf(actor)?.combatants.find((c) => c.actor?.uuid === actor.uuid)?.initiative;
      return (Number(own) || 0) + actor.getStatusStacks("Haste") - actor.getStatusStacks("Bind");
    },
    get halfHp() { return Math.floor(pool(actor, "hp").max / 2); },
    get halfSt() { return Math.floor(pool(actor, "st").max / 2); },
    get halfSp() { return Math.floor(pool(actor, "sp").max / 2); },
  });

  /** Por que no se puede manifestar, o null. Solo cuenta en combate: fuera de el se prende y se apaga libremente. */
  function denied(item) {
    const { actor } = item;
    if (item.type !== "augment" || !actor || !sys.combatOf(actor)) return null;
    const [reactions, actions, sp] = ["reactions", "actions", "sp"].map((name) => pool(actor, name).value);
    const need = { reactions: cost(item, "Reaction Cost"), actions: cost(item, "Action Cost"), sp: 5 * cost(item, "Sanity Cost") };
    const [low, high] = [cost(item, "Health Threshold"), cost(item, "Reverse Threshold")];
    if (reactions < need.reactions) return `necesita ${need.reactions} Reactions`;
    if (actions < need.actions) return `necesita ${need.actions} Actions`;
    if (sp < Math.max(need.sp, 2 * cost(item, "Sanity Drain"))) return `necesita ${Math.max(need.sp, 2 * cost(item, "Sanity Drain"))} SP`;
    if (low && pool(actor, "hp").value > Math.floor((pool(actor, "hp").max * (100 - 20 * low)) / 100)) return `necesita tener ${100 - 20 * low}% de HP o menos`;
    if (high && pool(actor, "hp").value <= Math.floor((pool(actor, "hp").max * 20 * high) / 100)) return `necesita tener más de ${20 * high}% de HP`;
    if (cost(item, "Delay Activation") && !sys.flag(item, "ready") && reactions < pool(actor, "reactions").max) return "ya usó una Reaction este turno";
    return null;
  }

  /** true si la activacion queda para el proximo turno: se paga ahora y el augment sigue apagado. */
  const delays = (item) => !!item.actor && !!sys.combatOf(item.actor) && item.type === "augment" && cost(item, "Delay Activation") > 0 && !sys.flag(item, "ready");

  async function pay(item) {
    const { actor } = item;
    if (item.type !== "augment" || !actor || !sys.combatOf(actor)) return;
    if (sys.flag(item, "ready")) { await sys.mark(item, { unset: ["ready"] }); return; }
    const late = delays(item);
    const reactions = late ? pool(actor, "reactions").value : cost(item, "Reaction Cost");
    const actions = cost(item, "Action Cost");
    const sp = 5 * cost(item, "Sanity Cost");
    if (reactions) await sys.run(actor, "applyRuntimeResource", { nounId: "reaction", mode: "remove", amount: reactions });
    if (actions) await sys.run(actor, "applyRuntimeResource", { nounId: "action", mode: "remove", amount: actions });
    if (sp) await sys.run(actor, "applyDamage", { amount: sp, options: { op: "full", pool: "sp", skipResistance: true, sourceLabel: "Sanity Cost" } });
    if (late) {
      await sys.mark(item, { set: { waiting: 1 } });
      await sys.say(actor, `${item.name} se activa al empezar su próximo turno.`);
    }
  }

  async function startOfTurn({ actor }) {
    for (const item of [...(actor?.items ?? [])].filter((i) => i.type === "augment" && sys.flag(i, "waiting"))) {
      await sys.mark(item, { set: { ready: 1 }, unset: ["waiting"] });
      await sys.setActive(item, true);
    }
  }

  /** Reverse Threshold: bajar del limite apaga el Mystery. */
  async function healthChanged(actor) {
    if (!sys.combatOf(actor)) return;
    for (const item of manifested(actor)) {
      const high = cost(item, "Reverse Threshold");
      if (!high || percent(actor) >= 20 * high) continue;
      await sys.setActive(item, false);
      await sys.say(actor, `${item.name} se desactiva: tiene menos de ${20 * high}% de HP.`);
    }
  }

  // ── Partial Manifestation y Partial Distortion ─────────────────────────────

  const partials = (actor) => [...(actor?.items ?? [])].filter((i) => i.flags?.[moduleId]?.temporary);
  /** "proc Awakened": crea el Awakened Mystery de un solo uso del tipo que se elija. */
  async function procTriggered({ procName, proccer, focus }) {
    const actor = proccer ?? focus;
    if (procName !== "Awakened" || !actor) return;
    const answer = await sys.choose(actor, "Awakened Mystery de un solo uso: ¿de qué tipo?", AWAKENED.map(([id, label]) => ({ id, label })));
    const name = AWAKENED.find(([id]) => id === answer)?.[2];
    if (!name) return;
    if (!await sys.createMystery(actor, name, { temporary: true })) { await sys.say(actor, `no se pudo crear ${name}: agregarlo a mano.`); return; }
    await sys.say(actor, `recibe ${name}, de un solo uso.`);
  }
  /** Ya usado no se puede volver a elegir. Un Evade ganado se puede reciclar hasta el final de la ronda. */
  async function spend({ clash, winner, attacker, defender, attackerItem, defenderItem }) {
    const used = new Set([attackerItem, defenderItem, clash?.attackerSkill, clash?.defenderSkill].filter(Boolean).map((i) => i.uuid));
    for (const actor of [attacker, defender].filter(Boolean)) {
      for (const item of partials(actor)) {
        if (!used.has(item.uuid) || sys.flag(item, "spent")) continue;
        if (item.system.skillType === "evade" && winner?.uuid === actor.uuid) { await sys.mark(item, { set: { recycling: 1 } }); continue; }
        if (item.type === "weapon") await sys.updateItem(item, { "system.equipped": false });
        await sys.mark(item, { set: { spent: 1 } });
      }
    }
  }
  /** Se borran cuando el clash ya termino: al empezar la ronda siguiente o al terminar el combate. */
  async function newRound(combat) {
    for (const { actor } of combat.combatants) {
      for (const item of partials(actor)) if (sys.flag(item, "spent") || sys.flag(item, "recycling")) await sys.deleteItem(item);
    }
  }
  async function combatEnd({ actor }) { for (const item of partials(actor)) await sys.deleteItem(item); }
  /** Partial Distortion ignora el Panic. */
  async function statusCreated(actor, name) {
    if (/^Panic\b/.test(name) && actor.getStatusStacks("Partial Distortion") > 0) {
      await sys.run(actor, "removeStatusStacks", { statusName: name, amount: Math.max(1, actor.getStatusStacks(name)) });
    }
  }

  // ── Potency+ e Intensity+ ──────────────────────────────────────────────────

  let current = null;
  const stacksOf = (actor, name) => actor.getStatusStacks(name) + actor.getPendingStatusStacks(name);
  function clashStarted({ clash, attacker, defender }) {
    if (!clash || current?.clash === clash) return;
    const plans = [];
    // En los ataques de mas de una skill solo cuenta quien se defiende.
    for (const [actor, other] of [...(clash.pmhbExtra ? [] : [[attacker, defender]]), [defender, attacker]]) {
      for (const item of manifested(actor)) {
        for (const [name, [flag, list]] of Object.entries(CHOICES)) {
          const [n, status] = [effectN(item, name), list[(Number(sys.flag(item, flag)) || 0) - 1]];
          const on = name === "Potency+" ? other : actor;
          if (n && status && on) plans.push({ actor, on, status, n, before: stacksOf(on, status), later: on.getPendingStatusStacks(status), gained: false });
        }
      }
    }
    current = { clash, plans };
  }
  /** Un estado puede subir y volver a bajar en el mismo clash: por eso tambien se escucha cada aumento. */
  function statusGained({ actor, statusName, amount }) {
    for (const plan of current?.plans ?? []) if (amount > 0 && plan.on.uuid === actor?.uuid && plan.status === statusName) plan.gained = true;
  }
  async function clashResolved(payload) {
    const { clash } = payload;
    await spend(payload);
    if (current?.clash !== clash) return;
    const { plans } = current;
    current = null;
    for (const { actor, on, status, n, before, later, gained } of plans) {
      if (!gained && stacksOf(on, status) <= before) continue;
      const next = on.getPendingStatusStacks(status) > later;
      await sys.run(on, next ? "addPendingStatusStacks" : "addStatusStacks", { statusName: status, amount: n, ...(next ? { arrival: "round" } : {}), originUuid: actor.uuid });
    }
  }

  return { facts, denied, delays, pay, healthChanged, newRound, statusCreated, hooks: { clashStarted, statusGained, clashResolved, startOfTurn, procTriggered, combatEnd } };
}
