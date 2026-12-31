import { HOMEBREW_REGISTRY } from "../../../systems/projectmoonttrpg/module/homebrew/homebrew-registry.js";
import { applyDiceBonuses } from "../../../systems/projectmoonttrpg/module/easy-effects/dice-formula.js";
import { computeEffectSummary } from "../../../systems/projectmoonttrpg/module/effects/effect-summary.js";
import { getPersistentFlag } from "../../../systems/projectmoonttrpg/module/easy-effects/ee-meta.js";
import { runAsOwnerOrGM, runEEMetaPatch } from "../../../systems/projectmoonttrpg/module/easy-effects/gm-route.js";
import { promptChoiceDialog } from "../../../systems/projectmoonttrpg/module/easy-effects/choice-dialog.js";
import { MOVEMENT_NATURES, beginPendingMovement, createMovementPlan } from "../../../systems/projectmoonttrpg/module/movement/movement-plan.js";
import { executeMovementPlan } from "../../../systems/projectmoonttrpg/module/movement/movement-commit.js";
import { snapshotTokenOrigin } from "../../../systems/projectmoonttrpg/module/movement/movement-points.js";
import { postForceCollisionDamage } from "../../../systems/projectmoonttrpg/module/falling/damage.js";
import { createForms } from "./forms.js";
import { createSections } from "./sections.js";
import { getRankFromLevel } from "../../../systems/projectmoonttrpg/module/actor/progression.js";
import { emitProc, emitToolUsed } from "../../../systems/projectmoonttrpg/module/easy-effects/registry.js";
import { tokenDistanceSquares } from "../../../systems/projectmoonttrpg/module/canvas/spatial.js";
import { declareActorAction } from "../../../systems/projectmoonttrpg/module/action-economy/declare.js";
import { reduceStatusPauseBudget, reduceStatusStandardBudget } from "../../../systems/projectmoonttrpg/module/action-economy/formulas.js";
import { createMaxo } from "./maxo.js";
import { payRegen } from "./regen.js";
import { createBoi, createVengeance, effectN } from "./boi.js";
import { createOverclaw } from "./overclaw.js";
import { createBase } from "./base.js";
import { resolveResistance } from "../../../systems/projectmoonttrpg/module/damage-application.js";
import { describeReduceStatusOptions } from "../../../systems/projectmoonttrpg/module/action-economy/reduce-status-data.js";
import { isFreeMovementAction } from "../../../systems/projectmoonttrpg/module/movement/movement-cost.js";
import { CompendiumManager } from "../../../systems/projectmoonttrpg/module/homebrew/compendium/compendium-manager.js";
import { applySyncedRegion, buildEasyEffectsFromEffects, splitManagedRegion, stampEffectEasyEffects, wrapSyncedRegion } from "../../../systems/projectmoonttrpg/module/easy-effects/sync-from-effects.js";
import { createCatalog, createImporter } from "./importer.js";
import { SheetError } from "./sheet-reader.js";
import { createHazards } from "./hazards.js";
import { createHazardMap } from "./hazard-map.js";
import { createAttackFlow, fixRoll } from "./attack-flow.js";
import { resolveActingUser } from "../../../systems/projectmoonttrpg/module/acting-user.js";

const MODULE_ID = "pmttrpg-private-homebrew";
const SYSTEM_ID = "projectmoonttrpg";
const RELOAD_ICON = "systems/projectmoonttrpg/assets/icons/limbus_assets/Basic%20Effects/Ammo/Reload.webp";

/** Homebrews del modulo. El id coincide con el del menu Homebrew del sistema cuando ya tiene uno reservado. */
const HOMEBREWS = [
  {
    id: "overclaw",
    label: "OverCLAW",
    hint: "Optimized, variated, enhanced and rebalanced Community-Led Additional Works.",
    packs: ["overclaw-statuses", "overclaw-effects", "overclaw-items", "overclaw-journal"],
  },
  {
    id: "boi",
    label: "Boi's Homebrew",
    hint: "Boi's Homebrew Effects List: Shin, Mang, Tilted, Vengeance's Mark, Blade's Art.",
    packs: ["boi-statuses", "boi-effects", "boi-journal"],
  },
  {
    id: "maxoAmr",
    label: "Maxo's Abnormal Mystery Research",
    hint: "Mysteries, Distortions, Abnormalities and more.",
    packs: ["maxo-statuses", "maxo-effects", "maxo-items", "maxo-enemies", "maxo-journal"],
  },
];

// Corre al cargar el archivo, antes de "init": el sistema lee esta lista en "init" para armar su menu.
for (const { id, label, hint, packs } of HOMEBREWS) {
  const compendiumPacks = packs.map((name) => `${MODULE_ID}.${name}`);
  const entry = HOMEBREW_REGISTRY.find((h) => h.id === id);
  if (entry) {
    entry.implemented = true;
    entry.compendiumPacks = [...new Set([...entry.compendiumPacks, ...compendiumPacks])];
  } else {
    HOMEBREW_REGISTRY.push({ id, label, hint, implemented: true, compendiumPacks });
  }
}

// Equipment Forms de overCLAW: las opciones aparecen con ese homebrew activo; las ya elegidas siguen funcionando.
const forms = createForms(MODULE_ID);
// i18nInit: el sistema ya registro sus clases en "init" y todavia no se cargo ningun documento.
Hooks.once("i18nInit", () => forms.patch({
  ItemClass: CONFIG.Item.documentClass, ActorClass: CONFIG.Actor.documentClass, applyDiceBonuses, computeEffectSummary,
}));
Hooks.on("renderPMTTRPGItemSheet", (app, element) => forms.extendItemSheet(app.document, element, {
  enabled: game.settings.get(SYSTEM_ID, "overclaw") === true, editable: app.isEditable,
}));
Hooks.on("renderPMTTRPGCharacterSheet", (app, element) => forms.relabelActorSheet(app.document, element, (key) => game.i18n.localize(key)));

// ── Lo que comparten los archivos de cada homebrew ───────────────────────────

const isOn = (homebrew) => game.settings.get(SYSTEM_ID, homebrew) === true;
// Puede pedirse mientras el mundo carga, antes de que existan los combates.
const combatOf = (actor) => (game.combats?.contents ?? []).find((c) => c.started && c.combatants.some((f) => f.actor?.uuid === actor?.uuid)) ?? null;
/** Token de un personaje: el del combate, o el que este en la escena abierta. */
const tokenOf = (actor) => actor?.token ?? combatOf(actor)?.combatants.find((c) => c.actor?.uuid === actor.uuid)?.token
  ?? globalThis.canvas?.scene?.tokens.find((t) => t.actor?.uuid === actor?.uuid) ?? null;
const sideOf = (actor) => tokenOf(actor)?.disposition ?? actor?.prototypeToken?.disposition ?? null;

async function say(actor, text) {
  const { escapeHTML } = foundry.utils;
  await ChatMessage.create({
    content: `<p><strong>${escapeHTML(actor?.name ?? "")}</strong>: ${escapeHTML(text)}</p>`,
    whisper: tokenOf(actor)?.hidden ? ChatMessage.getWhisperRecipients("GM") : [],
  });
}

async function roll(formula) {
  const die = await new Roll(formula).evaluate();
  await die.toMessage?.();
  return die.total;
}

/** Todos los personajes del combate, o los de la escena si no hay combate. */
const fighters = (actor) => crowd(combatOf(actor));
function crowd(combat) {
  const all = combat ? combat.combatants.map((c) => c.actor) : [...(globalThis.canvas?.scene?.tokens ?? [])].map((t) => t.actor);
  const seen = new Set();
  return all.filter((a) => a && !seen.has(a.uuid) && seen.add(a.uuid));
}
/** Aliados de un personaje: los de su lado. */
const alliesOf = (actor) => fighters(actor).filter((a) => a.uuid !== actor.uuid && sideOf(a) === sideOf(actor));
/** Distancia en SQRs (1 = adyacente), o null si alguno no esta en la escena. */
function distance(a, b) {
  const [from, to] = [tokenOf(a), tokenOf(b)];
  return from && to && from.parent === to.parent ? tokenDistanceSquares(from, to) : null;
}
const isTurnOf = (actor) => combatOf(actor)?.combatant?.actor?.uuid === actor?.uuid;
/** Si ya le paso el turno en esta ronda. */
function hasActed(actor) {
  const combat = combatOf(actor);
  const turn = combat?.turns.findIndex((c) => c.actor?.uuid === actor.uuid) ?? -1;
  return turn >= 0 && turn < combat.turn;
}

/**
 * Empuja (o atrae) un token en linea recta desde otro personaje. Se frena contra otro token o una pared; cada casilla
 * que falte recorrer es 1d8 de dano Force. way { x, y } fija la direccion en lugar de alejarlo. Devuelve las casillas recorridas, las que faltaron y el dano tirado.
 */
async function push({ mover, from, squares, pull = false, damage = true, stay = false, way: fixed = null }) {
  const [token, source] = [tokenOf(mover), tokenOf(from)];
  let moved = 0;
  let unspent = squares;
  if (squares <= 0) return { moved, unspent: 0, rolled: 0 };
  const grid = token?.parent?.grid;
  if (!token || (!stay && (!source || source.parent !== token.parent || !grid?.isSquare))) {
    await say(mover, `${pull ? "Atraer" : "Empujar"} ${squares} SQR (moverlo a mano).`);
    return { moved, unspent: 0, rolled: 0 };
  }
  if (!stay) {
    const cell = (t) => ({ x: Math.round(t.x / grid.sizeX), y: Math.round(t.y / grid.sizeY), w: Math.max(1, t.width), h: Math.max(1, t.height) });
    const [start, other] = [cell(token), cell(source)];
    const way = fixed ?? { x: start.x + start.w / 2 - other.x - other.w / 2, y: start.y + start.h / 2 - other.y - other.h / 2 };
    const longest = Math.max(Math.abs(way.x), Math.abs(way.y)) || 1;
    const touches = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    const others = token.parent.tokens.filter((t) => t !== token && t.actor && !t.hidden && (Number(t.elevation) || 0) === (Number(token.elevation) || 0)).map(cell);
    let free = start;
    for (let step = 1; step <= squares; step++) {
      const k = (pull ? -step : step) / longest;
      const next = { ...start, x: start.x + Math.round(way.x * k), y: start.y + Math.round(way.y * k) };
      if (others.some((o) => touches(next, o))) break;
      free = next;
      moved = step;
    }
    if (moved > 0) {
      const plan = createMovementPlan({
        nature: MOVEMENT_NATURES.FORCED, movementActionId: foundry.utils.randomID(),
        source: { kind: MODULE_ID, actorUuid: from.uuid, tokenUuid: source.uuid },
        mover: { tokenUuid: token.uuid, actorUuid: mover.uuid, combatantId: token.combatant?.id ?? null },
        reference: { type: "document", uuid: source.uuid }, pathMode: "direct", distanceMode: "upTo", distance: moved, landing: "none",
        report: { force: false }, collision: { surfaces: "stop", transitions: "stop" }, animation: "straight",
        destination: { x: token.x + (free.x - start.x) * grid.sizeX, y: token.y + (free.y - start.y) * grid.sizeY, elevation: Number(token.elevation) || 0 },
        expectedOrigins: { [token.uuid]: snapshotTokenOrigin(token) },
      });
      const result = await executeMovementPlan(beginPendingMovement(plan));
      if (!result?.ok) {
        await say(mover, `${pull ? "Atraer" : "Empujar"} ${squares} SQR (no se pudo mover solo).`);
        return { moved: 0, unspent: 0, rolled: 0 };
      }
      moved = Math.min(moved, Number(result.resolved?.actualSpaces) || 0);
    }
    unspent = pull && moved < squares ? 0 : squares - moved;
  }
  if (!damage || unspent <= 0) return { moved, unspent, rolled: 0 };
  const card = await postForceCollisionDamage(token, { stopReason: "wall", unspentSpaces: unspent });
  return { moved, unspent, rolled: (card?.message?.rolls ?? []).reduce((sum, r) => sum + (Number((typeof r === "string" ? JSON.parse(r) : r).total) || 0), 0) };
}

const POOLS = { hp: "HP", st: "ST", sp: "SP", light: "Light" };
/**
 * proc Give on self with (2) as Haste, (1) as nextRound: elige un aliado y le da lo que diga cada dato. "_" vale por espacio.
 * orSelf: tambien se puede elegir uno mismo. hp, st, sp y light curan.
 */
async function give({ proccer, focus, proc }) {
  const actor = proccer ?? focus;
  const { nextRound = 0, orSelf = 0, ...gifts } = proc.binds;
  const list = Object.entries(gifts).filter(([, n]) => Number(n) > 0).map(([name, n]) => [name.replace(/_/g, " "), Number(n)]);
  const allies = [...(orSelf ? [actor] : []), ...alliesOf(actor)];
  const text = list.map(([name, n]) => `${n} ${POOLS[name] ?? name}`).join(", ");
  if (!list.length) return;
  if (!allies.length) { await say(actor, `No hay un aliado para darle ${text}.`); return; }
  const answer = await promptChoiceDialog({ actor, prompt: `¿A quién darle ${text}?`, choices: allies.map((a, i) => ({ id: `ally${i}`, label: a.name })) });
  const ally = allies[Number(String(answer ?? "").slice(4))];
  if (!answer || !/^ally\d+$/.test(answer) || !ally) return;
  for (const [name, amount] of list) {
    if (name === "light") await runAsOwnerOrGM(ally, "recoverPool", { noun: "light", amount });
    else if (POOLS[name]) await runAsOwnerOrGM(ally, "applyDamage", { amount, options: { op: "heal", pool: name, healer: actor } });
    else if (nextRound) await runAsOwnerOrGM(ally, "addPendingStatusStacks", { statusName: name, amount, arrival: "round", originUuid: actor.uuid });
    else await runAsOwnerOrGM(ally, "addStatusStacks", { statusName: name, amount, originUuid: actor.uuid });
  }
}

const tools = {
  run: runAsOwnerOrGM,
  flag: (doc, key) => getPersistentFlag(null, doc, key),
  mark: (doc, { set = {}, unset = [] }) => runEEMetaPatch(doc, { set, unset }),
  choose: (actor, prompt, choices) => promptChoiceDialog({ actor, prompt, choices }),
  round: (actor) => Number(combatOf(actor)?.round) || 0,
  roll, push, say, sideOf, alliesOf, tokenOf, fighters, distance, isTurnOf, hasActed, combatOf, isOn, proc: emitProc,
  payAction: async (actor, item) => !combatOf(actor) || (await declareActorAction({ actor, item, economyType: "action", kind: "custom", cost: 1 }))?.ok !== false,
  useItem: emitToolUsed,
  reduceBudget: ({ system }) => reduceStatusStandardBudget(system.abilities?.jus?.value, system.attributes?.rank?.value, system.attributes?.reduceStatus?.misc),
};

const fail = (what) => (error) => console.error(`${MODULE_ID} | ${what}`, error);
/** Los avisos del sistema no esperan respuesta: cada homebrew atiende los suyos de a uno y en orden. */
function listen(homebrew, handlers, active = () => isOn(homebrew)) {
  let queue = Promise.resolve();
  for (const [name, handler] of Object.entries(handlers)) {
    Hooks.on(`pmttrpg.${name}`, (payload) => {
      if (!active()) return;
      // El dado se tira apenas vuelve este aviso: lo que lo cambia no puede esperar la cola.
      if (name === "clashStarted" || name === "actorAction" || payload.procName === "Discard") { Promise.resolve(handler(payload)).catch(fail(homebrew)); return; }
      queue = queue.then(() => handler(payload)).catch(fail(homebrew));
    });
  }
}

Hooks.on("pmttrpg.procTriggered", (payload) => { if (payload.procName === "Give") give(payload).catch(fail("Give")); });

// ── Attack Replacement y ataques de más ──────────────────────────────────────

/** Lo del sistema que usa attack-flow.js. Se carga aparte: si a una versión le falta algo, el resto del módulo sigue igual. */
let attackSystem = null;
const attacksOn = () => !!attackSystem && game.settings.get(MODULE_ID, "attackReplacement") !== false;
Hooks.once("init", async () => {
  game.settings.register(MODULE_ID, "attackReplacement", {
    name: "Automatizar Attack Replacement", scope: "world", config: true, type: Boolean, default: true, requiresReload: true,
    hint: "Multi-hit, ataques en área, en línea o a varios objetivos: pide a quiénes alcanzan y saca una tarjeta por ataque. También ofrece los ataques de más (Killzone, Striker Stance, Losing Grip, Feel The Heat).",
  });
  try {
    const from = (path) => import(`../../../systems/projectmoonttrpg/module/${path}`);
    const [clashing, chat, parser, interpreter, rolls, ammunition] = await Promise.all(
      ["combat/clashing.js", "combat/clash-chat.js", "easy-effects/parser.js", "easy-effects/interpreter.js", "combat/clash-rolls.js", "item/ammunition.js"].map(from));
    const found = {
      initiateAttack: clashing.initiateAttack, updateAttackCard: chat.updateAttackCard, parse: parser.parse, execute: interpreter.execute,
      attackDice: (...args) => rolls.buildOffensiveDiceParts(...args).formula, consumeAmmo: (ammo, actor) => ammunition.consumeAmmunitionCharge(ammo, { actor }),
    };
    if (!rolls.buildOffensiveDiceParts || !ammunition.consumeAmmunitionCharge || Object.values(found).some((one) => typeof one !== "function")) throw new Error("Esta versión del sistema no tiene lo que hace falta.");
    attackSystem = found;
  } catch (error) { fail("Attack Replacement")(error); }
});
const attacks = createAttackFlow(MODULE_ID, {
  ...tools, fail, enabled: attacksOn,
  get system() { return attackSystem; },
  mine: (message) => message.isAuthor, message: (id) => game.messages.get(id), messages: () => game.messages.contents,
  canAct: (actor) => actor.isOwner, warn: (text) => ui.notifications.warn(text),
  resolve: (actorId, tokenId) => (tokenId ? sceneToken(tokenId)?.actor ?? null : game.actors.get(actorId) ?? null),
  /** Objetivo con los datos que espera el sistema. */
  target(actor, tokenId, actorId) {
    const token = tokenId ? sceneToken(tokenId) : null;
    const to = token?.actor ?? (tokenId ? null : game.actors.get(actorId));
    if (!to) return null;
    const combatant = combatOf(to)?.combatants.find((one) => (token ? one.tokenId === token.id : one.actor?.uuid === to.uuid)) ?? null;
    return { targetActor: to, targetActorId: to.id, targetToken: token, targetTokenId: token?.id ?? null, targetCombatant: combatant, targetCombatantId: combatant?.id ?? null,
      targetName: combatant?.name ?? token?.name ?? to.name, targetImg: token?.texture?.src ?? to.img };
  },
  shots: (actor, weapon) => overclaw.shots(actor, weapon), shoot: (actor, weapon, amount) => (isOn("overclaw") ? overclaw.shoot(actor, weapon, amount) : false),
  drink: (actor, amount) => overclaw.drink(actor, amount),
  resist: (actor, pool, type) => resolveResistance(actor, pool, type),
  map: {
    ready: (token) => !!token && globalThis.canvas?.ready === true && canvas.scene?.id === token.parent?.id && token.parent.grid.isSquare === true,
    standing: (token) => hazardMap.standing(token), choose: (order) => hazardMap.choose(order), pick: (order) => hazardMap.pick(order),
    units: (token) => token.parent.tokens.filter((one) => one.actor && !one.hidden && !one.combatant?.defeated).map((one) => ({
      id: one.id, actor: one.actor, name: one.name, distance: one === token ? 0 : tokenDistanceSquares(token, one) ?? Infinity, cells: token.parent.grid.isSquare ? hazardMap.standing(one).cells : [] })),
    /** Si una pared corta el paso entre dos casillas vecinas. */
    blocked(token) {
      const { grid } = token.parent;
      return (from, to) => token.object?.checkCollision(grid.getCenterPoint(to), { origin: grid.getCenterPoint(from), type: "move", mode: "any" }) === true;
    },
  },
  /** Lleva el token a una casilla sin gastar movimiento ni provocar Opportunity Attacks. */
  async move(actor, cell) {
    const token = tokenOf(actor);
    const { x, y } = token.parent.grid.getTopLeftPoint(cell);
    const result = await executeMovementPlan(beginPendingMovement(createMovementPlan({
      nature: MOVEMENT_NATURES.FORCED, movementActionId: foundry.utils.randomID(),
      source: { kind: MODULE_ID, actorUuid: actor.uuid, tokenUuid: token.uuid }, mover: { tokenUuid: token.uuid, actorUuid: actor.uuid, combatantId: token.combatant?.id ?? null },
      reference: { type: "document", uuid: token.uuid }, pathMode: "direct", distanceMode: "upTo", distance: Math.ceil(Math.max(Math.abs(x - token.x) / token.parent.grid.sizeX, Math.abs(y - token.y) / token.parent.grid.sizeY)), landing: "none",
      report: { force: false }, collision: { surfaces: "stop", transitions: "stop" }, animation: "straight",
      destination: { x, y, elevation: Number(token.elevation) || 0 }, expectedOrigins: { [token.uuid]: snapshotTokenOrigin(token) },
    })));
    if (!result?.ok) await say(actor, "no se pudo mover solo: movelo a mano.");
  },
});
function sceneToken(id) {
  for (const scene of [globalThis.canvas?.scene, game.combat?.scene, ...game.scenes]) if (scene?.tokens.has(id)) return scene.tokens.get(id);
  return null;
}
// Antes que los avisos de cada homebrew: les dice si el ataque es uno de los secundarios.
Hooks.on("pmttrpg.clashStarted", (payload) => { if (attacksOn()) attacks.clashFirst(payload); });
Hooks.on("pmttrpg.clashEnded", (payload) => attacks.clashEnded(payload));
Hooks.on("pmttrpg.attackConnected", (payload) => attacks.attackConnected(payload));
Hooks.on("updateChatMessage", (message) => { attacks.updated(message); });
Hooks.on("preCreateChatMessage", (message) => {
  if (attacks.byHand(message.content)) return false;
  attacks.creating(message);
  return true;
});
Hooks.on("renderChatMessageHTML", (message, html) => {
  const text = attacks.note(message);
  if (!text) return;
  const line = document.createElement("p");
  line.className = "pmhb-attack-note";
  line.textContent = text;
  (html.querySelector(".clash-card__header, .clash-result-card__vs") ?? html.querySelector(".message-content")?.firstElementChild)?.after(line);
});
Hooks.on("pmttrpg.procTriggered", ({ procName, focus, item }) => {
  if (procName === "Critical" && item && focus) attacks.critical(focus, attacks.armOf(focus)).catch(fail("Striker Stance"));
});
Hooks.on("pmttrpg.turnStart", ({ actor }) => { if (actor) attacks.turnStarted(actor).catch(fail("Bombardment")); });
Hooks.on("updateCombat", (combat, changed, options) => {
  if (changed.round === undefined || Number(options.direction) < 0 || game.user !== game.users.activeGM) return;
  // Los estados de la ronda anterior se van primero.
  setTimeout(() => { if (game.combats.has(combat.id)) attacks.newRound(combat, crowd(combat)).catch(fail("The Finale")); }, 2000);
});
Hooks.once("init", () => {
  const { prototype } = foundry.dice.Roll;
  const { evaluate } = prototype;
  prototype.evaluate = async function (...args) {
    const roll = await evaluate.apply(this, args);
    return this.data?.pmhbTotal === undefined ? roll : fixRoll(roll, foundry.dice.terms);
  };
});
const GRIP = `${MODULE_ID}.grip`;
Hooks.once("ready", () => {
  const { registerActionProvider, registerCustomActionExecutor } = game.projectmoonttrpg?.actions ?? {};
  if (!registerActionProvider || !registerCustomActionExecutor) return;
  registerCustomActionExecutor(GRIP, {
    availability(descriptor, { actor }) { const one = attacks.grip(actor); return { available: !!one && !one.why, reason: one?.why }; },
    execute: async (descriptor, { actor }) => (await attacks.grip(actor)?.run() ? { ok: true } : { ok: false, reason: "cancelled" }),
  });
  registerActionProvider({
    id: GRIP,
    getActions({ actor }) {
      const one = actor && isOn("overclaw") ? attacks.grip(actor) : null;
      return one ? [{ id: "grip", sourceUuid: one.item.uuid, source: one.item, label: "Losing Grip: Attack", img: one.item.img, category: "equipment", order: 93, detail: "-2 Dice Power, no Skills, gain 2 Frenzy",
        economy: { type: "action", cost: 0 }, timing: "ownTurn", executor: { type: GRIP, data: {} } }] : [];
    },
  });
});

// ── Efectos del sistema base que vienen sin script ───────────────────────────

const BASE = "base";
const baseOn = () => game.settings.get(MODULE_ID, "baseEffects") !== false;
/** Puntos en casillas: con el centro, para comparar tokens de distinto tamano. */
const inSquares = (point, token, grid) => ({ x: point.x / grid.sizeX + token.width / 2, y: point.y / grid.sizeY + token.height / 2 });
const base = createBase(MODULE_ID, {
  ...tools, enabled: baseOn, stamp: stampEffectEasyEffects,
  resist: (actor, pool, type) => resolveResistance(actor, pool, type) ?? { key: "normal", multiplier: 1 },
  /** Los estados que se pueden bajar. El limite de cada accion lo pone quien la hace. */
  reducible(target) {
    const { standard, pause } = describeReduceStatusOptions(target, { budgetActor: { system: { abilities: { jus: { value: 99 } }, attributes: { rank: { value: 0 } } } } });
    return { standard: standard.map((s) => s.name), pause: pause.map((s) => s.name) };
  },
  targeted: () => [...(game.user.targets ?? [])].map((t) => t.actor).filter(Boolean),
  pauseBudget: (actor) => reduceStatusPauseBudget(actor.system.abilities?.jus?.value),
  trail(actor) {
    const token = tokenOf(actor);
    const grid = token?.parent?.grid;
    if (!grid?.isSquare) return [];
    return (token.movementHistory ?? []).map((w) => ({ ...inSquares(w, token, grid), intermediate: w.intermediate === true, forced: w.forced === true || w.teleport === true || isFreeMovementAction(w.action) }));
  },
  cell(actor) {
    const token = tokenOf(actor);
    return token?.parent?.grid?.isSquare ? inSquares(token, token, token.parent.grid) : null;
  },
  async whisper(actor, text) {
    const users = game.users.filter((user) => user.isGM || actor.testUserPermission(user, "OWNER")).map((user) => user.id);
    await ChatMessage.create({ content: `<p>${foundry.utils.escapeHTML(text)}</p>`, whisper: users });
  },
});
tools.baseOn = baseOn;
tools.marked = (actor, other) => base.marked(actor, other);
listen(BASE, base.hooks, baseOn);
// Las Marks de overCLAW no dependen de la opción de los efectos del sistema.
listen("overclaw", { clashStarted: base.aim });
// Sin la cola: compara los estados apenas termina el clash.
Hooks.on("pmttrpg.clashEnded", (payload) => { if (isOn("overclaw")) base.cripple(payload).catch(fail("Crippling Mark")); });
Hooks.once("init", () => game.settings.register(MODULE_ID, "baseEffects", {
  name: "Automatizar efectos del sistema base", scope: "world", config: true, type: Boolean, default: true, requiresReload: true,
  hint: "Suma el script que les falta a 56 efectos del sistema (Give, Target for, Stance, Regeneration Storage y otros). No modifica las fichas.",
}));
// Force, Pull y Area las usan tambien estos efectos: si no hay un homebrew activo que las atienda, van por aca.
listen(BASE, {
  procTriggered(payload) {
    const { procName, focus, proccer, target, proc } = payload;
    if (isOn("overclaw")) return null;
    if (procName === "Area") return overclaw.area(payload);
    if (isOn("boi") || (procName !== "Force" && procName !== "Pull")) return null;
    const from = proccer && proccer.uuid !== focus.uuid ? proccer : target;
    return from ? push({ mover: focus, from, squares: Math.max(0, Number(proc.binds.squares) || 0), pull: procName === "Pull", damage: Number(proc.binds.hurt ?? 1) !== 0 }) : null;
  },
}, baseOn);

Hooks.once("i18nInit", () => {
  const { prototype: item } = CONFIG.Item.documentClass;
  const { prepareData } = item;
  // Se arma cada vez a partir de lo guardado, que nunca cambia.
  item.prepareData = function (...args) {
    prepareData.apply(this, args);
    try {
      const text = base.supplement(this);
      if (text !== null) this.system.easyEffects = text;
    } catch (error) { fail("Efectos del sistema")(error); }
    attacks.prepared(this);
  };
  const { prototype: actor } = CONFIG.Actor.documentClass;
  const prepareActor = actor.prepareData;
  actor.prepareData = function (...args) {
    prepareActor.apply(this, args);
    attacks.prepared(this, this);
  };
  // Los scripts lo leen como (self.core.dato).
  Object.defineProperty(actor, "core", { configurable: true, get() { return base.facts(this); } });
  const { addStatusStacks, addPendingStatusStacks, promotePendingStatuses } = actor;
  actor.addPendingStatusStacks = async function (statusName, amount, ...rest) {
    const order = await attacks.status(this, statusName, amount);
    return order ? addPendingStatusStacks.call(this, order.name, order.amount, ...rest) : [];
  };
  const given = (target, name, origin) => base.given(target, name, origin).catch(fail("Target for Aid"));
  actor.addStatusStacks = async function (statusName, amount, source, options = {}) {
    const order = await attacks.status(this, statusName, amount);
    if (!order) return [];
    ({ name: statusName, amount } = order);
    const name = base.panicName(this, statusName);
    const result = await addStatusStacks.call(this, name, amount, name === statusName ? source : null, options);
    if (Number(amount) > 0) given(this, name, options?.originUuid ?? options?.origin?.uuid ?? options?.origin ?? source?.system?.origin);
    return result;
  };
  actor.promotePendingStatuses = async function (options = {}) {
    const waiting = [...this.items].filter((i) => i.type === "status" && i.system?.pending && !i.system.shelved && (i.system.arrival || "round") === (options.arrival ?? "round"))
      .map((i) => [i.name, i.system.origin]);
    const result = await promotePendingStatuses.call(this, options);
    for (const [name, origin] of waiting) given(this, name, origin);
    return result;
  };
});
/** Lo que guarda la ficha va sin el texto que se suma en memoria. */
Hooks.on("preCreateItem", (item) => {
  const text = item._source?.system?.easyEffects;
  if (typeof text === "string" && base.strip(text) !== text.replace(/\s+$/, "")) item.updateSource({ "system.easyEffects": base.strip(text) });
});
Hooks.on("preUpdateItem", (item, changed) => {
  const text = foundry.utils.getProperty(changed, "system.easyEffects");
  if (typeof text !== "string") return;
  if (attacks.leaks(item, text)) { delete changed["system.easyEffects"]; delete changed.system?.easyEffects; return; }
  const clean = base.strip(text);
  if (clean === text.replace(/\r\n?/g, "\n").replace(/\s+$/, "")) return;
  if (clean === base.strip(item._source.system?.easyEffects)) { delete changed["system.easyEffects"]; delete changed.system?.easyEffects; }
  else if (changed.system) changed.system.easyEffects = clean;
  else changed["system.easyEffects"] = clean;
});

Hooks.on("preUpdateActor", (actor, changed) => {
  if (attacks.leaks(actor, changed.system?.easyEffects)) delete changed.system.easyEffects;
});
Hooks.on("updateActor", (actor, changed) => {
  if (foundry.utils.hasProperty(changed, "system.attributes.hp.value") && baseOn()) base.healthChanged(actor)?.catch(fail("Trading Wounds"));
});
let baseQueue = Promise.resolve();
function baseAsGM(step, on = baseOn()) {
  if (game.user === game.users.activeGM && on) baseQueue = baseQueue.then(step).catch(fail("Efectos del sistema"));
}
Hooks.on("createItem", (item) => {
  if (item.type !== "status" || !item.actor || !/^Panic\b/.test(item.name)) return;
  // Shin y otros efectos tambien reaccionan al Panic: que terminen primero.
  baseAsGM(async () => {
    await new Promise((resolve) => { setTimeout(resolve, 300); });
    await base.gm.statusCreated(item.actor, item.name, combatOf(item.actor));
  });
});
Hooks.on("deleteCombat", (combat) => baseAsGM(() => base.gm.finish(combat), baseOn() || isOn("overclaw")));
Hooks.once("ready", () => {
  const macros = game.projectmoonttrpg?.statusMacros;
  if (!macros?.emitEndOfRound) return;
  const { emitEndOfRound } = macros;
  // Antes de que lleguen los estados de la ronda siguiente.
  macros.emitEndOfRound = async function (payload) {
    try { await base.endOfRound(payload); } catch (error) { fail("Target for Encirclement")(error); }
    return emitEndOfRound.call(this, payload);
  };
});
// Target for Fanaticism: la ventana de Reduce Status no ofrece los estados que no puede bajar.
Hooks.on("renderReduceStatusDialog", (app) => {
  const actor = app.watchedDocuments?.filter(Boolean).at(-1);
  if (!base.fanatic(actor) || Object.hasOwn(app, "_prepareView")) return;
  const prepare = app._prepareView;
  app._prepareView = function (selection) { return base.restrict(prepare.call(this, selection)); };
  app.render();
});

// Marcas, posturas, Tending y lo guardado con Regeneration Storage, en el menu de acciones.
const BASE_ACTION = `${MODULE_ID}.base`;
Hooks.once("ready", () => {
  const { registerActionProvider, registerCustomActionExecutor } = game.projectmoonttrpg?.actions ?? {};
  if (!registerActionProvider || !registerCustomActionExecutor) return;
  const find = (actor, { executor: { data } }, consume) => base.actionsOf(actor, { consume: consume !== false }).find((one) => one.id === data.action);
  registerCustomActionExecutor(BASE_ACTION, {
    availability(descriptor, { actor, consume }) { const one = find(actor, descriptor, consume); return { available: !!one && !one.why, reason: one?.why }; },
    async execute(descriptor, { actor, consume }) {
      const done = await find(actor, descriptor, consume)?.run();
      return done ? { ok: true } : { ok: false, reason: "cancelled" };
    },
  });
  registerActionProvider({
    id: BASE_ACTION,
    getActions: ({ actor }) => base.actionsOf(actor).map(({ id, family, label, item, action = 0, reaction = 0, ownTurn, detail }) => ({
      id: `${id}${reaction ? "-reaction" : ""}`, sourceUuid: (item ?? actor).uuid, source: item ?? actor, label: family ?? label, img: item?.img ?? actor.img, category: "equipment", order: 92, detail,
      economy: { type: "action", cost: action }, timing: ownTurn ? "ownTurn" : "anytime",
      ...(family ? { family: { key: `${BASE_ACTION}.${family.replace(/\W/g, "")}`, label: family, img: item.img }, variant: { key: `${id}${reaction ? "-reaction" : ""}`, label, img: item.img } } : {}),
      executor: { type: BASE_ACTION, data: { action: id } },
    })),
  });
});

// El menu solo sabe de costos en acciones: a las que cuestan una Reaction las muestra como "Free".
const BASE_REACTIONS = /-reaction$|\.(?:Stance|RegenerationStorage)$/;
Hooks.on("renderDialogV2", (app, element) => {
  for (const input of element.querySelectorAll('input[name="actionId"], input[name="customVariant"]')) {
    if (!input.value.includes(BASE_ACTION) || !BASE_REACTIONS.test(input.value)) continue;
    const label = input.closest("label")?.querySelector(".action-menu-option__cost");
    if (label) label.textContent = "1 Reaction";
  }
});
Hooks.on("preCreateChatMessage", (message) => {
  const { free, customActionLabel = "" } = message.flags?.[SYSTEM_ID]?.actionFeedback ?? {};
  if (!free || !/^(?:Stance · S|Regeneration Storage · |(?:Tending|Medic's Mark): Reduce Status)/.test(customActionLabel)) return;
  message.updateSource({ content: message.content.replace(/(action-feedback__economy">)[^<]*/, (_, start) => `${start}1 Reaction`) });
});

// ── Hazards ──────────────────────────────────────────────────────────────────

const hazardMap = createHazardMap(MODULE_ID, { tokenOf, actingUser: resolveActingUser, fail, rules: () => hazards });
const hazards = createHazards(MODULE_ID, {
  ...tools, zones: hazardMap.zones, standing: hazardMap.standing, pick: hazardMap.pick, create: hazardMap.create, renew: hazardMap.renew,
  dice: (formula) => new Roll(formula).evaluate(),
  /** Todo lo que paso en un movimiento, en un solo mensaje. */
  async report(actor, lines, rolls) {
    const { escapeHTML } = foundry.utils;
    await ChatMessage.create({
      content: `<p><strong>${escapeHTML(actor.name)}</strong></p>${lines.map((line) => `<p>${escapeHTML(line)}</p>`).join("")}`, rolls,
      whisper: tokenOf(actor)?.hidden ? ChatMessage.getWhisperRecipients("GM") : [],
    });
  },
});
tools.hazards = hazards;
Hooks.once("init", () => hazardMap.register());
hazardMap.listen();
let hazardQueue = Promise.resolve();
function hazardAsGM(step) {
  if (game.user === game.users.activeGM) hazardQueue = hazardQueue.then(step).catch(fail("Hazards"));
}
Hooks.on("moveToken", (token, movement) => {
  const actor = token.actor;
  if (!actor || game.user !== game.users.activeGM || movement.method === "undo" || !movement.passed?.waypoints?.length) return;
  if (!hazardMap.zones(token).length && !tools.flag(actor, "growth")) return;
  const path = hazardMap.pathOf(token, movement);
  // Un movimiento que se frena y sigue (por un ataque de oportunidad) es el mismo.
  hazardAsGM(() => hazards.moved({ actor, token, path, move: movement.chain?.[0] ?? movement.id }));
});
// El sistema avisa en un solo cliente: el que paso el turno. Antes de procesar el fin de la ronda espera a que terminen.
let turnEnd = Promise.resolve();
Hooks.on("pmttrpg.endOfTurn", ({ actor, previous }) => { if (actor) turnEnd = hazards.turnEnded(actor, previous?.round).catch(fail("Hazards")); });
Hooks.once("ready", () => {
  const macros = game.projectmoonttrpg?.statusMacros;
  if (!macros?.emitEndOfRound) return;
  const { emitEndOfRound } = macros;
  macros.emitEndOfRound = async function (payload) { await turnEnd; return emitEndOfRound.call(this, payload); };
});
Hooks.on("pmttrpg.turnStart", ({ actor }) => { if (actor) hazards.turnStarted(actor).catch(fail("Hazards")); });
Hooks.on("updateCombat", (combat, changed, options) => {
  if (changed.round === undefined || Number(options.direction) < 0) return;
  // El ultimo de la ronda todavia tiene que recibir los que vencen con ella; para los demas ya no cuentan.
  setTimeout(() => { if (game.combats.has(combat.id)) hazardAsGM(() => hazardMap.clear(combat)); }, 4000);
});
Hooks.on("deleteCombat", (combat) => hazardAsGM(() => hazardMap.clear(combat, true)));
Hooks.on("pmttrpg.clashStarted", (payload) => hazards.clashStarted(payload));
Hooks.on("pmttrpg.clashResolved", (payload) => { hazards.clashResolved(payload); });
Hooks.on("pmttrpg.toolUsed", (payload) => { hazards.toolUsed(payload); });
Hooks.on("pmttrpg.actionDeclared", ({ kind, actor }) => { if (kind === "dash" && actor) hazards.dashed(actor).catch(fail("Rampant Growth")); });
Hooks.on("pmttrpg.procTriggered", (payload) => {
  if (payload.procName === "Hazard") try { hazards.fromProc(payload); } catch (error) { fail("Hazard")(error); }
});
// Cleansing Gas: quedar Staggered adentro dura una ronda mas. El script del estado anota las rondas recien al aplicarse.
Hooks.on("createItem", (item) => {
  if (item.type !== "status" || item.name !== "Staggered" || !item.actor) return;
  hazardAsGM(async () => {
    if (!combatOf(item.actor) || !hazards.longStagger(item.actor)) return;
    for (let tries = 0; tries < 30 && !(Number(tools.flag(item, "staggerRemain")) > 0); tries++) await new Promise((resolve) => { setTimeout(resolve, 100); });
    const left = Number(tools.flag(item, "staggerRemain")) || 0;
    if (!left || !item.actor.items.has(item.id)) return;
    await tools.mark(item, { set: { staggerRemain: left + 1 } });
    await say(item.actor, "queda Staggered una ronda más por el Cleansing Gas.");
  });
});
// Status Quo y Center of Attention, en el menu de acciones.
Hooks.once("ready", () => {
  const { registerActionProvider, registerCustomActionExecutor } = game.projectmoonttrpg?.actions ?? {};
  if (!registerActionProvider || !registerCustomActionExecutor) return;
  const type = `${MODULE_ID}.hazard`;
  const find = (actor, { executor: { data } }) => hazards.actionsOf(actor).find((one) => one.id === data.action);
  registerCustomActionExecutor(type, {
    availability(descriptor, { actor }) { const one = find(actor, descriptor); return { available: !!one && !one.why, reason: one?.why }; },
    execute: async (descriptor, { actor }) => find(actor, descriptor)?.execute() ?? { ok: false, reason: "gone" },
  });
  registerActionProvider({
    id: type,
    getActions: ({ actor }) => hazards.actionsOf(actor).map(({ id, source, label, cost, detail }) => ({
      id, sourceUuid: source.uuid, source, label, img: source.img, category: "equipment", order: 91, detail,
      economy: { type: "action", cost }, timing: cost ? "ownTurn" : "anytime", executor: { type, data: { action: id } },
    })),
  });
});

// ── Arreglo del sistema: Regen HP y Regen ST dentro de un clash ──────────────

const hasAugmentEffect = (actor, name) => actor.items.some((i) => i.type === "augment" && i.system?.active === true && effectN(i, name) > 0);
for (const name of ["clashStarted", "clashResolved", "damageCalc"]) {
  Hooks.on(`pmttrpg.${name}`, (payload) => {
    payRegen(tools, payload, hasAugmentEffect).catch(fail("Regen"));
  });
}

// ── Boi's Homebrew ───────────────────────────────────────────────────────────

const vengeance = createVengeance(MODULE_ID, { announce: ({ actor }, total, round) => say(actor, `recibe Vengeance's Mark: hizo ${total} de daño en la ronda ${round}.`) });
const boi = createBoi(MODULE_ID, tools);
listen("boi", boi.hooks);

/** Anota cada golpe sin cambiar el resultado; un error aca nunca corta el dano del sistema. */
Hooks.once("i18nInit", () => {
  const { prototype } = CONFIG.Actor.documentClass;
  vengeance.patch(CONFIG.Actor.documentClass, () => game.combats.contents);
  // Los scripts de EasyEffects leen esto como (self.claw.dato).
  Object.defineProperty(prototype, "claw", { configurable: true, get() { return overclaw.facts(this); } });
  const { applyDamage } = prototype;
  prototype.applyDamage = async function (amount, options = {}) {
    const requested = Number(amount) || 0;
    if (options?.op === "heal" && isOn("overclaw")) {
      try { amount = await overclaw.beforeHeal(this, amount, options); } catch (error) { fail("Healing Efficiency")(error); }
    }
    if (options?.op !== "heal" && isOn("overclaw")) amount = overclaw.beforeDamage(this, amount, options ?? {});
    const applied = await applyDamage.call(this, amount, options);
    try { await boi.damageTaken(this, applied, options ?? {}); } catch (error) { fail("Engraved Hatred")(error); }
    if (isOn("overclaw")) try { await overclaw.damageTaken(this, applied, options ?? {}, requested); } catch (error) { fail("overCLAW")(error); }
    return applied;
  };
  // Regeneration Storage y Turbulence preguntan antes que todo lo demas.
  const complete = prototype.applyDamage;
  prototype.applyDamage = async function (amount, options = {}) {
    const apply = () => complete.call(this, amount, options);
    if (!baseOn()) return apply();
    if (options?.op === "heal") {
      try { if (await base.store(this, Number(amount) || 0, options)) return null; } catch (error) { fail("Regeneration Storage")(error); }
      return apply();
    }
    return base.turbulent(this, options ?? {}) ? base.turn(this, Number(amount) || 0, options, apply) : apply();
  };
  // The Finale protege a quien ataca, y un golpe que tumba al objetivo puede dar otro ataque.
  const settled = prototype.applyDamage;
  prototype.applyDamage = async function (amount, options = {}) {
    const order = options ?? {};
    if (attacks.shielded(this, order)) return attacks.shield(this, Number(amount) || 0, order, (n, rest) => settled.call(this, n, rest));
    const { hp, st } = this.system?.attributes ?? {};
    const before = { hp: Number(hp?.value) || 0, st: Number(st?.value) || 0 };
    const applied = await settled.call(this, amount, options);
    attacks.struck(this, order, before).catch(fail("Killzone"));
    return applied;
  };
});

let boiQueue = Promise.resolve();
/** Solo el GM activo mueve la marca y el Shin, un cambio por vez. */
function asGM(step, combat) {
  if (!combat || game.user !== game.users.activeGM || !isOn("boi")) return;
  boiQueue = boiQueue.then(step).catch(fail("boi"));
}
Hooks.on("updateCombat", (combat, changed, options) => {
  if (changed.round === undefined || Number(options.direction) < 0) return;
  asGM(() => vengeance.newRound(combat), combat);
  asGM(() => boi.shin.newRound(combat), combat);
});
Hooks.on("updateActor", (actor, changed) => {
  const combat = combatOf(actor);
  if (foundry.utils.hasProperty(changed, "system.attributes.hp.value")) asGM(() => vengeance.passOn(combat), combat);
  if (foundry.utils.hasProperty(changed, `flags.${SYSTEM_ID}`)) asGM(() => boi.shin.check(combat), combat);
});
Hooks.on("preUpdateActor", (actor, changed) => {
  const light = foundry.utils.getProperty(changed, "system.attributes.light.value");
  if (light > (Number(actor.system?.attributes?.light?.value) || 0) && (isOn("boi") || isOn("overclaw"))) boi.lightRecovered(actor).catch(fail("Singleton"));
});
for (const name of ["createItem", "updateItem", "deleteItem"]) {
  Hooks.on(name, (item) => {
    if (item.type !== "status" || item.name === "Shin" || !item.actor) return;
    const combat = combatOf(item.actor);
    if (name === "createItem") asGM(() => boi.shin.statusCreated(item.actor, item.name, combat), combat);
    asGM(() => boi.shin.check(combat), combat);
  });
}
Hooks.on("updateCombatant", (combatant, changed) => { if (changed.defeated) asGM(() => vengeance.passOn(combatant.combat), combatant.combat); });
Hooks.on("deleteCombat", (combat) => {
  asGM(() => vengeance.finish(combat), combat);
  asGM(() => boi.shin.finish(combat), combat);
});

// ── OverCLAW ─────────────────────────────────────────────────────────────────

const overclaw = createOverclaw(MODULE_ID, { ...tools, attacksOn });
listen("overclaw", overclaw.hooks);
let clawQueue = Promise.resolve();
function clawAsGM(step, combat) {
  if (!combat || game.user !== game.users.activeGM || !isOn("overclaw")) return;
  clawQueue = clawQueue.then(step).catch(fail("overCLAW"));
}
Hooks.on("projectmoonttrpg.onAttackRoll", ({ payload }) => { if (isOn("overclaw")) overclaw.attackRolled(payload); });
Hooks.on("updateCombat", (combat, changed, options) => {
  if (changed.round === undefined || Number(options.direction) < 0) return;
  clawAsGM(() => overclaw.gm.newRound(combat), combat);
});
Hooks.on("createItem", (item) => { if (item.type === "status" && item.actor) clawAsGM(() => overclaw.gm.statusCreated(item.actor, item.name), combatOf(item.actor)); });
Hooks.on("deleteItem", (item) => { if (item.type === "status" && item.actor) clawAsGM(() => overclaw.gm.statusRemoved(item.actor, item.name), combatOf(item.actor)); });
/** Ningun camino suma Ammo por encima de lo que entra en las armas. Lo que ya estaba de mas (al cambiar de arma) no se saca. */
Hooks.once("i18nInit", () => {
  const { prototype } = CONFIG.Actor.documentClass;
  const pending = (actor) => actor.getPendingStatusStacks("Ammo");
  for (const [method, held] of [["_commitAddStatusStacks", () => 0], ["_commitAddPendingStatusStacks", pending]]) {
    const commit = prototype[method];
    if (!commit) continue;
    prototype[method] = function (order) {
      const limit = order.canonicalName === "Ammo" && isOn("overclaw") ? overclaw.ammoLimit(this) : 0;
      if (!limit) return commit.call(this, order);
      return commit.call(this, { ...order, add: Math.min(order.add, Math.max(0, limit - this.getStatusStacks("Ammo") - held(this))) });
    };
  }
});
const RELOAD = `${MODULE_ID}.reload`;
const many = (n) => `${n} Reaction${n === 1 ? "" : "s"}`;
/** Reload en el menu de acciones: una opcion por arma con cargador, y otra para meter una sola bala. */
Hooks.once("ready", () => {
  const { registerActionProvider, registerCustomActionExecutor } = game.projectmoonttrpg?.actions ?? {};
  if (!registerActionProvider || !registerCustomActionExecutor) return;
  const wayOf = ({ source, executor: { data } }, { actor, consume }) => overclaw.reloads(actor, { pay: consume !== false }).find((one) => one.weapon.id === source?.id && one.single === data.single);
  registerCustomActionExecutor(RELOAD, {
    availability(descriptor, context) {
      const way = wayOf(descriptor, context);
      return { available: !!way && !way.why, reason: way?.why };
    },
    execute: ({ source, executor: { data } }, { actor, consume }) => overclaw.reload(actor, source, { single: data.single, pay: consume !== false }),
  });
  registerActionProvider({
    id: RELOAD,
    getActions: ({ actor }) => (actor && isOn("overclaw") ? overclaw.reloads(actor).map(({ weapon, single, amount, cost }) => ({
      id: single ? "one" : `full-${cost}`, sourceUuid: weapon.uuid, source: weapon, label: "Reload", img: weapon.img, category: "equipment", order: 90,
      economy: { type: "action", cost: 0 }, timing: single ? "ownTurn" : "anytime",
      family: { key: RELOAD, label: "Reload", img: RELOAD_ICON }, variant: { key: single ? "one" : "full", label: `${weapon.name}: ${amount} Ammo`, img: weapon.img },
      detail: single ? "Load 1 Ammo (once per turn)" : `Discard ${many(cost)}: load up to ${amount} Ammo`,
      executor: { type: RELOAD, data: { single } },
    })) : []),
  });
});
// El menu solo sabe de costos en acciones y a estas las muestra como "Free": se pone el costo de verdad.
Hooks.on("renderDialogV2", (app, element) => {
  for (const input of element.querySelectorAll(`input[name="actionId"][value$="${RELOAD}"], input[name="customVariant"][value^="${RELOAD}|"]`)) {
    const label = input.closest("label")?.querySelector(".action-menu-option__cost");
    const cost = Number(input.value.match(/\|full-(\d+)$/)?.[1]) || 0;
    if (label && (cost || input.name === "actionId")) label.textContent = cost ? many(cost) : "Discard";
  }
});
// Lo mismo en el mensaje del chat, que sale antes de pagar.
Hooks.on("preCreateChatMessage", (message) => {
  const { free, itemId, customActionLabel = "" } = message.flags?.[SYSTEM_ID]?.actionFeedback ?? {};
  if (!free || !/^Reload · .*: \d+ Ammo$/.test(customActionLabel) || customActionLabel.endsWith(": 1 Ammo")) return;
  const actor = ChatMessage.getSpeakerActor(message.speaker);
  const way = actor && overclaw.reloads(actor).find((one) => one.weapon.id === itemId && !one.single);
  if (way?.cost) message.updateSource({ content: message.content.replace(/(action-feedback__economy">)[^<]*/, (_, start) => `${start}${many(way.cost)}`) });
});
// Las Action Skills se usan desde la ficha: el sistema solo dispara [On Use] de una skill dentro de un clash.
Hooks.once("i18nInit", () => {
  const { prototype } = CONFIG.Item.documentClass;
  const { roll: rollItem } = prototype;
  prototype.roll = async function (options = {}) {
    if (this.actor && isOn("overclaw") && overclaw.isActionSkill(this)) {
      const targets = [...(game.user.targets ?? [])].map((t) => t.actor).filter(Boolean);
      overclaw.useActionSkill(this, targets).catch(fail("Action Skill"));
    }
    return rollItem.call(this, options);
  };
});

// ── Descripciones vivas: Shin y Bloodfeast ───────────────────────────────────

/** Texto propio de un estado puesto en un personaje, o null si va el del compendio. */
function liveText(item, base) {
  const actor = item.actor;
  if (item.type !== "status" || !actor) return null;
  if (item.name === "Shin" && isOn("boi")) return boi.shin.describe(actor);
  if (item.name === "Bloodfeast" && isOn("overclaw")) return `<p><strong>Bloodfeast Pool (everyone): ${overclaw.facts(actor).blood}</strong></p>${base}`;
  if (item.name === "Ammo" && isOn("overclaw")) {
    const limit = overclaw.ammoLimit(actor);
    return limit ? `<p><strong>Max Ammo (equipped weapons): ${limit}</strong></p>${base.replace(/\s*There is no limit to the (?:\[\[\/status Ammo\]\]|Ammo) Pool\./, "")}` : null;
  }
  return null;
}
const LIVE = ["Shin", "Bloodfeast", "Ammo"];
// Se arma al leerla y nunca se guarda: siempre dice lo que vale ahora.
Hooks.once("i18nInit", () => {
  const { prototype } = CONFIG.Item.documentClass;
  const { prepareData } = prototype;
  prototype.prepareData = function (...args) {
    prepareData.apply(this, args);
    if (this.type !== "status" || !this.actor || !LIVE.includes(this.name)) return;
    let base = this._source.system?.description ?? "";
    Object.defineProperty(this.system, "description", { configurable: true, enumerable: true, set: (value) => { base = value; },
      get: () => { try { return liveText(this, base) ?? base; } catch (error) { fail("Descripción")(error); return base; } } });
  };
});
// La ventana del estado guarda todos sus campos juntos: que no guarde el texto armado.
Hooks.on("preUpdateItem", (item, changed) => {
  if (changed.system?.description !== undefined && liveText(item, "") !== null) delete changed.system.description;
});
const refreshTray = () => game.projectmoonttrpg?.statusTray?.refresh();
for (const name of ["createItem", "updateItem", "deleteItem"]) Hooks.on(name, (item) => { if (item.type === "augment" && item.actor?.getStatusStacks("Shin")) refreshTray(); });
Hooks.on("updateActor", (actor, changed) => { if ((changed.system?.abilities || changed.system?.details || changed.name) && actor.getStatusStacks("Shin")) refreshTray(); });

/**
 * "Shin - The Red Gaze": la Occupation de quien lo tiene o, si esta vacia, su nombre. Es solo lo que se muestra: el estado
 * se sigue llamando Shin, porque el sistema, los scripts y los efectos lo buscan por ese nombre.
 */
function shinTitle(actor) {
  const owner = isOn("boi") && (actor?.system?.details?.biography?.occupation?.trim() || actor?.name?.trim());
  return owner ? `Shin - ${owner}` : "Shin";
}
Hooks.on("renderStatusTray", (app, element) => {
  for (const entry of element.querySelectorAll('[data-status-name="Shin"]')) {
    entry.dataset.tooltip = (entry.dataset.tooltip ?? "").replace("<strong>Shin</strong>", () => `<strong>${foundry.utils.escapeHTML(shinTitle(app.actor))}</strong>`);
  }
});
Hooks.on("renderPMTTRPGCharacterSheet", (app, element) => {
  for (const label of element.querySelectorAll('.item--status[data-status-name="Shin"] .item-name')) {
    const text = [...label.childNodes].find((node) => node.nodeType === 3 && node.data.trim() === "Shin");
    if (text) text.data = `${shinTitle(app.document)} `;
  }
});
// Los iconos del token guardan el texto al dibujarse: que lo lean recien al pasar el mouse.
Hooks.once("i18nInit", () => {
  const { prototype } = CONFIG.Token.objectClass;
  const { drawStatusBadges } = prototype;
  if (!drawStatusBadges) return;
  prototype.drawStatusBadges = async function (...args) {
    await drawStatusBadges.apply(this, args);
    for (const { _pmStatus: status } of this.statusBadges?.children ?? []) {
      if (!LIVE.includes(status?.name)) continue;
      const item = status.representative;
      if (status.name === "Shin") Object.defineProperty(status, "name", { get: () => shinTitle(item.actor) });
      Object.defineProperty(status, "description", { get: () => item.system.description });
    }
  };
});

/** Cartel con el Bloodfeast de todos, al lado de los estados. Lo ven todos; cuanto aporta cada uno, solo el GM. */
function drawBloodPool() {
  const id = "pmhb-blood-pool";
  const actors = isOn("overclaw") ? crowd(game.combat?.started ? game.combat : null) : [];
  const holders = actors.map((actor) => ({ actor, stacks: actor.getStatusStacks("Bloodfeast") })).filter(({ stacks }) => stacks > 0);
  const total = holders.reduce((sum, { stacks }) => sum + stacks, 0);
  let box = document.getElementById(id);
  if (!total) { box?.remove(); return; }
  if (!box) {
    box = document.createElement("aside");
    box.id = id;
    box.dataset.tooltipDirection = "LEFT";
    box.append(document.createElement("img"), document.createElement("strong"), document.createElement("span"));
    document.getElementById("ui-right-column-1")?.append(box);
  }
  const [image, amount, label] = box.children;
  image.src = holders[0].actor.items.find((i) => i.type === "status" && i.name === "Bloodfeast").img;
  image.alt = "Bloodfeast";
  amount.textContent = total;
  label.textContent = "total";
  box.dataset.tooltipText = `Bloodfeast total: ${total}${game.user.isGM ? ` (${holders.map(({ actor, stacks }) => `${actor.name} ${stacks}`).join(", ")})` : ""}`;
}
Hooks.once("ready", () => {
  // La bandeja tambien: su texto dice el total, que cambia con los stacks de los demas.
  const redraw = foundry.utils.debounce(() => { drawBloodPool(); refreshTray(); }, 80);
  for (const name of ["createItem", "updateItem", "deleteItem"]) Hooks.on(name, (item) => { if (item.type === "status" && item.name === "Bloodfeast") redraw(); });
  for (const name of ["renderCombatTracker", "createCombatant", "deleteCombatant", "deleteCombat", "createToken", "deleteToken", "canvasReady"]) Hooks.on(name, redraw);
  redraw();
});

// ── Maxo's ───────────────────────────────────────────────────────────────────

const updateItem = (item, update) => runAsOwnerOrGM(item.actor, "updateOwnedItem", { itemUuid: item.uuid, update });
const maxo = createMaxo(MODULE_ID, { ...tools, setActive: (item, active) => updateItem(item, { "system.active": active }),
  updateItem, deleteItem: (item) => item.delete(), createMystery });
listen("maxoAmr", maxo.hooks);
Hooks.once("i18nInit", () => Object.defineProperty(CONFIG.Actor.documentClass.prototype, "mystery", { configurable: true, get() { return maxo.facts(this); } }));
// Prender el augment del Mystery en combate es manifestarlo: revisa y cobra lo que pide.
Hooks.on("preUpdateItem", (item, changed) => {
  const closed = sections.updateDenied(item, changed, game.user.isGM);
  if (closed) { ui.notifications.warn(`${item.actor.name}, ${item.name}: ${closed}.`); return false; }
  if (!isOn("maxoAmr") || changed.system?.active !== true || item.system?.active === true) return true;
  const why = maxo.denied(item);
  if (why) { ui.notifications.warn(`${item.actor.name} no puede activar ${item.name}: ${why}.`); return false; }
  if (!maxo.delays(item)) return true;
  maxo.pay(item).catch(fail("Delay Activation"));
  return false;
});
Hooks.on("updateItem", (item, changed, options, userId) => {
  if (userId === game.user.id && changed.system?.active === true && isOn("maxoAmr")) maxo.pay(item).catch(fail("Mystery"));
});
Hooks.on("updateActor", (actor, changed) => {
  if (game.user === game.users.activeGM && isOn("maxoAmr") && foundry.utils.hasProperty(changed, "system.attributes.hp.value")) maxo.healthChanged(actor).catch(fail("Reverse Threshold"));
});

let maxoQueue = Promise.resolve();
function maxoAsGM(step, combat) {
  if (!combat || game.user !== game.users.activeGM || !isOn("maxoAmr")) return;
  maxoQueue = maxoQueue.then(step).catch(fail("Partial Manifestation"));
}
Hooks.on("updateCombat", (combat, changed, options) => {
  if (changed.round !== undefined && !(Number(options.direction) < 0)) maxoAsGM(() => maxo.newRound(combat), combat);
});
Hooks.on("createItem", (item) => { if (item.type === "status" && item.actor) maxoAsGM(() => maxo.statusCreated(item.actor, item.name), true); });

// Despues de todos los demas avisos del clash: es lo ultimo que cambia el dado del atacante.
Hooks.on("pmttrpg.clashStarted", (payload) => { if (attacksOn()) attacks.clashLast(payload)?.catch(fail("Attack Replacement")); });

// ── Pestañas Shin y E.G.O ────────────────────────────────────────────────────

/** Copia una plantilla de Mystery del compendio a la ficha. La temporal es el Awakened de un solo uso. */
async function createMystery(actor, name, { temporary = false } = {}) {
  const pack = game.packs.get(`${MODULE_ID}.maxo-items`);
  const doc = actor.isOwner && (await pack?.getDocuments())?.find((d) => d.name === name);
  if (!doc) return null;
  const data = game.items.fromCompendium(doc);
  data.system.rank = Math.max(0, rankOf(actor));
  if (temporary) {
    foundry.utils.setProperty(data, `flags.${MODULE_ID}.temporary`, true);
    data.name = `${doc.name} (un solo uso)`;
    if (doc.type === "weapon") data.system.equipped = true; // el sistema solo ataca con lo que esta en mano
  }
  return (await actor.createEmbeddedDocuments("Item", [data]))[0] ?? null;
}
const rankOf = (actor) => getRankFromLevel(actor?.system?.attributes?.level?.value);
const sections = createSections(MODULE_ID, {
  isOn, rankOf, createMystery, choose: tools.choose, isGM: () => game.user.isGM, spent: (item) => getPersistentFlag(null, item, "spent"),
  warn: (text) => ui.notifications.warn(text),
  templates: async () => [...await game.packs.get(`${MODULE_ID}.maxo-items`).getIndex()].sort((a, b) => a.sort - b.sort).map((entry) => entry.name),
  /** Imagen que tiene ese documento en el compendio, para que lo creado desde la ficha use la misma. */
  image: async (pack, name) => [...await game.packs.get(`${MODULE_ID}.${pack}`).getIndex()].find((entry) => entry.name === name)?.img,
  /** Lo agrega como si se soltara en la ventana del objeto, con su script. */
  async addEffect(item, name) {
    const pack = game.packs.get(`${MODULE_ID}.boi-effects`);
    const entry = [...await pack.getIndex()].find((one) => one.name === name);
    const effect = entry && await pack.getDocument(entry._id);
    if (effect) await item.sheet._addEffectToHost({ effect, uuid: effect.uuid });
  },
  partial: (actor) => runAsOwnerOrGM(actor, "addStatusStacks", { statusName: "Partial Manifestation", amount: 1 }),
  closed: async (actor, section) => {
    const stacks = section === "shin" ? actor.getStatusStacks("Shin") : 0;
    if (stacks) await runAsOwnerOrGM(actor, "removeStatusStacks", { statusName: "Shin", amount: stacks });
  },
});
Hooks.once("i18nInit", () => sections.patch({ ItemClass: CONFIG.Item.documentClass, computeEffectSummary }));
Hooks.on("renderPMTTRPGCharacterSheet", (app, element) => sections.extendActorSheet(app, element));
Hooks.on("getHeaderControlsPMTTRPGCharacterSheet", (app, controls) => sections.headerControls(app, controls));
Hooks.on("renderPMTTRPGItemSheet", (app, element) => sections.extendItemSheet(app.document, element, app.isEditable));
Hooks.on("preCreateItem", (item) => {
  const why = item.actor && sections.createDenied(item, item.actor, game.user.isGM);
  if (!why) return true;
  ui.notifications.warn(`${item.actor.name} ${why}.`);
  return false;
});
Hooks.on("createItem", (item, options, userId) => {
  if (userId === game.user.id && game.user.isGM && item.actor) sections.created(item).catch(fail("Secciones"));
});

// ── Importar fichas de Google Sheets ─────────────────────────────────────────

/** Efectos, estados y objetos de los compendios. Primero los del sistema, despues los de este modulo y al final los del mundo. */
async function importCatalog() {
  const order = (pack) => (pack.metadata.packageName === SYSTEM_ID ? 0 : pack.metadata.packageName === MODULE_ID ? 1 : 2);
  const packs = game.packs.filter((pack) => pack.documentName === "Item").sort((a, b) => order(a) - order(b));
  const lists = await Promise.all(packs.map(async (pack) => {
    const index = await pack.getIndex({ fields: ["system"] });
    const active = CompendiumManager.getPack(pack.collection)?.isActive !== false;
    return [...index].map(({ uuid, name, type, img, system }) => ({ uuid, name, type, img, system: system ?? {}, active, label: pack.title }));
  }));
  const world = game.items.map((i) => ({ uuid: i.uuid, name: i.name, type: i.type, img: i.img, system: i._source.system, active: true, label: "el mundo" }));
  return createCatalog([...lists.flat(), ...world]);
}

/** Ventana con contenido vivo. Si algo falla lo muestra ahi mismo y sigue abierta. */
function importDialog({ title, content, ok, submit, wide = false }) {
  return new Promise((resolve) => {
    let failed = false;
    const alert = document.createElement("p");
    alert.className = "notification error";
    alert.hidden = true;
    const dialog = new foundry.applications.api.DialogV2({
      window: { title, icon: "fa-solid fa-file-import", resizable: wide }, position: { width: wide ? 640 : 520 }, form: { closeOnSubmit: false },
      content: '<div class="pmhb-import-slot"></div>',
      buttons: [
        { action: "ok", label: ok, icon: "fa-solid fa-check", default: true, callback: async () => {
          failed = false;
          alert.hidden = true;
          try { return await submit(); } catch (error) {
            failed = true;
            if (!(error instanceof SheetError)) fail("Importar ficha")(error);
            alert.textContent = error instanceof SheetError ? error.message : `No se pudo completar: ${error.message}`;
            alert.hidden = false;
            return null;
          }
        } },
        { action: "cancel", label: "Cancelar", icon: "fa-solid fa-xmark", callback: () => null },
      ],
      submit: async (result) => { if (!failed) { resolve(result === "cancel" ? null : result); await dialog.close(); } },
    });
    dialog.addEventListener("close", () => resolve(null), { once: true });
    dialog.render({ force: true }).then(() => dialog.element.querySelector(".pmhb-import-slot").replaceChildren(content, alert));
  });
}

async function saveImport({ actor, type, img, plan }) {
  const { fields, create, update, remove, statuses, now } = plan;
  const flags = { [MODULE_ID]: { sheet: plan.flags } };
  let target = actor;
  if (!target) {
    const { name = "Personaje importado", ...rest } = fields;
    // Un GM que importa Mysteries o Shin habilita su pestaña.
    const found = new Set(create.map((item) => sections.kindOf(item, { type, items: [], flags: {} })?.section).filter(Boolean));
    if (found.size) flags[MODULE_ID].access = Object.fromEntries([...found].map((section) => [section, true]));
    if (found.has("shin") && type === "character") flags[MODULE_ID].shinRank = getRankFromLevel(rest["system.attributes.level.value"]);
    const data = { name, type, flags, ...foundry.utils.expandObject(rest) };
    if (img) Object.assign(data, { img, prototypeToken: { texture: { src: img } } });
    target = await CONFIG.Actor.documentClass.create(data);
    if (!target) throw new Error("Foundry no creó el personaje.");
  }
  if (remove.length) await target.deleteEmbeddedDocuments("Item", remove.map((item) => item.id));
  if (update.length) await target.updateEmbeddedDocuments("Item", update);
  if (create.length) await target.createEmbeddedDocuments("Item", create);
  // Al final: si algo de lo anterior falla, la proxima importacion todavia ve el cambio pendiente.
  if (actor) await target.update({ ...fields, flags });
  if (now) {
    const pools = target.system.attributes;
    await target.update(Object.fromEntries(["hp", "st", "sp", "light"].map((pool) => [`system.attributes.${pool}.value`, now[pool] ?? pools[pool].max])));
  }
  for (const { name, stacks } of statuses) await target.addStatusStacks(name, stacks, null, { originUuid: target.uuid, silent: true });
  ui.notifications.info(`${target.name}: ficha importada.`);
  target.sheet.render(true);
  return target;
}

const importer = createImporter({
  moduleId: MODULE_ID, rank: getRankFromLevel,
  async script(effects) { const text = await buildEasyEffectsFromEffects(effects); return text ? wrapSyncedRegion(text) : ""; },
  /** Cambia la parte que escribe el sistema y deja lo que se haya agregado a mano. */
  join: (current, next) => applySyncedRegion(current, splitManagedRegion(next).managedInner),
  denied: (item, actor) => sections.createDenied(item, actor, game.user.isGM),
  sanity: () => ({ value: game.settings.get(SYSTEM_ID, "sanityFormula"), options: game.settings.settings.get(`${SYSTEM_ID}.sanityFormula`)?.type?.choices ?? {} }),
}, {
  dialog: importDialog, catalog: importCatalog, save: saveImport, notify: (text) => ui.notifications.info(text),
  canCreate: (type) => (type === "npc" ? game.user.isGM : CONFIG.Actor.documentClass.canUserCreate(game.user)),
  imagePicker: () => (game.user.can("FILES_BROWSE") ? foundry.applications.elements.HTMLFilePickerElement.create({ name: "img", type: "image", value: "" }) : null),
});
const openImporter = (actor) => importer.open(actor).catch((error) => {
  if (!(error instanceof SheetError)) fail("Importar ficha")(error);
  ui.notifications.error(error.message);
});
Hooks.on("renderActorDirectory", (app, element) => {
  const host = element.querySelector(".directory-header .header-actions");
  if (!host || host.querySelector(".pmhb-import-button") || !CONFIG.Actor.documentClass.canUserCreate(game.user)) return;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "pmhb-import-button";
  button.innerHTML = '<i class="fa-solid fa-file-import" inert></i><span>Importar ficha</span>';
  button.addEventListener("click", () => openImporter(null));
  host.append(button);
});
Hooks.on("getHeaderControlsPMTTRPGCharacterSheet", (app, controls) => {
  const actor = app.document;
  if (actor.type !== "character" && actor.type !== "npc") return;
  controls.push({ icon: "fa-solid fa-file-import", label: "Importar ficha", action: `${MODULE_ID}-import`, visible: () => actor.isOwner && !actor.pack, onClick: () => openImporter(actor) });
});

Hooks.once("init", () => {
  game.settings.register(MODULE_ID, "activated", { scope: "world", config: false, type: Object, default: {} });
});

// La primera vez que se usa el modulo en un mundo, activa sus homebrews. Despues manda el menu del sistema.
Hooks.once("ready", async () => {
  if (game.user !== game.users.activeGM) return;
  const activated = { ...game.settings.get(MODULE_ID, "activated") };
  const pending = HOMEBREWS.filter(({ id }) => !activated[id]);
  if (!pending.length) return;
  for (const { id } of pending) {
    await game.settings.set(SYSTEM_ID, id, true);
    activated[id] = true;
  }
  await game.settings.set(MODULE_ID, "activated", activated);
});
