/**
 * Pestañas Shin (Boi's) y E.G.O (Maxo's) en la ficha del personaje y en la de los enemigos.
 *
 * El sistema dibuja la ficha como siempre; despues se agrega la pestaña y se mudan ahi las filas que le tocan, asi que
 * conservan sus botones. Lo elegido vive en flags del modulo:
 *   personaje: access.<seccion> (true o false; sin poner, depende de si ya tiene objetos de esa seccion), shinRank y egoShards
 *   objeto:    section ("shin", "ego" o "none"), mystery ("awakened", "manifested" o "permanent"),
 *              temporary (el Awakened de un solo uso; cuando se gasta y se borra lo decide maxo.js)
 * Este archivo no importa nada del sistema: main.js le pasa lo que necesita y test.cjs lo prueba igual.
 */
export const SECTIONS = { shin: { homebrew: "boi", label: "Shin" }, ego: { homebrew: "maxoAmr", label: "E.G.O" } };
const GROUPS = { awakened: "Awakened", manifested: "Manifested / Fathom", permanent: "Permanent" };
const TYPES = new Set(["weapon", "outfit", "skill", "augment", "tool"]);
const SHIN_EFFECT = "Shin (心)";
export const MAX_RANK = 5;
/** Ego Shards para llegar a un Rank de Shin, segun la tabla: 6 para el 0, 12 para el 1... La formula del documento dice otra cosa. */
export const shardCost = (rank) => 6 * (rank + 1);

/**
 * sys: isOn(homebrew), isGM(), rankOf(personaje), spent(objeto), warn(texto), choose(actor, texto, opciones), templates(), createMystery(actor, plantilla),
 * image(compendio, nombre), addEffect(augment, efecto), partial(actor) y closed(actor, seccion).
 */
export function createSections(moduleId, sys) {
  const own = (doc) => doc?.flags?.[moduleId] ?? {};
  const path = (key) => `flags.${moduleId}.${key}`;
  const num = (value) => Number(value) || 0;
  const itemsOf = (actor) => [...(actor?.items ?? [])];
  const on = (section) => sys.isOn(SECTIONS[section].homebrew);

  /** Seccion de un objeto y tipo de Mystery, o null. Los de antes de este modulo se reconocen por sus efectos o su plantilla. */
  function kindOf(item, actor = item?.actor) {
    if (!TYPES.has(item?.type)) return null;
    const { section, mystery } = own(item);
    const guess = item.type === "augment" ? "manifested" : item.type === "skill" ? "awakened" : "permanent";
    if (section === "none") return null;
    if (section === "shin") return { section };
    if (section === "ego") return { section, mystery: mystery ?? guess };
    const effects = Object.values(item.system?.effects ?? {});
    if (item.type === "augment" && effects.some((e) => e?.name === SHIN_EFFECT)) return { section: "shin" };
    if (item._stats?.compendiumSource?.startsWith?.(`Compendium.${moduleId}.maxo-items.`)) return { section: "ego", mystery: item.type === "weapon" ? "awakened" : guess };
    // Los enemigos de Maxo's llevan efectos de Mystery en augments comunes.
    if (item.type === "augment" && actor?.type !== "npc" && effects.some((e) => e?.effectUuid?.includes?.(`${moduleId}.maxo-effects.`))) return { section: "ego", mystery: "manifested" };
    return null;
  }
  const spent = (item) => !!own(item).temporary && !!sys.spent(item);
  const inSection = (actor, section) => itemsOf(actor).filter((i) => !own(i).temporary && kindOf(i, actor)?.section === section);
  const hasSheet = (actor) => actor?.type === "character" || actor?.type === "npc";
  const enabled = (actor, section) => hasSheet(actor) && on(section) && (own(actor).access?.[section] ?? inSection(actor, section).length > 0);
  /** De una seccion que el GM quito: no se ve, no se prende y sus scripts no corren. */
  function locked(item, actor = item?.actor) {
    const kind = kindOf(item, actor);
    return !!kind && !!actor && !own(item).temporary && on(kind.section) && own(actor).access?.[kind.section] === false;
  }
  const idle = (item) => locked(item) || spent(item);

  // ── Rank y puntos ──────────────────────────────────────────────────────────

  /** Rank de Shin. Quien ya tenia Shin antes de esta seccion conserva el suyo; -1 es no tener. */
  function shinRank(actor) {
    const saved = own(actor).shinRank;
    if (saved !== undefined && saved !== null) return num(saved);
    return actor?.type === "npc" || inSection(actor, "shin").length ? sys.rankOf(actor) : -1;
  }
  const shards = (actor) => Math.max(0, num(own(actor).egoShards));
  /** Por que no puede subir el Rank de Shin, o null. */
  function raiseDenied(actor) {
    const next = shinRank(actor) + 1;
    if (next > MAX_RANK) return `ya tiene el Rank máximo (${MAX_RANK})`;
    return shards(actor) < shardCost(next) ? `necesita ${shardCost(next)} Ego Shards y tiene ${shards(actor)}` : null;
  }
  async function raise(actor) {
    const why = raiseDenied(actor);
    if (why) return why;
    const next = shinRank(actor) + 1;
    await actor.update({ [path("shinRank")]: next, [path("egoShards")]: shards(actor) - shardCost(next) });
    return null;
  }

  /** Corrige los calculos del sistema, que solo conoce augments comunes. */
  function applyToItem(item, { computeEffectSummary }) {
    const kind = kindOf(item);
    if (!kind || !on(kind.section)) return;
    const data = item.system;
    const points = (base, bonus = 0) => {
      data.epBase = base;
      data.epMax = base + bonus;
      data.effectsSummary = computeEffectSummary(data.effects, data.epMax);
    };
    if (item.actor && item.type === "augment" && kind.section === "shin") {
      data.rank = shinRank(item.actor);
      points(Math.max(0, data.rank * 4));
    } else if (kind.mystery === "manifested" && item.type === "augment") points(num(data.rank) * 2 + 4);
    else if (kind.mystery === "awakened" && item.type === "skill") {
      if (item.actor) data.rank = Math.max(0, sys.rankOf(item.actor));
      data.lightCost = 0; // se paga con SP
      points((num(data.rank) + 3) * 2);
    } else if (kind.mystery === "permanent" && ["weapon", "outfit", "tool"].includes(item.type)) {
      points(Math.max(0, num(data.rank)) * 4 + (item.type === "tool" ? 0 : 4), num(data.epMax) - num(data.epBase));
    }
    if (!item.actor || !idle(item)) return;
    // Asi el sistema no la ofrece en ningun dialogo ni corre sus scripts. Solo cambia lo calculado, nunca lo guardado.
    if (item.type === "skill") data.skillType = "locked";
    data.easyEffects = "";
  }
  function patch({ ItemClass, ...helpers }) {
    const { prepareData } = ItemClass.prototype;
    ItemClass.prototype.prepareData = function (...args) {
      const result = prepareData.apply(this, args);
      try { applyToItem(this, helpers); } catch (error) { console.error(`${moduleId} | Secciones`, error); }
      return result;
    };
  }

  // ── Acceso ─────────────────────────────────────────────────────────────────

  /** Antes de guardar un cambio: null si se puede, o el motivo. */
  function updateDenied(item, changed, isGM) {
    const system = changed.system ?? {};
    if (idle(item)) {
      if (system.active === true || system.equipped === true) return spent(item) ? "ya se usó" : `no tiene acceso a ${SECTIONS[kindOf(item).section].label}`;
      // Una ventana que quedo abierta no puede guardar lo que applyToItem dejo vacio.
      if (system.easyEffects === "") delete system.easyEffects;
      if (system.skillType === "locked") delete system.skillType;
    }
    if (isGM || !item.actor || kindOf(item)) return null;
    const flags = { ...item.flags, [moduleId]: { ...own(item), ...changed.flags?.[moduleId] } };
    return createDenied({ type: item.type, _stats: item._stats, flags, system: { effects: system.effects ?? item.system?.effects } }, item.actor, false);
  }
  function createDenied(item, actor, isGM) {
    const kind = kindOf(item, actor);
    if (isGM || !kind || !hasSheet(actor) || own(item).temporary || !on(kind.section) || enabled(actor, kind.section)) return null;
    return `no tiene acceso a ${SECTIONS[kind.section].label}: lo habilita el GM`;
  }
  /** Un GM que agrega un objeto de una seccion la habilita. */
  async function created(item) {
    const { actor } = item;
    const section = kindOf(item)?.section;
    if (!section || !hasSheet(actor) || own(item).temporary || !on(section) || own(actor).access?.[section] === true) return;
    await setAccess(actor, section, true, { added: item });
  }

  async function setAccess(actor, section, value, { added = null } = {}) {
    const items = inSection(actor, section);
    const changes = { [path(`access.${section}`)]: value };
    if (value && section === "shin" && actor.type === "character" && own(actor).shinRank === undefined) {
      changes[path("shinRank")] = items.some((i) => i.id !== added?.id) ? sys.rankOf(actor) : -1;
    }
    if (!value) {
      const off = items.filter((i) => (i.type === "augment" ? i.system.active : i.system.equipped))
        .map((i) => ({ _id: i.id, [i.type === "augment" ? "system.active" : "system.equipped"]: false }));
      if (off.length) await actor.updateEmbeddedDocuments("Item", off);
      for (const item of items) item._sheet?.close?.();
    }
    await actor.update(changes);
    if (!value) await sys.closed(actor, section);
  }

  // ── Ficha del personaje ────────────────────────────────────────────────────

  /** Opciones del menu de la ventana, solo para el GM. */
  function headerControls(app, controls) {
    const actor = app.document;
    if (!hasSheet(actor)) return;
    for (const [section, { label }] of Object.entries(SECTIONS)) {
      if (!on(section)) continue;
      const value = enabled(actor, section);
      controls.push({
        icon: `fa-solid ${value ? "fa-eye-slash" : "fa-eye"}`, label: `${value ? "Quitar" : "Habilitar"} ${label}`,
        action: `${moduleId}-${section}`, visible: () => sys.isGM(), onClick: () => setAccess(actor, section, !enabled(actor, section)),
      });
    }
  }

  function el(tag, { class: className, text, on: listeners = {}, ...attributes } = {}, ...children) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    for (const [name, value] of Object.entries(attributes)) if (value !== false && value !== undefined) node.setAttribute(name, value === true ? "" : value);
    // El formulario de la ficha guarda ante cualquier cambio: estos se guardan solos.
    for (const [name, fn] of Object.entries(listeners)) node.addEventListener(name, (event) => { event.preventDefault(); event.stopPropagation(); fn(event); });
    node.append(...children.filter(Boolean));
    return node;
  }
  const block = (title, buttons, ...children) => el("section", { class: "equipment-section equipment-section--skills" },
    el("header", { class: "tab-section-header" }, el("h3", { class: "tab-section-title", text: title }), ...buttons), ...children);
  const button = (text, click, editable, title) => el("button", { type: "button", text, title, disabled: !editable, on: { click } });

  async function addShin(actor) {
    const [item] = await actor.createEmbeddedDocuments("Item", [{ name: "Shin", type: "augment", img: await sys.image("boi-statuses", "Shin"), flags: { [moduleId]: { section: "shin" } }, system: { active: true } }]);
    if (item) await sys.addEffect(item, SHIN_EFFECT);
  }
  async function addMystery(actor) {
    const own = { weapon: "Permanent: Weapon", outfit: "Permanent: Outfit", tool: "Permanent: Tool" };
    const templates = await sys.templates();
    const answer = await sys.choose(actor, "¿Qué Mystery agregar?", [
      ...templates.map((name, i) => ({ id: `template${i}`, label: name })), ...Object.entries(own).map(([id, label]) => ({ id, label })),
    ]);
    if (own[answer]) {
      const system = answer === "tool" ? { compact: true, form: "reusable" } : {};
      await actor.createEmbeddedDocuments("Item", [{ name: "Permanent Mystery", type: answer, img: await sys.image("maxo-items", "Manifested Mystery"), system, flags: { [moduleId]: { section: "ego", mystery: "permanent" } } }]);
    } else if (/^template\d+$/.test(answer ?? "")) await sys.createMystery(actor, templates[Number(answer.slice(8))]);
  }

  function shinPanel(actor, list, editable) {
    const rank = shinRank(actor);
    const summary = inSection(actor, "shin")[0]?.system;
    const why = raiseDenied(actor);
    const stat = (label, node) => el("label", { class: "pmhb-stat" }, el("span", { text: label }), node);
    const save = (key, low, high) => (event) => actor.update({ [path(key)]: Math.min(high, Math.max(low, Math.trunc(num(event.target.value)))) });
    const ranks = el("select", { disabled: !editable || !sys.isGM(), on: { change: save("shinRank", -1, MAX_RANK) } },
      ...[-1, 0, 1, 2, 3, 4, 5].map((n) => el("option", { value: n, text: n < 0 ? "Sin Shin" : n, selected: n === rank })));
    const used = summary ? num(summary.effectsSummary?.positiveSpent) - num(summary.effectsSummary?.negativeSpent) : 0;
    return [
      block("Shin", [button(rank >= MAX_RANK ? "Rank máximo" : `Subir Rank (${shardCost(rank + 1)} ѥ)`, async () => { const no = await raise(actor); if (no) sys.warn(`${actor.name}: ${no}.`); }, editable && !why, why ?? "")],
        el("div", { class: "pmhb-shin-stats" }, stat("Rank de Shin", ranks),
          stat("Ego Shards", el("input", { type: "number", min: 0, value: shards(actor), disabled: !editable, on: { change: save("egoShards", 0, 9999) } })),
          stat("Stacks", el("output", { text: actor.getStatusStacks("Shin") })), stat("Puntos", el("output", { text: `${used} / ${Math.max(0, rank * 4)}` })))),
      block("Efectos de Shin", summary ? [] : [button("Agregar Shin", () => addShin(actor), editable)], list("shin")),
    ];
  }
  function egoPanel(actor, list, editable) {
    const none = !inSection(actor, "ego").length;
    const top = block("E.G.O", [button("Agregar Mystery", () => addMystery(actor), editable), none && button("Partial Manifestation", () => sys.partial(actor), editable, "Manifestar sin tener un Mystery preparado")].filter(Boolean),
      none && el("p", { class: "tab-empty", text: "Todavía no tiene ningún Mystery." }));
    return [top, ...Object.entries(GROUPS).map(([mystery, title]) => { const rows = list(mystery); return rows.childElementCount ? block(title, [], rows) : null; }).filter(Boolean)];
  }

  function extendActorSheet(app, element) {
    const actor = app.document;
    const [nav, panel] = [element.querySelector(".pm-sheet .tabbar"), element.querySelector(".pm-sheet .tab-panel")];
    if (!nav || !panel || !hasSheet(actor) || nav.classList.contains("pmhb-tabs")) return;
    const rowsOf = (item) => [...panel.querySelectorAll(".item[data-item-id]")].filter((row) => row.dataset.itemId === item.id);
    const lists = new Map();
    const list = (name) => lists.get(name) ?? lists.set(name, el("ol", { class: "items-list" })).get(name);
    const shown = Object.keys(SECTIONS).filter((section) => enabled(actor, section));
    for (const item of itemsOf(actor).sort((a, b) => (a.sort || 0) - (b.sort || 0))) {
      if (idle(item)) { for (const row of rowsOf(item)) row.remove(); continue; }
      const kind = kindOf(item, actor);
      if (!kind || !shown.includes(kind.section)) continue;
      // La ficha del personaje repite en Combat lo equipado y ahi se queda; la del enemigo tiene una sola fila, en Combat.
      const row = rowsOf(item).find((one) => actor.type === "npc" || !one.closest('[data-tab="combat"]'));
      if (row) list(kind.section === "shin" ? "shin" : kind.mystery).append(row);
    }
    for (const section of shown) {
      const tab = { "data-group": "primary", "data-tab": section };
      const open = app.tabGroups.primary === section;
      const content = section === "shin" ? shinPanel(actor, list, app.isEditable) : egoPanel(actor, list, app.isEditable);
      nav.insertBefore(el("a", { class: `tab-btn item${open ? " active" : ""}`, role: "tab", "data-action": "tab", "aria-selected": String(open), text: SECTIONS[section].label, ...tab }), nav.querySelector('[data-tab="bio"]'));
      panel.append(el("section", { class: `tab-content tab${open ? " active" : ""}`, role: "tabpanel", ...tab }, el("div", { class: "tab-scroll" }, ...content)));
    }
    if (shown.length) nav.classList.add("pmhb-tabs");
    if (SECTIONS[app.tabGroups.primary] && !shown.includes(app.tabGroups.primary)) {
      app.tabGroups.primary = "combat";
      for (const node of element.querySelectorAll('[data-group="primary"][data-tab="combat"]')) node.classList.add("active");
    }
  }

  // ── Ficha del objeto ───────────────────────────────────────────────────────

  /** Menu "Sección", en la pestaña Advanced, para mover un objeto a mano. */
  function extendItemSheet(item, element, editable) {
    const host = element.querySelector('.tab[data-tab="advanced"] .resource-list');
    if (!host || !hasSheet(item.actor) || !TYPES.has(item.type)) return;
    const current = kindOf(item)?.section ?? "none";
    const options = Object.keys(SECTIONS).filter((s) => s === current || ((s !== "shin" || item.type === "augment") && (enabled(item.actor, s) || (sys.isGM() && on(s)))));
    if (!options.length) return;
    const change = (event) => item.update({ [path("section")]: event.target.value });
    host.prepend(el("div", { class: "resource horizontal" }, el("label", { text: "Sección" }),
      el("select", { disabled: !editable, on: { change } }, el("option", { value: "none", text: "Normal", selected: current === "none" }),
        ...options.map((s) => el("option", { value: s, text: SECTIONS[s].label, selected: current === s })))));
  }

  return { kindOf, enabled, locked, idle, shinRank, shards, raiseDenied, raise, applyToItem, patch, updateDenied, createDenied, created, setAccess, headerControls, extendActorSheet, extendItemSheet };
}
