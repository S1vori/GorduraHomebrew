/**
 * Ejecuta los scripts de estados y las plantillas de efectos con el interprete real del sistema y un personaje simulado.
 * No prueba lo que depende de Foundry (que los triggers se disparen, dialogos, chat).
 *
 *   test.cjs <carpeta del sistema>       (lo corre build.ps1)
 */
const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");

const { baseScripts, cellFor, handCases, scriptFor, sharedCases } = require("./auto.cjs");

const systemDir = process.argv[2];
const SRC = path.resolve(__dirname, "..", "src");

// Lo minimo de Foundry que los modulos del sistema tocan al cargarse.
const anything = () => new Proxy(function () {}, {
  get: (_, key) => (key === Symbol.toPrimitive ? () => "" : key === "prototype" ? {} : anything()),
  apply: () => anything(),
  construct: () => ({}),
});
/** Deja anotado en el personaje que estado hizo burst o proc. */
function recordHook(name, data) {
  if (name === "pmttrpg.burstTriggered") (data.burstee.bursts ??= []).push(data.statusName);
  if (name === "pmttrpg.procTriggered") { (data.focus.procs ??= []).push(data.procName); (data.focus.binds ??= {})[data.procName] = data.proc.binds; }
}
const user = { id: "gm", isGM: true, active: true };
Object.assign(globalThis, {
  foundry: anything(), CONFIG: anything(), CONST: anything(), Hooks: { on() {}, once() {}, call() {}, callAll: recordHook },
  game: { user, users: Object.assign([user], { activeGM: user }), i18n: { localize: (k) => k, format: (k) => k }, combat: null },
  ui: { notifications: { warn() {}, error(message) { note(message); } } },
});
for (const name of ["Actor", "Item", "Combat", "Combatant", "ChatMessage", "Dialog", "Application", "FormApplication", "Roll", "Handlebars"]) {
  globalThis[name] ??= class {};
}

const errors = [];
let said = []; // mensajes de chat del caso en curso
const warnings = [];
console.warn = (...args) => warnings.push(args.join(" "));
/** Sin pantalla el sistema no puede mostrar un dialogo: llegar a preguntar no es un error. */
function note(message) { if (!/document is not defined/.test(message)) errors.push(message); }
console.error = (...args) => note(args.map((a) => a?.stack ?? (typeof a === "string" ? a : "")).join(" "));

class FakeActor {
  constructor({ core = {}, hp = 50, sp = 20, st = 30, rank = 2, pru = 3, spMax = 20, hpMax = 50, statuses = {}, light = 5, claw = {}, mystery = {} } = {}) {
    // Lo que calcula scripts/overclaw.js; un dato que el caso no da avisa.
    this.claw = { took: {}, keep: { Shock: 0, Terror: 0, Frenzy: 0, Rhythm: 0 }, venom: 0, rhythmSkip: 0, panicking: 0, reactingWith: "", attacking: 1, provoked: 0, played: 0, playedAll: 0, cigar: 0, byHand: 1, ...claw };
    this.core = { charge: 0, toward: 0, lone: 0, fallen: 0, stances: 0, poise: 0, poiseGain: 0, ruin: 0, ruinGain: 0, turbulence: 0, halved: 0, ...core }; // scripts/base.js
    this.mystery = { speed: 0, halfHp: 25, halfSt: 15, halfSp: 10, ...mystery }; // scripts/maxo.js
    this.name = "Prueba";
    this.uuid = "Actor.prueba";
    this.id = "prueba";
    this.isOwner = true;
    this.documentName = "Actor";
    this.type = "character";
    this.flags = {};
    this.next = {}; // llegan la ronda siguiente
    this.statuses = { ...statuses };
    this.system = {
      abilities: { pru: { value: pru } },
      attributes: {
        hp: { value: hp, max: hpMax, temp: 0 }, sp: { value: sp, max: spMax, temp: 0 }, st: { value: st, max: 30, temp: 0 }, rank: { value: rank }, light: { value: light, max: 5 },
        squares: { value: 5, remaining: 5 }, actions: { value: 1 }, reactions: { value: 2 },
      },
    };
  }
  getFlag(scope, key) { return key.split(".").reduce((o, k) => o?.[k], this.flags[scope]); }
  canUserModify() { return true; }
  testUserPermission() { return true; }
  /** Estados como objetos, con lo minimo que hacen los oficiales: el proc parte los stacks y el burst los quita. */
  get items() {
    return Object.entries(this.statuses).filter(([, n]) => n > 0).map(([name, stacks]) => Object.assign(makeItem(name, "status", this), {
      id: `${this.uuid}-${name}`, actor: this,
      system: { stacks, easyEffects: `[On ${name}]\nhalve "${name}" on self;\n\n[On Burst]\nlose all "${name}" on self;` },
    }));
  }
  getStatusStacks(name) { return this.statuses[name] ?? 0; }
  setStatusStacks(name, n) { this.statuses[name] = Math.max(0, n); }
  addStatusStacks(name, n) { this.setStatusStacks(name, this.getStatusStacks(name) + n); }
  removeStatusStacks(name, n) { this.setStatusStacks(name, this.getStatusStacks(name) - n); }
  applyDamage(amount, { op, pool }) {
    if (Array.isArray(pool)) return pool.forEach((one) => FakeActor.prototype.applyDamage.call(this, amount, { op, pool: one }));
    const bar = this.system.attributes[pool];
    bar.value = op === "heal" ? Math.min(bar.max, bar.value + amount) : bar.value - amount;
  }
  getPendingStatusStacks(name) { return this.next[name] ?? 0; }
  pauseStatusToPending(name) { this.addPendingStatusStacks(name, this.getStatusStacks(name)); this.setStatusStacks(name, 0); }
  addPendingStatusStacks(name, n) { this.next[name] = (this.next[name] ?? 0) + n; }
  update(changes) {
    for (const [key, value] of Object.entries(changes)) {
      const parts = key.split(".");
      const last = parts.pop();
      const host = parts.reduce((o, k) => (o[k] ??= {}), this);
      if (value && typeof value === "object") delete host[last]; // borrado de Foundry
      else host[last] = value;
    }
    return this;
  }
}

const v = (actor, pool) => actor.system.attributes[pool].value;

/** [archivo, trigger, personaje, contexto, comprobacion] */
const CASES = [
  ["overclaw/frenzy", "On Frenzy", { statuses: { Frenzy: 7 } }, {}, (a) => [v(a, "sp"), 13, v(a, "hp"), 50, a.statuses.Frenzy, 3]],
  ["overclaw/frenzy", "On Frenzy", { sp: 0, spMax: 0, statuses: { Frenzy: 7 } }, {}, (a) => [v(a, "hp"), 36, a.statuses.Frenzy, 3]],
  ["overclaw/terror", "On Terror", { statuses: { Terror: 7 } }, {}, (a) => [v(a, "sp"), 17, v(a, "hp"), 50, a.statuses.Terror, 3]],
  ["overclaw/terror", "On Terror", { sp: 0, spMax: 0, statuses: { Terror: 7 } }, {}, (a) => [v(a, "hp"), 43, a.statuses.Terror, 3]],
  ["overclaw/poison", "On Poison", { statuses: { Poison: 25 } }, {}, (a) => [v(a, "hp"), 46, a.statuses.Poison, 21]],
  ["overclaw/poison", "On Poison", { statuses: { Poison: 9 } }, {}, (a) => [v(a, "hp"), 50, a.statuses.Poison, 9]],
  ["overclaw/shock", "On Shock", { statuses: { Shock: 5 } }, {}, (a) => [v(a, "st"), 25, a.statuses.Shock, 2]],
  ["overclaw/thorns", "On Burst", { statuses: { Thorns: 4 } }, { burst: { amount: 4 } }, (a, c) => [v(c.attacker, "hp"), 46, a.statuses.Thorns, 0]],
  ["overclaw/boost", "Before Dealing Damage", { statuses: { Boost: 3 } }, { damage: { amount: 10, pool: "hp", fromAttack: true } }, (a, c) => [after(c.damage), 3]],
  ["overclaw/stagger-boost", "Before Dealing Damage", { statuses: { "Stagger Boost": 3 } }, { damage: { amount: 10, pool: "st", fromAttack: true } }, (a, c) => [after(c.damage), 3]],
  ["overclaw/impair", "Before Dealing Damage", { statuses: { Impair: 3 } }, { damage: { amount: 10, pool: "hp", fromAttack: true } }, (a, c) => [after(c.damage), -3]],
  ["overclaw/impair", "Before Dealing Damage", { statuses: { Impair: 3 } }, { damage: { amount: 10, pool: "st", fromAttack: true } }, (a, c) => [after(c.damage), 0]],
  ["overclaw/stagger-impair", "Before Dealing Damage", { statuses: { "Stagger Impair": 3 } }, { damage: { amount: 10, pool: "st", fromAttack: true } }, (a, c) => [after(c.damage), -3]],
  ["overclaw/karmic-consequence", "Start of Round", { statuses: { "Karmic Consequence": 5 } }, {}, (a) => [a.statuses.Fragile, 5]],
  ["overclaw/karmic-consequence", "On Clash Start", { statuses: { "Karmic Consequence": 5 } }, { clash: true }, (a, c) => [c.bag.blockPower, -2, c.bag.evadePower, -2, c.bag.attackPower, -1]],
  ["overclaw/taunted", "On Clash Start", { statuses: { Taunted: 2 }, claw: { provoked: 1 } }, { clash: true, clashStance: "attack" }, (a, c) => [c.bag.attackPower, 1]],
  ["overclaw/taunted", "On Clash Start", { statuses: { Taunted: 2 }, claw: { provoked: 2 } }, { clash: true, clashStance: "attack" }, (a, c) => [c.bag.attackPower, -1]],
  ["overclaw/taunted", "Clash Lose", { statuses: { Taunted: 2 } }, { clash: true, clashStance: "attack" }, (a) => [a.statuses.Taunted, 1]],
  ["overclaw/taunted", "Clash Win", { statuses: { Taunted: 2 }, claw: { attacking: 0 } }, { clash: true, clashStance: "attack" }, (a) => [a.statuses.Taunted, 2]],
  ["overclaw/fortune", "On Action", { statuses: { Fortune: 2 } }, { clash: true }, (a, c) => [c.bag.advantage, 1, a.statuses.Fortune, 1]],
  ["overclaw/fortune", "End of Round", { statuses: { Fortune: 2 } }, {}, (a) => [a.statuses.Fortune, 0]],
  ["overclaw/rhythm", "End of Round", { statuses: { Rhythm: 4 } }, {}, (a) => [a.statuses.Rhythm, 5]],
  ["overclaw/rhythm", "End of Round", { statuses: { Rhythm: 5 } }, {}, (a) => [a.statuses.Rhythm, 0]],
  // HP 3, curacion 10, 5 stacks: termina en 8 y nunca pasa por 0.
  ["overclaw/healing-inefficiency", "On Being Healed", { hp: 3, statuses: { "Healing Inefficiency": 5 } }, { heal: { amount: 10, pool: "hp", originalPool: "hp" } }, (a, c) => [c.heal.amount, 5, v(a, "hp"), 3, a.statuses["Healing Inefficiency"], 0]],
  // HP 48/50, curacion 10, 5 stacks: recupera 2 y pierde 5.
  ["overclaw/healing-inefficiency", "On Being Healed", { hp: 48, statuses: { "Healing Inefficiency": 5 } }, { heal: { amount: 10, pool: "hp", originalPool: "hp" } }, (a, c) => [c.heal.amount, 0, v(a, "hp"), 45, a.statuses["Healing Inefficiency"], 0]],
  ["overclaw/healing-inefficiency", "On Being Healed", { hp: 50, statuses: { "Healing Inefficiency": 5 } }, { heal: { amount: 10, pool: "hp", originalPool: "hp" } }, (a) => [v(a, "hp"), 50, a.statuses["Healing Inefficiency"], 5]],
  ["boi/shin", "On Taking Damage", { statuses: { Shin: 5 } }, { damage: { amount: 10, pool: "hp", fromAttack: true } }, (a, c) => [after(c.damage), -3]],
  ["boi/shin", "End of Round", { sp: 10, statuses: { Shin: 1 } }, {}, (a) => [v(a, "sp"), 13]],
  ["boi/shin", "End of Round", { sp: 10, pru: -1, statuses: { Shin: 1 } }, {}, (a) => [v(a, "sp"), 11]],
  ["boi/mang", "On Gain", { rank: 2, statuses: { Mang: 4 } }, {}, (a) => [a.statuses.Mang, 2]],
  ["boi/blades-art", "On Gain", { rank: 2, statuses: { "Blade's Art": 9 } }, {}, (a) => [a.statuses["Blade's Art"], 5]],
  ["boi/tilted", "End of Round", { statuses: { Tilted: 3 } }, {}, (a) => [a.statuses.Tilted, 0]],
  ["boi/immobilized", "Turn Start", { statuses: { Immobilized: 1 } }, {}, (a) => [v(a, "squares"), 0, v(a, "actions"), 1]],
  ["boi/immobilized", "End of Round", { statuses: { Immobilized: 1 } }, { flags: { rounds: 0 } }, (a, c) => [a.statuses.Immobilized, 1, c.flag("rounds"), 1]],
  ["boi/immobilized", "End of Round", { statuses: { Immobilized: 1 } }, { flags: { rounds: 1 } }, (a) => [a.statuses.Immobilized, 0]],
  ["boi/stunned", "On Applied", { statuses: { Stunned: 1 } }, {}, (a, c) => [c.flag("rounds"), 0, v(a, "squares"), 0, v(a, "actions"), 0, v(a, "reactions"), 0]],
  ["maxo/partial-manifestation", "On Applied", { hp: 10, st: 5, sp: 3, statuses: { "Partial Manifestation": 1 } }, {}, (a) => [v(a, "hp"), 35, v(a, "st"), 20, v(a, "sp"), 13, v(a, "actions"), 2]],
  ["maxo/partial-manifestation", "On Dialog Answer partialAwakened", { statuses: { "Partial Manifestation": 1 } }, {}, (a) => [a.procs?.join(), "Awakened"]],
  ["maxo/partial-manifestation", "On Dialog Answer partialLight", { light: 1, statuses: { "Partial Manifestation": 1 } }, {}, (a) => [v(a, "light"), 5]],
  ["maxo/partial-manifestation", "On Dialog Answer partialRetaliate", { statuses: { "Partial Manifestation": 1 } }, { combat: true }, (a, c) => [c.flag("retaliate"), 2, c.counters(), 3]],
  ["maxo/partial-manifestation", "Turn Start", { statuses: { "Partial Manifestation": 1 } }, { combat: true, flags: { retaliate: 1 } }, (a, c) => [c.flag("retaliate"), 0, c.counters(), 3]],
  ["maxo/partial-manifestation", "Turn Start", { statuses: { "Partial Manifestation": 1 } }, { combat: true, flags: { retaliate: 0 } }, (a, c) => [c.flag("retaliate"), 0, c.counters(), 0]],
  ["maxo/partial-manifestation", "On Combat End", { statuses: { "Partial Manifestation": 1 } }, {}, (a) => [a.statuses["Partial Manifestation"], 0]],
  ["maxo/partial-distortion", "On Applied", { light: 0, statuses: { "Partial Distortion": 1, "Panic [Fawn]": 1 } }, { combat: true }, (a, c) => [v(a, "light"), 5, a.statuses["Panic [Fawn]"], 0, c.flag("retaliate"), 2, c.counters(), 3]],
  ["maxo/partial-distortion", "Turn Start", { statuses: { "Partial Distortion": 1 } }, { combat: true, flags: { retaliate: 2 } }, (a, c) => [c.flag("retaliate"), 1, c.counters(), 3]],
  ["maxo/partial-distortion", "On Combat End", { sp: 0, statuses: { "Partial Distortion": 1 } }, {}, (a, c) => [a.statuses["Partial Distortion"], 0, c.said(), 1]],
  ["maxo/partial-distortion", "On Combat End", { sp: 4, statuses: { "Partial Distortion": 1 } }, {}, (a, c) => [a.statuses["Partial Distortion"], 0, c.said(), 0]],
  ["base/mark-fanaticism", "Always Active", { core: { halved: 3 }, statuses: { "Mark [Fanaticism]": 1 } }, {}, (a, c) => [c.mods.reduceStatusMisc, -3]],
  ["boi/stunned", "End of Round", { statuses: { Stunned: 1 } }, { flags: { rounds: 1 } }, (a) => [a.statuses.Stunned, 0]],
];

const POWER = (power) => ["attackPower", "blockPower", "evadePower"].map((k) => power[k] ?? 0).join();

const MAX = (power) => ["attackMax", "blockMax", "evadeMax"].map((k) => power[k] ?? 0).join();
const temp = (actor, pool) => actor.system.attributes[pool].temp;
/** Caso de un script escrito a mano (src/<homebrew>/ee/effects.ee). */
const hand = (...rest) => ["handwritten", ...rest];

/**
 * [regla, homebrew, tipo, nombre, variante, pasos, personaje, objetivo, comprobacion]
 * Cada paso es un trigger; los pasos comparten personajes, objeto y clash.
 */
const EFFECT_CASES = [
  ["clawCondition", "overclaw", "weapon", "Power Chord", { n: 2 }, ["On Clash Start"], { claw: { resonance: 1 } }, {}, (s, t, c) => [c.bag.attackPower, 2]],
  ["clawCondition", "overclaw", "weapon", "Power Chord", { n: 2, mode: "negative" }, ["On Clash Start"], { claw: { resonance: 0 } }, {}, (s, t, c) => [c.bag.attackPower, -2]],
  ["clawCondition", "overclaw", "weapon", "[Ammo] Rupture", { n: 2 }, ["Clash Win"], { claw: { ammo: 1 } }, {}, (s, t) => [t.next.Rupture, 4]],
  ["clawCondition", "overclaw", "weapon", "[Ammo] Rupture", { n: 2 }, ["Clash Win"], { claw: { ammo: 0 } }, {}, (s, t) => [t.next.Rupture, undefined]],
  ["clawCondition", "overclaw", "outfit", "Tool Tribulation", { n: 2 }, ["On Clash Start with Defense"], {}, { statuses: { Lodge: 1 } }, (s, t, c) => [c.bag.blockPower, 2]],
  ["inflictOrGain", "overclaw", "weapon", "Inflict Frenzy", { n: 2 }, ["Clash Win"], {}, {}, (s, t) => [t.statuses.Frenzy, 2]],
  ["inflictOrGain", "overclaw", "weapon", "Inflict Frenzy", { n: 2, mode: "negative" }, ["Clash Win"], {}, {}, (s, t) => [s.statuses.Frenzy, 2, t.statuses.Frenzy, undefined]],
  ["inflictOrGain", "overclaw", "weapon", "Inflict Impair", { n: 3 }, ["Clash Lose"], {}, {}, (s, t) => [t.next.Impair, 3, t.statuses.Impair, undefined]],
  ["inflictOrGain", "overclaw", "skill", "Deadly Tactics", { n: 3 }, ["Clash Win"], {}, {}, (s, t) => [v(t, "hp"), 47, v(s, "hp"), 50]],
  ["inflictOrGain", "overclaw", "skill", "Inflict Delayed Shock", { n: 3 }, ["Clash Win"], {}, {}, (s, t) => [t.next.Shock, 3]],
  ["winAndLose", "overclaw", "weapon", "[M] Overheated", {}, ["Clash Lose"], {}, {}, (s, t) => [s.statuses.Burn, 2, t.statuses.Burn, undefined]],
  ["conditional", "overclaw", "skill", "Reduce to Ash", { n: 2 }, ["Clash Win"], {}, { statuses: { Burn: 5 } }, (s, t) => [t.statuses.Disarm, 2]],
  ["conditional", "overclaw", "skill", "Reduce to Ash", { n: 2 }, ["Clash Win"], {}, { statuses: { Burn: 4 } }, (s, t) => [t.statuses.Disarm, undefined]],
  ["conditional", "overclaw", "skill", "Jumpscare", { n: 3 }, ["On Use"], {}, { statuses: { Terror: 2 } }, (s, t) => [v(t, "sp"), 18]],
  ["statusResistance", "overclaw", "outfit", "Rupture Resistance (Variant)", { n: 2 }, ["On Taking Damage"], {}, {}, (s, t, c) => [c.damage.amount, 6], { damage: { amount: 10, pool: "hp", source: "Rupture" } }],
  ["statusResistance", "overclaw", "outfit", "Rupture Resistance (Variant)", { n: 2 }, ["On Taking Damage"], {}, {}, (s, t, c) => [c.damage.amount, 10], { damage: { amount: 10, pool: "hp", source: "Burn" } }],
  ["statusResistance", "overclaw", "outfit", "Frenzy Resistance", { n: 2, mode: "negative" }, ["On Taking Damage"], {}, {}, (s, t, c) => [c.damage.amount, 12], { damage: { amount: 10, pool: "sp", source: "Frenzy" } }],
  ["startOf", "overclaw", "augment", "Activate Charge", {}, ["Start of Round"], { hp: 25 }, {}, (s) => [s.statuses.Charge, 4]],
  ["startOf", "overclaw", "augment", "Activate Charge", {}, ["Start of Round"], { hp: 50 }, {}, (s) => [s.statuses.Charge ?? 0, 0]],
  ["startOf", "overclaw", "augment", "Activate Charge", {}, ["Start of Round"], { hp: 1 }, {}, (s) => [s.statuses.Charge, 6]],
  ["startOf", "overclaw", "outfit", "Life Saver", { n: 2 }, ["Start of Round"], { statuses: { "Healing Efficiency": 35 } }, {}, (s) => [s.statuses.Haste, 2]],
  ["startOf", "overclaw", "augment", "Withered", { n: 2 }, ["Start of Round"], { statuses: { Terror: 5 } }, {}, (s) => [s.statuses.Fragile, 2, s.statuses.Boost, 2]],
  ["bonusOrVigor", "overclaw", "skill", "Frenzy Bonus", { n: 2 }, ["On Clash Start"], {}, { statuses: { Frenzy: 5 } }, (s, t, c) => [POWER(c.bag), "2,2,2"]],
  ["bonusOrVigor", "overclaw", "skill", "Frenzy Bonus", { n: 2 }, ["On Clash Start"], {}, { statuses: { Frenzy: 4 } }, (s, t, c) => [POWER(c.bag), "0,0,0"]],
  ["bonusOrVigor", "overclaw", "augment", "Poison Vigor", { choice: "defense" }, ["On Clash Start"], { statuses: { Poison: 40 } }, {}, (s, t, c) => [POWER(c.bag), "0,1,1"], { clashStance: "block" }],
  ["bonusOrVigor", "overclaw", "augment", "Poison Vigor", { choice: "defense" }, ["On Clash Start"], { statuses: { Poison: 40 } }, {}, (s, t, c) => [POWER(c.bag), "0,0,0"], { clashStance: "attack" }],
  ["bonusOrVigor", "overclaw", "skill", "Frenzy Vigor", { n: 2 }, ["On Clash Start"], { statuses: { Frenzy: 2 } }, {}, (s, t, c) => [POWER(c.bag), "2,2,2"]],
  ["bonusOrVigor", "overclaw", "skill", "Frenzy Vigor", { n: 2, with: "Frenzy Vigor" }, ["On Clash Start"], { statuses: { Frenzy: 2 } }, {}, (s, t, c) => [POWER(c.bag), "0,0,0"]],
  ["roundBonus", "overclaw", "augment", "Desperate Flames", { n: 1 }, ["Clash Win"], {}, {}, (s, t) => [t.statuses.Burn, 1], { combat: { round: 4 } }],
  ["roundBonus", "overclaw", "augment", "Desperate Flames", { n: 1 }, ["Clash Win"], {}, {}, (s, t) => [t.statuses.Burn, undefined], { combat: { round: 3 } }],
  ["transfer", "overclaw", "augment", "Compulsion", { n: 3 }, ["On Dialog Answer give"], { statuses: { Frenzy: 2 } }, {}, (s, t) => [s.statuses.Frenzy, 0, t.statuses.Frenzy, 2]],
  ["transfer", "overclaw", "augment", "Compulsion", { n: 3 }, ["On Dialog Answer take"], {}, { statuses: { Frenzy: 5 } }, (s, t) => [s.statuses.Frenzy, 3, t.statuses.Frenzy, 2]],
  ["minimumStacks", "overclaw", "augment", "Fragility", { n: 2, mode: "negative" }, ["Start of Round"], { statuses: { Fragile: 1, "Stagger Fragile": 5 } }, {}, (s) => [s.statuses.Fragile, 2, s.statuses["Stagger Fragile"], 5]],
  ["dicePower", "overclaw", "skill", "Enemy Power Down", { n: 2 }, ["On Clash Start"], {}, {}, (s, t, c) => [POWER(c.bag), "0,0,0", POWER(c.clash.bonuses.defender), "-2,-2,-2"]],
  ["dicePower", "overclaw", "augment", "Slow Start", { n: 2, mode: "negative" }, ["On Clash Start"], {}, {}, (s, t, c) => [POWER(c.bag), "-2,-2,-2"], { combat: { round: 1 } }],
  ["consume", "overclaw", "skill", "Smoke - Terror", { n: 2 }, ["Clash Win"], {}, { statuses: { Smoke: 3 } }, (s, t) => [t.statuses.Smoke, 1, t.statuses.Terror, 4]],
  ["consume", "overclaw", "skill", "Smoke - Terror", { n: 2 }, ["Clash Win"], {}, { statuses: { Smoke: 1 } }, (s, t) => [t.statuses.Smoke, 1, t.statuses.Terror, undefined]],
  ["consume", "overclaw", "skill", "Charge - Frostbite (Variant)", { n: 2 }, ["On Use", "Clash Win"], { statuses: { Charge: 7 } }, {}, (s, t) => [s.statuses.Charge, 1, t.statuses.Frostbite, 2]],
  ["consume", "overclaw", "skill", "Charge - Frostbite (Variant)", { n: 2 }, ["On Use", "Clash Win"], { statuses: { Charge: 5 } }, {}, (s, t) => [s.statuses.Charge, 5, t.statuses.Frostbite, undefined]],
  ["consume", "boi", "skill", "Blade's Art - Dice Power Up", { n: 2 }, ["On Clash"], { statuses: { "Blade's Art": 5 } }, {}, (s, t, c) => [s.statuses["Blade's Art"], 1, POWER(c.bag), "2,0,0"], { clashStance: "attack" }],
  ["plusStatus", "overclaw", "skill", "Frenzy+", { n: 2 }, ["On Clash Start", "gana 3 Frenzy", "On Clash Win"], { statuses: { Frenzy: 1 } }, { statuses: { Frenzy: 4 } }, (s, t) => [t.statuses.Frenzy, 9, s.statuses.Frenzy, 1]],
  ["plusStatus", "overclaw", "skill", "Frenzy+", { n: 2 }, ["On Clash Start", "On Clash Win"], {}, { statuses: { Frenzy: 4 } }, (s, t) => [t.statuses.Frenzy, 4]],
  ["markedTarget", "overclaw", "skill", "Freeze the Storm", { n: 2 }, ["Clash Lose"], {}, {}, (s, t) => [t.statuses.Frostbite, 2, t.statuses.Shock, 2]],
  ["vengeance", "boi", "skill", "Recording", { n: 1 }, ["Clash Win"], {}, { statuses: { "Vengeance's Mark": 1 } }, (s, t) => [t.next.Bleed, 4, t.next.Poise, 2]],
  ["vengeance", "boi", "skill", "Recording", { n: 1 }, ["Clash Win"], {}, {}, (s, t) => [t.next.Bleed, undefined]],
  ["become", "boi", "skill", "Muscle Tear", { mode: "negative" }, ["Clash Lose"], {}, {}, (s) => [s.statuses.Immobilized, 1]],
  ["randomTable", "boi", "skill", "Apply Paint", { n: 2 }, ["Clash Win"], {}, {}, (s, t) => [t.statuses.Rupture, 4, Object.keys(t.statuses).length, 1], { die: 7 }],
  ["randomTable", "boi", "skill", "Apply Paint", { n: 2, mode: "negative" }, ["Clash Win"], {}, {}, (s, t) => [s.statuses.Burn, 2, Object.keys(s.statuses).length, 1], { die: 1 }],
  ["onBurstOrCritical", "overclaw", "skill", "Sinking Phobia", {}, ["On Burst"], {}, {}, (s, t) => [t.statuses.Terror, 6], { burst: { amount: 3, status: "Sinking" } }],
  ["onBurstOrCritical", "overclaw", "skill", "Sinking Phobia", {}, ["On Burst"], {}, {}, (s) => [s.statuses.Terror, undefined], { own: true, burst: { amount: 3, status: "Sinking" } }],
  ["consume", "overclaw", "skill", "Charge - Boost", { n: 2 }, ["On Use", "Clash Win"], { statuses: { Charge: 6 } }, {}, (s, t) => [s.statuses.Charge, 0, s.statuses.Boost, 2]],
  ["consume", "overclaw", "skill", "Charge - Protection (Variant)", { n: 2 }, ["On Use", "Clash Win"], { statuses: { Charge: 4 } }, {}, (s) => [s.next.Protection, 4]],
  hand("overclaw", "weapon", "[M] Overheated (Variant)", {}, ["On Use", "Clash Win"], { statuses: { Burn: 2 } }, {}, (s, t) => [s.statuses.Burn, 4, t.statuses.Burn, 2]),
  hand("overclaw", "weapon", "[M] Chilling (Variant)", {}, ["On Use", "Clash Win"], {}, {}, (s, t) => [v(s, "st"), 27, t.statuses.Frostbite, 3]),
  hand("overclaw", "weapon", "[M] High Spirited", {}, ["On Critical"], {}, {}, (s) => [s.statuses.Poise, 3]),
  hand("overclaw", "weapon", "Offensive Cancel", {}, ["Clash Win"], { statuses: { Combo: 4 } }, {}, (s, t) => [v(t, "hp"), 46, v(t, "st"), 26]),
  hand("overclaw", "weapon", "Offensive Cancel", {}, ["Clash Win"], { statuses: { Combo: 4 } }, {}, (s, t) => [v(t, "hp"), 50], { reaction: true }),
  hand("overclaw", "weapon", "Combo Extender", {}, ["Always Active"], { statuses: { Combo: 3 } }, {}, (s, t, c) => [c.mods.rangeBonus, 1]),
  hand("overclaw", "weapon", "Combo Extender", {}, ["Always Active"], { statuses: { Combo: 9 } }, {}, (s, t, c) => [c.mods.rangeBonus, 2]),
  hand("overclaw", "outfit", "Padded Clothing (Variant)", { n: 2 }, ["Start of Round"], {}, {}, (s) => [temp(s, "hp"), 6], { combat: { round: 1 } }),
  hand("overclaw", "outfit", "Padded Clothing (Variant)", { n: 2, mode: "negative" }, ["Start of Round"], { hp: 4 }, {}, (s) => [v(s, "hp"), 1], { combat: { round: 1 } }),
  hand("overclaw", "outfit", "Fashionable Threads (Variant)", { n: 2 }, ["Start of Round"], {}, {}, (s) => [temp(s, "sp"), 0], { combat: { round: 2 } }),
  hand("overclaw", "outfit", "Fashionable Threads (Variant)", { n: 2 }, ["Start of Round"], {}, {}, (s) => [temp(s, "sp"), 6], { combat: { round: 1 } }),
  hand("overclaw", "outfit", "Thorny Wreath", {}, ["On Dialog Answer burst"], { statuses: { Thorns: 4 } }, {}, (s, t) => [s.bursts?.[0], "Thorns"], { own: true }),
  hand("overclaw", "outfit", "Bob and Weave", { n: 2 }, ["Clash Lose"], { statuses: { Combo: 3 } }, {}, (s) => [temp(s, "hp"), 5]),
  hand("overclaw", "outfit", "Stanced", { n: 2 }, ["Clash Lose"], { statuses: { Combo: 3 } }, {}, (s) => [temp(s, "st"), 5], { clashStance: "evade" }),
  hand("overclaw", "outfit", "Stanced", { n: 2 }, ["Clash Lose"], { statuses: { Combo: 3 } }, {}, (s) => [temp(s, "st"), 0], { clashStance: "attack" }),
  hand("overclaw", "outfit", "Power Through", { n: 2 }, ["On Taking Damage"], { statuses: { Combo: 4 } }, {}, (s, t, c) => [c.damage.afterDeltaByPool.hp, -2, c.damage.afterDeltaByPool.st, -2], { damage: { amount: 9, pool: ["hp", "st"], fromAttack: true } }),
  hand("overclaw", "outfit", "Power Through", { n: 2 }, ["On Taking Damage"], { statuses: { Combo: 4 } }, {}, (s, t, c) => [c.damage.afterDeltaByPool, undefined], { damage: { amount: 9, pool: "hp", source: "Burn" } }),
  hand("overclaw", "augment", "Power Through", { n: 2 }, ["On Taking Damage"], { statuses: { Combo: 5 } }, {}, (s, t, c) => [after(c.damage), -2], { damage: { amount: 9, pool: "st" } }),
  hand("overclaw", "augment", "Push the Advantage", { n: 2 }, ["Clash Win"], { statuses: { Combo: 6 } }, {}, (s, t) => [v(t, "hp"), 46]),
  hand("overclaw", "augment", "Flash Frenzy", { n: 2 }, ["Clash Win"], {}, {}, (s, t) => [t.statuses.Frenzy, 2], { combat: { round: 1 } }),
  hand("overclaw", "augment", "Quick Zap", { n: 2, mode: "negative" }, ["Clash Win"], {}, {}, (s, t) => [s.statuses.Shock, 2, t.statuses.Shock, undefined], { combat: { round: 1 } }),
  hand("overclaw", "augment", "Quick Terror", { n: 2, mode: "negative" }, ["On Taking Damage"], {}, {}, (s, t, c) => [c.damage.amount, 7], { combat: { round: 1 }, damage: { amount: 5, pool: "sp", source: "Terror" } }),
  hand("overclaw", "augment", "Execute", { n: 2 }, ["On Dealing Damage"], {}, {}, (s, t, c) => [v(c.friend, "sp"), 12], { friend: true, damage: { amount: 9, pool: "hp", beforeValue: 5, afterValue: 0 } }),
  hand("overclaw", "augment", "Execute", { n: 2 }, ["On Dealing Damage"], {}, {}, (s, t, c) => [v(c.friend, "sp"), 10], { friend: true, damage: { amount: 9, pool: "hp", beforeValue: 20, afterValue: 11 } }),
  hand("overclaw", "augment", "Blooming Thorns", {}, ["On Burst"], {}, {}, (s, t) => [t.statuses.Bleed, 2], { own: true, burst: { amount: 13 } }),
  hand("overclaw", "skill", "Disquiet", {}, ["On Clash Win"], {}, { statuses: { Frenzy: 5 } }, (s, t) => [t.procs?.[0], "Frenzy"]),
  hand("overclaw", "skill", "Rattle the Nerves", {}, ["On Clash Win"], {}, { statuses: { Frenzy: 5 } }, (s, t) => [t.next.Tremor, 2]),
  hand("overclaw", "skill", "Break the Ice", {}, ["On Clash Win"], {}, { statuses: { Frostbite: 5 } }, (s, t) => [t.next.Rupture, 2]),
  hand("overclaw", "skill", "Burn the Candle", {}, ["On Clash Win"], {}, { statuses: { Burn: 5 } }, (s, t) => [t.next.Sinking, 2]),
  hand("overclaw", "skill", "Brain Freeze", {}, ["On Clash Win"], {}, { statuses: { Frostbite: 5 } }, (s, t) => [t.statuses.Sinking, 3]),
  hand("overclaw", "skill", "Rupture Reversal (Variant 1)", {}, ["On Burst"], { hp: 20 }, {}, (s) => [v(s, "hp"), 27], { burst: { amount: 7 } }),
  hand("overclaw", "skill", "Rupture Reversal (Variant 1)", {}, ["On Burst"], { hp: 20 }, {}, (s) => [v(s, "hp"), 20], { own: true, burst: { amount: 7 } }),
  hand("overclaw", "skill", "Rupture Reversal (Variant 2)", {}, ["On Burst"], { hp: 20 }, {}, (s) => [v(s, "hp"), 23], { burst: { amount: 7 } }),
  hand("overclaw", "skill", "Before the Tea Cools", { n: 2 }, ["On Burst"], {}, {}, (s) => [s.statuses.Critical, 2], { burst: { amount: 8 } }),
  hand("overclaw", "skill", "Before the Tea Cools", { n: 2 }, ["On Burst"], {}, {}, (s) => [s.statuses.Critical, undefined], { burst: { amount: 7 } }),
  hand("overclaw", "skill", "Heal Bane", { n: 2 }, ["On Burst"], {}, {}, (s, t) => [t.statuses["Healing Inefficiency"], 2], { burst: { amount: 4 } }),
  hand("overclaw", "skill", "Tremor Reversal (Variant)", {}, ["On Burst"], { st: 10 }, {}, (s) => [v(s, "st"), 13], { burst: { amount: 7 } }),
  hand("overclaw", "skill", "Tremoring Nerves (Variant)", { n: 1 }, ["On Burst"], {}, {}, (s, t) => [t.next.Feeble, 1, t.next.Disarm, 1], { burst: { amount: 4 } }),
  hand("overclaw", "skill", "Tremor Reverb", {}, ["On Burst"], {}, {}, (s, t) => [v(t, "hp"), 47], { burst: { amount: 7 } }),
  hand("overclaw", "skill", "Reverberation", {}, ["On Burst"], {}, {}, (s, t) => [t.statuses.Tremor, 3], { burst: { amount: 7 } }),
  hand("overclaw", "skill", "Sinking Reversal", {}, ["On Burst"], { sp: 5 }, {}, (s) => [v(s, "sp"), 15], { burst: { amount: 14 } }),
  hand("overclaw", "skill", "Sinking Reverb", {}, ["On Burst"], {}, {}, (s, t) => [t.next.Tremor, 3], { burst: { amount: 7 } }),
  hand("overclaw", "skill", "Bounce Back", {}, ["Clash Lose"], { statuses: { Tremor: 5 } }, {}, (s) => [s.bursts?.[0], "Tremor", s.next.Boost, 2]),
  hand("overclaw", "skill", "Inner Turmoil", {}, ["On Clash Start"], { statuses: { Sinking: 7 } }, {}, (s, t, c) => [s.bursts?.[0], "Sinking", POWER(c.bag), "2,2,2"]),
  hand("overclaw", "skill", "Thorns Boost", {}, ["On Burst"], {}, {}, (s, t) => [v(t, "hp"), 47], { own: true, burst: { amount: 7 } }),
  hand("overclaw", "skill", "Persistent Thorns", {}, ["On Burst"], {}, {}, (s) => [s.statuses.Thorns, 3], { own: true, burst: { amount: 7 } }),
  hand("overclaw", "skill", "Charge - Photosynthesis Generator", {}, ["On Burst"], {}, {}, (s) => [s.statuses.Charge, 7], { own: true, burst: { amount: 7 } }),
  hand("overclaw", "skill", "Thorns Absorption", { n: 2 }, ["Clash Win"], {}, { statuses: { Thorns: 3, Rupture: 5 } }, (s, t) => [t.statuses.Thorns, 0, t.statuses.Rupture, 4, s.next.Thorns, 4]),
  hand("overclaw", "skill", "Thorns Conversion", { n: 2 }, ["Clash Win"], { statuses: { Thorns: 3, Rupture: 3 } }, {}, (s, t) => [s.statuses.Rupture, 0, s.statuses.Thorns, 2, t.next.Rupture, 4]),
  hand("overclaw", "skill", "Last Breath", {}, ["Clash Win"], {}, { statuses: { Smoke: 6 } }, (s, t) => [t.statuses.Smoke, 0, v(t, "hp"), 44]),
  hand("overclaw", "skill", "Devastation DMG+ (Variant)", { n: 2 }, ["On DevastatingHit"], {}, {}, (s, t) => [v(t, "hp"), 46]),
  hand("overclaw", "skill", "Armor Decay (Variant)", { n: 2 }, ["On DevastatingHit"], {}, {}, (s, t) => [t.next.Disarm, 2, t.next.Fragile, 2, t.next["Stagger Fragile"], 2]),
  hand("overclaw", "skill", "Debilitate (Variant)", { n: 2 }, ["On DevastatingHit"], {}, {}, (s, t) => [t.next.Paralysis, 2, t.next.Disarm, 2]),
  hand("overclaw", "skill", "Rot and Ruin", { n: 2 }, ["On DevastatingHit"], {}, {}, (s, t) => [t.statuses["Healing Inefficiency"], 2]),
  hand("overclaw", "skill", "Harvester's Scythe", { n: 2 }, ["On Critical"], {}, {}, (s) => [s.statuses["Healing Efficiency"], 2]),
  hand("overclaw", "skill", "Malpractice", {}, ["Clash Lose"], { statuses: { "Healing Efficiency": 5 } }, {}, (s, t) => [s.statuses["Healing Efficiency"], 0, t.statuses["Healing Inefficiency"], 2]),
  hand("overclaw", "skill", "Aggressive Grafting", {}, ["Clash Win"], {}, { statuses: { "Healing Inefficiency": 5 } }, (s, t) => [s.statuses["Healing Efficiency"], 2, t.statuses["Healing Inefficiency"], 0]),
  hand("overclaw", "skill", "Flow State", {}, ["On Clash Start"], { statuses: { Combo: 3 } }, {}, (s, t, c) => [POWER(c.bag), "1,0,0"]),
  hand("overclaw", "skill", "Critical Art", {}, ["On Clash Start"], { statuses: { Combo: 11 } }, {}, (s, t, c) => [s.statuses.Combo, 0, POWER(c.bag), "5,5,5"]),
  hand("overclaw", "skill", "Critical Art", {}, ["On Clash Start"], { statuses: { Combo: 9 } }, {}, (s, t, c) => [s.statuses.Combo, 9, POWER(c.bag), "0,0,0"]),
  hand("overclaw", "skill", "Go for the Legs", { n: 2 }, ["Clash Win"], { statuses: { Combo: 2 } }, {}, (s, t) => [t.next.Bind, 2]),
  hand("overclaw", "skill", "Vital Strike", { n: 2 }, ["Clash Win"], { statuses: { Combo: 1 } }, {}, (s, t) => [v(t, "hp"), 50]),
  hand("overclaw", "skill", "Star Punch", { n: 2 }, ["Clash Win"], { statuses: { Combo: 3 } }, {}, (s, t) => [v(t, "st"), 26]),
  hand("overclaw", "skill", "Star Punch", { n: 2 }, ["Clash Win"], { statuses: { Combo: 3 } }, {}, (s, t) => [v(t, "st"), 22], { reaction: true }),
  hand("overclaw", "skill", "Power On", { n: 2 }, ["On Use", "Clash Win"], { statuses: { Combo: 3 } }, {}, (s) => [s.statuses.Combo, 1, s.next.Boost, 2, s.next.Strength, 2]),
  hand("overclaw", "skill", "Keep Going", { n: 2 }, ["On Use", "Clash Win"], { statuses: { Combo: 1 } }, {}, (s) => [s.statuses.Combo, 1, s.next.Endurance, undefined]),
  hand("boi", "augment", "Rupture Shattering", {}, ["On Burst"], {}, {}, (s, t) => [t.next.Tremor, 3], { burst: { amount: 7 } }),
  hand("boi", "augment", "Tremor Shattering", {}, ["On Burst"], {}, {}, (s, t) => [t.next.Rupture, 7], { burst: { amount: 7 } }),
  hand("boi", "skill", "Break-Up", {}, ["Clash Win"], {}, { statuses: { Bind: 3, "Vengeance's Mark": 1 } }, (s) => [s.next.Haste, 3]),
  hand("boi", "augment", "Vengeance Tattoo", { n: 2 }, ["On Clash Start"], {}, { statuses: { "Vengeance's Mark": 1 } }, (s, t, c) => [POWER(c.bag), "2,0,0"]),
  hand("boi", "augment", "Vengeance Tattoo", { n: 2 }, ["On Clash Start"], {}, {}, (s, t, c) => [POWER(c.bag), "0,0,0"]),
  hand("boi", "augment", "Vengeance Tattoo", { n: 2 }, ["On Clash Start"], {}, { statuses: { "Vengeance's Mark": 1 } }, (s, t, c) => [POWER(c.bag), "0,0,0"], { clashStance: "block" }),
  hand("boi", "augment", "One Family", { n: 3 }, ["On Clash Start"], {}, { statuses: { "Vengeance's Mark": 1 } }, (s, t, c) => [POWER(c.bag), "0,3,3"], { clashStance: "evade" }),
  hand("boi", "augment", "One Family", { n: 3 }, ["On Clash Start"], {}, {}, (s, t, c) => [POWER(c.bag), "0,0,0"], { clashStance: "evade" }),
  hand("boi", "augment", "Old Bones", {}, ["On Critical"], {}, { statuses: { "Vengeance's Mark": 1 } }, (s, t) => [v(t, "hp"), 36], { die: 7, rolled: true, proc: { name: "Critical", binds: { IgnoreDamage: 0 } } }),
  hand("boi", "augment", "Old Bones", {}, ["On Critical"], { statuses: { "Slasher Stance": 1 } }, { statuses: { "Mark [Analysis]": 1 } }, (s, t) => [v(t, "hp"), 42], { die: 4, rolled: true, proc: { name: "Critical", binds: { IgnoreDamage: 0 } } }),
  hand("boi", "augment", "Old Bones", {}, ["On Critical"], {}, {}, (s, t) => [v(t, "hp"), 50], { die: 7, proc: { name: "Critical", binds: { IgnoreDamage: 0 } } }),
  hand("boi", "augment", "Old Bones", {}, ["On Critical"], {}, { statuses: { "Vengeance's Mark": 1 } }, (s, t) => [v(t, "hp"), 50], { die: 7, proc: { name: "Critical", binds: { IgnoreDamage: 1 } } }),
  hand("boi", "augment", "Engraving Tattoo", {}, ["On Dialog Answer analysis"], {}, {}, (s, t) => [t.statuses["Mark [Analysis]"], 1]),
  ["plusStatus", "maxo", "augment", "Potency+ [Bleed]", { n: 3 }, ["On Clash Start", "gana 2 Bleed", "On Clash Win"], {}, { statuses: { Bleed: 1 } }, (s, t) => [t.statuses.Bleed, 6, s.statuses.Bleed, undefined]],
  ["plusStatus", "maxo", "augment", "Potency+ [Bleed]", { n: 3 }, ["On Clash Start", "On Clash Win"], {}, { statuses: { Bleed: 4 } }, (s, t) => [t.statuses.Bleed, 4]],
  ["plusStatus", "maxo", "augment", "Intensity+ [Charge]", { n: 2 }, ["On Clash Start", "gana 3 Charge", "On Clash Lose"], {}, {}, (s, t) => [t.statuses.Charge, 5]],
  hand("maxo", "augment", "Raise Attack", { n: 2 }, ["Always Active"], {}, {}, (s, t, c) => [c.mods.attackPower, 2, c.mods.blockPower ?? 0, 0]),
  hand("maxo", "augment", "Raise Block", { n: 2 }, ["Always Active"], {}, {}, (s, t, c) => [c.mods.blockPower, 2, c.mods.attackPower ?? 0, 0]),
  hand("maxo", "augment", "Raise Evade", { n: 2 }, ["Always Active"], {}, {}, (s, t, c) => [c.mods.evadePower, 2, c.mods.attackPower ?? 0, 0]),
  hand("maxo", "augment", "Action Surge", {}, ["Always Active"], {}, {}, (s, t, c) => [c.mods.actionsMaxMisc, 1]),
  hand("maxo", "augment", "Retaliate", { n: 3 }, ["Always Active"], {}, {}, (s, t, c) => [c.mods.reactionGrants[0].kind, "counter", c.mods.reactionGrants[0].amount, 3]),
  hand("maxo", "augment", "Sanity Drain", { mode: "negative", n: 3 }, ["End of Round"], {}, {}, (s) => [v(s, "sp"), 14, v(s, "hp"), 50]),
  hand("maxo", "enemigo", "Overload Nerves", {}, ["On Clash Win"], {}, { statuses: { Charge: 12 } }, (s, t) => [v(t, "st"), 18, v(t, "hp"), 50, t.statuses.Charge, 0]),
  hand("maxo", "enemigo", "Overload Nerves", {}, ["On Clash Win"], {}, {}, (s, t) => [v(t, "st"), 30]),
  hand("maxo", "enemigo", "Overload Explosion", {}, ["On Clash Win"], {}, { statuses: { Charge: 7, "Charge Barrier": 5 } }, (s, t) => [v(t, "hp"), 38, t.statuses.Charge, 0, t.statuses["Charge Barrier"], 0]),
  hand("maxo", "enemigo", "Grand Finale", {}, ["On Clash Start"], { statuses: { Style: 13 } }, {}, (s, t, c) => [c.bag.attackPower, 2, s.statuses.Style, 0]),
  hand("maxo", "enemigo", "Grand Finale", {}, ["On Clash Start"], { statuses: { Style: 11 } }, {}, (s, t, c) => [c.bag.attackPower ?? 0, 0, s.statuses.Style, 11]),
];

/** "#? " de effects.ee: variante | pasos | personaje | objetivo | dato, esperado, ... | contexto extra. */
function inlineCases() {
  const cases = [];
  for (const [key, list] of handCases) {
    const [homebrew, kind, ...name] = key.split("/");
    for (const line of list) {
      const [variant, steps, self, target, check, extra] = line.split(" | ").map((part) => part.trim());
      const read = (text) => new Function(`return (${text || "{}"});`)();
      cases.push(hand(homebrew, kind, name.join("/"), read(variant), steps.split(/, ?/), read(self), read(target),
        new Function("v", "POWER", "MAX", "temp", "after", `return (s, t, c) => [${check}];`)(v, POWER, MAX, temp, after), read(extra)));
    }
  }
  return cases;
}

/** Solo se comprueba que el sistema los lea: [Always Active] se calcula al preparar la ficha. */
const PARSE_ONLY = ["alwaysActive"];

/** Ajuste "after resistances" acumulado para el pool del golpe. */
function after(damage) {
  return damage.afterDeltaByPool?.[damage.pool] ?? 0;
}

function makeItem(name, type, parent) {
  return {
    name, type, system: {}, flags: {}, parent, documentName: "Item", isOwner: true,
    canUserModify: () => true, testUserPermission: () => true,
    getFlag(scope, key) { return key.split(".").reduce((o, k) => o?.[k], this.flags[scope]); },
    async update(changes) {
      for (const [key, value] of Object.entries(changes)) {
        const parts = key.split(".");
        const last = parts.pop();
        const host = parts.reduce((o, k) => (o[k] ??= {}), this);
      if (value && typeof value === "object") delete host[last]; // borrado de Foundry
      else host[last] = value;
      }
      return this;
    },
  };
}

function compare(failures, label, pairs) {
  for (let i = 0; i < pairs.length; i += 2) {
    if (pairs[i] !== pairs[i + 1]) failures.push(`${label}: dato ${i / 2 + 1} dio ${pairs[i]}, se esperaba ${pairs[i + 1]}`);
  }
}

/** Combate en curso con un solo personaje: alcanza para que el sistema otorgue reacciones de verdad. */
function fightOf(actor) {
  const combatant = {
    id: "c", uuid: "Combat.x.Combatant.c", documentName: "Combatant", actor, actorId: actor.id, isOwner: true, flags: { projectmoonttrpg: {} },
    canUserModify: () => true, testUserPermission: () => true, getFlag(scope, key) { return this.flags[scope]?.[key]; },
    async update(changes) { for (const [key, value] of Object.entries(changes)) this.flags.projectmoonttrpg[key.split(".").pop()] = value; return this; },
  };
  combatant.parent = combatant.combat = { id: "x", started: true, round: 1, turn: 0, current: { combatantId: "c" }, combatant, combatants: Object.assign([combatant], { get: () => combatant }), flags: {}, getFlag: () => undefined };
  return combatant.parent;
}

/** El sistema acepta cualquier texto entre corchetes: uno que no existe nunca se dispara. */
const TRIGGERS = new Set(["On Clash", "On Clash Start", "Clash Win", "On Clash Win", "Clash Lose", "On Clash Lose", "On Hit", "On Being Hit", "On Damage Calc", "On Use",
  "On Action", "On Applied", "On Gain", "On Lose", "On Removed", "Turn Start", "Start of Turn", "End of Turn", "End of Round", "On Combat Start", "Start of Round",
  "On Combat End", "On Move", "On Heal", "On Being Healed", "On Equip", "On Unequip", "On Taking Damage", "Before Dealing Damage", "On Dealing Damage", "On Burst",
  "Always Active", "Before Clash Results", "Clash Win Before Results", "After Clash Win", "After Clash Lose", "On Critical", "On DevastatingHit", "On Roll", "On Depleted"]);
const triggerExists = (trigger) => TRIGGERS.has(trigger) || /^On Dialog Answer /.test(trigger);

/** Completa cada plantilla como lo hace el sistema al equiparla y ejecuta los casos. */
async function testEffects({ load, parse, execute, executeAlwaysActive }, failures) {
  const { stampEffectEasyEffects } = await load("sync-from-effects.js");
  const { getPersistentFlag, applyEEMetaPatch } = await load("ee-meta.js");
  ChatMessage.create = async (data) => { said.push(data.content); return data; };
  ChatMessage.getSpeaker = () => ({});
  const templates = new Map();
  const rules = {};
  const shared = [];
  let versions = 0;
  let notes = 0;
  for (const homebrew of fs.readdirSync(SRC).filter((h) => fs.existsSync(path.join(SRC, h, "effects.json")))) {
    for (const e of JSON.parse(fs.readFileSync(path.join(SRC, homebrew, "effects.json"), "utf8"))) {
      const auto = scriptFor(homebrew, e);
      // La celda del efecto lleva comentarios: tiene que leerse, y en la ficha tiene que quedar el mismo script que sin ellos.
      const cell = cellFor(homebrew, e);
      const stamped = (text) => stampEffectEasyEffects(text, { mode: e.canPositive ? "positive" : "negative", n: 2, procResult: "win", procChoice: "attack" });
      if (stamped(cell) !== stamped(auto?.script ?? "")) failures.push(`${homebrew}/${e.name}: el comentario cambia el script`);
      if (!cell) failures.push(`${homebrew}/${e.appliesTo}/${e.name}: la celda queda vacía; explicalo en ee/externo.txt o ee/manual.txt`);
      if (!auto && cell) {
        notes++;
        try { if (parse(cell).blocks.length) failures.push(`${homebrew}/${e.name}: el comentario se lee como script`); } catch (error) { failures.push(`${homebrew}/${e.name}, comentario: ${error.message}`); }
        if (/\bRESULT\b/i.test(cell)) failures.push(`${homebrew}/${e.name}: el comentario pide elegir Win/Lose`);
      }
      if (!auto) continue;
      rules[auto.rule] = (rules[auto.rule] ?? 0) + 1;
      templates.set([homebrew, e.appliesTo, e.name].join("/"), { ...auto, effect: e });
      if (sharedCases.has(`${homebrew}/${e.appliesTo}/${e.name}`)) shared.push([`${homebrew}/${e.appliesTo}/${e.name}`, sharedCases.get(`${homebrew}/${e.appliesTo}/${e.name}`)]);
      const label = `${homebrew}/${e.appliesTo}/${e.name}`;
      const uses = (word) => new RegExp(`\\b${word}\\b`).test(auto.script);
      const hasDropdown = /^on(Clash|ClashResult|EitherClashResult)$/.test(e.procOn);
      if (uses("RESULT") && !hasDropdown) failures.push(`${label}: la ficha no deja elegir Win/Lose`);
      if (/\bCHOICE \(?\d|CHOICE \(/.test(auto.script) && !hasDropdown && e.procOn !== "onCondition") failures.push(`${label}: la ficha no deja elegir Attack/Defense`);
      const modes = [e.canPositive && "positive", e.canNegative && "negative"].filter(Boolean);
      for (const mode of modes) {
        for (const procResult of uses("RESULT") ? ["win", "lose"] : ["none"]) {
          for (const procChoice of uses("CHOICE") ? ["attack", "defense"] : ["none"]) {
            const text = stampEffectEasyEffects(auto.script, { mode, n: 2, procResult, procChoice });
            versions++;
            if (!text) { failures.push(`${label}: queda vacio en ${mode}`); continue; }
            if (/\b(N|RESULT|CHOICE)\b|positive:|negative:/.test(text)) failures.push(`${label}: quedaron marcas sin completar`);
            try {
              for (const { trigger } of parse(text.replaceAll("[Clash Lose Before Results]", "[Clash Lose]")).blocks) if (!triggerExists(trigger)) failures.push(`${label}: el sistema no tiene el trigger [${trigger}]`);
            } catch (error) { failures.push(`${label}: ${error.message}`); }
          }
        }
      }
    }
  }

  // Efectos propios de los enemigos: no son un compendio, van dentro de sus objetos.
  for (const homebrew of fs.readdirSync(SRC).filter((h) => fs.existsSync(path.join(SRC, h, "mced.json")))) {
    for (const [name, { ee }] of Object.entries(JSON.parse(fs.readFileSync(path.join(SRC, homebrew, "mced.json"), "utf8")))) {
      if (ee) templates.set([homebrew, "enemigo", name].join("/"), { script: ee, rule: "handwritten" });
    }
  }

  const cases = [...EFFECT_CASES, ...inlineCases()];
  const covered = new Set(PARSE_ONLY);
  for (const [rule, homebrew, kind, name, variant, steps, selfSheet, targetSheet, check, extra = {}] of cases) {
    const label = `${name} [${kind}] ${JSON.stringify({ ...variant, ...selfSheet, objetivo: targetSheet, ...extra })}`;
    const found = templates.get([homebrew, kind, name].join("/"));
    if (found?.rule !== rule) { failures.push(`${label}: se esperaba la regla ${rule}, dio ${found?.rule}`); continue; }
    covered.add(rule);
    covered.add(`${homebrew}/${kind}/${name}`);
    const { mode = "positive", n = 1, result = steps.some((s) => /Lose/.test(s)) ? "lose" : "win", choice = steps.map((step) => ({ Attack: "attack", Defense: "defense" })[step.split(" with ")[1]]).find(Boolean) ?? "none" } = variant;
    const stamp = (script) => parse(stampEffectEasyEffects(script, { mode, n, procResult: result, procChoice: choice }));
    let ast;
    try { ast = stamp(found.script); } catch (error) { failures.push(`${label}: ${error.message}`); continue; }
    const self = new FakeActor(selfSheet);
    const target = new FakeActor(targetSheet);
    target.uuid = "Actor.objetivo";
    const bag = {};
    const { damage, die, rolled, own, friend, reaction = false, itemFlags, ...rest } = extra;
    const context = {
      self, target, attacker: self, defender: target, item: makeItem(name, kind, self), bag, clashStance: "attack",
      clash: { bonuses: { attacker: bag, defender: {} }, attackerReaction: reaction }, ...rest,
      // Burst propio: lo sufre el personaje y lo provoca el atacante.
      ...(own ? { target: self, attacker: target, defender: self } : {}), ...(damage ? { damage: { ...damage } } : {}),
    };
    context.said = said = [];
    context.flag = (key, doc = context.item) => getPersistentFlag(null, doc, key);
    for (const [doc, set] of [[self, selfSheet.flags], [target, targetSheet.flags], [context.item, itemFlags]]) if (set) await applyEEMetaPatch(doc, { set });
    if (friend) {
      context.friend = new FakeActor({ sp: 10 });
      context.friend.uuid = "Actor.aliado";
      // Desde el sistema 0.2.0 los aliados salen de la disposicion del token.
      const token = { disposition: 1, getFlag() {} };
      game.combat = { combatants: [{ actor: self, token }, { actor: context.friend, token }] };
    }
    // "1d10 per 2": el sistema 0.1.5 tira 1d10 y multiplica; el 0.2.0 tira 2d10.
    globalThis.Roll = class { constructor(formula) { this.formula = formula; } async evaluate() { this.total = die * (rolled ? Number(/^(\d+)d\d+/.exec(this.formula)?.[1] ?? 1) : 1); return this; } };
    // El augment del mismo nombre deja su marca al equiparse.
    if (variant.with) await execute(stamp(templates.get([homebrew, "augment", variant.with].join("/")).script), "On Equip", context);
    const before = errors.length;
    for (const step of steps) {
      const spent = step.match(/^pierde (\d+) (.+)$/);
      if (spent) { self.removeStatusStacks(spent[2], Number(spent[1])); continue; }
      const own = step.match(/^gano (\d+) (.+)$/);
      if (own) { self.addStatusStacks(own[2], Number(own[1])); continue; }
      const gained = step.match(/^gana (\d+) (.+)$/);
      if (gained) { target.addStatusStacks(gained[2], Number(gained[1])); continue; }
      // Se escribe como en el script; el sistema guarda aparte lo que filtra ("with Attack", el estado del burst...).
      const [name, stance] = step.split(" with ");
      const trigger = name.replace(/^On \S.* Burst$/, "On Burst").replace(/^(On Taking|On Dealing|Before Dealing) .*Damage$/, "$1 Damage");
      if (/^On .+ Burst$/.test(name)) context.burst = { status: name.slice(3, -6), ...context.burst };
      if (stance && !extra.clashStance) context.clashStance = { Attack: "attack", Counter: "attack", Evade: "evade" }[stance] ?? "block";
      if (!ast.blocks.some((b) => b.trigger === trigger)) { failures.push(`${label}: no existe el trigger ${step}`); continue; }
      if (step === "Always Active") context.mods = executeAlwaysActive(ast, { self, item: context.item });
      else await execute(ast, trigger, context);
    }
    game.combat = null;
    if (errors.length > before) { failures.push(`${label}: ${errors.slice(before).join("; ")}`); continue; }
    try { compare(failures, label, check(self, target, context)); } catch (error) { failures.push(`${label}: ${error.message}`); }
  }
  for (const [key, source] of shared) if (covered.has(source)) covered.add(key);
  for (const rule of Object.keys(rules)) if (!covered.has(rule)) failures.push(`${rule}: falta un caso de prueba`);
  for (const [key, { rule }] of templates) {
    if (rule === "handwritten" && !covered.has(key)) failures.push(`${key}: falta un caso de prueba`);
  }
  const total = Object.values(rules).reduce((a, b) => a + b, 0);
  return `Efectos: ${total} automatizados, ${versions} variantes leidas por el sistema, ${cases.length} casos correctos, ${notes} solo con comentario\n`
    + `  ${Object.entries(rules).map(([k, v]) => `${k} ${v}`).join(", ")}`;
}

/** Equipment Forms: calcula armas y outfits con las clases reales del sistema. */
async function testForms(failures) {
  const load = (...parts) => import(pathToFileURL(path.join(systemDir, "module", ...parts)).href);
  for (const name of ["Actor", "Item"]) globalThis[name].prototype.prepareData ??= function () {};
  const { ItemPMTTRPG } = await load("item", "item.js");
  const { buildOffensiveDiceParts, buildDefenseDiceParts } = await load("combat", "clash-rolls.js");
  const { reduceStatusStandardBudget } = await load("action-economy", "formulas.js");
  const { handOccupancy } = await load("action-economy", "formulas.js");
  // El .js del modulo no se puede cargar directo: Node lo tomaria como CommonJS.
  const dir = fs.mkdtempSync(path.join(require("os").tmpdir(), "pmttrpg-forms-"));
  for (const f of ["forms", "form-texts"]) {
    fs.writeFileSync(path.join(dir, `${f}.mjs`), fs.readFileSync(path.resolve(__dirname, "..", "scripts", `${f}.js`), "utf8").replace("form-texts.js", "form-texts.mjs"));
  }
  const { FORMS, createForms } = await import(pathToFileURL(path.join(dir, "forms.mjs")).href);
  const { FORM_TEXTS } = await import(pathToFileURL(path.join(dir, "form-texts.mjs")).href);
  fs.rmSync(dir, { recursive: true, force: true });

  const MOD = "pmttrpg-private-homebrew";
  const forms = createForms(MOD);
  class TestItem extends ItemPMTTRPG {}
  class TestActor { prepareData() { for (const item of this.items) item.prepareData(); } }
  forms.patch({ ItemClass: TestItem, ActorClass: TestActor, ...(await load("easy-effects", "dice-formula.js")), ...(await load("effects", "effect-summary.js")) });

  const fields = { form: "formProperty", hand: "handProperty", outfit: "outfitProperty" };
  let nextId = 0;
  const make = (type, system, picks = {}) => {
    const item = Object.create(TestItem.prototype);
    const source = { rank: 2, equipped: true, effects: [], easyEffects: "", ...system };
    const saved = {};
    for (const [slot, id] of Object.entries(picks)) {
      const update = forms.selectionUpdate(slot, `hb:${id}`);
      source[fields[slot]] = update[`system.${fields[slot]}`];
      saved[slot] = update[`flags.${MOD}.forms.${slot}`];
    }
    for (const [key, value] of Object.entries({ id: `i${nextId++}`, name: "Prueba", type, system: { ...source }, _source: { system: source }, flags: { [MOD]: { forms: saved } }, actor: null })) {
      Object.defineProperty(item, key, { value, writable: true, configurable: true });
    }
    return item;
  };
  const weapon = (weaponType, picks, system) => make("weapon", { weaponType, formProperty: "hybrid", handProperty: "off1h", ...system }, picks);
  const owner = (...items) => {
    const actor = Object.assign(Object.create(TestActor.prototype), {
      type: "character", items, flags: {}, system: { abilities: { tem: { value: 1 }, ins: { value: 1 }, jus: { value: 2 } },
        attributes: { rank: { value: 2 }, reactions: { value: 1, max: 1 }, attackModifier: { value: 0 }, easyEffectsMods: {} } },
    });
    for (const item of items) item.actor = actor;
    actor.prepareData();
    return actor;
  };
  let cases = 0;
  const check = (label, ...pairs) => { cases++; compare(failures, `Forma ${label}`, pairs); };

  // Cada forma contra lo que dice su texto: dado de la ficha, EP (6 de base en rank 2) y rango.
  const weapons = {
    form: { heavy: ["1d14+1", 6], multipurpose: ["1d10+1", 6], versatileVariant: ["1d10+1", 6], suppressing: ["1d10+1", 6], reactiveVariant: ["1d10+1", 6],
      recoilVariant: ["1d10+1", 6], healing: ["1d10+1", 6], innateVariant: ["1d10+1", 6], passive: ["1d10+1", 4] },
    hand: { innate: ["1d10", 6], damned1h: ["1d10", 6], damned2h: ["1d10", 8], unwieldy2h: ["1d10", 6], expressive1h: ["1d10", 6], expressive2h: ["1d10", 8],
      revolver1h: ["1d10+1", 6], semiAuto1h: ["1d10+1", 6], semiAuto2h: ["1d10+2", 8], boltAction2h: ["1d10+2", 8, 14], leverAction2h: ["1d12", 8], doubleBarrel2h: ["1d12", 8] },
  };
  for (const [slot, list] of Object.entries(FORMS)) {
    for (const [id, form] of Object.entries(list)) {
      if (!FORM_TEXTS[`${slot}/${form.text}`]) failures.push(`Forma ${slot}/${id}: sin texto`);
      if (slot === "outfit") continue;
      for (const type of form.type ? [form.type] : ["melee", "ranged"]) {
        const [dice, ep, range = type === "ranged" ? 10 : 1] = weapons[slot][id] ?? [];
        const item = weapon(type, { [slot]: id });
        const actor = owner(item);
        const clash = buildOffensiveDiceParts(actor, item);
        const [, die, power = 0] = dice?.match(/^(1d\d+)(?:\+(\d+))?$/) ?? [];
        check(`${slot}/${id} (${type})`, item.system.offensiveDiceComputed, dice, item.system.epMax, ep, item.system.effectsSummary.epMax, ep, item.system.range, range,
          clash.formula, `${die}+${Number(power) + 2}`); // en el clash se suma el rank
      }
    }
  }
  const outfits = { armoredVariant: ["1d12+1", "1d12+1", 6], swiftVariant: ["1d10+1", "1d14+1", 6], strategic: ["1d10+1", "1d12+1", 8], scrappy: ["1d10+1", "1d12+1", 8] };
  for (const id of Object.keys(FORMS.outfit)) {
    const [block, evade, ep] = outfits[id] ?? ["1d10+1", "1d12+1", 6];
    const item = make("outfit", { outfitProperty: "none" }, { outfit: id });
    const actor = owner(item);
    const mods = actor.system.attributes.easyEffectsMods;
    check(`outfit/${id}`, item.system.blockDiceComputed, block, item.system.evadeDiceComputed, evade, item.system.epMax, ep,
      buildDefenseDiceParts(actor, "block").formula, block, buildDefenseDiceParts(actor, "evade").formula, evade,
      reduceStatusStandardBudget(2, 2, actor.system.attributes.reduceStatus?.misc), id === "reassuring" ? 12 : 8);
  }

  // Reacciones: el sistema ya da una por usar una sola arma de una mano; el maximo compensa la diferencia.
  const max = (...items) => owner(...items).system.attributes.reactions.max;
  const revolver = () => weapon("ranged", { hand: "revolver1h" });
  const semi = () => weapon("ranged", { hand: "semiAuto1h" });
  const sword = (extra) => weapon("melee", {}, extra);
  check("reacciones", max(sword()), 1, max(sword(), sword()), 1, max(revolver()), 0, max(revolver(), sword()), 2, max(revolver(), sword({ handProperty: "off2h" })), 0,
    max(revolver(), sword({ equipped: false })), 0, max(revolver(), revolver()), 1, max(semi()), 0, max(semi(), semi()), 2, max(semi(), sword()), 1,
    max(weapon("melee", { hand: "damned1h" })), 1, max(weapon("melee", { hand: "innate" })), 0, max(weapon("melee", { hand: "innate" }), sword()), 2);

  // Volver a una forma oficial, cambiar el tipo de arma y preparar los datos dos veces no deja bonos sueltos.
  const heavy = weapon("melee", { form: "heavy" });
  heavy.prepareData(); heavy.prepareData();
  check("repetir calculos", heavy.system.offensiveDiceComputed, "1d14+1");
  const changed = weapon("melee", { form: "heavy" });
  changed.system.formProperty = changed._source.system.formProperty = "medium";
  owner(changed);
  check("forma oficial manda", changed.system.offensiveDiceComputed, "1d12+1", forms.chosen(changed, "form"), null);
  const ranged = weapon("ranged", {});
  ranged.flags[MOD].forms.form = "heavy";
  owner(ranged);
  check("tipo de arma", ranged.system.offensiveDiceComputed, "1d10+1");
  const back = forms.selectionUpdate("form", "hybrid");
  check("quitar", back["system.formProperty"], "hybrid", back[`flags.${MOD}.forms.form`], null);
  const both = weapon("melee", { form: "heavy", hand: "innate" });
  owner(both);
  check("combinadas", both.system.offensiveDiceComputed, "1d14", handOccupancy(both), 0);
  return `Formas de equipo: ${Object.values(FORMS).reduce((n, list) => n + Object.keys(list).length, 0)} formas, ${cases} casos correctos`;
}

/** Marked For Vengeance: combates simulados con el codigo del modulo. */
async function testVengeance(failures) {
  const dir = fs.mkdtempSync(path.join(require("os").tmpdir(), "pmttrpg-boi-"));
  const file = path.join(dir, "boi.mjs");
  fs.copyFileSync(path.resolve(__dirname, "..", "scripts", "boi.js"), file);
  const { MARK, createVengeance } = await import(pathToFileURL(file).href);
  fs.rmSync(dir, { recursive: true, force: true });
  class Fighter extends FakeActor {
    constructor(id, augment) { super(); this.uuid = `Actor.${id}`; this.augment = augment; }
    get items() { return this.augment ? [{ type: "augment", system: this.augment }] : []; }
    async setFlag(scope, key, value) { (this.flags[scope] ??= {})[key] = value; }
    async unsetFlag(scope, key) { delete this.flags[scope][key]; }
    async applyDamage(amount, options) {
      const pool = options.pool ?? "hp";
      super.applyDamage(amount, { op: options.op, pool });
      return { changes: [{ pool, delta: options.op === "heal" ? -amount : amount }], isHealing: options.op === "heal" };
    }
    async undoDamage() {}
  }
  const holder = { active: true, effects: [{ name: "Marked For Vengeance", mode: "positive" }] };
  const setup = (augment = holder) => {
    const said = [];
    const actors = { boss: new Fighter("boss"), minion: new Fighter("minion"), hero: new Fighter("hero", augment), ally: new Fighter("ally"), ally2: new Fighter("ally2") };
    const combat = { id: "c", round: 1, started: true, combatants: Object.entries(actors).map(([name, actor]) => ({ name, actor, isDefeated: false, token: { disposition: /boss|minion/.test(name) ? -1 : 1 } })) };
    const vengeance = createVengeance("m", { announce: async (c, total) => said.push(`${c.name} ${total}`) });
    class Patched extends Fighter {}
    vengeance.patch(Patched, () => [combat]);
    for (const actor of Object.values(actors)) Object.setPrototypeOf(actor, Patched.prototype);
    const marked = () => Object.keys(actors).filter((n) => actors[n].getStatusStacks(MARK) > 0).join();
    const next = async () => { combat.round++; await vengeance.newRound(combat); return marked(); };
    const hit = (from, to, amount, options = {}) => actors[to].applyDamage(amount, { attacker: actors[from], ...options });
    return { actors, combat, vengeance, said, marked, next, hit };
  };
  let cases = 0;
  const check = (label, ...pairs) => { cases++; compare(failures, `Vengeance's Mark, ${label}`, pairs); };

  let f = setup();
  await f.vengeance.newRound(f.combat);
  check("ronda 1", f.marked(), "");
  await f.hit("minion", "ally", 5); await f.hit("minion", "ally2", 4); await f.hit("boss", "ally", 8);
  check("suma entre aliados", await f.next(), "minion", f.said.join(), "minion 9");
  await f.hit("boss", "ally", 3);
  check("cambia de objetivo, una sola marca", await f.next(), "boss");
  check("sin daño se queda", await f.next(), "boss", f.said.length, 2);
  await f.vengeance.finish(f.combat);
  check("fin del combate", f.marked(), "", f.actors.ally.flags.m.vengeance, undefined);

  f = setup();
  await f.hit("boss", "hero", 30); await f.hit("ally2", "ally", 20); await f.hit("boss", "ally", 9, { pool: "st" }); await f.hit("boss", "ally", 9, { op: "heal" });
  await f.actors.ally.applyDamage(9, {});
  await f.hit("minion", "ally", 1);
  check("no cuenta al portador, fuego amigo, ST, curacion ni daño sin autor", await f.next(), "minion");

  f = setup();
  await f.hit("boss", "ally", 9); await f.hit("minion", "ally", 5);
  await f.actors.ally.undoDamage({ changes: [{ pool: "hp", delta: 9 }] });
  check("golpe revertido", await f.next(), "minion");

  f = setup();
  await f.hit("boss", "ally", 9, { attacker: undefined, attackerUuid: "Actor.boss" }); await f.hit("minion", "ally", 5);
  check("atacante por uuid", await f.next(), "boss");
  await f.vengeance.passOn(f.combat);
  check("vivo no pasa", f.marked(), "boss");
  f.actors.boss.system.attributes.hp.value = 0;
  await f.vengeance.passOn(f.combat);
  check("al caer pasa al siguiente", f.marked(), "minion");

  f = setup();
  await f.hit("boss", "ally", 5); await f.hit("minion", "ally", 5);
  f.actors.minion.setStatusStacks(MARK, 1);
  check("empate", await f.next(), "minion", f.said.length, 0);

  for (const augment of [null, { ...holder, active: false }]) {
    f = setup(augment);
    await f.hit("boss", "ally", 9);
    check("sin el efecto activo", await f.next(), "", f.actors.ally.flags.m, undefined);
  }
  return `Vengeance's Mark: ${cases} casos correctos`;
}

/** scripts/boi.js con personajes simulados: clash, bursts, skills usadas y Shin. */
async function loadScripts() {
  const dir = fs.mkdtempSync(path.join(require("os").tmpdir(), "pmttrpg-scripts-"));
  const url = pathToFileURL(systemDir.replace(/[\\/]$/, "")).href;
  for (const f of fs.readdirSync(path.resolve(__dirname, "..", "scripts"))) {
    fs.writeFileSync(path.join(dir, f), fs.readFileSync(path.resolve(__dirname, "..", "scripts", f), "utf8").replaceAll("../../../systems/projectmoonttrpg", url));
  }
  fs.writeFileSync(path.join(dir, "base-scripts.js"), baseScripts());
  fs.writeFileSync(path.join(dir, "package.json"), '{ "type": "module" }');
  return { dir, load: (f) => import(pathToFileURL(path.join(dir, f)).href), clean: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

class Holder extends FakeActor {
  constructor(id, sheet = {}, kit = []) {
    super(sheet);
    this.uuid = `Actor.${id}`;
    this.name = id;
    this.kit = kit.map(([type, effects, extra = {}], i) => Object.assign(makeItem(`${type} ${i}`, type, this), {
      id: `${id}-${i}`, uuid: `Item.${id}-${i}`, system: { active: true, ...extra, effects: Object.entries(effects).map(([name, n]) => ({ name, stack: Math.abs(n), mode: n < 0 ? "negative" : "positive" })) } }));
  }
  get items() { return [...(this.kit ?? []), ...super.items]; }
  skill(n = 0) { return this.kit.filter((i) => i.type === "skill")[n]; }
  async setFlag(scope, key, value) { (this.flags[scope] ??= {})[key] = value; }
  async unsetFlag(scope, key) { delete this.flags[scope][key]; }
}

/** Lo que main.js le pasa a cada homebrew, sin Foundry. */
function fakeTools({ dice = [], answers = [], combat = { round: 1 }, all = [], gaps = {}, boi = false } = {}) {
  const log = { pushes: [], said: [], asked: [], procs: [], used: [] };
  const flags = new Map();
  const of = (doc) => flags.get(doc) ?? flags.set(doc, {}).get(doc);
  return {
    log, of,
    run: async (actor, op, d) => {
      if (op === "addStatusStacks" || op === "addPendingStatusStacks" || op === "removeStatusStacks") return actor[op](d.statusName, d.amount);
      if (op === "applyDamage") return actor.applyDamage(d.amount, d.options);
      if (op === "recoverPool") return actor.applyDamage(d.amount, { op: "heal", pool: d.noun });
      if (op === "applyRuntimeResource") { const pool = { action: ["actions", "value"], reaction: ["reactions", "value"], movement: ["squares", "value"], tempHp: ["hp", "temp"], tempSt: ["st", "temp"] }[d.nounId]; actor.system.attributes[pool[0]][pool[1]] += d.mode === "remove" ? -d.amount : d.amount; return null; }
      if (op === "applyActorUpdate") return actor.update(d.update);
      throw new Error(`op ${op}`);
    },
    flag: (doc, key) => of(doc)[key],
    mark: async (doc, { set = {}, unset = [] }) => { Object.assign(of(doc), set); for (const key of unset) delete of(doc)[key]; },
    choose: async (actor, prompt) => { log.asked.push(prompt); return answers.shift() ?? null; },
    round: () => combat.round, roll: async () => dice.shift() ?? 1, say: async (actor, text) => { log.said.push(text); },
    push: async (order) => { log.pushes.push(order); return order.stay ? { moved: 0, unspent: order.squares, rolled: 9 } : { moved: Math.min(2, order.squares), unspent: Math.max(0, order.squares - 2), rolled: order.squares > 2 ? 5 : 0 }; },
    sideOf: (actor) => (/^malo/.test(actor.name) ? -1 : 1), tokenOf: () => null,
    alliesOf: (actor) => all.filter((a) => a !== actor && /^malo/.test(a.name) === /^malo/.test(actor.name)),
    fighters: () => all, combatOf: () => combat, distance: (a, b) => gaps[a.name] ?? gaps[b.name] ?? 1, isTurnOf: () => true, hasActed: () => false,
    isOn: (id) => id === "boi" && boi, proc: async (order) => { log.procs.push(order); }, payAction: async () => true, useItem: async (order) => { log.used.push(order); },
    reduceBudget: () => 4,
  };
}

async function testBoi(failures, { load }) {
  const { createBoi } = await load("boi.js");
  let cases = 0;
  const check = (label, ...pairs) => { cases++; compare(failures, `boi.js, ${label}`, pairs); };
  const fight = (a, b, options = {}) => {
    const sys = fakeTools(options);
    const boi = createBoi("m", sys);
    const payload = { attacker: a, defender: b, attackerSkill: a.skill() ?? null, defenderSkill: b.skill() ?? null, retaliationType: "counter", clash: { bonuses: { attacker: {}, defender: {} } } };
    const start = async () => { await boi.hooks.clashStarted({ ...payload, side: "attacker" }); await boi.hooks.clashStarted({ ...payload, side: "defender" }); };
    const end = (winner = a) => boi.hooks.clashResolved({ ...payload, winner });
    const tilt = (amount) => boi.hooks.burstTriggered({ statusName: "Tilted", burstee: b, attacker: a, burst: { amount } });
    return { sys, boi, payload, start, end, tilt, bonus: payload.clash.bonuses };
  };

  let a = new Holder("bueno", { statuses: { Mang: 2 } }, [["skill", {}]]); let b = new Holder("malo");
  let f = fight(a, b);
  await f.start(); check("Mang suma al dado", f.bonus.attacker.attackPower, 4, f.bonus.defender.attackPower, undefined);
  await f.end(); check("Mang al ganar", v(b, "hp"), 44, v(b, "st"), 24, v(a, "sp"), 0, a.statuses.Mang, 0);
  a = new Holder("bueno", { statuses: { Mang: 2, Shin: 1 } }, [["skill", {}]]); b = new Holder("malo"); f = fight(a, b);
  await f.start(); await f.end(b); check("Mang con Shin al perder", v(b, "hp"), 50, v(a, "sp"), 10);
  a = new Holder("bueno", { statuses: { Mang: 2, Shin: 1 } }, [["skill", {}]]); f = fight(a, b); f.sys.of(a).shinCareless = 1;
  await f.start(); await f.end(b); check("Mang con Careless", v(a, "sp"), 0);
  a = new Holder("bueno", { statuses: { Mang: 2 } }); f = fight(a, b);
  await f.start(); await f.end(); check("Mang sin skill se guarda", a.statuses.Mang, 2, f.bonus.attacker.attackPower, undefined);

  a = new Holder("bueno"); b = new Holder("malo"); f = fight(a, b, { combat: { round: 3 } }); f.sys.of(b).bindingChains = 3;
  await f.start(); check("Binding Chains", f.bonus.defender.blockPower, -2, f.sys.of(b).bindingChains, undefined);
  f.sys.of(b).bindingChains = 2; f.bonus.defender = {};
  await f.start(); check("Binding Chains vencido", f.bonus.defender.blockPower, undefined);

  const skilled = (effects, sheet, foe) => { a = new Holder("bueno", sheet, [["skill", effects]]); b = foe ?? new Holder("malo"); f = fight(a, b); };
  skilled({ "Tilted+": 2 }); await f.start(); b.addPendingStatusStacks("Tilted", 1); await f.end();
  check("Tilted+", b.next.Tilted, 3, a.next.Tilted, undefined);
  skilled({ "Tilted+": 2 }); await f.start(); await f.end(); check("Tilted+ sin Tilted", b.next.Tilted, undefined);

  skilled({ "Tilted Reversal": 1 }, { hp: 20 }); await f.start(); await f.tilt(4); check("Tilted Reversal", v(a, "hp"), 22, f.sys.log.pushes[0].squares, 4);
  skilled({ "Tilted Shatter": 1 }); await f.start(); await f.tilt(4); check("Tilted Shatter", f.sys.log.pushes[0].stay, true);
  skilled({ "Tilted Icebreaker": 1 }); await f.start(); await f.tilt(4); check("Tilted Icebreaker", b.statuses.Frostbite, 5);
  skilled({ "Tilted Tower": 1 }); await f.start(); await f.tilt(2); check("Tilted Tower", b.statuses.Ruin, 3, b.statuses.Devastation, 1);
  skilled({ "Tilted Tower": 1 }); await f.start(); await f.tilt(1); check("Tilted Tower con 1", b.statuses.Ruin, undefined);
  skilled({ "Tilted Crater": 1 }, {}, new Holder("malo", { statuses: { Tremor: 4 } })); await f.start(); await f.tilt(4); check("Tilted Crater", v(b, "st"), 29);
  skilled({ "Tilted Psychopomp": 1, "Tilted Shatter": 1 }); await f.start(); await f.tilt(5); check("Tilted Psychopomp", b.statuses.Tilted, 2);
  skilled({}, {}, new Holder("malo", {}, [["augment", { "Tilted Resistance": 3 }]])); await f.start(); await f.tilt(4); check("Tilted Resistance", f.sys.log.pushes[0].squares, 1);

  skilled({ "Force+": 2 }); await f.start();
  const force = (focus, binds, procName = "Force") => f.boi.hooks.procTriggered({ procName, focus, proccer: a, target: b, proc: { name: procName, binds } });
  await force(b, { squares: 3 }); await force(b, { squares: 3 }); await force(a, { squares: 1, hurt: 0 });
  check("Force+ una vez por objetivo", f.sys.log.pushes.map((p) => p.squares).join(), "5,3,3", f.sys.log.pushes[2].from, b, f.sys.log.pushes[2].damage, false);
  await force(b, { squares: 2 }, "Pull"); check("Pull", f.sys.log.pushes[3].pull, true);

  skilled({}, {}, new Holder("malo", { statuses: { Burn: 5, Bleed: 15 } }));
  await f.boi.hooks.procTriggered({ procName: "Electric Justice", focus: a, proccer: a, target: b, proc: { binds: {} } });
  check("Electric Justice", a.statuses.Charge, 12);

  a = new Holder("bueno", { light: 1, pru: 1 }, [["skill", {}, { lightCost: 2 }], ["skill", {}], ["augment", { Unlock: 1 }]]);
  f = fight(a, b);
  const use = async (n) => { await f.boi.hooks.skillUseStart({ actor: a, skillItem: a.skill(n) }); await f.boi.hooks.skillUseEnd({ actor: a, skillItem: a.skill(n) }); };
  await use(0); await use(0); check("skills distintas", f.sys.of(a).uniqueSkills, 1, f.sys.of(a).skillsUsed, 2, v(a, "light"), 1);
  await use(1); check("Unlock", v(a, "light"), 4, f.sys.of(a).unlockUsed, 1);
  a.system.attributes.light.value = 0; f.sys.of(a).nextSkillDiscount = 1; f.sys.of(a).mangNext = 3;
  await use(0); check("descuento y Pre-Mang", v(a, "light"), 1, a.statuses.Mang, 2, f.sys.of(a).nextSkillDiscount, undefined);
  await f.boi.hooks.combatStart({ actor: a }); check("combate nuevo", f.sys.of(a).uniqueSkills, undefined, f.sys.of(a).skillCount, 2);
  f.sys.of(a.skill()).singletonUsed = 1; await f.boi.lightRecovered(a); check("Singleton", f.sys.of(a.skill()).singletonUsed, undefined);

  for (const [die, left] of [[2, 0], [5, 6], [8, 5]]) {
    a = new Holder("bueno", { statuses: { Haste: 3 } }, [["augment", { Multiply: 1 }]]);
    f = fight(a, b, { dice: [die], answers: ["roll", "roll"] });
    await f.boi.hooks.statusGained({ actor: a, statusName: "Haste", amount: 3 }); await f.boi.hooks.statusGained({ actor: a, statusName: "Haste", amount: 3 });
    check(`Multiply ${die}`, a.statuses.Haste, left, f.sys.log.asked.length, 1);
  }

  a = new Holder("bueno"); f = fight(a, b); f.sys.of(a).engravedHatred = 1;
  await f.boi.damageTaken(a, { changes: [{ pool: "hp", delta: 6 }, { pool: "st", delta: 9 }] }, { fromAttack: true });
  await f.boi.damageTaken(a, { changes: [{ pool: "hp", delta: 10 }] }, { fromAttack: true });
  await f.boi.damageTaken(a, { changes: [{ pool: "hp", delta: 30 }] }, {});
  check("Engraved Hatred", a.statuses.Poise, 10);

  // Shin
  const shin = (effects, sheet = {}, others = []) => {
    a = new Holder("bueno", sheet, [["augment", { "Shin (心)": 1, ...effects }]]);
    const combat = { id: "c", round: 1, started: true, combatants: [a, ...others].map((actor) => ({ actor, isDefeated: false })) };
    const { shin: api } = createBoi("m", f.sys = fakeTools({ combat }));
    return { api, combat, round: async () => { await api.newRound(combat); combat.round++; return a.statuses.Shin ?? 0; } };
  };
  let g = shin({}, { sp: 5 }); check("Shin con 5 SP", await g.round(), 1);
  a.system.attributes.sp.value = 12; check("Shin se pierde", await g.round(), 0);
  a.addStatusStacks("Shin", 1); check("Shin puesto a mano se queda", await g.round(), 1);
  g = shin({ Potential: -1 }, { sp: 0 }); check("Potential", await g.round(), 0);
  g = shin({ "Memory of that Day": 1 }, { sp: 0, hp: 30 }); check("Memory reemplaza la base", await g.round(), 0);
  a.system.attributes.hp.value = 24; check("Memory of that Day", await g.round(), 1);
  g = shin({ "Bleeding Heart": 1, "Golden Fumes": 1 }, { statuses: { Bleed: 9, Smoke: 9 } }); check("sin Limitless, 1", await g.round(), 1);
  g = shin({ "Bleeding Heart": 1, "Golden Fumes": 1, Limitless: 1 }, { statuses: { Bleed: 9, Smoke: 9 } }); check("Limitless", await g.round(), 2);
  a.setStatusStacks("Smoke", 3); await g.api.check(g.combat); check("Limitless pierde uno", a.statuses.Shin, 1);
  g = shin({ "Passionate Heart": 1 }, { statuses: { Burn: 9 } }); f.sys.of(a.kit[0]).shinType = 2; check("tipo elegido", await g.round(), 0);
  g = shin({ "A Star Will Fall": 1 }, { rank: 2 }, [new Holder("malo", { rank: 3 })]); check("A Star Will Fall", await g.round(), 1);
  g = shin({ "Remembrance Spirit": 1 }, {}, [new Holder("bueno2", { hp: 0 })]); check("Remembrance Spirit", await g.round(), 1);
  g = shin({ "Undomitable Spirit": 1 }, { st: 0, statuses: { Staggered: 1 } });
  await g.api.statusCreated(a, "Staggered", g.combat); check("Undomitable Spirit", v(a, "st"), 30, a.statuses.Staggered, 0, a.statuses.Shin, 1);
  g.combat.round = 2; await g.api.newRound(g.combat); check("dura la ronda siguiente", a.statuses.Shin, 1);
  g.combat.round = 3; await g.api.newRound(g.combat); check("despues se va", a.statuses.Shin, 0);
  a.setStatusStacks("Staggered", 1); await g.api.statusCreated(a, "Staggered", g.combat); check("una vez por combate", a.statuses.Staggered, 1);
  g = shin({ "Unstoppable Spirit": 1 }, { sp: 0, statuses: { "Panic [Flight]": 1 } });
  await g.api.statusCreated(a, "Panic [Flight]", g.combat); check("Unstoppable Spirit", v(a, "sp"), 20, a.statuses["Panic [Flight]"], 0);
  await g.api.finish(g.combat); check("fin del combate", a.statuses.Shin, 0, a.flags.m.shin, undefined);
  // Descripcion del estado, con los textos reales de los efectos
  const texts = JSON.parse(fs.readFileSync(path.resolve(__dirname, "..", "src", "boi", "effects.json"), "utf8"));
  const describe = (effects, sheet = {}, type = 0) => {
    g = shin(effects, sheet);
    for (const entry of a.kit[0].system.effects) {
      const source = texts.find((e) => e.name === entry.name && e.appliesTo === "augment");
      Object.assign(entry, { positive: source.positive, negative: source.negative }, entry.name === "A Specific Present" ? { procChoice: "defense" } : {});
    }
    if (type) f.sys.of(a.kit[0]).shinType = type;
    return g.api.describe(a);
  };
  const says = (text, yes, no = []) => [...yes.map((t) => text.includes(t) || t), ...no.map((t) => !text.includes(t) || `sobra: ${t}`)].flatMap((ok) => [ok, true]);
  check("describe la base", ...says(describe({}, { statuses: { Shin: 1 }, pru: 3 }), ["up to 1 stack)", "5 or less SP", "Take -1 HP", "from 10 to 5", "regain 3 SP"]));
  check("describe condiciones y N", ...says(describe({ "Passionate Heart": 1, Limitless: 2, "Gentle Breeze": 3, "Shin - Burn+": 2, "Hopeful Future": 1 }, { statuses: { Shin: 2 } }, 2),
    ["up to 3 stacks, one per condition", "9 or more [[/status Frostbite]]", "<li>Increase Offensive Dice Power by 3.</li>", "additional +2 [[/status Burn]]", "Regain 1 Light".replace("Regain", "You regain"), "Take -2 HP"], ["5 or less SP", "or [[/status", "Replaces", "Type chosen", "[N]"]));
  check("describe el tipo sin elegir", ...says(describe({ "Shaken Heart": 1 }), ["[[/status Rupture]] or [[/status Tremor]]"]));
  check("describe lo que se reemplaza", ...says(describe({ "A Specific Present": 1, "Draining Memories": -1, Careless: -1 }, { statuses: { Shin: 1 } }), ["Dice Power of Defence by 1 per stack", "lose 5 SP"], ["Take -", "from 10 to 5", "regain", "Reduces the cost", "instead:"]));
  check("describe Half-Assed", ...says(describe({ "Half-Assed": -1 }, { pru: 5 }), ["no matter the stacks", "regain 2 SP"], ["from 10 to 5"]));
  check("describe todos sin restos", ...texts.filter((e) => e.appliesTo === "augment" && /Shin/.test(e.name + JSON.stringify(e.folder ?? "")) && e.name !== "Shin (心)")
    .flatMap((e) => [/\[N\]|undefined|NaN|<li><\/li>|<\/?p><\/li>/.test(describe({ [e.name]: e.positive ? 1 : -1 })) && e.name, false]));
  a = new Holder("bueno", {}, [["augment", {}]]); check("sin Shin no describe", g.api.describe(a), null);
  return `boi.js: ${cases} casos correctos`;
}

async function testOverclaw(failures, { load }) {
  const { createOverclaw } = await load("overclaw.js");
  let cases = 0;
  const check = (label, ...pairs) => { cases++; compare(failures, `overclaw.js, ${label}`, pairs); };
  const none = new Holder("nadie");
  /** Pelea de "bueno" contra "malo". extra: lo que cambia del aviso del clash. */
  const fight = (a, b, { extra = {}, others = [], ...options } = {}) => {
    const sys = fakeTools({ all: [a, b, ...others], ...options });
    const claw = createOverclaw("m", sys);
    const find = (who, type) => who.kit.find((i) => i.type === type) ?? null;
    for (const one of [a, b, ...others]) for (const item of one.kit) if (item.type !== "skill") item.system.equipped = true;
    let payload;
    const turn = () => { payload = { attacker: a, defender: b, attackerItem: find(a, "weapon"), defenderItem: find(b, "weapon"), attackerSkill: find(a, "skill"), defenderSkill: find(b, "skill"),
      attackerAmmo: null, defenderAmmo: null, retaliationType: "counter", ...extra, clash: { bonuses: { attacker: {}, defender: {} }, ...extra.clash } }; };
    turn();
    return {
      sys, claw, get bonus() { return payload.clash.bonuses; },
      start: async () => { turn(); await claw.hooks.clashStarted({ ...payload, side: "attacker" }); await claw.hooks.clashStarted({ ...payload, side: "defender" }); },
      end: (winner = a) => claw.hooks.clashResolved({ ...payload, winner }),
      proc: (procName, focus, binds = {}, proccer = a) => claw.hooks.procTriggered({ procName, focus, proccer, proc: { name: procName, binds }, target: b }),
      hit: (who, amount, options, requested = amount) => claw.damageTaken(who, { changes: [{ pool: options.pool ?? "hp", delta: -amount }] }, options, requested),
      combat: sys.combatOf(),
    };
  };
  const pair = (kit = [], sheet = {}, foeKit = [], foeSheet = {}) => [new Holder("bueno", sheet, kit), new Holder("malo", foeSheet, foeKit)];
  const gun = (effects = {}) => ["weapon", effects, { weaponType: "ranged", range: 5 }];

  // Ammo
  let [a, b] = pair([gun()], { statuses: { Ammo: 3 } }); let f = fight(a, b);
  await f.start(); check("Ammo paga el tiro", a.statuses.Ammo, 2, f.bonus.attacker.advantage, 1, f.claw.facts(a).ammo, 1, f.claw.facts(a).ammoCombat, 1);
  [a, b] = pair([gun()]); f = fight(a, b);
  await f.start(); check("sin Ammo queda en seco", f.bonus.attacker.advantage, undefined, f.claw.facts(a).ammo, 0);
  [a, b] = pair([gun()], { statuses: { Ammo: 3 } }); f = fight(a, b, { extra: { attackerAmmo: {} } });
  await f.start(); check("con municion no gasta Ammo", a.statuses.Ammo, 3, f.claw.facts(a).ammo, 1);
  [a, b] = pair([gun({ "[M] Recoil": 2 })], { statuses: { Ammo: 2 } }); f = fight(a, b);
  await f.start(); check("Recoil con lo que queda", f.bonus.attacker.attackPower, 1, a.statuses.Ammo, 0);
  [a, b] = pair([["weapon", { "[M] Kickback": -2 }]], { statuses: { Ammo: 1 } }); f = fight(a, b);
  await f.start(); check("Kickback negativo", f.bonus.attacker.attackMax, -1, a.statuses.Ammo, 0);
  [a, b] = pair([gun({ "[R] Burst Fire": 2 })], { statuses: { Ammo: 9 } }); f = fight(a, b);
  await f.start(); await f.end(); check("Burst Fire", v(b, "hp"), 46, v(b, "st"), 26, a.statuses.Ammo, 6);
  [a, b] = pair([gun({ "[R] Energy Cells": 1 })], { statuses: { Charge: 5 } }); f = fight(a, b);
  await f.start(); check("Energy Cells", a.statuses.Charge, 3, f.claw.facts(a).ammo, 1);
  [a, b] = pair([gun({ "[R] Smoke Cartridges [Variant]": 1 })], { statuses: { Smoke: 5 } }); f = fight(a, b);
  await f.start(); check("Smoke Cartridges", a.statuses.Smoke, 3, b.statuses.Smoke, 2);
  [a, b] = pair([gun({ "[R] Focus Fire [Variant]": 1 })], { statuses: { Poise: 5 } }); f = fight(a, b);
  await f.start(); check("Focus Fire", a.statuses.Poise, 3);
  [a, b] = pair([gun({ "[R] Coagulated Bullets [Variant]": 1 })], { statuses: { Bloodfeast: 1 } }, [], { statuses: { Bloodfeast: 4 } }); f = fight(a, b);
  await f.start(); check("Coagulated Bullets usa la reserva de todos", a.statuses.Bloodfeast, 0, b.statuses.Bloodfeast, 2);
  [a, b] = pair([gun(), ["augment", { "Trigger Happy": -1 }]], { statuses: { Ammo: 5 } }); f = fight(a, b);
  await f.start(); check("Trigger Happy", a.statuses.Ammo, 3, f.claw.facts(a).ammo, 1);
  [a, b] = pair([gun(), ["skill", { "[Ammo] Unload Magazine": 2, "[Ammo] Concentrated Fire": 2, "[Ammo] Accuracy by Volume": 3, "[Ammo] Efficient Recycling": 1, Resupply: 1 }]], { statuses: { Ammo: 5 } }); f = fight(a, b);
  await f.start(); check("skills de Ammo", f.bonus.attacker.attackPower, 2, f.bonus.attacker.attackMax, 3, a.statuses.Charge, 3, a.statuses.Ammo, 2);
  await f.end(); check("Unload Magazine y Resupply", v(b, "hp"), 46, a.statuses.Ammo, 5);

  // Hazards
  const said = (positive, n = 1) => ({ name: "x", stack: n, mode: "positive", positive });
  [a, b] = pair([["weapon", {}], ["skill", {}], ["augment", { "Inflict Burn": 2 }]]); f = fight(a, b);
  a.kit[0].system.effects = [said("<p>Apply [N] [[/status Burn]] to the target</p>", 3)]; a.kit[1].system.effects = [said("Inflict [2*N+1] [[/status Burn]] and Gain 5 [[/status Burn]]", 2), said("Inflict 2 [[/status Frostbite]]")];
  await f.start(); check("lo que aplica el ataque", f.claw.facts(a).inflicting.Burn, 10, f.claw.facts(a).inflicting.Frostbite, 2, f.claw.facts(b).inflicting.Burn, 0);
  [a, b] = pair([["weapon", { "[R] Trailblazer": 1 }]]); f = fight(a, b); await f.start();
  check("Trailblazer no hace dano", f.claw.beforeDamage(b, 9, { fromAttack: true }), 0, f.claw.beforeDamage(b, 9, {}), 9, f.claw.beforeDamage(a, 9, { fromAttack: true }), 9);
  [a, b] = pair([["weapon", {}], ["skill", {}]]); f = fight(a, b, { extra: { appliedTool: { name: "Dardo", system: { effects: [{ name: "Lodge", stack: 1, mode: "positive" }, { name: "[Lodge] Flame Funnel", stack: 2, mode: "positive" }] } } } });
  const laid = []; f.sys.hazards = { soon: (step) => step(), place: async (order) => laid.push(order), inside: (who, type) => (type === "Toxic Fumes" ? 1 : 0) };
  await f.start(); await f.end(); await f.proc("Burn", b); await f.proc("Burn", a);
  check("Flame Funnel", laid.length, 1, laid[0].count, 4, laid[0].actor.name, "bueno", laid[0].focus.name, "malo", laid[0].range, 2);
  await f.claw.hooks.statusGained({ actor: b, statusName: "Poison", amount: 4 }); check("Poison ganado en la ronda y estar adentro", f.claw.facts(b).gained.Poison, 4, f.claw.facts(b).inside.Toxic_Fumes, 1, f.claw.facts(b).inside.Red_Mist, 0);
  f.combat.round = 2; check("Poison de otra ronda", f.claw.facts(b).gained.Poison, 0);

  // Maximo de Ammo
  const most = (...kit) => { [a, b] = pair(kit); return fight(a, b).claw.ammoLimit(a); };
  check("maximo de Ammo", most(gun({ "[Ammo] Cylinder": 1 })), 6, most(gun({ "[Ammo] Cylinder": 1 }), gun({ "[R] Internal Magazine": 2 })), 16, most(gun({ "[Ammo] Cylinder": 1 }), gun()), 7, most(["weapon", { "[M] Ballistic (Variant)": 1, "[Ammo] Cylinder": 1 }]), 6);
  check("sin maximo de Ammo", most(gun()), 0, most(["weapon", {}]), 0, most(gun({ "[Ammo] Cylinder": 1, "[R] Energy Cells": 1 })), 0, most(), 0);

  // Reload
  const ways = () => f.claw.reloads(a).map((one) => `${one.single ? "una" : one.amount}/${one.cost}/${one.why ?? "si"}`).join();
  const ready = (kit, sheet, reactions = 3, actions = 1) => { [a, b] = pair(kit, sheet); f = fight(a, b); Object.assign(a.system.attributes, { reactions: { value: reactions }, actions: { value: actions } }); return a.kit[0]; };
  const cylinder = gun({ "[Ammo] Cylinder": 1 });
  let g = ready([cylinder]); check("formas de recargar", ways(), "6/1/si,una/0/si");
  check("Reload", (await f.claw.reload(a, g)).ok, true, a.statuses.Ammo, 6, a.system.attributes.reactions.value, 2, f.sys.log.procs[0].procName, "Discard", f.sys.log.procs[0].binds.amount, 1);
  g = ready([cylinder]); await f.claw.reload(a, g, { single: true });
  check("una bala por turno", a.statuses.Ammo, 1, a.system.attributes.reactions.value, 3, (await f.claw.reload(a, g, { single: true })).ok, false, a.statuses.Ammo, 1);
  f.combat.turn = 7; check("otra bala en otro turno", (await f.claw.reload(a, g, { single: true })).ok, true, a.statuses.Ammo, 2);
  ready([cylinder], { statuses: { Ammo: 6 } }); check("ya llena", /máximo/.test(ways()), true);
  g = ready([gun({ "[R] External Magazine": 2 })], {}, 1, 0); check("sin reacciones", ways(), "20/2/No alcanzan las reacciones", (await f.claw.reload(a, g)).ok, false, a.statuses.Ammo ?? 0, 0);
  check("sin cobrar", (await f.claw.reload(a, g, { pay: false })).ok, true, a.statuses.Ammo, 20, a.system.attributes.reactions.value, 1);
  g = ready([gun({ "[R] External Magazine": 2 })], {}, 1, 1); await f.claw.reload(a, g); check("una accion completa el Discard", a.statuses.Ammo, 20, a.system.attributes.reactions.value, 0, a.system.attributes.actions.value, 0);
  g = ready([gun({ "[R] Internal Magazine": 2 }), ["augment", { "Slight of Hand": 1 }]]); check("Slight of Hand", ways(), "10/1/si,una/0/si");
  ready([gun({ "[R] Big Bore": 3 })]); check("Big Bore", ways(), "2/3/si");
  ready([gun(), ["weapon", { "[M] Ballistic (Variant)": 1 }], gun({ "[Ammo] Cylinder": 1, "[R] Energy Cells": 1 })]); check("sin cargador no hay Reload", ways(), "");

  // Combo
  const combos = async (kit, wins, sheet = {}) => { [a, b] = pair([["weapon", {}], ...kit], { statuses: { Combo: 2 }, ...sheet }); f = fight(a, b); for (const won of wins) { await f.start(); await f.end(won ? a : b); } return a.statuses.Combo; };
  check("Combo sube", await combos([], [1]), 3); check("Combo baja", await combos([], [0]), 1);
  check("Combo hasta 3 por ronda", await combos([], [1, 1, 1, 1]), 5);
  check("Win By Losing", await combos([["augment", { "Win By Losing": 1 }]], [0]), 3);
  check("Persistence", await combos([["skill", { Persistence: 1 }]], [0]), 2);
  check("Steady Defence", await combos([["outfit", { "Steady Defence": 1 }]], [0]), 2);
  check("Pummeling Momentum", await combos([["skill", { "Pummeling Momentum": 2 }]], [1, 1]), 5);

  // Bloodfeast
  [a, b] = pair([["augment", { "Blood Replenisher": 1 }]], { statuses: { Bloodfeast: 9 } }); f = fight(a, b);
  await f.proc("Drink", a, { amount: 8 }); check("Drink y Blood Replenisher", a.statuses.Bloodfeast, 3, f.claw.facts(a).bloodMeals, 1);
  check("Drink sin reserva", await f.proc("Drink", a, { amount: 8 }), false, a.statuses.Bloodfeast, 3);
  [a, b] = pair([["augment", { "Lone Kindred": 1 }]]); f = fight(a, b);
  await f.claw.hooks.statusGained({ actor: a, statusName: "Bloodfeast", amount: 6 }); check("Lone Kindred", a.statuses.Bloodfeast, 3);
  const hungry = async (name, sheet, foe = {}) => { [a, b] = pair(name ? [["augment", { [name]: 1 }]] : [], sheet, [], foe); f = fight(a, b); await f.start(); return f.claw.facts(a).hunger; };
  check("Scorchfield", await hungry("Scorchfield", {}, { statuses: { Burn: 5 } }), 1);
  check("Frozen Blood", await hungry("Frozen Blood", { statuses: { Frostbite: 3 } }), 0);
  check("Primal Bloodthirst", await hungry("Primal Bloodthirst", { statuses: { Frenzy: 4 } }), 1);
  check("Terror And Starvation", await hungry("Terror And Starvation", { statuses: { Terror: 1 } }, { statuses: { Terror: 2 } }), 2);
  await hungry("Electrified Pool", {}); await f.hit(b, 2, { source: "Shock" }); check("Electrified Pool", f.claw.facts(a).hunger, 2);
  await hungry(null, {}); await f.hit(b, 3, { source: "Bleed" }); check("Hunger comun", f.claw.facts(a).hunger, 1);
  await f.end(); check("se olvida al terminar el clash", f.claw.facts(a).hunger, 0);

  // Dano y curacion
  const burnt = async (augments, amount, options, requested, sheet = {}) => { [a, b] = pair([["augment", augments]], sheet); f = fight(a, b); await f.start(); await f.hit(a, amount, options, requested); return a; };
  check("Restorative Warmth", v(await burnt({ "Restorative Warmth": 1 }, 4, { source: "Burn" }, 7, { hp: 20 }), "hp"), 23);
  check("Restorative Cold", v(await burnt({ "Restorative Cold": 1 }, 4, { source: "Frostbite" }, 6, { st: 20 }), "st"), 22);
  check("Restorative Conviction", v(await burnt({ "Restorative Conviction": 1 }, 1, { source: "Frenzy", pool: "sp" }, 9, { sp: 10 }), "sp"), 15);
  check("Cauterized Wound", (await burnt({ "Cauterized Wound": 1 }, 4, { source: "Burn" }, 7)).statuses["Healing Efficiency"], 3);
  check("Hysteric Flesh", v(await burnt({ "Hysteric Flesh": 1 }, 0, { source: "Frenzy", pool: "sp" }, 5, { st: 20 }), "st"), 25);
  check("Hysteric Flesh con dano", v(await burnt({ "Hysteric Flesh": 1 }, 1, { source: "Frenzy", pool: "sp" }, 5, { st: 20 }), "st"), 20);
  check("Afterburn", (await burnt({ Afterburn: 1 }, 7, { source: "Burn" })).statuses.Smoke, 3);
  check("Blood is Fuel", (await burnt({ "Blood is Fuel": 1 }, 7, { source: "Bleed" })).statuses.Charge, 3);
  check("Blood is Fuel (Variant)", (await burnt({ "Blood is Fuel (Variant)": 1 }, 7, { source: "Bleed" })).statuses.Charge, 2);
  await burnt({ "Useless!": 2 }, 0, { fromAttack: true, attacker: "Actor.malo" }, 5); check("Useless!", b.statuses.Terror, 2, a.statuses.Terror, undefined);
  check("Useless! negativo", (await burnt({ "Useless!": -2 }, 3, { fromAttack: true }, 5)).statuses.Terror, 2);
  const seen = async (name, source, gaps = {}, amount = 4) => { [a, b] = pair([["augment", { [name]: 2 }]]); f = fight(a, b, { gaps }); await f.start(); await f.hit(b, amount, { source }); return a.statuses; };
  check("Volt Absorber", (await seen("Volt Absorber", "Shock")).Charge, 6); check("Volt Absorber lejos", (await seen("Volt Absorber", "Shock", { malo: 4 })).Charge, undefined);
  check("Blood is Fixed", (await seen("Blood is Fixed", "Bleed")).Charge, 2);
  check("Endless Spring", (await seen("Endless Spring of Blood", "Bleed")).Bloodfeast, 2); check("Endless Spring con poco", (await seen("Endless Spring of Blood", "Bleed", {}, 1)).Bloodfeast, undefined);
  check("Your Pain Fuels Us", (await seen("Your Pain Fuels Us", "Terror")).Charge, 2);
  check("Power Vacuum", (await seen("Power Vacuum", "Critical", {}, 9)).Charge, 9);
  await seen("Open Arteries", "Devastation", {}, 11); check("Open Arteries", b.statuses.Bleed, 8);
  [a, b] = pair([["augment", { Paramedic: 1 }]]); const friend = new Holder("bueno2"); f = fight(a, b, { others: [friend] });
  for (let i = 0; i < 2; i++) await f.hit(friend, 3, { fromAttack: true }); check("Paramedic", a.statuses["Healing Efficiency"], 2);
  [a, b] = pair([], { statuses: { Style: 5 } }); f = fight(a, b);
  await f.hit(a, 3, { fromAttack: true, attacker: "Actor.malo" }); check("Style pasa a quien pega", a.statuses.Style, 0, b.statuses.Style, 2);
  [a, b] = pair([["augment", { "Kinetic Dynamo": 1, "Electroshock Therapy": 1, "Steam Engine": 1 }]]); f = fight(a, b);
  await f.claw.hooks.statusGained({ actor: a, statusName: "Tremor", amount: 5 }); check("Kinetic Dynamo", a.statuses.Charge, 2);
  await f.claw.hooks.statusGained({ actor: a, statusName: "Healing Inefficiency", amount: 5 }); check("Electroshock Therapy", a.statuses.Charge, 7);
  await f.claw.hooks.statusLost({ actor: a, statusName: "Smoke", amount: 5 }); check("Steam Engine", a.statuses.Charge, 9);

  const cure = async (kit, { sheet = {}, to = "ally", amount = 5, answers = ["use8"], stacks = 8, ...options } = {}) => {
    [a, b] = pair(kit, { statuses: { "Healing Efficiency": stacks }, ...sheet }); const ally = new Holder("bueno2", { hp: 10, statuses: options.bad ? { "Healing Inefficiency": options.bad } : {} });
    f = fight(a, b, { others: [ally], answers }); await f.start();
    const target = to === "ally" ? ally : a;
    return { ally, amount: await f.claw.beforeHeal(target, amount, { op: "heal", pool: "hp", healer: a }) };
  };
  const skill = (effects) => [["skill", effects]];
  g = await cure([]); check("Healing Efficiency", g.amount, 13, a.statuses["Healing Efficiency"], 0);
  g = await cure([], { answers: ["keep"] }); check("Healing Efficiency guardada", g.amount, 5, a.statuses["Healing Efficiency"], 8);
  g = await cure([["augment", { "Long-term Treatment": 1 }]], { answers: ["use4"] }); check("Long-term Treatment", g.amount, 9, a.statuses["Healing Efficiency"], 4);
  g = await cure([["augment", { "Flesh Behemoth": 1 }]], { stacks: 10, answers: ["use10"] }); check("Flesh Behemoth", g.amount, 15, a.statuses.Frenzy, 2);
  g = await cure(skill({ "Hex Reconstruction": 2 })); check("Hex Reconstruction", g.amount, 17, g.ally.statuses.Ruin, 2);
  g = await cure(skill({ "I Will Put You Back Together": 1 }), { sheet: { statuses: { Terror: 3, "Healing Efficiency": 8 } } }); check("I Will Put You Back Together", g.amount, 16, g.ally.next.Terror, 3);
  g = await cure(skill({ Kritzkrieg: 1 })); check("Kritzkrieg", g.ally.statuses.Critical, 2);
  g = await cure(skill({ Vaccinator: 1 }), { answers: ["use8", "slash"] }); check("Vaccinator", g.ally.statuses["Slash Protection"], 4);
  g = await cure(skill({ "Strength Stimulants": 2, "Endurance Stimulants": -1 })); check("Stimulants", g.ally.next.Strength, 2, g.ally.next.Disarm, 1);
  g = await cure(skill({ "Personal Trainer": 1 })); check("Personal Trainer", g.amount, 0, v(g.ally, "st"), 30);
  g = await cure(skill({ "Übercharge": 1 })); check("Übercharge", g.amount, 0, g.ally.next.Protection, 4, g.ally.next["Stagger Protection"], 4);
  g = await cure(skill({ Overheal: 1 })); check("Overheal", g.amount, 0, temp(g.ally, "hp"), 13);
  g = await cure(skill({ Therapist: 1 })); check("Therapist", g.amount, 0);
  g = await cure(skill({ Incision: -2 })); check("Incision", g.ally.statuses.Bleed, 2);
  g = await cure(skill({ "Plagued Doctor": 1 }), { sheet: { statuses: { Poison: 6, "Healing Efficiency": 8 } } }); check("Plagued Doctor", g.amount, 13, g.ally.statuses.Poison, 3);
  g = await cure(skill({ Sedative: 1, "Muscle Decay": 2, "Bone Decay": 1, "Smelling Salts": 1 }), { stacks: 0, bad: 8 });
  check("Healing Inefficiency", g.ally.next.Bind, 1, g.ally.next.Feeble, 2, g.ally.next.Disarm, 1, g.ally.next.Haste, 1);
  g = await cure(skill({ "Emetogenic Medication": 1 }), { stacks: 0, bad: 8 }); check("Emetogenic Medication", v(g.ally, "st"), 26, g.ally.statuses["Healing Inefficiency"], 0);
  g = await cure(skill({ "Psychedelic Drug": 1 }), { stacks: 0, bad: 8 }); check("Psychedelic Drug", v(g.ally, "sp"), 18);
  g = await cure([["augment", { "Flesh Decay": 1, Reclaim: 1 }]], { stacks: 0, bad: 8, sheet: { hp: 20 } }); check("Flesh Decay y Reclaim", g.ally.statuses.Fragile, 4, v(a, "hp"), 22);
  g = await cure([["augment", { Triage: 1 }]], { to: "self", amount: 2, sheet: { statuses: { "Healing Inefficiency": 8 } } }); check("Triage", v(g.ally, "hp"), 13);
  g = await cure([["augment", { "Healing Inefficiency Resistance": 3 }]], { to: "self", amount: 5, sheet: { statuses: { "Healing Inefficiency": 8 } } }); check("Healing Inefficiency Resistance", g.amount, 8);

  // Rhythm, Prescript y lo que queda del clash
  [a, b] = pair([], { statuses: { Rhythm: 2 } }, [], { statuses: { Rhythm: 2 } });
  const listener = new Holder("bueno2", { hp: 20, st: 20, sp: 10 }, [["augment", { "Rhythmic Entrainment - Heart": 1, "Rhythmic Entrainment - Muscles": 1, "Rhythmic Entrainment - Mind": 1 }]]);
  f = fight(a, b, { others: [listener] }); await f.start();
  check("Rhythmic Entrainment", v(listener, "hp"), 22, v(listener, "st"), 22, v(listener, "sp"), 11, f.claw.facts(a).resonance, 1, f.claw.facts(a).resonances, 1);
  [a, b] = pair([["skill", {}], ["augment", { "Prescript Taker": 1 }], ["outfit", { "Prescript-Woven Fabric": 1 }]]); f = fight(a, b, { dice: [1] });
  f.combat.combatants = [a, b].map((actor) => ({ actor })); await f.claw.gm.newRound(f.combat);
  check("Prescript Taker elige", a.statuses.Prescript, 1, f.claw.facts(b).prescript, 1);
  await f.start(); check("Prescript cumplido", a.statuses.Unlock, 1, a.statuses.Prescript, 2, temp(a, "hp"), 4);
  await f.start(); check("Prescript una vez por ronda", a.statuses.Unlock, 1);
  f.combat.round = 2; await f.claw.gm.newRound(f.combat); check("cumplido, sin castigo", a.statuses["Karmic Consequence"], undefined);
  f.combat.round = 3; await f.claw.gm.newRound(f.combat); check("no cumplido", a.statuses["Karmic Consequence"], 1);
  [a, b] = pair([["skill", {}], ["augment", { "Feedback Loop": 1, "Commander’s Mark": 1 }]], {}, [], { statuses: { "Mark [Analysis]": 1 } }); f = fight(a, b);
  await f.start(); await f.claw.hooks.statusLost({ actor: a, statusName: "Charge", amount: 8 }); await f.end(); check("Feedback Loop y Commander's Mark", a.statuses.Charge, 4, a.statuses.Poise, 1);

  // Lodge
  const tool = Object.assign(makeItem("Clavo", "tool", none), { system: { effects: [{ name: "Lodge" }, { name: "[Lodge] Inflict Burn", stack: 2 }, { name: "[Lodge] Regen HP", stack: 1 }] } });
  [a, b] = pair([["weapon", {}]], {}, [], { hp: 20 }); f = fight(a, b, { extra: { appliedTool: tool } }); f.combat.combatants = [{ actor: b }];
  await f.start(); await f.end(); check("Lodge", b.statuses.Lodge, 1, b.statuses.Burn, 2, v(b, "hp"), 21);
  for (const round of [2, 3, 4]) { f.combat.round = round; await f.claw.gm.newRound(f.combat); } check("Lodge dura 3 rondas mas", b.statuses.Lodge, 0, b.statuses.Burn, 8);
  await f.end(b); check("Lodge no se clava al perder", b.statuses.Lodge, 0);
  [a, b] = pair([["weapon", { Truestrike: 1 }]]); f = fight(a, b, { extra: { appliedTool: tool } }); await f.start(); await f.end(b); check("Truestrike", b.statuses.Lodge, 1);
  [a, b] = pair([["weapon", {}], ["skill", { "Spiteful Retribution": 1 }]]); f = fight(a, b, { extra: { appliedTool: tool } }); await f.start(); await f.end(b); check("Spiteful Retribution", b.statuses.Lodge, 1);
  [a, b] = pair([["weapon", {}]], {}, [["outfit", { "Thick Plates": 1 }]]); f = fight(a, b, { extra: { appliedTool: tool } });
  await f.start(); await f.end(); check("Thick Plates", b.statuses.Lodge, undefined); await f.start(); await f.end(); check("Thick Plates solo la primera", b.statuses.Lodge, 1);
  [a, b] = pair([["weapon", {}]], {}, [["outfit", { "Tearaway Fabric": -1 }]]); f = fight(a, b, { extra: { appliedTool: tool } });
  await f.start(); await f.end(); check("Tearaway Fabric", b.statuses.Burn, 4);
  const bullet = Object.assign(makeItem("Bala", "tool", none), { system: { effects: [{ name: "Lodged Bullets" }, { name: "[Lodge] Inflict Burn", stack: 2 }] } });
  [a, b] = pair([gun()]); f = fight(a, b, { extra: { appliedTool: bullet, attackerAmmo: {} } }); f.combat.combatants = [{ actor: b }];
  await f.start(); await f.end(); check("Lodged Bullets esperan", b.statuses.Lodge, 1, b.statuses.Burn, undefined);
  f.combat.round = 2; await f.claw.gm.newRound(f.combat); check("Lodged Bullets actuan", b.statuses.Burn, 2);

  // Procs que piden los scripts
  const crowd = (options = {}) => { [a, b] = pair([["augment", { "Best Choice": 1 }]], { hp: 20, statuses: { Frenzy: 6, "Healing Efficiency": 2 } }); const near = new Holder("malo2"); const ally = new Holder("bueno2", { statuses: { Rhythm: 1, "Healing Efficiency": 3 } }); const last = new Holder("bueno3"); f = fight(a, b, { others: [near, ally, last], ...options }); return { near, ally, last }; };
  let c = crowd({ gaps: { malo2: 5 } }); await f.proc("Area", b, { range: 2, foes: 1, center: 1, Burn: 3 }); check("Area por distancia", b.statuses.Burn, 3, c.near.statuses.Burn, undefined, c.ally.statuses.Burn, undefined);
  c = crowd(); await f.proc("Area", a, { range: 9, friends: 1, pick: 2, without: 1, Rhythm: 1 }); check("Area sin quienes ya lo tienen", c.last.statuses.Rhythm, 1, c.ally.statuses.Rhythm, 1);
  c = crowd({ answers: ["pick1"] }); await f.proc("Area", a, { range: 9, foes: 1, pick: 1, Bind: 2, nextRound: 1 }); check("Area elige", b.next.Bind, undefined, c.near.next.Bind, 2);
  c = crowd({ answers: ["pick1"] }); await f.proc("Pool", a, { Healing_Efficiency: 1 }); check("Heroes Never Die", c.last.statuses["Healing Efficiency"], 5, a.statuses["Healing Efficiency"], 0, c.ally.statuses["Healing Efficiency"], 0);
  c = crowd({ answers: ["pick0"] }); await f.proc("SpreadTruth", a, { amount: 1 }); check("Spread Truth", a.statuses.Frenzy, 2, b.next.Frenzy, 4);
  c = crowd(); await f.start(); await f.proc("Discard", a, { amount: 2 }); check("Discard y Best Choice", v(a, "hp"), 28, f.claw.facts(a).discarded, 2);
  await f.proc("Force", b, { squares: 3, hurt: 0 }); check("Force", f.sys.log.pushes[0].squares, 3, f.sys.log.pushes[0].damage, false, f.sys.log.pushes[0].from === a, true);
  c = crowd({ boi: true }); await f.start(); await f.proc("Force", b, { squares: 3 }); check("Force con Boi's activo lo hace boi.js", f.sys.log.pushes.length, 0);
  c = crowd(); f.claw.hooks.tokenMoved({ actor: a, moved: { squares: 4 } }); check("casillas recorridas", f.claw.facts(a).moved, 4);
  f.combat.round = 2; check("casillas de la ronda anterior", f.claw.facts(a).moved, 0, f.claw.facts(a).movedLast, 4);

  // La defensa elegida se sabe antes de los scripts de [On Clash Start]
  [a, b] = pair(); f = fight(a, b); const early = { bonuses: { attacker: {}, defender: {} } };
  f.claw.hooks.actorAction({ actor: a, clash: early, attacker: a, defender: b, kind: "attack" }); check("todavia sin defensa", f.claw.facts(a).guarded, 0, f.claw.facts(a).attacking, 1);
  f.claw.hooks.actorAction({ actor: b, clash: early, attacker: a, defender: b, kind: "evade" }); check("defensa declarada", f.claw.facts(a).guarded, 1, f.claw.facts(b).reactingWith, "evade", f.claw.facts(b).attacking, 0);

  // Action Skills
  [a, b] = pair([["skill", { "[AS] Rally": 1 }, { lightCost: 2 }]], { light: 3 }); f = fight(a, b, { answers: ["use"] }); a.kit[0].actor = a;
  check("Action Skill", await f.claw.useActionSkill(a.kit[0], [b]), true, v(a, "light"), 1, f.sys.log.used.length, 1);
  check("Action Skill sin Light", await f.claw.useActionSkill(a.kit[0], [b]), false, f.sys.log.used.length, 1);
  return `overclaw.js: ${cases} casos correctos`;
}

/** Reglas de los Hazards sobre un mapa simulado: cada zona es una lista de casillas "i,j". */
async function testHazards(failures, { load }) {
  const { HAZARDS, THROWN, createHazards, gap, shapeCells } = await load("hazards.js");
  let cases = 0;
  const check = (label, ...pairs) => { cases++; compare(failures, `hazards.js, ${label}`, pairs); };
  const cells = (text) => text.split(" ").filter(Boolean).map((one) => { const [i, j] = one.split(",").map(Number); return { i, j }; });
  const names = (list) => list.map(({ i, j }) => `${i},${j}`).sort().join(" ");
  const zone = (type, where, extra = {}) => ({ id: `${type}-${where}`, type, die: "", value: 0, cap: 0, mends: "", by: "", combat: "c", until: 0, immune: [], top: 1, cells: cells(where), ...extra,
    has(cell, at) { return at.elevation >= 0 && at.elevation < this.top && this.cells.some((c) => c.i === cell.i && c.j === cell.j); } });
  /** Personaje con un token en "at", y las zonas del mapa. picks: lo que marca cada vez que se le pide. */
  const set = (kit, zones, { at = "0,0", dice = [], picks = [], on = ["overclaw"], others = [], sheet = {}, combat = { id: "c", round: 1, turn: 0 }, ...options } = {}) => {
    const a = new Holder("bueno", sheet, kit);
    for (const item of a.kit) item.system.equipped = true;
    const token = { uuid: "T", at: { cells: cells(at), elevation: 0, level: null } };
    const base = fakeTools({ all: [a, ...others], combat, ...options });
    const log = { ...base.log, reports: [], made: [], picked: [], formulas: [], renewed: [] };
    let move = 0;
    const hz = createHazards("m", { ...base, tokenOf: (one) => (one === a ? token : null), isOn: (id) => on.includes(id), zones: () => zones, standing: (t) => t.at,
      dice: async (formula) => { log.formulas.push(formula); return { total: dice.shift() ?? 1 }; }, report: async (actor, lines) => { log.reports.push(lines); },
      pick: async (order) => { log.picked.push(order); return picks.length ? cells(picks.shift() ?? "") : null; },
      create: async (order) => { log.made.push({ ...order, where: names(order.cells) }); return true; }, renew: async (order) => { log.renewed.push(order); return true; } });
    const walk = (...steps) => hz.moved({ actor: a, token, move: ++move, path: steps.map((s) => (typeof s === "string" ? { cells: cells(s), elevation: 0, level: null } : s)) });
    return { a, hz, log, walk, combat, token, base };
  };
  const line = "0,1 0,2 0,3";

  // Movimiento
  let t = set([], [zone("Exposed Fire", line)], { dice: [11, 2] });
  await t.walk("0,0", "0,1", "0,2", "0,3", "0,4");
  check("una vez por casilla", t.log.formulas.join(), "1d6 + 1d6 + 1d6", t.a.statuses.Burn, 11, t.log.reports.join(), "Exposed Fire: 3 casillas, 11 Burn.");
  await t.walk("0,4", "0,3", "0,2"); check("las ya pisadas no repiten en el turno", t.a.statuses.Burn, 11, t.log.reports.length, 1);
  t.combat.turn = 1; await t.walk("0,2", "0,3"); check("en otro turno si", t.a.statuses.Burn, 13);
  t = set([], [zone("Exposed Fire", line)], { combat: null, dice: [1, 1] });
  await t.walk("0,0", "0,1"); await t.walk("0,1", "0,0", "0,1"); check("fuera de combate, por arrastre", t.a.statuses.Burn, 2);
  t = set([], [zone("Exposed Fire", line)]); await t.walk("0,0", "0,4"); check("teletransporte: solo la llegada", t.log.reports.length, 0);
  t = set([], [zone("Exposed Fire", line)]); await t.walk({ cells: cells("0,0"), elevation: 5 }, { cells: cells("0,1"), elevation: 5 }); check("volando no toca", t.log.reports.length, 0);
  await t.walk({ cells: cells("0,1"), elevation: 5 }, { cells: cells("0,1"), elevation: 0 }); check("al bajar si", t.a.statuses.Burn, 1);
  t = set([], [zone("Exposed Fire", "0,2 1,2 0,3 1,3")]); await t.walk("0,0 0,1 1,0 1,1", "0,1 0,2 1,1 1,2", "0,2 0,3 1,2 1,3"); check("token de 2x2: una por paso", t.log.formulas.join(), "1d6 + 1d6");
  t = set([], [zone("Exposed Fire", line), zone("Exposed Fire", line, { die: "1d4" }), zone("Broken Glass", "0,1")], { dice: [2, 5] });
  await t.walk("0,0", "0,1"); check("mismo tipo encimado cuenta una vez, distintos los dos", t.a.statuses.Burn, 2, t.a.statuses.Bleed, 5, t.log.reports.length, 1);
  t = set([], [zone("Exposed Fire", line, { immune: ["Actor.bueno"] })]); await t.walk("0,0", "0,1"); await t.hz.turnEnded(t.a); check("inmune", t.log.reports.length, 0);
  t = set([], [zone("Net Trap", "0,1")], { dice: [4] }); await t.walk("0,0", "0,1"); check("Net Trap llega despues", t.a.next.Bind, 4, t.a.statuses.Bind, undefined);
  t = set([], [zone("Toxic Fumes", "0,1")], { on: [] }); await t.walk("0,0", "0,1"); check("los de overCLAW necesitan ese homebrew", t.log.reports.length, 0, t.hz.available().includes("Toxic Fumes"), false, t.hz.available().includes("Exposed Fire"), true);
  t = set([], [zone("Difficult Terrain", "0,1"), zone("Thick Fog", "0,1 0,2")]); await t.walk("0,0", "0,1", "0,2"); check("terreno no avisa, la niebla una vez", t.log.reports.length, 1, t.log.reports[0].length, 1);

  // Fin de turno
  t = set([], [zone("Exposed Fire", "0,0 0,1"), zone("Exposed Fire", "0,0")], { at: "0,0 0,1", dice: [3] }); await t.hz.turnEnded(t.a);
  check("terminar adentro: una vez por tipo", t.a.statuses.Burn, 3, t.log.formulas.join(), "1d6");
  t = set([], [zone("The Spotlight", line, { cap: 8 })], { at: "0,3" }); await t.walk("0,0", "0,1", "0,2", "0,3"); await t.hz.turnEnded(t.a);
  check("The Spotlight: tope por ronda", t.a.statuses.Style, 8, /sin efecto/.test(t.log.reports[1]), true);
  t.combat.round = 2; await t.hz.turnEnded(t.a); check("The Spotlight: otra ronda", t.a.statuses.Style, 12);
  t = set([], [zone("Concert", line)]); await t.walk("0,0", "0,1", "0,2"); check("Concert: 1st Movement", t.a.statuses.Rhythm, 1);
  const friend = new Holder("amigo");
  t = set([], [zone("Wild Thicket", "0,1 1,1 0,3", { mends: "1d6", by: "Actor.amigo" })], { others: [friend], dice: [7], sheet: { hp: 20 } }); await t.hz.turnEnded(t.a);
  check("Natural Symphony cura por casilla pegada", t.log.formulas.join(), "1d6 + 1d6", t.a.system.attributes.hp.value, 27);

  // Efectos que los cambian
  t = set([["augment", { "Careful Footwork [Meager]": 1 }]], [zone("Exposed Fire", "0,0 0,1")]); await t.walk("0,2", "0,1"); await t.hz.turnEnded(t.a);
  check("Careful Footwork", t.log.formulas.join(), "1d4,1d6", t.hz.ignoresTerrain(t.a, []), true);
  const boots = async (name, rank) => { const c = set([["tool", {}, { rank }]], [zone("Broken Glass", line)]); c.a.kit[0].name = name; await c.walk("0,0", "0,1", "0,2"); return c.a.statuses.Bleed ?? 0; };
  check("Heavy Duty Boots", await boots("Heavy Duty Boots T1/T2", 1), 2, await boots("Heavy Duty Boots T1/T2", 2), 0, await boots("Botas", 1), 1);

  // Tear Gas y Cleansing Gas
  t = set([], [zone("Tear Gas", "0,0", { value: 2 })]); let clash = { bonuses: { attacker: {}, defender: { blockPower: 1 } } };
  t.hz.clashStarted({ side: "defender", clash, defender: t.a }); t.hz.clashStarted({ side: "attacker", clash, attacker: t.a, defender: t.a });
  check("Tear Gas resta a las reacciones", clash.bonuses.defender.blockPower, -1, clash.bonuses.defender.evadePower, -2, clash.bonuses.defender.attackPower, -2, Object.keys(clash.bonuses.attacker).length, 0);
  t = set([], [zone("Cleansing Gas", "0,1 0,2", { value: 2 })], { dice: [6, 14], sheet: { st: 30 } }); t.a.system.abilities.for = { value: 1 };
  await t.walk("0,0", "0,1", "0,2"); check("Cleansing Gas al entrar", t.log.formulas.join(), "2d6 - 1,4d6", t.a.system.attributes.st.value, 16);
  await t.walk("0,2", "0,3", "0,2"); check("Cleansing Gas una vez por turno", t.log.formulas.length, 2);
  t = set([], [zone("Cleansing Gas", "0,0")], { dice: [8, 5] }); await t.hz.turnStarted(t.a); check("Cleansing Gas al empezar el turno", t.log.formulas[1], "2d6", (await t.walk("0,1", "0,0"), t.log.formulas.length), 2, t.hz.longStagger(t.a), true, t.hz.inside(t.a, "Cleansing Gas"), 1);
  t = set([], [zone("Cleansing Gas", "0,0")], { dice: [10] }); await t.hz.turnStarted(t.a); check("Cleansing Gas con Success", t.log.formulas.length, 1);

  // Vencimiento
  t = set([], [zone("Exposed Fire", "0,0", { until: 1 })], { combat: { id: "c", round: 2, turn: 0 }, dice: [4, 4] });
  await t.walk("0,1", "0,0"); await t.hz.turnEnded(t.a, 2); check("vencido no aplica", t.log.reports.length, 0, t.hz.inside(t.a, "Exposed Fire"), 0);
  await t.hz.turnEnded(t.a, 1); check("el ultimo turno de su ronda si", t.a.statuses.Burn, 4);
  const timed = [zone("Exposed Fire", "0,0", { until: 2 }), zone("Broken Glass", "0,0"), zone("Wild Thicket", "0,0", { until: 1, combat: "otro" })];
  const due = (round, over) => t.hz.expired(timed, { id: "c", round }, over).map((z) => z.type).join();
  check("vencen al pasar su ultima ronda", due(2), "", due(3), "Exposed Fire", due(1, true), "Exposed Fire");

  // Formas
  const one = cells("5,5");
  check("formas", shapeCells("radius", 3, { from: one }).length, 49, shapeCells("cross", 3, { from: one }).length, 12, names(shapeCells("square", 2, { at: one[0] })), "5,5 5,6 6,5 6,6", names(shapeCells("square", 3, { at: one[0] })), names(shapeCells("radius", 1, { at: one[0] })),
    names(shapeCells("line", 3, { from: one, at: { i: 5, j: 9 } })), "5,6 5,7 5,8", names(shapeCells("line", 2, { from: one, at: { i: 3, j: 7 } })), "3,7 4,6", gap({ i: 7, j: 6 }, one), 2);

  // proc Hazard
  const run = async (c, binds, focus = c.a) => { c.hz.fromProc({ proccer: c.a, focus, proc: { binds }, sourceItem: { name: "Skill" } }); await c.hz.soon(() => null); };
  t = set([], [], { picks: ["0,1 0,2"] }); await run(t, { squares: 4, range: 2, rounds: 2, Exposed_Fire: 1 });
  check("proc Hazard con casillas a eleccion", t.log.picked[0].count, 4, t.log.picked[0].range, 2, t.log.made[0].type, "Exposed Fire", t.log.made[0].until, 2, t.log.made[0].combat, "c", t.log.made[0].where, "0,1 0,2", t.log.said[0], "Skill: 2 casillas de Exposed Fire hasta el fin de la ronda 2.");
  t = set([], []); await run(t, { radius: 1, rounds: 2, Difficult_Terrain: 1, immune: 1 }); check("proc Hazard con radio", t.log.picked.length, 0, t.log.made[0].cells.length, 9, t.log.made[0].immune.join(), "Actor.bueno");
  t = set([], [], { answers: ["type1", null], picks: ["0,1"] }); await run(t, { squares: 2, range: 1, Exposed_Fire: 1, Broken_Glass: 1 }); check("proc Hazard con tipo a eleccion", t.log.made.map((m) => m.type).join(), "Broken Glass", t.log.asked.length, 2);
  t = set([], [], { on: [] }); await run(t, { squares: 2, Toxic_Fumes: 1 }); check("proc Hazard sin overCLAW", t.log.made.length, 0);
  t = set([], []); let wrong = ""; try { t.hz.fromProc({ proccer: t.a, focus: t.a, proc: { binds: { squares: 1, Fuego: 1 } } }); } catch (error) { wrong = error.message; } check("proc Hazard con un tipo que no existe", /Fuego/.test(wrong), true);
  t = set([], [zone("Exposed Fire", "0,0", { until: 3 })], { combat: { id: "c", round: 3, turn: 0 } }); await run(t, { renew: 2, Exposed_Fire: 1 }); check("estirar los que ya estan", t.log.renewed[0].until, 5);
  t = set([], []); await run(t, { renew: 2, Exposed_Fire: 1 }); check("nada que estirar", t.log.renewed.length, 0);

  // Objetos y municion
  const items = JSON.parse(fs.readFileSync(path.join(SRC, "overclaw", "items.json"), "utf8"));
  check("objetos del compendio", Object.keys(THROWN).filter((name) => !items.some((i) => i.name === name)).join(), "", Object.values(THROWN).every((x) => HAZARDS[x.type]), true);
  for (const { name, description } of items.filter((i) => /Grenade - Rank|Molotov/.test(i.name) && THROWN[i.name])) {
    const text = description.replace(/<[^>]+>/g, " ");
    const x = THROWN[name];
    check(name, `${x.size}x${x.size}`, /The (\dx\d) area/i.exec(text)[1], x.rounds, Number(/lingers for (\d) Rounds/.exec(text)[1]), new RegExp(x.type).test(text), true, x.die ?? "1d6", /inflicts (1d\d)/.exec(text)?.[1] ?? "1d6", x.value ?? 0, Number(/a -(\d) to all/.exec(text)?.[1] ?? 0));
  }
  t = set([], [], { picks: ["0,1"] }); t.a.system.abilities.jus = { value: 2 }; await t.hz.toolUsed({ actor: t.a, item: { name: "Frost Grenade - Rank 1" } });
  check("usar una granada", t.log.picked[0].range, 5, t.log.picked[0].size, 3, t.log.picked[0].shape, "square", t.log.made[0].die, "1d4", t.log.made[0].until, 3);
  t = set([], [], { on: [], picks: ["0,1"] }); await t.hz.toolUsed({ actor: t.a, item: { name: "Molotov Cocktail (rank 0)" } }); check("granada sin overCLAW", t.log.made.length, 0);
  const shoot = async (kit, ammoName, options = {}) => {
    const c = set(kit, [], options); const ammo = ammoName ? Object.assign(makeItem(ammoName, "ammunition", c.a), { uuid: "Item.bala" }) : null;
    const payload = { attacker: c.a, defender: new Holder("malo"), attackerItem: c.a.kit[0], attackerSkill: c.a.skill(), clash: { attackerRoll: 10, bonuses: {} } };
    c.hz.clashStarted({ ...payload, side: "attacker", attackerAmmo: ammo }); c.hz.clashResolved({ ...payload, winner: c.a }); await c.hz.soon(() => null); return c;
  };
  t = await shoot([["weapon", { "[R] Trailblazer": 1 }]], "Quake Ammo", { picks: ["0,1 0,2 0,3"] }); check("Trailblazer", t.log.picked[0].size, 3, t.log.picked[0].shape, "line", t.log.made[0].type, "Unstable Ground");
  t = await shoot([["weapon", {}, { range: 6 }]], "Hazard Ammo", { answers: ["type2"], picks: ["0,1"] }); check("Hazard Ammo", t.log.picked[0].size, 2, t.log.picked[0].range, 6, t.log.made[0].type, "Broken Glass");
  const over = { sheet: { statuses: { Overcharge: 5 } }, answers: ["yes", "type0"], picks: ["0,1 1,1 1,0 0,2"] };
  t = await shoot([["weapon", {}], ["skill", { "Overcharge - Charge Byproducts": 2 }]], null, over); check("Charge Byproducts", t.log.picked[0].count, 4, t.a.statuses.Overcharge, 3, t.log.made[0].immune.length, 1);

  // Acciones
  t = set([["augment", { "Status Quo Rank 2": 1 }]], [], { sheet: { statuses: { Burn: 7, Smoke: 2 } }, answers: ["Burn"], picks: ["0,1 0,2"] });
  let [act] = t.hz.actionsOf(t.a); await act.execute(); check("Status Quo", act.cost, 1, t.a.statuses.Burn, 1, t.log.picked[0].count, 2, t.log.picked[0].range, 3, t.log.made[0].immune.length, 1, /Hacen falta 3/.test(t.hz.actionsOf(t.a)[0].why), true);
  t = set([["augment", { "Center of Attention": 1 }]], [], { picks: ["0,1"] });
  [act] = t.hz.actionsOf(t.a); await act.execute(); check("Center of Attention", t.log.made[0].cap, 8, t.log.made[0].until, 0, /Ya se us/.test(t.hz.actionsOf(t.a)[0].why), true);
  t = set([["augment", { "Rampant Growth [Minor]": 1 }]], [], { answers: ["yes"] }); t.a.system.abilities.jus = { value: -1 };
  await t.hz.dashed(t.a); await t.walk("0,0", "0,1", "0,2", "0,3"); await t.walk("0,3", "0,4"); check("Rampant Growth", t.log.made.map((m) => m.where).join("/"), "0,0 0,1");

  return `Hazards: ${cases} casos correctos`;
}

/** hazard-map.js: casillas de un token, pedidos de jugadores, vencimiento y costo de terreno. */
async function testHazardMap(failures, { load }) {
  const { createHazardMap } = await load("hazard-map.js");
  const old = { CONFIG: globalThis.CONFIG, CONST: globalThis.CONST, foundry: globalThis.foundry, game: globalThis.game, fromUuid: globalThis.fromUuid, canvas: globalThis.canvas };
  try {
    const TYPE = "m.hazard";
    const terrain = (effects) => effects.reduce((n, e) => n * e.difficulty, 1);
    globalThis.CONST = { REGION_VISIBILITY: { ALWAYS: 2 }, REGION_EVENTS: {} };
    globalThis.canvas = { ready: false };
    globalThis.CONFIG = { RegionBehavior: { dataModels: {}, typeLabels: {}, typeIcons: {} }, Token: { movement: { TerrainData: class { static resolveTerrainEffects(effects) { return terrain(effects); } } } }, queries: {} };
    class Field { constructor(...args) { this.args = args; } }
    globalThis.foundry = { data: { fields: { StringField: Field, NumberField: Field, SetField: Field }, regionBehaviors: { RegionBehaviorType: class {} } } };
    const grid = { isSquare: true, sizeX: 100, sizeY: 100, distance: 1, getOffset: ({ x, y }) => ({ i: Math.floor(y / 100), j: Math.floor(x / 100) }), getCenterPoint: ({ i, j }) => ({ x: j * 100 + 50, y: i * 100 + 50 }) };
    const scene = { id: "s", grid, tokens: new Map(), regions: new Set() };
    const makeRegion = (data) => {
      const region = { ...data, levels: new Set(data.levels), deleted: false, async delete() { scene.regions.delete(region); },
        testPoint: ({ x, y, elevation }) => elevation >= data.elevation.bottom && elevation < data.elevation.top && data.shapes[0].offsets.some((o) => o.j === Math.floor(x / 100) && o.i === Math.floor(y / 100)) };
      region.behaviors = new Map(data.behaviors.map((b, i) => { const one = { id: `b${i}`, ...b, system: { ...b.system, immune: new Set(b.system.immune) }, async update(change) { one.system.until = change["system.until"]; } }; return [one.id, one]; }));
      region.behaviors[Symbol.iterator] = region.behaviors.values;
      scene.regions.add(region);
      return region;
    };
    scene.createEmbeddedDocuments = async (kind, list) => list.map(makeRegion);
    const token = { id: "t", parent: scene, x: 200, y: 100, width: 1, height: 1, elevation: 0, level: null, getCompleteMovementPath: (points) => points };
    scene.tokens.set("t", token);
    const owner = { id: "ana" };
    const actor = { uuid: "Actor.ana", testUserPermission: (user) => user === owner };
    const gm = { id: "gm", isGM: true };
    globalThis.game = { user: gm, users: { activeGM: gm }, scenes: Object.assign(new Map([["s", scene]]), { [Symbol.iterator]: () => [scene].values() }) };
    globalThis.fromUuid = async (uuid) => (uuid === actor.uuid ? actor : null);
    const rules = { available: () => ["Exposed Fire", "Difficult Terrain"], ignoresTerrain: (who, immune) => immune.includes(who?.uuid), expired: (zones, combat, over) => zones.filter((z) => z.until > 0 && z.combat === combat.id && (over || combat.round > z.until)) };
    const map = createHazardMap("m", { tokenOf: () => token, actingUser: () => gm, fail: () => () => {}, rules: () => rules });
    map.register();
    const names = (cells) => cells.map(({ i, j }) => `${i},${j}`).join(" ");
    const pairs = [names(map.standing(token).cells), "1,2", names(map.standing({ ...token, width: 2, height: 2 }).cells), "1,2 1,3 2,2 2,3", names(map.standing({ ...token, x: 225, y: 125, width: 0.5, height: 0.5 }).cells), "1,2"];
    const path = map.pathOf(token, { origin: { x: 0, y: 100 }, passed: { waypoints: [{ x: 100, y: 100 }, { x: 200, y: 100, elevation: 3 }] } });
    pairs.push(path.map((step) => `${names(step.cells)}@${step.elevation}`).join(" "), "1,0@0 1,1@0 1,2@3");
    const ask = globalThis.CONFIG.queries["m.createHazard"];
    const order = { actor: actor.uuid, scene: "s", token: "t", type: "Exposed Fire", cells: [{ i: 1, j: 2 }], until: 2, combat: "c", immune: true };
    const denied = async (change, user = owner) => { try { await ask({ ...order, ...change }, { user }); return "si"; } catch { return "no"; } };
    pairs.push(await denied({}, { id: "otro" }), "no", await denied({ type: "Toxic Fumes" }), "no", await denied({ cells: [] }), "no", await denied({ cells: [{ i: "x", j: 1 }] }), "no", await denied({ cells: Array(500).fill({ i: 0, j: 0 }) }), "no",
      await denied({ die: "1d6; alert" }), "no", await denied({ until: -1 }), "no", await denied({ actor: "Actor.x" }), "no", scene.regions.size, 0);
    pairs.push(await denied({}), "si", scene.regions.size, 1);
    const [zone] = map.zones(token);
    pairs.push(zone.type, "Exposed Fire", zone.immune.join(), "Actor.ana", zone.by, "Actor.ana", names(zone.cells), "1,2", zone.has({ i: 1, j: 2 }, { elevation: 0 }), true, zone.has({ i: 1, j: 2 }, { elevation: 1 }), false, zone.has({ i: 0, j: 2 }, { elevation: 0 }), false);
    await ask({ ...order, renew: true, until: 5 }, { user: owner }); pairs.push(map.zones(token)[0].until, 5);
    await map.clear({ id: "c", round: 5 }); pairs.push(scene.regions.size, 1);
    await map.clear({ id: "otro", round: 1 }, true); pairs.push(scene.regions.size, 1);
    await map.clear({ id: "c", round: 6 }); pairs.push(scene.regions.size, 0);
    const Model = globalThis.CONFIG.RegionBehavior.dataModels[TYPE];
    const cost = (hazard, immune = []) => Object.assign(new Model(), { hazard, immune: new Set(immune) })._getTerrainEffects({ actor });
    const { TerrainData } = globalThis.CONFIG.Token.movement;
    pairs.push(cost("Exposed Fire").length, 0, cost("Difficult Terrain")[0].difficulty, 2, cost("Sticky Floor", ["Actor.ana"]).length, 0,
      TerrainData.resolveTerrainEffects([...cost("Difficult Terrain"), ...cost("Sticky Floor")]), 2, TerrainData.resolveTerrainEffects([...cost("Difficult Terrain"), { difficulty: 3 }]), 6);
    compare(failures, "hazard-map.js", pairs);
  } catch (error) { failures.push(`hazard-map.js: ${error.stack}`); } finally { Object.assign(globalThis, old); }
}

async function testMaxo(failures, { load }) {
  const { createMaxo } = await load("maxo.js");
  let cases = 0;
  const check = (label, ...pairs) => { cases++; compare(failures, `maxo.js, ${label}`, pairs); };
  const make = (effects, sheet = {}, inCombat = true) => {
    const a = new Holder("bueno", sheet, [["augment", effects]]);
    const b = new Holder("malo");
    const [item] = a.kit; item.actor = a; item.system.active = false;
    a.system.attributes.reactions.max = 2;
    const combat = inCombat ? { round: 1, combatants: [{ actor: a, initiative: 7 }, { actor: b, initiative: 3 }] } : null;
    const sys = { ...fakeTools({ all: [a, b], combat: combat ?? { round: 0 } }), combatOf: () => combat, setActive: async (one, on) => { one.system.active = on; } };
    return { a, b, item, sys, maxo: createMaxo("m", sys) };
  };
  let m = make({}, { statuses: { Haste: 2, Bind: 1 } }); check("velocidad", m.maxo.facts(m.a).speed, 8, m.maxo.facts(m.b).speed, 3);
  m = make({ "Reaction Cost": -1, "Action Cost": -1, "Sanity Cost": -2 });
  check("alcanza para todo", m.maxo.denied(m.item), null);
  await m.maxo.pay(m.item); check("cobra todo", m.a.system.attributes.reactions.value, 1, m.a.system.attributes.actions.value, 0, v(m.a, "sp"), 10);
  check("ya no alcanza", !!m.maxo.denied(m.item), true);
  m = make({ "Reaction Cost": -9 }, {}, false); await m.maxo.pay(m.item); check("fuera de combate no cobra", m.maxo.denied(m.item), null, m.a.system.attributes.reactions.value, 2);
  m = make({ "Sanity Drain": -3 }, { sp: 5 }); check("Sanity Drain", !!m.maxo.denied(m.item), true);
  const allowed = (effects, hp) => { m = make(effects, { hp }); return m.maxo.denied(m.item) === null; };
  check("Health Threshold", allowed({ "Health Threshold": -2 }, 30), true, allowed({ "Health Threshold": -2 }, 31), false);
  check("Reverse Threshold", allowed({ "Reverse Threshold": -2 }, 21), true, allowed({ "Reverse Threshold": -2 }, 20), false);
  m.item.system.active = true; await m.maxo.healthChanged(m.a); check("justo en el limite sigue", m.item.system.active, true);
  m.a.system.attributes.hp.value = 19; await m.maxo.healthChanged(m.a); check("por debajo se apaga", m.item.system.active, false);
  m = make({ "Delay Activation": -1 }); check("Delay Activation espera", m.maxo.delays(m.item), true, m.maxo.denied(m.item), null);
  await m.maxo.pay(m.item); check("pierde las Reactions", m.a.system.attributes.reactions.value, 0, m.item.system.active, false, !!m.maxo.denied(m.item), true);
  await m.maxo.hooks.startOfTurn({ actor: m.a }); check("se activa el turno siguiente", m.item.system.active, true, m.maxo.delays(m.item), false);
  await m.maxo.pay(m.item); check("no se cobra dos veces", m.sys.flag(m.item, "ready"), undefined);

  const applied = async (effects, flags, during) => {
    m = make(effects); m.item.system.active = true; Object.assign(m.sys.of(m.item), flags);
    const payload = { clash: {}, attacker: m.a, defender: m.b };
    m.maxo.hooks.clashStarted({ ...payload, side: "attacker" }); m.maxo.hooks.clashStarted({ ...payload, side: "defender" });
    during(m); await m.maxo.hooks.clashResolved(payload); return m;
  };
  await applied({ "Potency+": 2 }, { potency: 1 }, ({ b }) => b.addStatusStacks("Burn", 1)); check("Potency+", m.b.statuses.Burn, 3);
  await applied({ "Potency+": 2 }, { potency: 5 }, ({ b }) => b.addPendingStatusStacks("Tremor", 1)); check("Potency+ para la ronda siguiente", m.b.next.Tremor, 3, m.b.statuses.Tremor, undefined);
  await applied({ "Potency+": 2 }, { potency: 1 }, ({ b }) => b.addStatusStacks("Bleed", 1)); check("Potency+ con otro estado", m.b.statuses.Burn, undefined, m.b.statuses.Bleed, 1);
  await applied({ "Intensity+": 1 }, { intensity: 1 }, ({ a, maxo }) => { a.addStatusStacks("Charge", 4); maxo.hooks.statusGained({ actor: a, statusName: "Charge", amount: 4 }); a.removeStatusStacks("Charge", 4); }); check("Intensity+ ya gastado", m.a.statuses.Charge, 1);
  return `maxo.js: ${cases} casos correctos`;
}

/** Partial Manifestation y Partial Distortion: lo que hace maxo.js. */
async function testPartials(failures, { load }) {
  const { createMaxo } = await load("maxo.js");
  const names = JSON.parse(fs.readFileSync(path.join(SRC, "maxo", "items.json"), "utf8")).map((i) => i.name);
  let cases = 0;
  const check = (label, ...pairs) => { cases++; compare(failures, `Partial, ${label}`, pairs); };
  const make = (answer) => {
    const a = new Holder("bueno", { statuses: { "Partial Distortion": 1 } });
    const b = new Holder("malo");
    const sys = {
      ...fakeTools({ answers: [answer], all: [a, b] }),
      async createMystery(actor, name, { temporary }) {
        if (!names.includes(name)) return null;
        const kind = { Block: "block", Evade: "evade" }[name.split(": ")[1]];
        const item = Object.assign(makeItem(name, kind ? "skill" : "weapon", actor), { uuid: `Item.${name}`, flags: { m: { temporary } }, system: { skillType: kind, equipped: !kind } });
        actor.kit.push(item);
        return item;
      },
      updateItem: (item, changes) => item.update(changes), deleteItem: async (item) => { item.parent.kit = item.parent.kit.filter((i) => i !== item); },
    };
    const maxo = createMaxo("m", sys);
    return { a, b, sys, maxo, ask: () => maxo.hooks.procTriggered({ procName: "Awakened", proccer: a, focus: a }), round: () => maxo.newRound({ combatants: [{ actor: a }, { actor: b }] }) };
  };
  for (const kind of ["melee", "ranged", "mass", "block", "evade"]) { const p = make(kind); await p.ask(); check(`crea ${kind}`, p.a.kit.length, 1); }
  let p = make(null); await p.ask(); check("sin elegir no crea nada", p.a.kit.length, 0);
  p = make("melee"); await p.ask(); let [item] = p.a.kit;
  await p.maxo.hooks.clashResolved({ clash: {}, attacker: p.a, defender: p.b, winner: p.a, attackerItem: p.b }); await p.round();
  check("otro ataque no lo gasta", p.a.kit.length, 1, item.system.equipped, true);
  await p.maxo.hooks.clashResolved({ clash: {}, attacker: p.a, defender: p.b, winner: p.a, attackerItem: item });
  check("al usarlo queda gastado", p.sys.flag(item, "spent"), 1, item.system.equipped, false, p.a.kit.length, 1);
  await p.round(); check("se borra la ronda siguiente", p.a.kit.length, 0);
  for (const [won, spent] of [[true, undefined], [false, 1]]) {
    p = make("evade"); await p.ask(); [item] = p.a.kit;
    await p.maxo.hooks.clashResolved({ clash: { defenderSkill: item }, attacker: p.b, defender: p.a, winner: won ? p.a : p.b });
    check(`Evade ${won ? "ganado se recicla" : "perdido se gasta"}`, p.sys.flag(item, "spent"), spent);
    await p.round(); check("hasta el final de la ronda", p.a.kit.length, 0);
  }
  p = make("block"); await p.ask(); await p.maxo.hooks.combatEnd({ actor: p.a }); check("se borra al terminar el combate", p.a.kit.length, 0);
  p.a.statuses["Panic [Flight]"] = 1; p.b.statuses["Panic [Flight]"] = 1;
  await p.maxo.statusCreated(p.a, "Panic [Flight]"); await p.maxo.statusCreated(p.b, "Panic [Flight]");
  check("Partial Distortion ignora el Panic", p.a.statuses["Panic [Flight]"], 0, p.b.statuses["Panic [Flight]"], 1);
  return `Partial Manifestation y Distortion: ${cases} casos correctos`;
}

/** sections.js: acceso, Rank de Shin y puntos. Las pestañas necesitan una pantalla y no se prueban aca. */
async function testSections(failures, { load }) {
  const { createSections, shardCost } = await load("sections.js");
  const { computeEffectSummary } = await import(pathToFileURL(path.join(systemDir, "module", "effects", "effect-summary.js")).href);
  let cases = 0;
  const check = (label, ...pairs) => { cases++; compare(failures, `sections.js, ${label}`, pairs); };
  const off = new Set();
  const closed = [];
  const spent = new Set();
  const sys = { isOn: (id) => !off.has(id), isGM: () => true, rankOf: (a) => a.system.attributes.rank.value, spent: (i) => spent.has(i), warn() {}, closed: async (a, section) => { closed.push(section); } };
  const sections = createSections("m", sys);
  let count = 0;
  const add = (actor, type, { effects = [], system = {}, flags = {}, source } = {}) => {
    const item = Object.assign(makeItem(`${type} ${count}`, type, actor), { id: `i${count++}`, actor, flags: { m: flags }, _stats: { compendiumSource: source }, system: { rank: 2, epBase: 8, epMax: 8, effects, easyEffects: "[On Use]", ...system } });
    actor.kit.push(item);
    return item;
  };
  const make = (type = "character", rank = 2) => {
    const actor = Object.assign(new Holder("bueno", { rank }), { type });
    actor.updateEmbeddedDocuments = async (_, list) => { for (const { _id, ...changes } of list) await actor.kit.find((i) => i.id === _id).update(changes); };
    return actor;
  };
  const shin = { effects: [{ name: "Shin (心)", cost: 8, stack: 1, mode: "positive" }] };
  const mystery = { effects: [{ name: "Retaliate", effectUuid: "Compendium.m.maxo-effects.Item.x" }] };
  const calc = (item) => { sections.applyToItem(item, { computeEffectSummary }); return item.system; };

  let a = make(); const plain = add(a, "augment"); const old = add(a, "augment", shin);
  check("reconoce el Shin de antes", sections.kindOf(old).section, "shin", sections.kindOf(plain), null, sections.enabled(a, "shin"), true, sections.enabled(a, "ego"), false);
  check("conserva su Rank", sections.shinRank(a), 2, calc(old).epMax, 8);
  await sections.setAccess(a, "shin", true); check("al habilitar lo guarda", a.flags.m.shinRank, 2);
  a = make(); check("reconoce un Mystery por sus efectos", sections.kindOf(add(a, "augment", mystery)).mystery, "manifested", sections.enabled(a, "ego"), true);
  check("reconoce una plantilla", sections.kindOf(add(a, "weapon", { source: "Compendium.m.maxo-items.Item.x" })).mystery, "awakened", sections.kindOf(add(a, "skill", { source: "Compendium.m.maxo-items.Item.x" })).mystery, "awakened");
  check("se puede dejar en Normal", sections.kindOf(add(a, "augment", { ...mystery, flags: { section: "none" } })), null);
  check("los enemigos no cambian", sections.kindOf(add(make("npc"), "augment", mystery)), null);
  off.add("maxoAmr"); check("con el homebrew apagado no hay seccion", sections.enabled(a, "ego"), false, calc(a.kit[0]).epMax, 8); off.clear();

  a = make(); await sections.setAccess(a, "shin", true);
  check("empieza sin Shin", sections.shinRank(a), -1, a.flags.m.shinRank, -1, sections.enabled(a, "shin"), true);
  const mine = add(a, "augment", shin);
  check("costos de la tabla", [0, 1, 2, 3, 4, 5].map(shardCost).join(), "6,12,18,24,30,36");
  a.flags.m.egoShards = 5; check("sin Shards no sube", !!await sections.raise(a), true, sections.shinRank(a), -1, sections.shards(a), 5);
  a.flags.m.egoShards = 127; const points = [];
  for (let i = 0; i < 6; i++) { await sections.raise(a); points.push(calc(mine).epMax); }
  check("sube y descuenta", points.join(), "0,4,8,12,16,20", sections.shards(a), 1, mine.system.rank, 5);
  a.flags.m.egoShards = 99; check("no pasa de 5", !!await sections.raise(a), true, sections.shinRank(a), 5, sections.shards(a), 99);

  for (const rank of [0, 1, 5]) {
    a = make("character", rank);
    const ego = (type, kind) => calc(add(a, type, { system: { rank }, flags: { section: "ego", mystery: kind } }));
    check(`puntos en Rank ${rank}`, ego("augment", "manifested").epMax, rank * 2 + 4, ego("skill", "awakened").epMax, (rank + 3) * 2, ego("weapon", "permanent").epMax, rank * 4 + 4, ego("tool", "permanent").epMax, rank * 4);
  }
  check("un Awakened no gasta Light", calc(add(a, "skill", { system: { lightCost: 1 }, flags: { section: "ego", mystery: "awakened" } })).lightCost, 0);

  a = make(); const [aug, gun, skill] = [add(a, "augment", { ...mystery, system: { active: true } }), add(a, "weapon", { system: { equipped: true }, flags: { section: "ego" } }), add(a, "skill", { system: { skillType: "attack" }, flags: { section: "ego" } })];
  const other = add(a, "weapon", { system: { equipped: true } });
  await sections.setAccess(a, "ego", false);
  check("quitar apaga y no borra", aug.system.active, false, gun.system.equipped, false, other.system.equipped, true, a.kit.length, 4, sections.enabled(a, "ego"), false, closed.join(), "ego");
  check("no se puede prender ni equipar", !!sections.updateDenied(aug, { system: { active: true } }, true), true, !!sections.updateDenied(gun, { system: { equipped: true } }, true), true, sections.updateDenied(other, { system: { equipped: true } }, false), null);
  check("no se ofrece ni corre", calc(skill).skillType, "locked", skill.system.easyEffects, "");
  const save = { system: { easyEffects: "", skillType: "locked" } }; sections.updateDenied(skill, save, true); check("no guarda lo vaciado", Object.keys(save.system).length, 0);
  await sections.setAccess(a, "ego", true); check("al volver esta todo, apagado", sections.enabled(a, "ego"), true, aug.system.active, false, sections.updateDenied(aug, { system: { active: true } }, false), null);

  a = make(); check("un jugador no se da acceso", !!sections.createDenied({ type: "augment", system: shin }, a, false), true, sections.createDenied({ type: "augment", system: shin }, a, true), null, !!sections.updateDenied(add(a, "augment"), { system: shin }, false), true);
  await sections.created(add(a, "augment", shin)); check("si lo agrega el GM se habilita", a.flags.m.access.shin, true, a.flags.m.shinRank, -1);
  const once = add(a, "weapon", { flags: { section: "ego", temporary: true } });
  check("el de un solo uso no habilita la seccion", sections.enabled(a, "ego"), false, sections.createDenied(once, a, false), null, sections.idle(once), false);
  spent.add(once); check("ya usado no se equipa", !!sections.updateDenied(once, { system: { equipped: true } }, true), true);
  return `sections.js: ${cases} casos correctos`;
}

/** regen.js: el Regen HP y el Regen ST oficiales, con el interprete real del sistema. */
async function testRegen(failures, { load }, { parse, execute }) {
  const { payRegen } = await load("regen.js");
  const [a, b] = [new Holder("bueno", { hp: 20, st: 10 }), new Holder("malo", { hp: 20 })];
  const clash = { bonuses: { attacker: {}, defender: {} } };
  const context = { self: a, target: b, attacker: a, defender: b, item: makeItem("Skill", "skill", a), clash };
  await execute(parse("[Clash Win with Attack]\nregen hp 4;\nregen st 3;"), "Clash Win", { ...context, clashStance: "attack" });
  compare(failures, "regen.js, el sistema solo lo anota", [v(a, "hp"), 20, clash.bonuses.attacker.regenHP, 4]);
  const sys = fakeTools();
  const seen = [];
  const run = sys.run;
  sys.run = (actor, op, d) => { seen.push(sys.of(actor).healFromRegenHP); return run(actor, op, d); };
  await payRegen(sys, { clash, attacker: a, defender: b }, () => true);
  await payRegen(sys, { clash, attacker: a, defender: b }, () => true);
  compare(failures, "regen.js, se cura una sola vez", [v(a, "hp"), 24, v(a, "st"), 13, v(b, "hp"), 20, seen.join(), "1,", sys.of(a).healFromRegenHP, undefined]);
  // Los homebrews que mira main.js tienen que ser los que registra.
  const main = fs.readFileSync(path.resolve(__dirname, "..", "scripts", "main.js"), "utf8");
  const ids = [...main.matchAll(/^    id: "(\w+)"/gm)].map((m) => m[1]);
  for (const [, id] of main.matchAll(/(?:isOn|listen)\("(\w+)"/g)) if (!ids.includes(id)) failures.push(`main.js: "${id}" no es un homebrew registrado`);
}

/** scripts/base.js: los efectos del sistema que completa el modulo. */
async function testBase(failures, { load }, { load: system, parse }) {
  const { createBase, strip, MARKS } = await load("base.js");
  const { stampEffectEasyEffects, isEasyEffectsSyncDirty } = await system("sync-from-effects.js");
  let cases = 0;
  const check = (label, pairs) => { cases++; compare(failures, `base.js, ${label}`, pairs); };
  const make = (options = {}) => {
    const sys = Object.assign(fakeTools(options), {
      enabled: () => !options.off, stamp: stampEffectEasyEffects, resist: (actor, pool, type) => ({ key: "normal", multiplier: 1, ...options.resist?.[`${pool}.${type}`] }),
      reducible: () => ({ standard: ["Burn", "Bleed"], pause: ["Burn - Renewed Blaze", "Panic Pause"] }), pauseBudget: () => 3,
      trail: () => options.trail ?? [], cell: () => ({ x: 9, y: 0 }), whisper: async (actor, text) => { sys.log.secret = text; },
    });
    if (options.overclaw) sys.isOn = (id) => id === "overclaw";
    return { sys, base: createBase("m", sys) };
  };
  const aug = (...names) => names.map((name) => ["augment", { [name]: 1 }]);
  const hp = (a) => v(a, "hp");
  const proc = (procName, focus, proccer, binds = {}, rest = {}) => ({ procName, focus, proccer, target: focus, item: {}, proc: { name: procName, binds }, ...rest });

  // Texto en memoria
  const REGION = "# >>> synced effects\n# <<< synced effects";
  const item = (type, effects, easyEffects = "") => { const system = { effects, easyEffects }; return { type, name: "x", _source: { system }, system }; };
  const one = (name, extra = {}) => ({ name, stack: 2, stackMax: 5, mode: "positive", procResult: "win", ...extra });
  {
    const { base } = make();
    const give = item("skill", [one("Give Haste")]);
    const text = base.supplement(give);
    check("texto en memoria", [/\[Clash Win\]\nproc Give on self with \(2\) as Haste/.test(text), true, parse(text).blocks.length, 1, text.includes("# Give Haste"), true, give._source.system.easyEffects, "",
      isEasyEffectsSyncDirty(text, ""), false, strip(text), "", strip(strip(text)), ""]);
    const own = "# >>> synced effects\n# Otro\n[Clash Win]\ngain 1 Haste on self;\n# <<< synced effects\n\n[On Use]\ngain 1 Poise on self;";
    const mixed = base.supplement(item("skill", [one("Give Haste")], own));
    check("texto junto a un script propio", [strip(mixed), own, parse(mixed).blocks.length, 3, isEasyEffectsSyncDirty(mixed, "# Otro\n[Clash Win]\ngain 1 Haste on self;"), false, strip(mixed.replace(/\n/g, "\r\n")), own]);
    check("Lose y negativo", [/\[Clash Lose\]/.test(base.supplement(item("skill", [one("Give Haste", { procResult: "lose" })]))), true,
      /\[Clash Lose\]\nrequire/.test(base.supplement(item("skill", [one("Stance Swap", { procResult: "lose" })]))), true,
      /2 Feeble/.test(base.supplement(item("augment", [one("Remembrance [Strength]", { mode: "negative" })]))), true]);
    const unset = base.supplement(item("skill", [one("Give Haste", { procResult: "none" })]));
    check("sin elegir Win o Lose avisa", [/Elegí Win o Lose/.test(unset), true, parse(unset).blocks.length, 0]);
    check("lo que ya tiene script no se repite", [
      base.supplement(item("skill", [one("Give Haste", { easyEffectsTemplate: "[Clash Win]\ngain 1 Haste;" })])), null,
      base.supplement(item("skill", [one("Give Haste")], "# >>> synced effects\n# Give Haste\n[Clash Win]\ngain 1 Haste on self;\n# <<< synced effects")), null,
      base.supplement(item("skill", [one("Give Haste", { effectUuid: "Compendium.m.pack.Item.x" })])), null,
      base.supplement(item("skill", [one("Otro efecto")])), null, base.supplement(item("effect", [one("Give Haste")])), null,
      make({ off: true }).base.supplement(give), null]);
    const mark = { ...item("status", []), name: "Mark [Fanaticism]", actor: {} };
    check("estado Fanaticism", [parse(base.supplement(mark)).blocks[0].trigger, "Always Active", base.supplement({ ...mark, actor: null }), null]);
  }

  // Marcas
  const fight = (options = {}) => {
    const me = new Holder("bueno", options.me ?? {}, options.kit ?? aug(...MARKS.map((kind) => `Target for ${kind}`)));
    const [ally, foe, foe2, other] = [new Holder("aliado", options.ally ?? {}), new Holder("malo", options.foe ?? {}), new Holder("malo2"), new Holder("otro", {}, aug("Target for Exploitation"))];
    return { me, ally, foe, foe2, other, ...make({ all: [me, ally, foe, foe2, other], ...options }) };
  };
  const mark = async ({ base }, actor, kind) => base.actionsOf(actor).find((a) => a.id === `mark-${kind}`)?.run();
  {
    const f = fight({ answers: ["pick0", "pick1", "pick0"] });
    await mark(f, f.me, "Exploitation");
    check("marcar", [f.foe.statuses["Mark [Exploitation]"], 1, f.base.marked(f.me, f.foe), true, f.base.actionsOf(f.me).filter((a) => a.family === "Mark Target").length, 8]);
    await f.base.hooks.attackConnected({ attacker: f.me, defender: f.foe });
    await f.base.hooks.attackConnected({ attacker: f.me, defender: f.foe2 });
    check("Exploitation", [f.me.statuses.Charge, 2]);
    await mark(f, f.me, "Exploitation");
    check("marcar a otro mueve la marca", [f.foe.statuses["Mark [Exploitation]"], 0, f.foe2.statuses["Mark [Exploitation]"], 1, f.base.marked(f.me, f.foe), false]);
    await mark(f, f.other, "Exploitation");
    await f.base.hooks.attackConnected({ attacker: f.me, defender: f.foe });
    await f.base.hooks.attackConnected({ attacker: f.other, defender: f.foe });
    check("dos que marcan: cada uno con la suya", [f.me.statuses.Charge, 2, f.other.statuses.Charge, 2]);
    await f.base.gm.finish({ id: "x", combatants: [f.me, f.foe, f.foe2, f.other].map((actor) => ({ actor })) });
    check("fin del combate", [f.foe.statuses["Mark [Exploitation]"], 0, f.foe2.statuses["Mark [Exploitation]"], 0, f.base.marked(f.me, f.foe2), false]);
  }
  {
    const f = fight({ answers: ["pick0", "pick0", "pick0"] });
    for (const kind of ["Assassination", "Subjugation", "Encirclement"]) { f.sys.choose = async () => "pick0"; await mark(f, f.me, kind); }
    await f.base.hooks.attackConnected({ attacker: f.me, defender: f.foe });
    check("Assassination, golpe", [hp(f.foe), 47]);
    await f.base.hooks.burstTriggered({ burstee: f.foe, burster: f.me, statusName: "Tremor" });
    await f.base.hooks.burstTriggered({ burstee: f.foe, burster: f.other, statusName: "Rupture" });
    await f.base.hooks.burstTriggered({ burstee: f.foe, burster: f.me, statusName: "Bleed" });
    await f.base.hooks.procTriggered(proc("Critical", f.me, f.me, {}, { target: f.foe }));
    await f.base.hooks.procTriggered(proc("DevastatingHit", f.me, f.me, {}, { target: f.foe }));
    check("Assassination, burst propio, Critical y Devastating Hit", [hp(f.foe), 38]);
    f.me.system.attributes.sp.value = 10;
    await f.base.hooks.clashResolved({ winner: f.me, loser: f.foe, attacker: f.me, clash: {} });
    await f.base.hooks.clashResolved({ winner: f.foe, loser: f.me, attacker: f.me, clash: {} });
    check("Subjugation", [v(f.foe, "sp"), 18, v(f.me, "sp"), 12]);
    f.sys.distance = (a, b) => (a === f.ally || b === f.ally ? 3 : 2);
    await f.base.endOfRound({ actor: f.me });
    check("Encirclement", [f.me.next.Haste, 2, f.other.next.Haste, 2, f.ally.next.Haste, undefined]);
  }
  {
    const f = fight({ resist: { "hp.slash": { key: "weak", multiplier: 1.5 } } });
    f.sys.choose = async () => "pick0";
    await mark(f, f.me, "Analysis");
    const win = (damageType, extra = {}) => f.base.hooks.clashResolved({ winner: f.me, loser: f.foe, attacker: f.me, clash: { damageType }, ...extra });
    await win("blunt"); await win("slash"); await win("slash", { attacker: f.foe, retaliationType: "block" });
    check("Analysis", [/HP Slash en Weak/.test(f.sys.log.secret), true, f.foe.next["Slash Fragile"], 2, f.foe.next["Blunt Fragile"], undefined]);
    const g = fight({ answers: ["pick0", "name2"] });
    await mark(g, g.me, "Analysis");
    for (const damageType of ["slash", "pierce"]) await g.base.hooks.clashResolved({ winner: g.me, loser: g.foe, attacker: g.me, clash: { damageType } });
    check("Analysis sin debilidades: elige el objetivo", [g.foe.next["Pierce Fragile"], 2, g.foe.next["Slash Fragile"], undefined]);
  }
  {
    const f = fight({ ally: { hp: 20 } });
    f.sys.choose = async () => "pick0";
    await mark(f, f.me, "Aid");
    await f.base.given(f.ally, "Haste", f.me.uuid); await f.base.given(f.ally, "Haste", f.foe.uuid); await f.base.given(f.ally, "Mark [Aid]", f.me.uuid);
    check("Aid, estados", [f.ally.statuses["Mark [Aid]"], 1, hp(f.ally), 23]);
    const clash = { bonuses: { attacker: {}, defender: {} }, interception: { originalTargetActorId: "aliado" } };
    f.ally.id = "aliado";
    await f.base.hooks.clashStarted({ side: "attacker", clash, attacker: f.foe, defender: f.me });
    check("Aid, proteger", [hp(f.ally), 28]);
    await f.base.hooks.procTriggered(proc("Ward", f.me, f.me, { Protection: 4, Stagger_Protection: 2 }));
    check("Bodyguard", [f.ally.next.Protection, 4, f.ally.next["Stagger Protection"], 2]);
    await f.base.hooks.clashStarted({ side: "attacker", clash: { bonuses: {} }, attacker: f.foe, defender: f.me });
    await f.base.hooks.procTriggered(proc("Ward", f.me, f.me, { Protection: 4 }));
    check("Bodyguard sin proteger", [f.ally.next.Protection, 4, /Bodyguard/.test(f.sys.log.said.at(-1)), true]);
  }
  {
    const f = fight({ ally: { statuses: { Burn: 5 } }, answers: ["pick0", "status0", "n3", "done"] });
    await mark(f, f.me, "Tending");
    f.sys.isTurnOf = () => true;
    const row = f.base.actionsOf(f.me).find((a) => a.id === "tending");
    await row.run();
    check("Tending", [row.ownTurn, true, f.ally.statuses.Burn, 2, v(f.me, "reactions"), 1]);
    const { restrict, fanatic } = f.base;
    f.foe.statuses["Mark [Fanaticism]"] = 1;
    const view = { showModes: true, selection: {}, submit: { mode: "pause", pauseItemId: "a", amounts: {} }, pause: { rows: [{ itemId: "a", name: "Burn - Renewed Blaze", checked: true }, { itemId: "b", name: "Otro" }] } };
    const cut = restrict(view);
    const none = restrict({ ...view, pause: { rows: [view.pause.rows[0]] } });
    check("Fanaticism, ventana", [fanatic(f.foe), true, fanatic(f.me), false, cut.pause.rows.map((r) => r.name).join(), "Otro", cut.submit.pauseItemId, "b", none.pause, null, none.submit.mode, "standard"]);
    check("Fanaticism, la mitad", [f.base.facts(f.foe).halved, 2]);
  }
  {
    const f = fight({ kit: aug("Target for Aid", "Target for Exploitation"), answers: ["name1", "name0", "pick0"] });
    await f.base.hooks.procTriggered(proc("Brand", f.foe, f.me, { own: 1 }));
    check("Branding Strike", [f.foe.statuses["Mark [Exploitation]"], 1]);
    await f.base.hooks.procTriggered(proc("Shift Mark", f.me, f.me));
    check("Target Shift", [f.foe.statuses["Mark [Exploitation]"], 0, f.foe2.statuses["Mark [Exploitation]"], 1]);
    const g = fight({ kit: [], answers: ["name3"] });
    await g.base.hooks.procTriggered(proc("Shift Mark", g.me, g.me));
    await g.base.hooks.procTriggered(proc("Brand", g.foe, g.me, { own: 1 }));
    check("sin Marks propias", [g.sys.log.said.length, 2, Object.keys(g.foe.statuses).length, 0]);
    await g.base.hooks.procTriggered(proc("Brand", g.foe, g.me, { own: 0 }));
    check("Loaded Branding", [g.foe.statuses["Mark [Encirclement]"], 1, g.base.marked(g.me, g.foe), true]);
  }

  // Posturas
  {
    const f = fight({ kit: aug("Slasher Stance", "Slayer Stance"), me: { statuses: { "Slasher Stance": 1, "Striker Stance": 1 } } });
    const rows = f.base.actionsOf(f.me);
    await rows.find((a) => a.id === "Slayer Stance").run();
    check("posturas", [rows.length, 2, !!rows.find((a) => a.id === "Slasher Stance").why, true, f.me.statuses["Slayer Stance"], 1, f.me.statuses["Slasher Stance"], 0, f.me.statuses["Striker Stance"], 0, v(f.me, "reactions"), 1, f.base.facts(f.me).stances, 3]);
    f.me.system.attributes.reactions.value = 0;
    check("postura sin Reactions", [f.base.actionsOf(f.me).find((a) => a.id === "Slasher Stance").why, "No le quedan Reactions", make({ off: true }).base.actionsOf(f.me).length, 0]);
  }

  // Panic
  {
    const f = fight({ kit: aug("Altered Psyche [Flight]", "Unstoppable"), me: { sp: 0, statuses: { "Panic [Flight]": 1 } } });
    check("Altered Psyche", [f.base.panicName(f.me, "Panic [Fawn]"), "Panic [Flight]", f.base.panicName(f.foe, "Panic [Fawn]"), "Panic [Fawn]", f.base.panicName(f.me, "Burn"), "Burn"]);
    const combat = { id: "c1", started: true };
    await f.base.gm.statusCreated(f.me, "Panic [Flight]", combat);
    check("Unstoppable", [f.me.statuses["Panic [Flight]"], 0, v(f.me, "sp"), 20]);
    f.me.statuses["Panic [Flight]"] = 1; f.me.system.attributes.sp.value = 0;
    await f.base.gm.statusCreated(f.me, "Panic [Flight]", combat);
    check("Unstoppable, una vez por combate", [f.me.statuses["Panic [Flight]"], 1, v(f.me, "sp"), 0]);
  }

  // Curacion y dano
  {
    const f = fight({ me: { hp: 20 }, kit: aug("Blood Cycler"), gaps: { malo: 3, malo2: 4 } });
    await f.base.hooks.procTriggered(proc("Bleed", f.foe, f.other)); await f.base.hooks.procTriggered(proc("Bleed", f.foe2, f.other)); await f.base.hooks.procTriggered(proc("Bleed", f.me, f.other));
    check("Blood Cycler", [hp(f.me), 22]);
    f.sys.enabled = () => false; await f.base.hooks.procTriggered(proc("Bleed", f.foe, f.other)); check("opción apagada", [hp(f.me), 22]);
  }
  {
    const f = fight({ me: { hp: 20 }, kit: aug("Regeneration Storage [HP]", "Regeneration Storage [ST]"), answers: ["store", "heal", "store", "store"] });
    const heal = (pool, extra = { sourceLabel: "Regen" }) => ({ op: "heal", pool, ...extra });
    check("Regeneration Storage, guardar", [await f.base.store(f.me, 7, heal("hp")), true, f.sys.of(f.me).stored_hp, 10, await f.base.store(f.me, 7, heal("hp")), false,
      await f.base.store(f.me, 90, heal("hp")), true, f.sys.of(f.me).stored_hp, 60, await f.base.store(f.me, 5, heal("hp")), false,
      await f.base.store(f.me, 5, heal("st", { healer: f.me })), false, await f.base.store(f.me, 5, heal("st", { healer: f.ally })), true, f.sys.of(f.me).stored_st, 7,
      await f.base.store(f.ally, 5, heal("hp")), false, await f.base.store(f.me, 5, heal("st", { sourceLabel: "Regeneration Storage" })), false]);
    await f.base.actionsOf(f.me).find((a) => a.id.startsWith("store-hp")).run();
    check("Regeneration Storage, usar", [hp(f.me), 50, f.sys.of(f.me).stored_hp, 30, v(f.me, "reactions"), 1]);
    f.ally.system.attributes.hp.value = 45;
    await f.base.actionsOf(f.ally).find((a) => a.id.startsWith("store-hp")).run();
    check("Regeneration Storage, aliado", [hp(f.ally), 50, f.sys.of(f.me).stored_hp, 25, v(f.ally, "reactions"), 1, f.base.actionsOf(f.foe).length, 0]);
    f.me.system.attributes.hp.value = 30; f.sys.choose = async () => "use0";
    await f.base.gm.finish({ id: "x", combatants: [f.me, f.ally, f.foe].map((actor) => ({ actor })) });
    check("Regeneration Storage, fin del combate", [hp(f.me), 50, f.sys.of(f.me).stored_hp, undefined, f.sys.of(f.me).stored_st, undefined]);
  }
  {
    const f = fight({ kit: aug("Turbulence"), answers: ["n4", "span1", "n12"] });
    const hit = { op: "full", pool: ["hp", "st"], damageType: "slash" };
    let during = 0;
    await f.base.turn(f.me, 8, hit, async () => { during = f.base.facts(f.me).turbulence; return { breakdown: [{ key: "afterResistance", pool: "st", amount: -4, from: 8, to: 4 }] }; });
    check("Turbulence", [f.base.turbulent(f.me, hit), true, during, 4, f.base.facts(f.me).turbulence, 0, v(f.me, "sp"), 16]);
    await f.base.turn(f.me, 40, hit, async () => ({ breakdown: [{ key: "afterResistance", pool: "st", amount: -13, from: 10, to: 0 }] }));
    check("Turbulence, no pasa más de lo que evitó", [v(f.me, "sp"), 7]);
    check("Turbulence, cuándo no", [f.base.turbulent(f.me, { op: "heal", pool: "st" }), false, f.base.turbulent(f.me, { pool: "hp" }), false, f.base.turbulent(f.foe, hit), false]);
    f.me.statuses["Panic [Fight]"] = 1; check("Turbulence en Panic", [f.base.turbulent(f.me, hit), false]);
  }
  {
    const f = fight({ me: { hp: 20 } });
    const clash = { bonuses: {} };
    f.base.hooks.actorAction({ actor: f.me, clash, attacker: f.me, defender: f.foe });
    await f.base.hooks.procTriggered(proc("Trade Wounds", f.foe, f.me, { amount: 2 }));
    f.me.system.attributes.hp.value = 23; await f.base.healthChanged(f.me);
    const before = f.foe.statuses.Bleed;
    f.me.system.attributes.hp.value = 21; await f.base.healthChanged(f.me);
    f.me.system.attributes.hp.value = 22; await f.base.healthChanged(f.me);
    check("Trading Wounds", [before, undefined, f.foe.statuses.Bleed, 2]);
    f.me.system.attributes.hp.value = 40; await f.base.healthChanged(f.me); check("Trading Wounds, una sola vez", [f.foe.statuses.Bleed, 2]);
  }

  // Datos para los scripts
  const run = (...points) => points.map(([x, y, extra]) => ({ x, y, ...extra }));
  {
    const { base } = make();
    const far = (...points) => base.lastRun(run(...points)).squares;
    check("tramo recto", [far([0, 0], [4, 0]), 4, far([0, 0], [2, 0], [5, 0]), 5, far([0, 0], [4, 0], [4, 3]), 3, far([0, 0], [4, 0], [2, 0]), 2, far([0, 0], [3, 3]), 3, far([0, 0], [4, 0], [6, 0, { forced: true }]), 0, far([0, 0]), 0, far(), 0]);
  }
  for (const [label, weapon, trail, charge, toward] of [["cuerpo a cuerpo", "melee", run([0, 0], [5, 0]), 5, 5], ["alejándose", "melee", run([5, 0], [1, 0]), 4, 0], ["a distancia", "ranged", run([0, 0], [5, 0]), 0, 5]]) {
    const f = fight({ trail, kit: [["weapon", {}, { equipped: true, weaponType: weapon }]] });
    f.base.hooks.actorAction({ actor: f.me, clash: {}, attacker: f.me, defender: f.foe });
    check(`carga, ${label}`, [f.base.facts(f.me).charge, charge, f.base.facts(f.me).toward, toward, f.base.facts(f.foe).charge, 0]);
    await f.base.hooks.clashStarted({ side: "attacker", clash: {}, attacker: f.me, defender: f.foe });
    f.sys.combatOf = () => ({ id: "x", round: 1, turn: 0 });
  }
  {
    const f = fight({ trail: run([0, 0], [5, 0]), combat: { id: "x", round: 1, turn: 0 }, kit: [["weapon", {}, { equipped: true, weaponType: "melee" }]] });
    for (const clash of [{ bonuses: {} }, { bonuses: {} }]) { f.base.hooks.actorAction({ actor: f.me, clash, attacker: f.me, defender: f.foe }); f.last = f.base.facts(f.me).charge; f.first ??= f.last; await f.base.hooks.clashStarted({ side: "attacker", clash, attacker: f.me, defender: f.foe }); }
    check("el mismo movimiento no sirve para dos ataques", [f.first, 5, f.last, 0]);
  }
  {
    const f = fight({ gaps: { aliado: 3, otro: 3 }, kit: [["weapon", {}, { equipped: true, weaponType: "melee" }], ["augment", { "Lone Fighter": 1 }]] });
    const go = async (attacker) => { const clash = { bonuses: {} }; f.base.hooks.actorAction({ actor: attacker, clash, attacker, defender: f.foe }); const seen = f.base.facts(f.me).lone; await f.base.hooks.clashStarted({ side: "attacker", clash, attacker, defender: f.foe }); return seen; };
    const first = await go(f.me); const own = await go(f.me); await go(f.ally); const helped = await go(f.me);
    f.sys.round = () => 2; const next = await go(f.me); f.sys.round = () => 3; const later = await go(f.me);
    f.sys.distance = () => 1; const near = await go(f.me);
    check("Lone Fighter", [first, 1, own, 1, helped, 0, next, 0, later, 1, near, 0]);
    f.ally.system.attributes.hp.value = 0; check("aliados caídos", [f.base.facts(f.me).fallen, 1]);
  }
  {
    const f = fight({ me: { statuses: { Poise: 7 } }, foe: { statuses: { Ruin: 3 } } });
    const skill = { type: "skill", system: { effects: [{ name: "a", stack: 2, procOn: "onClashResult", procResult: "win", positive: "<p>Gain [N] [[/status Poise]] and Inflict [N*2] [[/status Ruin]].</p>" }, { name: "b", stack: 1, procOn: "onClashResult", procResult: "lose", positive: "<p>Gain [N] [[/status Poise]]</p>" }, { name: "c", stack: 3, procOn: "onClashResult", procResult: "win", positive: "<p>Gain [N] [[/status Poise]] next round.</p>" }] } };
    await f.base.hooks.clashStarted({ side: "attacker", clash: { bonuses: {} }, attacker: f.me, defender: f.foe, attackerSkill: skill });
    check("lo que va a sumar el clash", [f.base.facts(f.me).poiseGain, 2, f.base.facts(f.me).poise, 9, f.base.facts(f.me).ruin, 7]);
  }

  // Lo que piden los scripts
  {
    const f = fight({ me: { statuses: { Overcharge: 3, Burn: 5, Bleed: 1 } }, dice: [9], answers: ["n2", "status0", "n3", "done", "name4"] });
    await f.base.hooks.procTriggered(proc("Reenergize", f.me, f.me));
    check("Reenergize", [f.me.statuses.Overcharge, 1, f.me.statuses.Charge, 16]);
    await f.base.hooks.procTriggered(proc("Reduce Statuses", f.me, f.me, { smoke: 1 }));
    check("Evaporate", [f.me.statuses.Burn, 2, f.me.statuses.Smoke, 1]);
    await f.base.hooks.procTriggered(proc("Circle Throw", f.foe, f.me, { squares: 3 }));
    check("Circle Throw", [f.sys.log.pushes[0]?.squares, 3, f.sys.log.pushes[0]?.way.x, 1, f.sys.log.pushes[0]?.way.y, 0]);
    await f.base.hooks.procTriggered(proc("Circle Throw", f.foe, f.me, { squares: 3 }));
    check("Circle Throw cancelado", [f.sys.log.pushes.length, 1]);
    await f.base.hooks.procTriggered(proc("Force Damage", f.foe, f.me, { amount: 2 }));
    check("Force Damage", [hp(f.foe), 41]);
    const g = fight({ me: { statuses: { Burn: 9, "Burn - Renewed Blaze": 5 } }, answers: ["status0", "n2", "done"] });
    await g.base.hooks.procTriggered(proc("Reduce Statuses", g.me, g.me, { amount: 2 }));
    check("Status Barrier", [g.me.statuses.Burn, 7, g.sys.log.asked.length, 2]);
    const h = fight({ me: { statuses: { "Burn - Renewed Blaze": 5 } }, answers: ["status0"] });
    await h.base.hooks.procTriggered(proc("Reduce Statuses", h.me, h.me, { smoke: 1 }));
    check("Evaporate con un estado que pausa", [h.me.statuses["Burn - Renewed Blaze"], 2, h.me.statuses.Smoke, 1]);
  }

  // Target for Dueling (overCLAW)
  for (const off of [false, true]) {
    const duelist = (n) => [["augment", { "Target for Dueling": n }], ["augment", { "Target for Aid": 1 }]];
    const f = fight({ off, overclaw: true, kit: duelist(2) });
    const label = `Target for Dueling${off ? ", efectos del sistema apagados" : ""}`;
    check(`${label}, menú`, [f.base.actionsOf(f.me).map((a) => a.id).join(), off ? "mark-Dueling" : "mark-Aid,mark-Dueling".split(",").join()]);
    f.sys.choose = async () => "pick0";
    await mark(f, f.me, "Dueling");
    const less = (attacker, defender, extra = {}, side = "attacker") => { const clash = { bonuses: {}, ...extra }; f.base.aim({ side, attacker, defender, clash }); return clash.bonuses.attacker?.attackPower ?? 0; };
    check(`${label}, marca`, [f.foe.statuses["Mark [Dueling]"], 2, f.base.marked(f.me, f.foe), true]);
    check(`${label}, entre ellos y los demás`, [less(f.me, f.foe), 0, less(f.foe, f.me), 0, less(f.ally, f.foe2), 0, less(f.foe2, f.ally), 0]);
    check(`${label}, contra otro`, [less(f.me, f.foe2), -2, less(f.foe, f.ally), -2, less(f.foe, f.ally, { bonuses: { attacker: { attackPower: 3 } } }), 1]);
    check(`${label}, lado defensor y ataques de más`, [less(f.me, f.foe2, {}, "defender"), 0, less(f.me, f.foe2, { pmhbExtra: true }), 0]);
    const aimedAt = (a) => ({ interception: { originalTargetActorId: a.id } });
    f.me.id = "me"; f.ally.id = "ally";
    check(`${label}, Protect`, [less(f.foe, f.ally, aimedAt(f.me)), 0, less(f.foe, f.me, aimedAt(f.ally)), -2]);
    f.foe.system.attributes.hp.value = 0;
    check(`${label}, rival caído`, [less(f.me, f.foe2), 0]);
    f.foe.system.attributes.hp.value = 10;
    f.sys.choose = async () => "pick1";
    await mark(f, f.me, "Dueling");
    check(`${label}, marcar a otro`, [f.foe.statuses["Mark [Dueling]"], 0, f.foe2.statuses["Mark [Dueling]"], 2, less(f.me, f.foe), -2, less(f.foe, f.ally), 0]);
    await f.base.gm.finish({ id: "x", combatants: [f.me, f.foe, f.foe2].map((actor) => ({ actor })) });
    check(`${label}, fin del combate`, [f.foe2.statuses["Mark [Dueling]"], 0, less(f.me, f.foe), 0]);
    f.sys.isOn = () => false;
    check(`${label}, sin overCLAW`, [f.base.actionsOf(f.me).some((a) => a.id === "mark-Dueling"), false]);
  }

  // Target Spotter, Medic's Mark y Crippling Mark (overCLAW)
  for (const off of [false, true]) {
    const tag = off ? ", efectos del sistema apagados" : "";
    const f = fight({ off, overclaw: true, me: { statuses: {} }, ally: { statuses: { Burn: 5 } }, foe: { statuses: { Bleed: 4 } }, kit: aug("Target Spotter", "Medic’s Mark", "Crippling Mark") });
    check(`tres marcas, menú${tag}`, [f.base.actionsOf(f.me).map((a) => a.id).join(), "mark-Spotter,mark-Medic,mark-Crippling"]);
    f.sys.choose = async () => "pick0";
    for (const kind of ["Spotter", "Medic", "Crippling"]) await mark(f, f.me, kind);
    check(`tres marcas, a quién${tag}`, [f.foe.statuses["Mark [Spotter]"], 1, f.foe.statuses["Mark [Crippling]"], 1, f.ally.statuses["Mark [Medic]"], 1, f.foe.statuses["Mark [Medic]"], undefined]);

    const power = (attacker, defender, weaponType = "ranged") => { const clash = { bonuses: {} }; f.base.aim({ side: "attacker", attacker, defender, clash, attackerItem: { system: { weaponType } } }); return clash.bonuses.attacker?.attackPower ?? 0; };
    check(`Target Spotter${tag}`, [power(f.ally, f.foe), 1, power(f.ally, f.foe, "melee"), 0, power(f.ally, f.foe2), 0, power(f.me, f.foe), 0, power(f.foe2, f.foe), 0]);

    const medic = () => f.base.actionsOf(f.me).find((a) => a.id === "medic");
    const answers = ["status0", "n2", "done"];
    f.sys.choose = async () => answers.shift() ?? null;
    f.me.system.attributes.reactions.value = 1;
    await medic().run();
    check(`Medic's Mark${tag}`, [f.ally.statuses.Burn, 3, v(f.me, "reactions"), 0, medic().why, "No le quedan Reactions", medic().ownTurn, true]);

    const clash = async (attacker, defender, during, extra = {}) => {
      const one = { bonuses: {}, ...extra };
      f.base.aim({ side: "attacker", attacker, defender, clash: one }); await during();
      f.base.aim({ side: "defender", attacker, defender, clash: one });
      await f.base.cripple({ clash: one, attacker, defender }); await f.base.cripple({ clash: one, attacker, defender });
    };
    await clash(f.me, f.foe, () => f.foe.addStatusStacks("Burn", 2));
    check(`Crippling Mark, solo lo que subió${tag}`, [f.foe.statuses.Burn, 3, f.foe.statuses.Bleed, 4, f.foe.statuses.Smoke, undefined]);
    await clash(f.foe, f.me, () => f.foe.addStatusStacks("Bleed", 1));
    check(`Crippling Mark, al defenderse${tag}`, [f.foe.statuses.Bleed, 6, f.foe.statuses.Burn, 3]);
    await clash(f.ally, f.foe, () => f.foe.addStatusStacks("Burn", 1));
    await clash(f.me, f.foe, () => f.foe.addStatusStacks("Burn", 1), { pmhbExtra: true });
    await clash(f.me, f.foe2, () => f.foe2.addStatusStacks("Burn", 1));
    check(`Crippling Mark, otros casos${tag}`, [f.foe.statuses.Burn, 5, f.foe2.statuses.Burn, 1]);
  }

  // Charge Ammo
  for (const [label, sheet, options, left, advantage] of [["con Charge", { Charge: 5 }, {}, 3, 1], ["sin Charge", { Charge: 1 }, {}, 1, undefined], ["con overCLAW", { Charge: 5 }, { overclaw: true }, 5, undefined]]) {
    const f = fight({ me: { statuses: sheet }, kit: [["weapon", { "[R] Charge Ammo": 1 }, { equipped: true, weaponType: "ranged" }]], ...options });
    const clash = { bonuses: { attacker: {}, defender: {} } };
    await f.base.hooks.clashStarted({ side: "attacker", clash, attacker: f.me, defender: f.foe, attackerItem: f.me.kit[0] });
    check(`Charge Ammo ${label}`, [f.me.statuses.Charge, left, clash.bonuses.attacker.advantage, advantage]);
  }
  {
    const { createOverclaw } = await load("overclaw.js");
    for (const on of [true, false]) {
      const me = new Holder("bueno", { statuses: { Charge: 5 } }, [["weapon", { "[R] Charge Ammo": 1 }, { equipped: true, weaponType: "ranged" }]]);
      const foe = new Holder("malo");
      const claw = createOverclaw("m", Object.assign(fakeTools({ all: [me, foe] }), { baseOn: () => on }));
      const clash = { bonuses: { attacker: {}, defender: {} } };
      await claw.hooks.clashStarted({ side: "attacker", clash, attacker: me, defender: foe, attackerItem: me.kit[0] });
      check(`Charge Ammo en overCLAW, opción ${on}`, [me.statuses.Charge, on ? 3 : 5]);
    }
  }
  return `Efectos del sistema: ${cases} casos correctos`;
}

/** Marcas y posturas en el menu de acciones, con el codigo real del sistema que arma esas filas. */
async function testBaseMenu(failures, hooks, systemUrl) {
  const old = { game: globalThis.game, foundry: globalThis.foundry };
  try {
    globalThis.foundry = { ...old.foundry, utils: { ...old.foundry?.utils, Collection: Map } };
    const actor = new Holder("bueno", {}, [["augment", { "Target for Aid": 1 }], ["augment", { "Target for Analysis": 1 }], ["augment", { "Slayer Stance": 1 }]]);
    const foe = new Holder("malo");
    for (const a of [actor, foe]) for (const i of a.kit) { i.system.effects.forEach((e) => { e.appliesTo = "augment"; }); i.actor = a; }
    const combatants = [actor, foe].map((a) => ({ actor: a }));
    const combat = { id: "x", started: true, round: 1, turn: 0, turns: combatants, combatants, combatant: combatants[0] };
    globalThis.game = { ...old.game, user: {}, combat, combats: { contents: [combat] }, settings: { get: (_, id) => id === "baseEffects" }, i18n: { localize: (key) => key, format: (key) => key } };
    const actions = await import(`${systemUrl}/module/action-economy/custom-actions.js`);
    globalThis.game.projectmoonttrpg = { actions };
    for (const fn of hooks.get("ready").filter((fn) => /BASE_ACTION/.test(fn))) fn.call(null);
    const context = { actor, combat: null, combatant: null, consume: true };
    const provided = await actions.collectProvidedActions(context);
    const rows = await actions.buildCustomActionMenuRows(provided, context);
    const labels = [];
    const input = (name, value) => ({ name, value, closest: () => ({ querySelector: () => { const label = { textContent: "?" }; labels.push(label); return label; } }) });
    const seen = [...rows.map((row) => input("actionId", row.id)), ...provided.map((one) => input("customVariant", one.identity))];
    for (const fn of hooks.get("renderDialogV2")) fn({}, { querySelectorAll: (query) => (query.includes("reload") ? [] : seen) });
    compare(failures, "main.js, menú de marcas y posturas", [rows.map((row) => row.label).join(), "Mark Target,Stance", rows.map((row) => row.disabled).join(), "false,false", provided.map((one) => one.economy.cost).join(), "1,1,0", labels.map((l) => l.textContent).join(), "1 Reaction,1 Reaction"]);
  } catch (error) { failures.push(`main.js, menú de marcas y posturas: ${error.stack}`); } finally { Object.assign(globalThis, old); }
}

/** main.js: guardar un objeto no deja en la ficha el texto que se suma en memoria. */
async function testBaseMain(failures, hooks) {
  const old = { CONFIG: globalThis.CONFIG, game: globalThis.game, foundry: globalThis.foundry };
  try {
    class Item { prepareData() { this.system = structuredClone(this._source.system); } updateSource(changes) { this._source.system.easyEffects = changes["system.easyEffects"]; } }
    class Actor { got = []; items = []; system = {}; async addStatusStacks(name) { this.got.push(name); return [name]; } async promotePendingStatuses() {} getStatusStacks() { return 0; } }
    let on = true;
    globalThis.CONFIG = { ...old.CONFIG, Item: { documentClass: Item }, Actor: { documentClass: Actor } };
    globalThis.game = { settings: { get: (_, id) => (id === "baseEffects" ? on : false) }, combats: { contents: [] } };
    const at = (object, key) => (key in object ? object[key] : key.split(".").reduce((o, k) => o?.[k], object));
    globalThis.foundry = { ...old.foundry, utils: { ...old.foundry?.utils, getProperty: at } };
    hooks.get("i18nInit").find((fn) => /base\.supplement/.test(fn)).call(null);
    const item = Object.assign(new Item(), { type: "skill", name: "S", _source: { system: { easyEffects: "", effects: [{ name: "Give Haste", stack: 1, procResult: "win" }] } } });
    item.prepareData(); item.prepareData();
    const text = item.system.easyEffects;
    const save = (change) => { for (const fn of hooks.get("preUpdateItem").filter((fn) => /base\.strip/.test(fn))) fn(item, change); return change; };
    const twice = text.split("proc Give on self").length;
    const edited = save({ system: { easyEffects: `${text}\n\n[On Use]\ngain 1 Poise on self;` } });
    const created = Object.assign(new Item(), { type: "skill", _source: { system: { easyEffects: text } } });
    for (const fn of hooks.get("preCreateItem").filter((fn) => /base\.strip/.test(fn))) fn(created);
    const pairs = [twice, 2, item._source.system.easyEffects, "", "easyEffects" in save({ name: "Otro", system: { easyEffects: text } }).system, false,
      "system.easyEffects" in save({ "system.easyEffects": text.replace(/\n/g, "\r\n") }), false, /Gordura|proc Give/.test(edited.system.easyEffects), false, /gain 1 Poise/.test(edited.system.easyEffects), true,
      save({ system: { easyEffects: "[On Use]\ngain 1 Haste on self;" } }).system.easyEffects, "[On Use]\ngain 1 Haste on self;", created._source.system.easyEffects, ""];
    const actor = new Actor();
    actor.items = [Object.assign(new Item(), { type: "augment", _source: { system: { effects: [{ name: "Altered Psyche [Freeze]" }] } }, system: { active: true } })];
    await actor.addStatusStacks("Panic [Fight]", 1);
    on = false; item.prepareData(); await actor.addStatusStacks("Panic [Fight]", 1);
    pairs.push(actor.got.join(), "Panic [Freeze],Panic [Fight]", item.system.easyEffects, "", typeof actor.core.halved, "number");
    // Force llega siempre a un solo lugar, haya o no un homebrew que lo atienda.
    const { create } = ChatMessage;
    for (const active of [[], ["boi"], ["overclaw"], ["boi", "overclaw"]]) {
      const lines = [];
      ChatMessage.create = async ({ content }) => { lines.push(content); };
      globalThis.game = { ...globalThis.game, user: {}, users: { activeGM: null }, settings: { get: (_, id) => id === "baseEffects" || active.includes(id) } };
      globalThis.foundry = { ...globalThis.foundry, utils: { ...globalThis.foundry.utils, escapeHTML: (text) => text } };
      const [from, focus] = [new Holder("bueno"), new Holder("malo")];
      for (const fn of hooks.get("pmttrpg.procTriggered")) fn({ procName: "Force", focus, proccer: from, target: focus, proc: { name: "Force", binds: { squares: 2 } } });
      await new Promise((done) => setTimeout(done, 20));
      pairs.push(`${active} ${lines.filter((line) => /2 SQR/.test(line)).length}`, `${active} 1`);
    }
    ChatMessage.create = create;
    compare(failures, "main.js, efectos del sistema", pairs);
  } catch (error) { failures.push(`main.js, efectos del sistema: ${error.stack}`); } finally { Object.assign(globalThis, old); }
}

/** Prender un Mystery de punta a punta: los avisos de main.js y el cobro de Reactions del propio sistema. */
async function testMysteryCost(failures, hooks) {
  const old = globalThis.game;
  const actor = new Holder("bueno", {}, [["augment", { "Reaction Cost": -1 }]]);
  const [item] = actor.kit;
  Object.assign(item, { actor, type: "augment", getFlag: () => undefined });
  item.system.active = false;
  const reactions = actor.system.attributes.reactions;
  Object.assign(reactions, { value: 2, max: 2 });
  actor.isOwner = true;
  actor.update = async (changes) => {
    for (const [key, value] of Object.entries(changes)) if (key === "system.attributes.reactions.value") reactions.value = value;
    return actor;
  };
  const user = { id: "gm", isGM: true, active: true };
  const fighters = [{ id: "c", actor, actorId: actor.id, getFlag: () => undefined, flags: {} }];
  const combat = { id: "combat", started: true, round: 1, combatants: fighters };
  const on = new Set(["maxoAmr"]);
  const warned = [];
  const ui = globalThis.ui;
  globalThis.ui = { notifications: { warn: (text) => warned.push(text) } };
  globalThis.game = { ...old, user, users: Object.assign([user], { activeGM: user }), combat, combats: { contents: [combat] }, settings: { get: (_, id) => on.has(id) } };
  const toggle = async () => {
    const change = { system: { active: true } };
    if (hooks.get("preUpdateItem").some((fn) => fn(item, change, {}, user.id) === false)) return false;
    item.system.active = true;
    for (const fn of hooks.get("updateItem")) fn(item, change, {}, user.id);
    await new Promise((done) => setTimeout(done, 50));
    item.system.active = false;
    return true;
  };
  try {
    compare(failures, "Mystery, Reaction Cost cobra al prenderlo", [await toggle(), true, reactions.value, 1]);
    await toggle();
    compare(failures, "Mystery, sin Reactions no se prende", [reactions.value, 0, await toggle(), false, warned.length, 1]);
  } catch (error) { failures.push(`Mystery de punta a punta: ${error.stack}`); }
  finally { globalThis.game = old; globalThis.ui = ui; }
}

/** main.js entero con los modulos reales del sistema: que cargue y que los avisos lleguen a cada archivo. */
async function testMain(failures, { load }) {
  const hooks = new Map();
  const old = globalThis.Hooks;
  const listen = (name, fn) => { (hooks.get(name) ?? hooks.set(name, []).get(name)).push(fn); };
  globalThis.Hooks = { on: listen, once: listen, call() {}, callAll: recordHook };
  try { await load("main.js"); } catch (error) { failures.push(`main.js: ${error.stack}`); } finally { globalThis.Hooks = old; }
  for (const name of ["init", "ready", "i18nInit", "updateCombat", "preCreateItem", "preUpdateItem", "renderStatusTray", "renderPMTTRPGCharacterSheet", "getHeaderControlsPMTTRPGCharacterSheet", "renderActorDirectory", "moveToken", "pmttrpg.endOfTurn", "pmttrpg.turnStart", "pmttrpg.toolUsed", "pmttrpg.actionDeclared", "getSceneControlButtons", "drawRegion", "pmttrpg.clashStarted", "pmttrpg.procTriggered", "pmttrpg.burstTriggered", "renderReduceStatusDialog", "deleteCombat", "createItem", "updateActor"]) {
    if (!hooks.has(name)) failures.push(`main.js: no atiende ${name}`);
  }
  return { hooks };
}

/** Attack Replacement conectado de verdad: los avisos de main.js, con los documentos y el chat de mentira. */
async function testAttacksMain(failures, hooks) {
  const old = { CONFIG: globalThis.CONFIG, game: globalThis.game, foundry: globalThis.foundry, canvas: globalThis.canvas, ui: globalThis.ui, ChatMessage: globalThis.ChatMessage };
  const run = (name, pattern, ...args) => hooks.get(name).filter((fn) => pattern.test(fn)).map((fn) => fn(...args));
  try {
    let on = true;
    class Item { prepareData() { this.system = structuredClone(this._source.system); } }
    class Actor {
      uuid = "Actor.x"; id = "x"; name = "x"; isOwner = true; system = { attributes: { hp: { value: 9 }, st: { value: 9 } } }; got = []; items = Object.assign([], { get: (id) => this.items.find((i) => i.id === id) });
      prepareData() {} getStatusStacks() { return 0; } async applyDamage(amount) { return { amount }; }
      async addStatusStacks(name, n) { this.got.push(`${name} ${n}`); return [name]; } async addPendingStatusStacks(name, n) { this.got.push(`luego ${name} ${n}`); return []; } async promotePendingStatuses() {}
    }
    class Roll { data = {}; async evaluate() { Object.assign(this, { _evaluated: true, _total: 14, terms: [] }); return this; } }
    class Term { constructor(data) { Object.assign(this, data); } }
    const set = (object, key, value) => { const at = key.split("."); const last = at.pop(); at.reduce((o, k) => (o[k] ??= {}), object)[last] = value; };
    const messages = new Map();
    globalThis.CONFIG = { ...old.CONFIG, Item: { documentClass: Item }, Actor: { documentClass: Actor } };
    globalThis.canvas = { ready: false };
    globalThis.foundry = { ...old.foundry, dice: { Roll, terms: { OperatorTerm: Term, NumericTerm: Term } }, utils: { ...old.foundry?.utils, getProperty: (object, key) => (key in object ? object[key] : key.split(".").reduce((o, k) => o?.[k], object)) } };
    const actors = new Map();
    const registered = [];
    globalThis.game = { user: { id: "gm" }, users: { activeGM: null }, actors, messages: Object.assign(messages, { contents: [] }), scenes: [], combat: null, combats: { contents: [] },
      settings: { get: (_, id) => (["attackReplacement", "baseEffects"].includes(id) ? on : false), register: (_, id) => registered.push(id) } };
    await Promise.all(run("init", /"attackReplacement"/));
    run("init", /fixRoll/);
    run("i18nInit", /base\.supplement/);
    const [ana, malo] = ["ana", "malo"].map((id) => { const actor = Object.assign(new Actor(), { id, uuid: `Actor.${id}`, name: id }); actors.set(id, actor); return actor; });
    const add = (id, type, system) => { const item = Object.assign(new Item(), { id, uuid: `Item.${id}`, name: id, type, actor: ana, flags: {}, _source: { system } }); item.prepareData(); ana.items.push(item); return item; };
    const script = "[On Use]\nlose 1 Charge;\n\n[Clash Win]\ninflict 3 Burn;";
    add("W", "weapon", { equipped: true, weaponType: "melee", range: 1 });
    const skill = add("S", "skill", { easyEffects: script, effects: [{ name: "Multi-hit", stack: 1, mode: "positive" }] });
    const post = (id, state, attack = null) => {
      const message = { id, isAuthor: true, content: "", flags: { projectmoonttrpg: { clashState: { attackMessageId: id, attackerActorId: "ana", attackerItemId: "W", attackerSkillId: "S", targetActorId: "malo", targetName: "malo", ...state } }, ...(attack ? { "pmttrpg-private-homebrew": { attack } } : {}) },
        async update(changes) { for (const [key, value] of Object.entries(changes)) set(this, key.replace("pmttrpg-private-homebrew", "MOD"), value); if (this.flags.MOD) this.flags["pmttrpg-private-homebrew"] = this.flags.MOD; } };
      messages.set(id, message);
      return message;
    };
    const main = post("m1", { phase: "pending" });
    run("updateChatMessage", /attacks\./, main);
    await new Promise((done) => { setTimeout(done, 10); });
    const saved = main.flags["pmttrpg-private-homebrew"]?.attack;
    const pairs = [registered.join(), "attackReplacement", saved?.name, "Multi-hit", saved?.targets.length, 1];
    const sub = post("m2", { phase: "rolling", retaliatorActorId: "malo" }, { role: "sub", main: "m1", index: 0, count: "2/2", name: "Multi-hit", mode: "half", bag: null });
    run("updateChatMessage", /attacks\./, sub);
    const short = skill.system.easyEffects;
    pairs.push(/On Use/.test(short), false, /pmhb-extra\|Item\.S\|0/.test(short), true);
    const change = { system: { easyEffects: short } };
    run("preUpdateItem", /attacks\.leaks/, skill, change);
    pairs.push("easyEffects" in change.system, false);
    skill.prepareData();
    pairs.push(skill.system.easyEffects, short);
    // Mientras corre el clash, el estado llega a la mitad por el camino de siempre.
    const clash = { bonuses: { attacker: {}, defender: {} } };
    const payload = { clash, attacker: ana, defender: malo, attackerItem: ana.items[0], attackerSkill: skill, side: "attacker", retaliationType: "block" };
    run("pmttrpg.clashStarted", /attacks\./, payload);
    pairs.push(clash.pmhbExtra, "half");
    await malo.addStatusStacks("pmhb-half|Burn", 3); await malo.addPendingStatusStacks("pmhb-half|Haste", 5); await malo.addStatusStacks("pmhb-half|Bleed", 1);
    pairs.push(malo.got.join(), "Burn 1,luego Haste 2");
    run("pmttrpg.clashEnded", /attacks\./, { clash, winner: malo, attacker: ana, retaliationType: "block" });
    pairs.push(skill.system.easyEffects, script);
    const roll = new Roll(); roll.data = { pmhbTotal: 9 }; await roll.evaluate();
    const plain = await new Roll().evaluate();
    pairs.push(roll._total, 9, plain._total, 14);
    pairs.push(run("preCreateChatMessage", /attacks\.byHand/, { content: "[Attack Replacement / Multi-Hit] Press [T]", flags: {} })[0], false, run("preCreateChatMessage", /attacks\.byHand/, { content: "hola", flags: {} })[0], true);
    on = false;
    const off = post("m3", { phase: "pending" });
    run("updateChatMessage", /attacks\./, off);
    pairs.push(off.flags["pmttrpg-private-homebrew"], undefined);
    compare(failures, "main.js, Attack Replacement", pairs);
  } catch (error) { failures.push(`main.js, Attack Replacement: ${error.stack}`); } finally { Object.assign(globalThis, old); }
}

/** El selector del mapa con clics de mentira: objetivos, areas y lineas con quiebres. */
async function testMapPicker(failures, { load }) {
  const { createHazardMap } = await load("hazard-map.js");
  const old = { canvas: globalThis.canvas, document: globalThis.document, window: globalThis.window, ui: globalThis.ui, Hooks: globalThis.Hooks };
  try {
    const presses = new Set();
    const element = () => ({ listeners: {}, append() {}, remove() {}, addEventListener(name, fn) { this.listeners[name] = fn; } });
    const buttons = [];
    let painted = [];
    globalThis.Hooks = { on() {}, off() {} };
    globalThis.window = { addEventListener() {}, removeEventListener() {} };
    globalThis.document = { createElement: (tag) => { const one = element(); if (tag === "button") buttons.push(one); return one; }, body: element() };
    globalThis.canvas = { ready: true, grid: { isGridless: false, getTopLeftPoint: ({ i, j }) => ({ x: j, y: i }), getOffset: (at) => at },
      interface: { grid: { clearHighlightLayer() { painted = []; }, highlightPosition(_, { x, y }) { painted.push(`${y},${x}`); }, destroyHighlightLayer() {}, addHighlightLayer() {} } },
      stage: { on() {}, off() {}, addEventListener(name, fn) { if (name === "pointerdown") presses.add(fn); }, removeEventListener(name, fn) { presses.delete(fn); } } };
    const map = createHazardMap("m", { tokenOf: () => null, actingUser: () => null, fail: () => () => {}, rules: () => ({}) });
    const click = (i, j) => { for (const fn of presses) fn({ button: 0, type: "pointerdown", stopImmediatePropagation() {}, getLocalPosition: () => ({ i, j }) }); };
    const groups = [{ id: "a", cells: [{ i: 1, j: 1 }] }, { id: "b", cells: [{ i: 2, j: 2 }, { i: 2, j: 3 }] }, { id: "c", cells: [{ i: 4, j: 4 }] }];
    const start = (order) => { buttons.length = 0; return map.choose({ type: "Prueba", color: "#ffffff", text: "x", ...order }); };
    const pairs = [];
    let work = start({ groups, count: 2 }); click(1, 1); click(9, 9); click(1, 1); click(2, 3); click(4, 4); pairs.push((await work).join(), "b,c", presses.size, 0);
    work = start({ groups, count: 2 }); click(1, 1); buttons[0].listeners.click(); pairs.push((await work).join(), "a");
    work = start({ groups, count: 2 }); click(1, 1); buttons[1].listeners.click(); pairs.push(await work, null);
    const area = (points) => points.map(({ i, j }) => ({ i, j: j + 1 }));
    work = start({ area, from: [{ i: 0, j: 0 }], range: 2 }); click(0, 5); click(0, 2); const one = await work; pairs.push(one.cells[0].j, 3, one.points.length, 1);
    work = start({ area, steps: 3 }); click(0, 1); click(0, 2); pairs.push(painted.length > 0, true); buttons[0].listeners.click(); pairs.push((await work).points.length, 2);
    compare(failures, "hazard-map.js, elegir en el mapa", pairs);
  } catch (error) { failures.push(`hazard-map.js, elegir en el mapa: ${error.stack}`); } finally {
    // Sin "document" el sistema sabe que no hay pantalla: no puede quedar definido.
    for (const [name, value] of Object.entries(old)) if (value === undefined) delete globalThis[name]; else globalThis[name] = value;
  }
}

/** main.js no deja pasar el maximo de Ammo. */
async function testAmmoLimit(failures, hooks) {
  const old = { CONFIG: globalThis.CONFIG, game: globalThis.game };
  class Actor {
    stacks = { Ammo: 0, Poise: 0 }; waiting = 0;
    getStatusStacks(name) { return this.stacks[name]; }
    getPendingStatusStacks() { return this.waiting; }
    async _commitAddStatusStacks({ canonicalName, add }) { this.stacks[canonicalName] += add; }
    async _commitAddPendingStatusStacks({ add }) { this.waiting += add; }
  }
  let on = true;
  try {
    globalThis.CONFIG = { ...old.CONFIG, Actor: { documentClass: Actor } };
    globalThis.game = { settings: { get: () => on } };
    hooks.get("i18nInit").find((fn) => /ammoLimit/.test(fn)).call(null);
    const actor = new Actor();
    const weapon = (effects) => ({ type: "weapon", system: { equipped: true, weaponType: "ranged", effects: effects.map((name) => ({ name, stack: 1, mode: "positive" })) } });
    actor.items = [weapon(["[Ammo] Cylinder"])];
    const gain = async (add, canonicalName = "Ammo") => { await actor._commitAddStatusStacks({ canonicalName, add }); return actor.stacks[canonicalName]; };
    const pairs = [await gain(5), 5, await gain(1), 6, await gain(1), 6, await gain(9, "Poise"), 9];
    actor.stacks.Ammo = 2; await actor._commitAddPendingStatusStacks({ canonicalName: "Ammo", add: 9 }); pairs.push(actor.waiting, 4);
    actor.stacks.Ammo = 9; pairs.push(await gain(1), 9);
    actor.items = [weapon([])]; pairs.push(await gain(1), 10);
    actor.items = [weapon(["[Ammo] Cylinder"])]; on = false; pairs.push(await gain(1), 11);
    compare(failures, "main.js, maximo de Ammo", pairs);
  } catch (error) { failures.push(`main.js, maximo de Ammo: ${error.stack}`); } finally { Object.assign(globalThis, old); }
}

/** Reload en el menu de acciones, con el codigo real del sistema que arma y ejecuta esas filas. */
async function testReloadMenu(failures, hooks, systemUrl) {
  const old = { game: globalThis.game, foundry: globalThis.foundry, ui: globalThis.ui, ChatMessage: globalThis.ChatMessage };
  let on = true;
  try {
    globalThis.foundry = { ...old.foundry, utils: { ...old.foundry?.utils, Collection: Map } };
    globalThis.game = { ...old.game, combat: null, combats: { contents: [] }, settings: { get: () => on }, i18n: { localize: (key) => key, format: (key) => key } };
    globalThis.ui = { notifications: { warn() {} } };
    const actions = await import(`${systemUrl}/module/action-economy/custom-actions.js`);
    globalThis.game.projectmoonttrpg = { actions };
    for (const fn of hooks.get("ready").filter((fn) => /registerActionProvider/.test(fn))) fn.call(null);
    const actor = { uuid: "Actor.z", name: "z", system: { attributes: {} }, getStatusStacks: () => 2 };
    const weapon = (id, ...effects) => ({ id, uuid: `Actor.z.Item.${id}`, name: id, img: "x.webp", type: "weapon", documentName: "Item", flags: {}, getFlag: () => undefined, system: { equipped: true, weaponType: "ranged", effects: effects.map((name) => ({ name, stack: 1, mode: "positive" })) } });
    actor.items = [weapon("Revolver", "[Ammo] Cylinder"), weapon("Rifle", "[R] Big Bore")];
    const context = { actor, combat: null, combatant: null, consume: true };
    const rows = async () => actions.buildCustomActionMenuRows(await actions.collectProvidedActions(context), context);
    const [row, ...others] = await rows();
    const pairs = [others.length, 0, row?.label, "Reload", row?.categoryId, "equipment", row?.disabled, false, row?.variantCount, 3, row?.id, "custom-family|pmttrpg-private-homebrew.reload"];
    actor.getStatusStacks = () => 8; pairs.push((await rows())[0].disabled, true);
    const labels = [];
    const input = (name, value) => ({ name, value, closest: () => ({ querySelector: () => { const label = { textContent: "Free" }; labels.push(label); return label; } }) });
    const list = [input("actionId", row.id), ...(await actions.collectProvidedActions(context)).map((one) => input("customVariant", one.identity))];
    hooks.get("renderDialogV2").find((fn) => /RELOAD/.test(fn))({}, { querySelectorAll: () => list });
    pairs.push(labels.map((label) => label.textContent).join(), "Discard,1 Reaction,Free,1 Reaction");
    // El costo en el mensaje del chat
    globalThis.ChatMessage = { getSpeakerActor: () => actor };
    const said = (itemId, customActionLabel, free = true) => {
      const message = { flags: { projectmoonttrpg: { actionFeedback: { free, itemId, customActionLabel } } }, content: '<span class="action-feedback__economy">Free</span>', updateSource(changes) { Object.assign(this, changes); } };
      for (const fn of hooks.get("preCreateChatMessage")) fn(message);
      return message.content.replace(/<[^>]*>/g, "");
    };
    pairs.push(said("Revolver", "Reload · Revolver: 6 Ammo"), "1 Reaction", said("Revolver", "Reload · Revolver: 1 Ammo"), "Free", said("Revolver", "Otra cosa"), "Free", said("Revolver", "Reload · Revolver: 6 Ammo", false), "Free");
    actor.items = [weapon("Pistola")]; pairs.push((await rows()).length, 0);
    actor.items = [weapon("Revolver", "[Ammo] Cylinder")]; on = false; pairs.push((await rows()).length, 0);
    compare(failures, "main.js, Reload en el menu", pairs);
  } catch (error) { failures.push(`main.js, Reload en el menu: ${error.stack}`); } finally { Object.assign(globalThis, old); }
}

/** main.js arma la descripcion de Shin y Bloodfeast al leerla, sin guardarla. */
async function testLiveText(failures, hooks) {
  const old = { CONFIG: globalThis.CONFIG, game: globalThis.game, canvas: globalThis.canvas, foundry: globalThis.foundry };
  class Item { prepareData() { this.prepared = true; } }
  const actors = [];
  const make = (name, uuid, stacks, augments = []) => {
    const actor = { uuid, name: uuid, system: {}, stacks: { [name]: stacks }, getStatusStacks(status) { return this.stacks[status] ?? 0; } };
    const item = Object.assign(new Item(), { type: "status", name, actor, _source: { system: { description: "<p>Original.</p>" } }, system: { description: "<p>Original.</p>" } });
    actor.items = [item, ...augments];
    actors.push(actor);
    return item;
  };
  let on = true;
  try {
    globalThis.CONFIG = { ...old.CONFIG, Item: { documentClass: Item } };
    globalThis.foundry = { ...old.foundry, utils: { ...old.foundry?.utils, escapeHTML: (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;") } };
    globalThis.game = { settings: { get: () => on }, combats: { contents: [] }, user: {} };
    globalThis.canvas = { scene: { tokens: actors.map((actor) => ({ actor })) } };
    hooks.get("i18nInit").find((fn) => /liveText/.test(fn)).call(null);
    const shin = make("Shin", "a", 1, [{ type: "augment", system: { active: true, effects: [{ name: "Shin (心)", stack: 1 }] } }]);
    const loose = make("Shin", "b", 1);
    const [one] = [make("Bloodfeast", "c", 4), make("Bloodfeast", "d", 9)];
    globalThis.canvas.scene.tokens = actors.map((actor) => ({ actor }));
    for (const item of [shin, loose, one]) item.prepareData();
    const read = (item) => JSON.parse(JSON.stringify(item.system)).description;
    const change = (item) => { const changed = { system: { description: "x" } }; for (const fn of hooks.get("preUpdateItem")) if (/liveText/.test(fn)) fn(item, changed); return changed.system.description; };
    const pairs = [shin.prepared, true, /<strong>Conditions/.test(read(shin)), true, read(loose), "<p>Original.</p>", read(one), "<p><strong>Bloodfeast Pool (everyone): 13</strong></p><p>Original.</p>",
      shin._source.system.description, "<p>Original.</p>", change(shin), undefined, change(loose), "x"];
    actors[3].stacks.Bloodfeast = 1; pairs.push(/everyone\): 5</.test(read(one)), true);
    const ammo = make("Ammo", "e", 3); ammo._source.system.description = "<p>Resource. There is no limit to the [[/status Ammo]] Pool.</p>"; ammo.prepareData();
    pairs.push(read(ammo), ammo._source.system.description);
    ammo.actor.items.push({ type: "weapon", system: { equipped: true, effects: [{ name: "[Ammo] Cylinder", stack: 1 }] } });
    pairs.push(read(ammo), "<p><strong>Max Ammo (equipped weapons): 6</strong></p><p>Resource.</p>");
    // El nombre, en la bandeja, en la ficha y en el token
    class Token { async drawStatusBadges() { this.statusBadges = { children: [shin, one].map((item) => ({ _pmStatus: { name: item.name, description: "vieja", representative: item } })) }; } }
    globalThis.CONFIG.Token = { objectClass: Token };
    hooks.get("i18nInit").find((fn) => /drawStatusBadges/.test(fn)).call(null);
    const token = new Token();
    await token.drawStatusBadges();
    const [badge, blood] = token.statusBadges.children.map((child) => child._pmStatus);
    Object.assign(shin.actor, { name: "Rien" });
    const tray = () => { const entry = { dataset: { tooltip: "<header><strong>Shin</strong></header>" } }; for (const fn of hooks.get("renderStatusTray")) fn({ actor: shin.actor }, { querySelectorAll: () => [entry] }); return entry.dataset.tooltip; };
    const sheet = () => { const text = { nodeType: 3, data: "\n  Shin\n  " }; hooks.get("renderPMTTRPGCharacterSheet").find((fn) => /shinTitle/.test(fn))({ document: shin.actor }, { querySelectorAll: () => [{ childNodes: [text] }] }); return text.data.trim(); };
    pairs.push(badge.name, "Shin - Rien", sheet(), "Shin - Rien", tray(), "<header><strong>Shin - Rien</strong></header>", blood.name, "Bloodfeast", blood.description, read(one), badge.description, read(shin), shin.name, "Shin");
    shin.actor.system.details = { biography: { occupation: "  " } }; pairs.push(badge.name, "Shin - Rien");
    shin.actor.system.details.biography.occupation = "The Red Gaze"; pairs.push(badge.name, "Shin - The Red Gaze", tray(), "<header><strong>Shin - The Red Gaze</strong></header>");
    on = false; pairs.push(badge.name, "Shin", read(one), "<p>Original.</p>", read(shin), "<p>Original.</p>");
    compare(failures, "main.js, descripciones vivas", pairs);
  } catch (error) { failures.push(`main.js, descripciones vivas: ${error.stack}`); } finally { Object.assign(globalThis, old); }
}

// ── Importar fichas ──────────────────────────────────────────────────────────

/** Ficha inventada con la forma de la plantilla V1.6: solo las celdas que se usan. */
function sheetRows(cells, size = 1000) {
  const index = (letters) => [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
  const rows = Array.from({ length: size }, () => Array(76).fill(""));
  for (const [ref, value] of Object.entries(cells)) {
    const [, letters, row] = ref.match(/^([A-Z]+)(\d+)$/);
    rows[row - 1][index(letters)] = String(value);
  }
  return rows;
}
function blankSheet() {
  const cells = { R7: "Fortitude", W7: "Prudence", AG5: "HEALTH", R23: "EXP", U23: 0, U21: 1, AO5: 96, AZ5: 24, AO7: 15, AZ7: 4, B865: "MAXO'S ABNORMAL MYSTERY REWORK", B826: "SPECIAL AKA HOMEBREW", B944: "TECHNIQUE", D944: "(Technique Name)", B956: "" };
  for (const cell of ["R13", "W13", "AB13", "R20", "W20", "AB20"]) cells[cell] = 0;
  const block = (type, row, extra) => { for (let i = 0; i < 22; i++) Object.assign(cells, { [`BT${row + i}`]: type, [`BU${row + i}`]: i - (i % 2) }); Object.assign(cells, extra); };
  for (const r of [49, 71]) block("W", r, { [`B${r}`]: "(Weapon Name)", [`J${r}`]: "Melee", [`J${r + 1}`]: "Ranged", [`AI${r}`]: "(Weapon Name)", [`F${r + 2}`]: "---", [`AG${r + 3}`]: 1, [`BN${r + 3}`]: 1 });
  block("O", 160, { B160: "(Outfit name)", Z160: "Def", B168: "8 Effect Slots", D162: "[x1] Normal" });
  block("T", 293, { B293: "(Tool Name)", J293: "D", AI293: "(Tool Name)" });
  block("A", 472, { B472: "(Augmentation name)", AD472: "Type", AT474: "Specialized part 1", AZ474: 0 });
  for (const r of [561, 583]) block("S", r, { [`D${r}`]: "(Skill name)", [`R${r}`]: "Light", [`T${r}`]: 1, [`AJ${r}`]: "(Skill name)" });
  Object.assign(cells, { B871: "AWAKENING", D871: "(Awakening Name)", AA871: "Melee Attack", BF871: 10, D879: "8 Effect Slots", B883: "PERMANENT", D883: "(Permanent Name)", V883: "Melee", V884: "Ranged",
    B907: "PERMANENT", D907: "(Permanent Name)", AB907: "Def", B919: "PERMANENT", D919: "(Permanent Name)", B931: "MANIFESTED", D931: "(Manifested Name)", R933: "Mysterious Function 1", AA933: 0 });
  return cells;
}
const blankBio = () => ({ B4: "Subject Name", B5: "Occupation", B14: "Background", AH44: "Interaction Reading Key", AH47: "S", AI47: "Support", AK47: "F", AL47: "Family", AP47: "C", AQ47: "Curiosity" });

const toCsv = (rows) => rows.map((row) => row.map((cell) => (/[",\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell)).join(",")).join("\r\n");
/** Excel minimo con esas hojas: { nombre: filas }. */
function toXlsx(sheets) {
  const zlib = require("zlib");
  const esc = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
  const column = (i) => (i >= 26 ? column(Math.floor(i / 26) - 1) : "") + String.fromCharCode(65 + (i % 26));
  const strings = [];
  const cell = (value, ref) => {
    if (/^(TRUE|FALSE)$/.test(value)) return `<c r="${ref}" t="b"><v>${value === "TRUE" ? 1 : 0}</v></c>`;
    if (/^-?\d+$/.test(value)) return `<c r="${ref}" s="1"><f>A1</f><v>${value}.0</v></c>`;
    strings.push(value);
    return `<c r="${ref}" t="s"><v>${strings.length - 1}</v></c>`;
  };
  const pages = Object.values(sheets).map((rows) => `<worksheet><sheetData>${rows.map((row, y) => `<row r="${y + 1}">${row.map((v, x) => (v ? cell(v, `${column(x)}${y + 1}`) : `<c r="${column(x)}${y + 1}" s="2"/>`)).join("")}</row>`).join("")}</sheetData></worksheet>`);
  const files = {
    "xl/workbook.xml": `<workbook><sheets>${Object.keys(sheets).map((name, i) => `<sheet name="${esc(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}<sheet name="oculta" state="hidden" sheetId="9" r:id="rId9"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships>${pages.map((_, i) => `<Relationship Id="rId${i + 1}" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}</Relationships>`,
    "xl/sharedStrings.xml": `<sst>${strings.map((s) => `<si><r><t xml:space="preserve">${esc(s.slice(0, 2))}</t></r><r><t xml:space="preserve">${esc(s.slice(2))}</t></r></si>`).join("")}</sst>`,
    ...Object.fromEntries(pages.map((xml, i) => [`xl/worksheets/sheet${i + 1}.xml`, xml])),
  };
  const [parts, central] = [[], []];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const [bytes, id] = [zlib.deflateRawSync(Buffer.from(text)), Buffer.from(name)];
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt16LE(id.length, 26);
    const entry = Buffer.alloc(46); entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(8, 10); entry.writeUInt32LE(bytes.length, 20); entry.writeUInt16LE(id.length, 28); entry.writeUInt32LE(offset, 42);
    parts.push(local, id, bytes); central.push(entry, id);
    offset += local.length + id.length + bytes.length;
  }
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(offset, 16);
  const all = Buffer.concat([...parts, ...central, end]);
  return all.buffer.slice(all.byteOffset, all.byteOffset + all.byteLength);
}

async function testImporter(failures, { load }, { parse }) {
  const R = await load("sheet-reader.js");
  const I = await load("importer.js");
  const { FORMS } = await load("forms.js");
  const { createSections } = await load("sections.js");
  const S = await import(pathToFileURL(path.join(systemDir, "module", "easy-effects", "sync-from-effects.js")).href);
  let cases = 0;
  const check = (label, ...pairs) => { cases++; compare(failures, `Importar, ${label}`, pairs); };
  const j = JSON.stringify;

  // ── Compendio de prueba, con efectos escritos como los del sistema ──
  const docs = [];
  const effect = (name, appliesTo, system = {}, extra = {}) => docs.push({ name, type: "effect", uuid: `Compendium.${extra.pack ?? "srd.x"}.Item.${docs.length}`, active: true, label: "SRD", ...extra,
    system: { appliesTo, cost: 2, stackMax: 5, canPositive: true, canNegative: true, procOn: "alwaysActive", procResult: "none", procChoice: "none", positive: `<p>${name}</p>`, negative: "", easyEffects: "", ...system } });
  const inflict = "[Clash RESULT with CHOICE]\npositive:\ninflict N Bleed;\nnegative:\ngain N Bleed;";
  effect("Inflict Bleed", "weapon", { procOn: "onClash", easyEffects: inflict }); effect("Inflict Bleed", "augment", { procOn: "onClash", easyEffects: inflict }); effect("Inflict Bleed", "skill", { procOn: "onClashResult", easyEffects: inflict });
  effect("Inflict Type Fragile", "weapon", { easyEffects: "[On Use]\nheal 1 hp;" }); effect("Inflict Type Fragile", "weapon", { procOn: "onClashResult", easyEffects: "[Clash RESULT]\ninflict N Fragile;" });
  effect("Multi-Hit", "skill", { cost: 6 }); effect("Bleed", "skill"); effect("Bleed+", "skill", { cost: 1 });
  effect("Dice Max Up", "weapon", { easyEffects: "[Always Active]\npower up attack N;" });
  effect("Bleed Bonus", "augment", { easyEffects: "[On Clash Start]\npower up CHOICE N;" }); effect("Terror Resistance", "augment", { cost: 1, easyEffects: "[On Taking Terror Damage]\npositive:\nreduce damage by N;\nnegative:\nincrease damage by N;" });
  effect("Overcharged Drive [Strength]", "augment"); effect("Overcharged Drive [Endurance]", "augment");
  effect("Guarded", "outfit", { easyEffects: "# Lo resuelve el modulo." }); effect("Apagado", "outfit", { cost: 3 }, { active: false, label: "Boi's" });
  effect("Retaliate", "augment", {}, { pack: "m.maxo-effects" });
  const item = (name, type, system) => docs.push({ name, type, uuid: `Compendium.m.items.Item.${docs.length}`, active: true, label: "x", img: "plantilla.webp", system });
  item("Awakened Mystery: Melee Attack", "weapon", { weaponType: "melee", formProperty: "innate", handProperty: "def2h", bonusEP: 2, easyEffects: "[Always Active]\nset dice formula to 1d16;" });
  item("Manifested Mystery", "augment", { active: false }); item("Rope", "tool", { form: "reusable", handProperty: "handless", toolKind: "market", damageType: "", inventoryTag: "tool", rank: 1, description: "<p>10 metros.</p>", effects: [], quantity: 1 });
  docs.push({ name: "Burn", type: "status", active: true, uuid: "s", system: {} });
  const byId = new Map(docs.map((d) => [d.uuid, d]));
  const catalog = I.createCatalog(docs);

  const access = { gm: true };
  const sections = createSections("m", { isOn: () => true, isGM: () => access.gm, rankOf: () => 1, spent: () => false, warn() {}, closed: async () => {} });
  const build = (sanity = "cr") => I.createBuilder({
    moduleId: "m", rank: (level) => Math.floor(level / 3) + 1, denied: (data, actor) => sections.createDenied(data, actor, access.gm), sanity: () => ({ value: sanity, options: { maxos1: "Quickfix 1" } }),
    script: async (effects) => { const old = globalThis.fromUuid; globalThis.fromUuid = async (id) => byId.get(id) ?? null; try { const text = await S.buildEasyEffectsFromEffects(effects); return text ? S.wrapSyncedRegion(text) : ""; } finally { globalThis.fromUuid = old; } },
    join: (current, next) => S.applySyncedRegion(current, S.splitManagedRegion(next).managedInner),
  });

  // ── Lectura ──
  check("links", R.parseLink("https://docs.google.com/spreadsheets/d/1Y76fwWQNc9ARkRcaVpCF_zxV1/edit?gid=5#gid=5")?.gid, "5", R.parseLink("https://docs.google.com.malo.com/spreadsheets/d/1Y76fwWQNc9ARkRcaVpCF_zxV1/"), null, R.parseLink("https://malo.com/?docs.google.com/spreadsheets/d/1Y76fwWQNc9ARkRcaVpCF_zxV1"), null, R.parseLink("hola"), null);
  check("CSV con comillas y saltos", j(R.readCsv('a,"b ""c"", d\ne",\r\n,x')), j([["a", 'b "c", d\ne', ""], ["", "x"]]));
  const failsWith = async (label, run, pattern) => { let message = "no fallo"; try { await run(); } catch (error) { message = error instanceof R.SheetError ? error.message : `otro error: ${error.message}`; } check(label, pattern.test(message) || message, true); };
  const reply = (body, { ok = true, type = "text/csv" } = {}) => ({ ok, headers: { get: () => type }, text: async () => body });
  const url = "https://docs.google.com/spreadsheets/d/1Y76fwWQNc9ARkRcaVpCF_zxV1/edit";
  await failsWith("link invalido", () => R.openLink("hola"), /no es un link/);
  await failsWith("ficha privada", async () => (await R.openLink(url, async () => { throw new TypeError("Failed to fetch"); })).read("1"), /compartila/);
  await failsWith("pide iniciar sesion", async () => (await R.openLink(url, async () => reply("<html>", { type: "text/html" }))).read("1"), /compartila/);
  await failsWith("no existe", async () => (await R.openLink(url, async () => reply("", { ok: false }))).read("1"), /compartila/);
  await failsWith("archivo que no es Excel", () => R.openFile(new ArrayBuffer(100)), /no es un Excel/);
  await failsWith("otra planilla", async () => R.parseSheet({ char: [["Gastos", "Enero"]] }), /CharSheet/);
  const strange = await build().plan({ sheet: R.parseSheet({ char: sheetRows(blankSheet()), bio: [["x"]] }), catalog });
  check("con otra Bio importa el resto y avisa", strange.warnings.some((w) => /Bio.*no conozco/.test(w)), true, strange.fields["system.attributes.level.value"], 0);
  const page = 'items.push({name: "BioSheet", pageUrl: "x", gid: "7",initialSheet: ("7" == gid)});items.push({name: "Jun \\x26 co", pageUrl: "x", gid: "8",initialSheet: 1});items.push({name: "Homebrewed Effects", pageUrl: "x", gid: "9",a: 1});';
  const tabs = (await R.openLink(url, async () => reply(page))).tabs;
  check("lista de hojas", j(tabs.map((t) => `${t.name}/${t.key}`)), j(["BioSheet/7", "Jun & co/8", "Homebrewed Effects/9"]), R.pickTabs({ tabs, gid: "7" }).char.key, "8");
  check("sin la lista quedan las conocidas", (await R.openLink(url, async () => reply("otra cosa"))).tabs.length, 2);
  const many = ["CharSheet", "BioSheet", "Copy of CharSheet Ana", "Copy of BioSheet Ana", "Import Charsheet"].map((name, i) => ({ name, key: String(i) }));
  check("varias hojas", R.pickTabs({ tabs: many, gid: null }).char.key, "0", R.pickTabs({ tabs: many, gid: "2" }).bio.key, "3", R.pickTabs({ tabs: many }).chars.length, 2);

  const empty = R.parseSheet({ char: sheetRows(blankSheet()), bio: sheetRows(blankBio(), 60), homebrewed: [] });
  const none = await build().plan({ sheet: empty, catalog });
  check("la ficha vacia no trae nada", empty.items.length, 0, none.create.length, 0, none.warnings.join(), "", none.questions.length, 0, empty.loose.length, 0);

  // ── Una ficha con un objeto de cada tipo ──
  const cells = { ...blankSheet(), R13: 3, W13: 1, AB13: 2, R20: 2, W20: 0, AB20: -1, U23: 27, U21: 2, AL5: 100, AO5: 152, AZ5: 36, AO7: 24, AZ7: 6, AG14: "Burn", AO14: 3, AR15: "Raro", AZ15: 2,
    B49: "Espada", N49: "TRUE", T49: "[M] Medium", T50: "Offensive 2 Handed", D51: "TRUE", F51: "Inflict Bleed", F52: 2, H52: "On CW", M51: "Inflict [Type]\nFragile", M52: 1, O52: "CL with Def", F53: "Dice Max ↑", F54: 1, H54: "Always Active", T51: "Texto con <b> y\nsalto", AG52: 2, AG55: 8, AG56: 10,
    AI49: "Rifle", AU50: "TRUE", BA49: "[R] Suppressing", BA50: "[R] Bolt Action\nTwo-Handed", BG49: "AP", AK53: "TRUE", AK55: "TRUE", BN52: 1, AM51: "Multi-hit", AM52: 1,
    B160: "Abrigo", BB160: "Armored (Variant)", D162: "[x1.5] Weak", D164: "[x0.5] Endured", D166: "[x2] Fatal", H162: "[x0] Immune ", H164: "[x0.25] Ineffective", H166: "[x1] Normal", L162: "Guarded", L163: 1, S162: "Apagado", S163: 1, BN163: 2,
    B293: "Granada", O293: "Applied", O294: "Consumable", W293: "One Handed", B297: "TRUE", D295: "Bleed+", D296: 2, D297: "Bleed", D298: 1, R295: "Explota", AG296: 1,
    B472: "Tatuajes", AF472: "Others", AF474: "Inflict Bleed", AF475: 1, AH475: "On Atk", AM474: "Terror Resistance", AM475: -2, AF476: "Overcharged Drive", AF477: 1, AM476: "Bleed Bonus", AM477: 1, AF478: "Invento", AF479: 1, AM478: "Inexistente", AM479: 1, AZ474: 2, AD475: 2, B474: "Nubes",
    D561: "Corte", T561: 3, AA561: "Attack", D563: "Inflict Bleed", D564: 1, F564: "On CW", AH564: 2, AJ561: "Paso", AZ561: 1, BG561: "Innate: Evasion", BN564: 1, D583: "Grito", AA583: "Action",
    B28: "Rope x3", F28: "Con nudos", B30: "Granada x2", AC30: "TRUE", AG28: "Foto", AK28: "De la familia", AG40: "Pan",
    D871: "Furia", F875: "TRUE", H873: "Inflict Bleed", H874: 3, J874: "On CW", V873: "Un golpe", BF871: 15, BN874: 2, D883: "Colmillo", AA883: "TRUE", BD883: "[M] Heavy", BD884: "[M] Defensive 1 Handed", F885: "TRUE", BN886: 2, D919: "Lampara", AV920: "Reusable", D931: "Forma", D933: "Retaliate", D934: 1, R933: "Mysterious Function 1", AA933: 4, BN934: 2,
    D829: "Ira pura", D944: "Golpe final", D946: "Hace mucho daño" };
  const bioCells = { ...blankBio(), G4: "Ana", G5: "Fixer", F6: "20", N6: "1.70", F7: "Distrito 1", N7: "Distrito 2", F8: "Alta, \"seria\"", F14: "Pasado", F20: "Tranquila", F26: "1,500", F28: "Nota", F40: "Historia", AH6: "Beto", AK6: "S", AM6: "F", AO6: "?", AQ6: "Hermano", AU6: "Lo extraña" };
  const extra = { B3: "Invento", F3: 4, G3: 2, I3: "Hace algo", B4: "Nota suelta" };
  const pages = { BioSheet: sheetRows(bioCells, 60), CharSheet: sheetRows(cells), "Homebrewed Effects": sheetRows(extra, 10) };
  const sheet = R.parseSheet({ char: R.readCsv(toCsv(pages.CharSheet)), bio: R.readCsv(toCsv(pages.BioSheet)), homebrewed: R.readCsv(toCsv(pages["Homebrewed Effects"])) });
  const book = await R.openFile(toXlsx(pages));
  const { char, bio } = R.pickTabs(book);
  check("el Excel da lo mismo que el link", j(await R.readCharacter(book, { char: char.key, bio: bio.key })), j(sheet), book.tabs.length, 3);

  const p = await build().plan({ sheet, catalog });
  const f = (path) => p.fields[path];
  check("datos", f("name"), "Ana", f("system.attributes.level.value"), 3, f("system.attributes.xp.value"), 3, f("system.abilities.for.value"), 3, f("system.abilities.tem.value"), -1, j(p.now), j({ hp: 100, st: null, sp: null, light: null }));
  const b = (key) => f(`system.details.biography.${key}`);
  check("bio", b("occupation"), "Fixer", b("height"), "1.70", b("residence"), "Distrito 2", b("description"), 'Alta, "seria"', b("ahn"), 1500, b("notableHistory"), "Historia", b("relationships"), "Beto — Hermano\nApproval: Support · Relationship: Family · Interaction: ?\nLo extraña");
  check("lo que no tiene lugar va a Notes", /^Nota\n\n— Special \/ Homebrew —\nIra pura\n\n— Techniques —\nGolpe final\nHace mucho daño$/.test(b("notes")) || b("notes"), true);
  const get = (name, from = p) => from.create.find((i) => i.name === name);
  const sword = get("Espada");
  check("objetos", p.create.map((i) => i.name).join(), "Espada,Rifle,Abrigo,Granada,Tatuajes,Corte,Paso,Grito,Furia,Colmillo,Lampara,Forma,Rope,Foto,Pan");
  check("arma", sword.system.weaponType, "melee", sword.system.damageType, "slash", sword.system.formProperty, "medium", sword.system.handProperty, "off2h", sword.system.rank, 2, sword.system.equipped, true, sword.system.description, "<p>Texto con &lt;b&gt; y</p><p>salto</p>");
  const said = (e) => `${e.name}/${e.stack}/${e.mode}/${e.procResult}/${e.procChoice}`;
  check("efectos del arma", sword.system.effects.map(said).join(), "Inflict Bleed/2/positive/win/none,Inflict Type Fragile/1/positive/lose/defense,Dice Max Up/1/positive/none/none", sword.system.effects[1].procOn, "onClashResult");
  check("script del arma", /\[Clash Win\]\ninflict 2 Bleed;/.test(sword.system.easyEffects), true, /\[Clash Lose\]\ninflict 1 Fragile;/.test(sword.system.easyEffects), true);
  const rifle = get("Rifle");
  check("arma ranged con formas de overCLAW", rifle.system.weaponType, "ranged", rifle.system.formProperty, "hybrid", rifle.system.handProperty, "off2h", j(rifle.flags.m.forms), j({ form: "suppressing", hand: "boltAction2h" }), rifle.system.damageType, "pierce", rifle.system.equipped, false, rifle.system.effects[0].name, "Multi-Hit", /AP/.test(rifle.system.description), true);
  const coat = get("Abrigo").system;
  check("outfit", coat.outfitProperty, "armored", get("Abrigo").flags.m.forms.outfit, "armoredVariant", j(coat.resistances), j({ hp: { slash: "weak", pierce: "endured", blunt: "fatal" }, st: { slash: "immune", pierce: "ineffective", blunt: "normal" } }), coat.equipped, true);
  check("efecto de un homebrew apagado", coat.effects[1].effectUuid, "", coat.effects[1].cost, 3, coat.effects[1].positive, "<p>Apagado</p>", p.warnings.some((w) => /Apagado.*Boi's.*apagado/.test(w)), true);
  const bomb = get("Granada").system;
  check("tool", bomb.form, "consumable", bomb.toolKind, "applied", bomb.handProperty, "oneHanded", bomb.damageType, "pierce", bomb.quantity, 2, bomb.equipped, false, bomb.effects.map((e) => e.name).join(), "Bleed,Bleed+");
  const tattoo = get("Tatuajes").system;
  check("augment", tattoo.effects.map(said).join(), "Inflict Bleed/1/positive/none/attack,Terror Resistance/2/negative/none/none,Overcharged Drive/1/positive/none/none,Bleed Bonus/1/positive/none/none,Invento/1/positive/none/none,Inexistente/1/positive/none/none", /increase damage by 2/.test(tattoo.easyEffects), true, /Specialized part 1: 2/.test(tattoo.description), true, tattoo.active, true);
  check("efecto escrito por la persona", tattoo.effects[4].cost, 4, tattoo.effects[4].positive, "<p>Hace algo</p>");
  check("skills", get("Corte").system.lightCost, 3, get("Paso").system.skillType, "evade", get("Paso").system.innate, true, get("Grito").system.skillType, "stat");
  const rope = get("Rope").system;
  check("inventario", rope.quantity, 3, rope.description, "<p>10 metros.</p><p>Con nudos</p>", rope.form, "reusable", get("Rope").img, "plantilla.webp", get("Foto").system.inventoryTag, "narrative", get("Pan").system.inventoryTag, "stock");
  const fury = get("Furia");
  check("Awakened", fury.type, "weapon", fury.flags.m.mystery, "awakened", fury.system.damageType, "pierce", fury.system.equipped, false, /^\[Always Active\]\nset dice formula to 1d16;\n\n# >>> synced[\s\S]*inflict 3 Bleed/.test(fury.system.easyEffects), true, /SP: 15/.test(fury.system.description), true);
  check("Permanent y Manifested", get("Colmillo").flags.m.forms.form, "heavy", get("Colmillo").system.handProperty, "def1h", get("Lampara").system.compact, true, get("Forma").system.active, false, get("Forma").system.effects[0].name, "Retaliate", sections.kindOf(get("Forma"), { type: "character" }).mystery, "manifested");
  check("estados", j(p.statuses), j([{ name: "Burn", stacks: 3 }]), p.warnings.some((w) => /Raro/.test(w)), true);
  check("avisa puntos de mas", p.warnings.some((w) => /Espada: usa 10 puntos y el máximo es 8/.test(w)), true);
  check("avisa la formula de SP", p.warnings.some((w) => /SP máximo: 24.*Quickfix 1/.test(w)), true, (await build("maxos1").plan({ sheet, catalog })).warnings.some((w) => /SP máximo/.test(w)), false, p.warnings.some((w) => /HP máximo/.test(w)), false);
  for (const one of p.create) { cases++; try { parse(one.system.easyEffects); } catch (error) { failures.push(`Importar, script de ${one.name}: ${error.message}`); } }

  // ── Preguntas ──
  const asked = (text) => p.questions.find((q) => q.id.includes(text)).id;
  check("pregunta lo que la ficha no dice", p.questions.length, 3, asked("Inflict Bleed/resultado"), "augment/Tatuajes/Inflict Bleed/resultado");
  const answers = { [asked("resultado")]: "win", [asked("variante")]: "Overcharged Drive [Strength]", [asked("tirada")]: "attack" };
  const q = await build().plan({ sheet, catalog, answers });
  check("usa las respuestas", get("Tatuajes", q).system.effects.map(said).slice(0, 4).join(), "Inflict Bleed/1/positive/win/attack,Terror Resistance/2/negative/none/none,Overcharged Drive [Strength]/1/positive/none/none,Bleed Bonus/1/positive/none/attack", /\[Clash Win with Attack\]\ninflict 1 Bleed/.test(get("Tatuajes", q).system.easyEffects), true);

  const why = p.questions.find((one) => one.id.endsWith("Tatuajes/Inflict Bleed/resultado"));
  check("la pregunta trae contexto", why.title, "Tatuajes (augment): Inflict Bleed ×1, versión positiva", j(why.context), j(["Qué hace: Inflict Bleed", "La ficha dice: «On Atk»."]));
  check("texto de un efecto", I.effectText("<p>Apply [N] [[/status Bleed]] to A &amp; B, [N+2] or [2*N].&nbsp;</p>", 3), "Apply 3 Bleed to A & B, 5 or 6.", I.effectText("@UUID[Item.x]{Boost} [N-1] [Type]", 2), "Boost 1 [Type]");

  const store = (plan) => {
    const actor = { type: "character", flags: { m: { sheet: structuredClone(plan.flags), access: { ego: true } } }, items: plan.create.map((data, i) => ({ id: `i${i}`, ...structuredClone(data) })) };
    apply(actor, plan);
    return actor;
  };
  function apply(actor, plan) {
    for (const [route, value] of Object.entries(plan.fields)) { const keys = route.split("."); const last = keys.pop(); keys.reduce((o, k) => (o[k] ??= {}), actor)[last] = value; }
    actor.items = actor.items.filter((i) => !plan.remove.some((r) => r.id === i.id));
    for (const { _id, ...change } of plan.update) { const one = actor.items.find((i) => i.id === _id); one.name = change.name; Object.assign(one.system, structuredClone(change.system)); Object.assign(one.flags.m, structuredClone(change.flags.m)); }
    actor.flags.m.sheet = structuredClone(plan.flags);
  }
  const quiet = (plan) => [Object.keys(plan.fields).length, plan.create.length, plan.update.length, plan.remove.length].join();

  // ── Ficha V1.5: la Bio empieza una columna antes, no hay condiciones y varias formulas dan error ──
  const oldCells = { ...cells, AO5: "#N/A", AG55: "#N/A", AK28: "#REF!", H873: "Charge - Burn", M53: "Inflict Bleed", M54: -2, T51: "Inflict Bleed 2 - On Clash Win\nOtra cosa" };
  for (const ref of ["H52", "O52", "H54", "AH475", "F564", "J874", "D871", "V873", "F875", "H874", "J874"]) delete oldCells[ref];
  oldCells.H874 = 1;
  const old = R.parseSheet({ char: sheetRows(oldCells), bio: sheetRows({ ...bioCells, F26: "150k" }, 60).map((row) => row.slice(1)), homebrewed: [] });
  check("V1.5: la Bio", old.name, "Ana", old.bio.height, "1.70", old.bio.relationships, sheet.bio.relationships, old.bio.ahn, 150000);
  check("V1.5: errores y muestras de la plantilla", old.max.hp, null, old.items.find((i) => i.name === "Foto").text, "", old.items.some((i) => i.type === "awakened"), false);
  const oldPlan = await build().plan({ sheet: old, catalog });
  const both = oldPlan.questions.filter((one) => /^weapon\/Espada\/Inflict Bleed\/resultado/.test(one.id));
  check("V1.5: distingue la version positiva de la negativa", both.map((one) => one.title).join(), "Espada (arma): Inflict Bleed ×2, versión positiva,Espada (arma): Inflict Bleed ×2, versión negativa",
    both[0].context.slice(1).join(" "), "La ficha no dice cuándo se activa. En la descripción: «Inflict Bleed 2 - On Clash Win»", oldPlan.warnings.some((w) => /Espada: usa/.test(w)), false);
  for (const [text, value] of [["1,500", 1500], ["150k", 150000], ["1.5M Ahn", 1500000], ["2 millones", 2000000], ["-300", -300], ["nada", 0]]) check(`Ahn ${text}`, R.parseSheet({ char: sheetRows(blankSheet()), bio: sheetRows({ ...blankBio(), F26: text }, 60) }).bio.ahn, value);

  // ── Sin nombre ──
  const blank = structuredClone(cells);
  for (const ref of ["B49", "B293", "D561", "B30", "D883"]) delete blank[ref];
  blank.BB160 = "Swift"; delete blank.B160; for (const ref of ["L162", "L163", "S162", "S163", "Z162"]) delete blank[ref];
  const unnamed = R.parseSheet({ char: sheetRows(blank), bio: sheetRows({ ...bioCells, G4: "" }, 60) });
  const u = await build().plan({ sheet: unnamed, catalog });
  check("pide los nombres que faltan", u.names.map((n) => n.id).join(), "nombre/personaje,nombre/weapon-1,nombre/outfit-1,nombre/tool-1,nombre/skill-1,nombre/permanent-1", u.names[1].label, "Arma 1 (Inflict Bleed 2, Inflict [Type] Fragile 1, Dice Max ↑ 1)", u.names[2].label, "Outfit 1 (Swift)");
  check("sin contestar usa el generico", u.fields.name, "Personaje importado", !!get("Arma 1", u), true, !!get("Outfit 1", u), true, p.names.length, 0);
  const given = { "nombre/personaje": " Beto ", "nombre/weapon-1": "Filo", "nombre/tool-1": "" };
  const w = await build().plan({ sheet: unnamed, catalog, answers: given });
  check("usa los nombres escritos", w.fields.name, "Beto", !!get("Filo", w), true, !!get("Tool 1", w), true, w.questions.map((one) => one.id).join(), u.questions.map((one) => one.id).join());
  const beto = store(w);
  const again = await build().plan({ sheet: unnamed, catalog, actor: beto });
  check("al reimportar recuerda los nombres", quiet(again), "0,0,0,0", again.names.find((n) => n.id === "nombre/weapon-1").value, "Filo", again.names.some((n) => n.id === "nombre/personaje"), false);
  beto.items.find((i) => i.name === "Skill 1").name = "Tajo";
  const renamed = await build().plan({ sheet: unnamed, catalog, actor: beto });
  check("respeta el nombre puesto en Foundry", renamed.questions.some((one) => /Foundry/.test(one.label)), false, renamed.update.map((one) => one.name).join(), "Tajo");

  // ── Volver a importar ──
  const redo = (actor, next = sheet, given = null) => build().plan({ sheet: next, catalog, actor, answers: given });
  let actor = store(q);
  let r = await redo(actor);
  check("sin cambios no toca nada y recuerda las respuestas", quiet(r), "0,0,0,0", r.now, null, r.statuses.length, 0, r.questions.map((one) => one.value).join(), Object.values(answers).sort((a, z) => r.questions.findIndex((o) => o.value === a) - r.questions.findIndex((o) => o.value === z)).join());
  check("los flags no llevan claves con puntos", j(Object.keys(actor.flags.m.sheet)), j(["answers", "fields"]), Array.isArray(actor.flags.m.sheet.fields), true);
  const swordOf = (a) => a.items.find((i) => i.name === "Espada");
  swordOf(actor).system.equipped = false; actor.items.push({ id: "propio", name: "Mio", type: "weapon", system: {}, flags: {} }); swordOf(actor).system.easyEffects += "\n\n[On Use]\nheal 1 hp;";
  const other = structuredClone(sheet);
  other.items.find((i) => i.name === "Espada").effects[0].stack = 3; other.items = other.items.filter((i) => i.name !== "Corte"); other.abilities.for = 4; other.bio.age = "21";
  r = await redo(actor, other);
  check("aplica lo que cambio en la ficha", r.update.map((u) => u.name).join(), "Espada", r.remove.map((u) => u.name).join(), "Corte", Object.keys(r.fields).join(), "system.abilities.for.value,system.details.biography.age");
  check("conserva lo de Foundry", "equipped" in r.update[0].system, false, r.kept.includes("Mio"), true, /inflict 3 Bleed[\s\S]*<<< synced effects\n\n\[On Use\]\nheal 1 hp;$/.test(r.update[0].system.easyEffects) || r.update[0].system.easyEffects, true);
  apply(actor, r); check("despues queda igual", quiet(await redo(actor, other)), "0,0,0,0");

  actor = store(q); swordOf(actor).system.effects[0].stack = 5; actor.system.details.biography.age = "33"; actor.items.find((i) => i.name === "Corte").system.lightCost = 9;
  r = await redo(actor, other);
  const pending = r.questions.filter((one) => /Foundry/.test(one.label));
  check("pregunta por lo editado en los dos lados", pending.length, 3, pending.every((one) => one.value === "keep"), true, r.update.length, 0, r.remove.length, 0, "system.details.biography.age" in r.fields, false);
  apply(actor, r); check("si se deja, vuelve a preguntar", (await redo(actor, other)).questions.filter((one) => /Foundry/.test(one.label)).length, 3);
  r = await redo(actor, other, Object.fromEntries(pending.map((one) => [one.id, "sheet"])));
  check("o se queda con la ficha", r.update.length, 1, r.remove.length, 1, r.fields["system.details.biography.age"], "21");

  const mine = { type: "character", name: "Ana vieja", flags: {}, system: { abilities: { for: { value: 1 } }, details: { biography: { notes: "", residence: "Mi casa" } } }, items: [{ id: "a", name: "espada", type: "weapon", system: {}, flags: {} }] };
  r = await redo(mine);
  check("sobre una ficha hecha a mano", r.questions.some((one) => one.id === "objeto/a"), true, r.update[0]._id, "a", r.warnings.some((w) => /Se reemplaza.*Nombre.*Fortitude.*Residence/.test(w)), true);
  check("se puede conservar o duplicar", (await redo(mine, sheet, { "objeto/a": "keep" })).update.length, 0, (await redo(mine, sheet, { "objeto/a": "both" })).create.length, 15);
  const thin = structuredClone(sheet); thin.bio.residence = "";
  check("lo vacio de la ficha no borra lo escrito", "system.details.biography.residence" in (await redo(mine, thin)).fields, false);

  // ── Permisos ──
  access.gm = false;
  r = await build().plan({ sheet, catalog });
  check("sin acceso a E.G.O no se importa", r.create.some((i) => i.flags.m.section === "ego"), false, r.warnings.filter((w) => /no tiene acceso a E\.G\.O/.test(w)).length, 4);
  actor = { type: "character", flags: { m: { access: { ego: true } } }, items: [] };
  check("con acceso si", (await redo(actor)).create.filter((i) => i.flags.m.section === "ego").length, 4);

  // ── Formas ──
  for (const [slot, options] of Object.entries(FORMS)) for (const [id, form] of Object.entries(options)) {
    const found = I.matchForm(slot, form.text, form.type === "ranged");
    check(`forma ${form.text}`, found?.id, id, found?.base, form.base);
  }
  for (const [slot, text, base] of [["form", "[M/R] Hybrid", "hybrid"], ["form", "[R] Low Cal", "lowCaliber"], ["form", "[R] High Caliber", "highCaliber"], ["hand", "[M] Defensive 2 Handed", "def2h"], ["outfit", "Balanced", "balanced"]]) check(`forma ${text}`, I.matchForm(slot, text)?.base, base, I.matchForm(slot, text)?.id, "");
  check("Multipurpose con sus dos formas", I.matchForm("form", "[M] Multipurpose (Small/Long)").id, "multipurpose", I.matchForm("form", "Otra cosa"), null);
  return `Importar fichas: ${cases} casos correctos.`;
}

async function main() {
  const load = (file) => import(pathToFileURL(path.join(systemDir, "module", "easy-effects", file)).href);
  const { parse } = await load("parser.js");
  const { execute, executeAlwaysActive } = await load("interpreter.js");
  const { getPersistentFlag, applyEEMetaPatch } = await load("ee-meta.js");
  const failures = [];
  const covered = new Set();

  for (const [file, trigger, sheet, extra, check] of CASES) {
    const [homebrew, slug] = file.split("/");
    covered.add(file);
    const ast = parse(fs.readFileSync(path.join(SRC, homebrew, "ee", "status", `${slug}.ee`), "utf8"));
    const actor = new FakeActor(sheet);
    const attacker = new FakeActor();
    const item = makeItem(Object.keys(sheet.statuses)[0], "status", actor);
    const bag = {};
    const context = {
      self: actor, target: attacker, attacker, item, bag, flag: (key) => getPersistentFlag(null, item, key), ...extra,
      ...(extra.damage ? { damage: { ...extra.damage } } : {}), ...(extra.heal ? { heal: { ...extra.heal } } : {}),
    };
    if (extra.clash) context.clash = { bonuses: { attacker: bag, defender: {} } };
    if (extra.flags) await applyEEMetaPatch(item, { set: extra.flags });
    const label = `${file} [${trigger}] ${JSON.stringify(sheet)}`;
    if (!ast.blocks.some((b) => b.trigger === trigger)) { failures.push(`${label}: no existe ese trigger`); continue; }
    said = [];
    context.said = () => said.length;
    globalThis.game.combat = extra.combat ? fightOf(actor) : null;
    context.counters = () => (game.combat?.combatants[0].flags.projectmoonttrpg.reactionCredits ?? []).filter((c) => c.kindRestriction === "counter").length;
    const before = errors.length;
    const { create } = ChatMessage;
    ChatMessage.getSpeaker ??= () => ({});
    ChatMessage.create = async (data) => { said.push(data.content); return data; };
    if (trigger === "Always Active") context.mods = executeAlwaysActive(ast, { self: actor, item });
    else await execute(ast, trigger, context);
    ChatMessage.create = create;
    if (errors.length > before) { failures.push(`${label}: ${errors.slice(before).join("; ")}`); continue; }
    compare(failures, label, check(actor, context));
  }
  globalThis.game.combat = null;

  const all = fs.readdirSync(SRC).flatMap((h) => {
    const dir = path.join(SRC, h, "ee", "status");
    return fs.existsSync(dir) ? fs.readdirSync(dir).map((f) => `${h}/${f.slice(0, -3)}`) : [];
  });
  for (const file of all) if (!covered.has(file)) failures.push(`${file}: falta un caso de prueba`);
  const formsSummary = await testForms(failures);
  const vengeanceSummary = await testVengeance(failures);
  const scripts = await loadScripts();
  const boiSummary = `${await testBoi(failures, scripts)}\n${await testOverclaw(failures, scripts)}\n${await testHazards(failures, scripts)}\n${await testMaxo(failures, scripts)}\n${await testPartials(failures, scripts)}\n${await testSections(failures, scripts)}\n${await testImporter(failures, scripts, { parse })}`;
  await testRegen(failures, scripts, { parse, execute });
  await testHazardMap(failures, scripts);
  const baseSummary = await testBase(failures, scripts, { load, parse });
  const attacksSummary = await require("./test-attacks.cjs")(failures, { scripts, load, compare, Holder, fakeTools });
  const { hooks } = await testMain(failures, scripts);
  await testMysteryCost(failures, hooks);
  await testLiveText(failures, hooks);
  await testAmmoLimit(failures, hooks);
  await testBaseMain(failures, hooks);
  await testAttacksMain(failures, hooks);
  await testMapPicker(failures, scripts);
  await testBaseMenu(failures, hooks, pathToFileURL(systemDir.replace(/[\\/]$/, "")).href);
  await testReloadMenu(failures, hooks, pathToFileURL(systemDir.replace(/[\\/]$/, "")).href);
  for (const name of ["_commitAddStatusStacks", "_commitAddPendingStatusStacks"]) {
    if (!fs.readFileSync(path.join(systemDir, "module/actor/actor.js"), "utf8").includes(`async ${name}({ canonicalName, add`)) failures.push(`El sistema cambio ${name}: revisar el maximo de Ammo`);
  }
  scripts.clean();
  const effects = await testEffects({ load, parse, execute, executeAlwaysActive }, failures);
  if (warnings.length) console.log(`Avisos del sistema:\n- ${[...new Set(warnings)].join("\n- ")}`);
  if (failures.length) { console.log(`Pruebas fallidas:\n- ${failures.join("\n- ")}`); process.exitCode = 1; return; }
  console.log(`Estados: ${CASES.length} casos correctos sobre ${all.length} scripts\n${effects}\n${formsSummary}\n${vengeanceSummary}\n${boiSummary}\n${baseSummary}\n${attacksSummary}`);
}

main().catch((error) => { console.log(error.stack); process.exitCode = 1; });
