/**
 * Hazards en el mapa: cada uno es una Region de Foundry con el comportamiento "Hazard". Aca estan ese comportamiento, crearlas y
 * borrarlas, elegir casillas, el icono de cada casilla y el boton del GM. Las reglas estan en hazards.js.
 */
import { HAZARDS, gap, isTerrain, key, shapeCells } from "./hazards.js";

const LAYER = "pmhb-hazards";
const MAX_CELLS = 400;

export function createHazardMap(moduleId, { tokenOf, actingUser, fail, rules }) {
  const TYPE = `${moduleId}.hazard`;
  const CREATE = `${moduleId}.createHazard`;
  const PICK = `${moduleId}.pickSquares`;

  // ── Leer el mapa ───────────────────────────────────────────────────────────

  const behaviorsOf = (region) => [...(region?.behaviors ?? [])].filter((b) => b.type === TYPE && !b.disabled);
  /** Casillas de una Region: las suyas o, si se dibujo a mano, las que cubre. */
  function cellsOf(region) {
    const cells = new Map();
    let drawn = false;
    for (const shape of region.shapes) {
      if (shape.type !== "grid") { drawn = true; continue; }
      for (const { i, j } of shape.offsets) cells.set(key({ i, j }), { i, j });
    }
    if (drawn) for (const { i, j } of region.object?._getCoveredGridSpaceOffsets?.() ?? []) cells.set(key({ i, j }), { i, j });
    return [...cells.values()];
  }
  function zones(token) {
    const scene = token.parent;
    return [...(scene?.regions ?? [])].flatMap((region) => behaviorsOf(region).map(({ id, system }) => ({
      id, region, type: system.hazard, die: system.die, value: system.value, cap: system.cap, mends: system.mends, by: system.by, combat: system.combat, until: system.until,
      immune: [...system.immune], get cells() { return cellsOf(region); },
      has: (cell, at) => (!region.levels.size || !at.level || region.levels.has(at.level)) && region.testPoint({ ...scene.grid.getCenterPoint({ i: cell.i, j: cell.j }), elevation: at.elevation }),
    })));
  }
  /** Lo que ocupa un token en un punto de su recorrido, o ahora. */
  function footprint(token, at = token) {
    const { grid } = token.parent;
    const { x, y } = at;
    const [width, height, elevation] = [at.width ?? token.width, at.height ?? token.height, Number(at.elevation ?? token.elevation) || 0];
    let cells = [];
    if (grid.isSquare) {
      const [across, down] = [Math.max(1, Math.round(width)), Math.max(1, Math.round(height))];
      for (let i = 0; i < down; i++) for (let j = 0; j < across; j++) cells.push(grid.getOffset({ x: x + (j + 0.5) * grid.sizeX * Math.min(1, width), y: y + (i + 0.5) * grid.sizeY * Math.min(1, height) }));
    } else if (!grid.isGridless) cells = token.getOccupiedGridSpaceOffsets({ x, y, elevation, width, height });
    return { cells: cells.map(({ i, j }) => ({ i, j })), elevation, level: at.level ?? token.level ?? null };
  }
  const standing = (token) => footprint(token, { x: token.x, y: token.y, elevation: token.elevation, width: token.width, height: token.height, level: token.level });

  // ── Crear, estirar y borrar: solo el GM ────────────────────────────────────

  function regionData({ scene, type, cells, elevation = 0, level = null, die = "", value = 0, cap = 0, mends = "", immune = [], by = "", until = 0, combat = "" }) {
    return {
      name: type, color: HAZARDS[type].color, shapes: [{ type: "grid", offsets: cells.map(({ i, j }) => ({ i, j })), origin: null }],
      elevation: { bottom: elevation, top: elevation + (scene.grid.distance || 1), topInclusive: false }, levels: level ? [level] : [],
      visibility: CONST.REGION_VISIBILITY.ALWAYS, highlightMode: "coverage",
      behaviors: [{ name: type, type: TYPE, system: { hazard: type, die, value, cap, mends, immune, by, until, combat } }],
    };
  }
  const isCell = (cell) => Number.isInteger(cell?.i) && Number.isInteger(cell?.j);
  const isCount = (n) => n === undefined || Number.isInteger(n) && n >= 0 && n < 1000;
  /** Lo que pide otro cliente: solo sobre un token de un personaje que maneja, y solo datos con forma valida. */
  async function handle(order, { user } = {}) {
    const scene = game.scenes.get(order?.scene);
    const token = scene?.tokens.get(order.token);
    const actor = await fromUuid(String(order.actor ?? ""));
    if (!token || !actor || !(user?.isGM || actor.testUserPermission(user, "OWNER"))) throw new Error("No se puede colocar ese Hazard.");
    if (!rules().available().includes(order.type) || ![order.until, order.value, order.cap].every(isCount)) throw new Error("Hazard desconocido.");
    if (order.renew) {
      const combat = { id: order.combat, round: game.combats?.get(order.combat)?.round ?? 0 };
      const now = zones(token).filter((z) => !rules().expired([z], combat).length && z.type === order.type && z.until > 0 && z.combat === order.combat && z.until < order.until);
      for (const zone of now) await zone.region.behaviors.get(zone.id).update({ "system.until": order.until });
      return true;
    }
    const cells = order.cells;
    if (!Array.isArray(cells) || !cells.length || cells.length > MAX_CELLS || !cells.every(isCell)) throw new Error("Casillas inválidas.");
    if (![order.die, order.mends].every((die) => !die || /^\d*d?\d+$/.test(die))) throw new Error("Dado inválido.");
    const { elevation, level } = standing(token);
    const made = await scene.createEmbeddedDocuments("Region", [regionData({
      scene, elevation, level, type: order.type, cells, die: order.die, value: order.value, cap: order.cap, mends: order.mends,
      immune: order.immune ? [actor.uuid] : [], by: actor.uuid, until: order.until, combat: order.combat,
    })]);
    return made.length > 0;
  }
  async function send(order) {
    try {
      if (game.user.isGM) return await handle(order, { user: game.user });
      const gm = game.users.activeGM;
      if (!gm) { ui.notifications.warn("Tiene que haber un GM conectado para colocar Hazards."); return false; }
      return await gm.query(CREATE, order, { timeout: 20_000 });
    } catch (error) {
      fail("Hazards")(error);
      ui.notifications.error(`No se pudo colocar ${order.type}.`);
      return false;
    }
  }
  const address = (actor, token) => ({ actor: actor.uuid, scene: token.parent.id, token: token.id });
  const create = ({ actor, token, immune = [], ...order }) => send({ ...order, ...address(actor, token), immune: immune.length > 0 });
  const renew = ({ actor, token, ...order }) => send({ ...order, ...address(actor, token), renew: true });
  /** Borra las Regions que solo tenian eso; a las que tienen algo mas les saca el Hazard. */
  async function remove(list) {
    const regions = new Map(list.map((z) => [z.region, new Set()]));
    for (const z of list) regions.get(z.region).add(z.id);
    for (const [region, ids] of regions) {
      if (region.behaviors.size === ids.size) await region.delete();
      else await region.deleteEmbeddedDocuments("RegionBehavior", [...ids]);
    }
  }
  const allZones = () => [...game.scenes].flatMap((scene) => (scene.regions.size ? zones({ parent: scene }) : []));
  const clear = (combat, over) => remove(rules().expired(allZones(), combat, over));

  // ── Elegir casillas ────────────────────────────────────────────────────────

  let cancelOpen = null;
  /**
   * Casillas sueltas: clic marca y desmarca, Enter o "Listo" termina. Las demas formas se colocan con un clic.
   * Los ataques (attack-flow.js) pasan su color y su texto, y ademas:
   * - area(puntos): casillas segun donde se hizo clic; steps es cuantos clics acepta. Devuelve { cells, points }.
   * - groups [{ id, cells }]: se eligen personajes, hasta count. Devuelve sus id.
   */
  function choose({ from = [], type, title = "", shape = "cells", size = 1, range = null, count = 1, color = HAZARDS[type]?.color, text: how = "", area = null, steps = 1, groups = null }) {
    cancelOpen?.();
    const { grid } = canvas;
    if (!canvas.ready || grid.isGridless) { ui.notifications.warn(`${HAZARDS[type] ? "Los Hazards necesitan" : `${type} necesita`} un mapa con casillas.`); return Promise.resolve(null); }
    const [layer, chosen] = [canvas.interface.grid, new Map()];
    const near = (cell) => range === null || !from.length || gap(cell, from) <= range;
    const what = how || { cells: `marcá hasta ${count} casilla${count === 1 ? "" : "s"}`, square: `elegí dónde va el cuadrado de ${size}x${size}`, radius: `elegí el centro (radio ${size})`, line: `elegí hacia dónde va la línea de ${size}` }[shape];
    const bar = document.createElement("div");
    bar.className = "pmhb-hazard-bar";
    const [text, done, cancel] = [document.createElement("span"), document.createElement("button"), document.createElement("button")];
    for (const [button, label] of [[done, "Listo"], [cancel, "Cancelar"]]) Object.assign(button, { type: "button", textContent: label });
    const points = [];
    const picked = new Set();
    done.hidden = !groups && (area ? steps < 2 : shape !== "cells");
    bar.append(text, done, cancel);
    document.body.append(bar);
    return new Promise((resolve) => {
      let hover = null;
      const paint = () => {
        layer.clearHighlightLayer(LAYER);
        const fill = (cell, color, alpha) => layer.highlightPosition(LAYER, { ...grid.getTopLeftPoint(cell), color, alpha });
        // Cada casilla se pinta una sola vez: gana la primera.
        for (const cell of chosen.values()) fill(cell, color, 0.6);
        for (const group of groups ?? []) for (const cell of group.cells) fill(cell, color, picked.has(group.id) ? 0.7 : 0.25);
        const preview = groups ? [] : area ? area(hover ? [...points, hover] : points) : !hover ? [] : shape === "cells" ? [hover] : shapeCells(shape, size, { from, at: hover });
        for (const cell of preview) fill(cell, !hover || near(hover) ? color : 0xff0000, 0.35);
        if (range !== null && range <= 15) for (const cell of shapeCells("radius", range, { from })) fill(cell, 0xffffff, 0.1);
        text.textContent = `${title && title !== type ? `${title} · ` : ""}${type}: ${what}${range === null ? "" : `, a ${range} SQR o menos`}${groups ? ` (${picked.size}/${count})` : !area && shape === "cells" ? ` (${chosen.size}/${count})` : ""}.`;
      };
      const finish = (cells) => {
        if (!cancelOpen) return;
        cancelOpen = null;
        canvas.stage.off("pointermove", move);
        for (const name of ["pointerdown", "pointerup", "pointertap", "click"]) canvas.stage.removeEventListener(name, press, { capture: true });
        window.removeEventListener("keydown", type_, true);
        Hooks.off("canvasTearDown", tornDown);
        layer.destroyHighlightLayer(LAYER);
        bar.remove();
        resolve(cells?.length ? cells : cells?.cells?.length ? cells : null);
      };
      const result = () => (groups ? [...picked] : area ? { cells: area(points), points } : [...chosen.values()]);
      const cellAt = (event) => { const { i, j } = grid.getOffset(event.getLocalPosition(canvas.stage)); return { i, j }; };
      const move = (event) => { const cell = cellAt(event); if (hover && key(cell) === key(hover)) return; hover = cell; paint(); };
      // El boton derecho sigue moviendo el mapa.
      const press = (event) => {
        if (event.button === 2) return;
        event.stopImmediatePropagation();
        if (event.type !== "pointerdown" || event.button !== 0) return;
        hover = cellAt(event);
        if (groups) {
          const group = groups.find((one) => one.cells.some((cell) => key(cell) === key(hover)));
          if (group && !picked.delete(group.id)) picked.add(group.id);
          if (picked.size >= count) finish(result());
          else paint();
          return;
        }
        if (!near(hover)) { paint(); return; }
        if (area) {
          points.push(hover);
          if (points.length >= steps) finish(result());
          else paint();
          return;
        }
        if (shape !== "cells") { finish(shapeCells(shape, size, { from, at: hover })); return; }
        if (!chosen.delete(key(hover))) chosen.set(key(hover), hover);
        if (chosen.size >= count) finish([...chosen.values()]);
        else paint();
      };
      const type_ = (event) => {
        if (event.key !== "Escape" && event.key !== "Enter") return;
        event.preventDefault();
        event.stopImmediatePropagation();
        finish(event.key === "Enter" ? result() : null);
      };
      const tornDown = () => finish(null);
      cancelOpen = () => finish(null);
      done.addEventListener("click", () => finish(result()));
      cancel.addEventListener("click", () => finish(null));
      layer.addHighlightLayer(LAYER);
      canvas.stage.on("pointermove", move);
      for (const name of ["pointerdown", "pointerup", "pointertap", "click"]) canvas.stage.addEventListener(name, press, { capture: true });
      window.addEventListener("keydown", type_, true);
      Hooks.on("canvasTearDown", tornDown);
      paint();
    });
  }
  /** Marca quien maneja al personaje, en su pantalla. */
  async function pick({ actor, token, range, ...rest }) {
    const order = { ...rest, scene: token.parent.id, from: standing(token).cells, range: Number.isFinite(range) ? range : null };
    const user = actingUser(actor, tokenOf(actor)?.id ?? null) ?? game.user;
    if (user.id === game.user.id) return pickHere(order);
    try { return await user.query(PICK, order, { timeout: 180_000 }); } catch (error) { fail("Hazards")(error); return null; }
  }
  function pickHere(order) {
    if (canvas.scene?.id !== order.scene) { ui.notifications.warn(`${order.type}: abrí la escena del personaje para marcar las casillas.`); return null; }
    if (!Object.hasOwn(HAZARDS, order.type) && !/^#[0-9a-f]{6}$/i.test(order.color ?? "")) return null;
    return choose(order);
  }

  // ── Boton del GM ───────────────────────────────────────────────────────────

  async function openDialog() {
    const { escapeHTML } = foundry.utils;
    const option = (value, label) => `<option value="${escapeHTML(value)}">${escapeHTML(label)}</option>`;
    const actors = [...new Map([...(canvas.scene?.tokens ?? [])].filter((t) => t.actor).map((t) => [t.actor.uuid, t.actor.name])).entries()];
    const row = (label, input, hint = "") => `<div class="form-group"><label>${label}</label><div class="form-fields">${input}</div>${hint ? `<p class="hint">${hint}</p>` : ""}</div>`;
    const answer = await foundry.applications.api.DialogV2.wait({
      window: { title: "Hazards", icon: "fa-solid fa-triangle-exclamation" }, position: { width: 460 }, rejectClose: false,
      content: [
        row("Tipo", `<select name="type">${rules().available().map((type) => option(type, HAZARDS[type].status ? `${type} (${HAZARDS[type].status})` : type)).join("")}</select>`),
        row("Forma", `<select name="shape">${option("square", "Cuadrado")}${option("cells", "Casillas sueltas")}${option("radius", "Radio")}</select><input type="number" name="size" value="3" min="1" max="20">`, "El número es el lado, la cantidad de casillas o el radio."),
        row("Dado", '<input type="text" name="die" placeholder="1d6">', "Vacío usa el del Hazard."),
        row("Valor X", '<input type="number" name="value" value="1" min="0" max="20">', "Solo Tear Gas y Cleansing Gas: cuánto resta."),
        row("Rondas", '<input type="number" name="rounds" value="0" min="0" max="99">', "Cuenta la ronda en curso. 0: queda hasta que lo borres."),
        actors.length ? row("No afecta a", `<select name="immune" multiple size="${Math.min(5, actors.length)}">${actors.map(([uuid, name]) => option(uuid, name)).join("")}</select>`) : "",
      ].join(""),
      buttons: [
        { action: "place", label: "Colocar", icon: "fa-solid fa-location-dot", default: true, callback: (event, button) => {
          const { type, shape, size, die, value, rounds, immune } = button.form.elements;
          return { type: type.value, shape: shape.value, size: Math.min(20, Math.max(1, Math.trunc(Number(size.value)) || 1)), die: die.value.replace(/\s+/g, ""), value: Math.max(0, Math.trunc(Number(value.value)) || 0),
            rounds: Math.max(0, Math.trunc(Number(rounds.value)) || 0), immune: [...(immune?.selectedOptions ?? [])].map((o) => o.value) };
        } },
        { action: "clear", label: "Quitar todos", icon: "fa-solid fa-trash", callback: () => "clear" },
        { action: "cancel", label: "Cancelar", callback: () => null },
      ],
    });
    if (answer === "clear") {
      const list = zones({ parent: canvas.scene });
      if (!list.length) { ui.notifications.info("No hay Hazards en esta escena."); return; }
      const sure = await foundry.applications.api.DialogV2.confirm({ window: { title: "Hazards" }, content: `<p>¿Quitar los ${list.length} Hazards de esta escena?</p>`, rejectClose: false });
      if (sure) await remove(list);
      return;
    }
    if (!answer || typeof answer !== "object") return;
    if (answer.die && !Roll.validate(answer.die)) { ui.notifications.warn(`"${answer.die}" no es un dado válido.`); return; }
    const cells = await choose({ ...answer, count: answer.size });
    if (!cells) return;
    const combat = game.combat?.started && answer.rounds ? game.combat : null;
    await canvas.scene.createEmbeddedDocuments("Region", [regionData({ ...answer, scene: canvas.scene, cells, level: canvas.level?.id ?? null, elevation: Number.isFinite(canvas.level?.elevation?.bottom) ? canvas.level.elevation.bottom : 0,
      until: combat ? combat.round + answer.rounds - 1 : 0, combat: combat?.id ?? "" })]);
    if (answer.rounds && !combat) ui.notifications.info("Sin un combate en curso el Hazard no vence: borralo a mano.");
  }

  // ── Icono de cada casilla ──────────────────────────────────────────────────

  async function drawIcons(region) {
    const old = region.pmhbIcons;
    region.pmhbIcons = null;
    if (old && !old.destroyed) old.destroy({ children: true });
    const types = [...new Set(behaviorsOf(region.document).map((b) => b.system.hazard))].filter((type) => Object.hasOwn(HAZARDS, type));
    if (!types.length || canvas.grid.isGridless) return;
    const box = region.pmhbIcons = region.addChild(new PIXI.Container());
    box.eventMode = "none";
    const textures = await Promise.all(types.map((type) => foundry.canvas.loadTexture(HAZARDS[type].img, { fallback: "icons/svg/hazard.svg" })));
    if (box.destroyed) return;
    const { sizeX, sizeY } = canvas.grid;
    const side = Math.min(sizeX, sizeY) * 0.36;
    for (const cell of cellsOf(region.document)) {
      const center = canvas.grid.getCenterPoint(cell);
      for (const [n, texture] of textures.entries()) {
        const icon = box.addChild(new PIXI.Sprite(texture));
        icon.width = icon.height = side;
        icon.alpha = 0.8;
        icon.position.set(center.x + sizeX * 0.47 - side * (n + 1), center.y + sizeY * 0.47 - side);
      }
    }
  }
  const redraw = (region) => { if (region?.object) drawIcons(region.object).catch(fail("Hazards")); };

  // ── Comportamiento de la Region ────────────────────────────────────────────

  function register() {
    const { StringField, NumberField, SetField } = foundry.data.fields;
    const text = (label, hint) => new StringField({ required: true, blank: true, initial: "", label, hint });
    const number = (label, hint) => new NumberField({ required: true, nullable: false, integer: true, min: 0, initial: 0, label, hint });
    const replan = () => { if (canvas.ready) canvas.tokens.recalculatePlannedMovementPaths(); };
    const { REGION_EVENTS } = CONST;
    class HazardBehavior extends foundry.data.regionBehaviors.RegionBehaviorType {
      static defineSchema() {
        return {
          hazard: new StringField({ required: true, blank: false, initial: "Exposed Fire", choices: Object.fromEntries(Object.keys(HAZARDS).map((type) => [type, type])), label: "Hazard" }),
          die: text("Dado", "Cuánto aplica por casilla. Vacío usa el del Hazard (casi siempre 1d6)."),
          value: number("Valor X", "Solo Tear Gas y Cleansing Gas: cuánto resta."),
          until: number("Última ronda", "Se borra al terminar esa ronda del combate. 0: no vence."),
          immune: new SetField(new StringField({ blank: false }), { label: "No afecta a", hint: "UUID de cada personaje." }),
          cap: number("Tope por ronda", "Stacks que puede recibir cada personaje por ronda. 0: sin tope."),
          mends: text("Cura al lado", "Dado de HP por casilla para los aliados de quien lo creó que terminan su turno al lado."),
          by: text("Creado por", "UUID del personaje."),
          combat: text("Combate", "Id del combate en el que vence."),
        };
      }
      static events = { [REGION_EVENTS.BEHAVIOR_VIEWED]: replan, [REGION_EVENTS.BEHAVIOR_UNVIEWED]: replan, [REGION_EVENTS.REGION_BOUNDARY]: replan };
      _onUpdate(changed, options, userId) {
        super._onUpdate(changed, options, userId);
        if ("system" in changed) replan();
      }
      _getTerrainEffects(token) {
        return isTerrain(this.hazard) && !rules().ignoresTerrain(token.actor, [...this.immune]) ? [{ name: "difficulty", difficulty: 2, hazard: true }] : [];
      }
    }
    CONFIG.RegionBehavior.dataModels[TYPE] = HazardBehavior;
    CONFIG.RegionBehavior.typeLabels[TYPE] = "Hazard";
    CONFIG.RegionBehavior.typeIcons[TYPE] = "fa-solid fa-triangle-exclamation";
    // Dos terrenos encimados cuestan lo mismo que uno: Foundry los multiplicaria.
    const { TerrainData } = CONFIG.Token.movement;
    const { resolveTerrainEffects } = TerrainData;
    TerrainData.resolveTerrainEffects = function (effects, options) {
      const first = effects.find((e) => e.hazard);
      return resolveTerrainEffects.call(this, effects.filter((e) => !e.hazard || e === first), options);
    };
    CONFIG.queries[CREATE] = handle;
    CONFIG.queries[PICK] = pickHere;
  }

  /** Recorrido de un movimiento, casilla por casilla. Un teletransporte solo cuenta la llegada. */
  function pathOf(token, movement) {
    const points = token.getCompleteMovementPath([movement.origin, ...movement.passed.waypoints]);
    return points.map((point) => footprint(token, point));
  }

  return {
    zones, standing, create, renew, pick, choose, clear, register, pathOf, openDialog,
    listen() {
      Hooks.on("drawRegion", (region) => drawIcons(region).catch(fail("Hazards")));
      Hooks.on("updateRegion", (region, changed) => { if (changed.shapes) redraw(region); });
      for (const name of ["createRegionBehavior", "updateRegionBehavior", "deleteRegionBehavior"]) Hooks.on(name, (behavior) => { if (behavior.type === TYPE) redraw(behavior.parent); });
      Hooks.on("getSceneControlButtons", (controls) => {
        const tools = controls.regions?.tools;
        if (tools) tools.pmhbHazards = { name: "pmhbHazards", order: 90, title: "Hazards", icon: "fa-solid fa-triangle-exclamation", button: true, visible: game.user.isGM, onChange: () => openDialog().catch(fail("Hazards")) };
      });
    },
  };
}
