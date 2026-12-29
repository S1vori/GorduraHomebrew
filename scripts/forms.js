/**
 * Equipment Forms de overCLAW en los menus de armas y outfits.
 *
 * El sistema solo acepta sus propias formas y cambia cualquier otra por la de defecto. Por eso el objeto guarda
 * una forma oficial (`base`) y la elegida va en un flag del modulo; aca se suma la diferencia entre las dos.
 * Este archivo no importa nada del sistema: main.js le pasa lo que necesita y test.cjs lo prueba igual.
 */
import { FORM_TEXTS } from "./form-texts.js";

const FIELDS = { form: "formProperty", hand: "handProperty", outfit: "outfitProperty" };
const DICE = ["attackPower", "attackMax", "blockPower", "blockMax", "evadePower", "evadeMax"];

/**
 * text: titulo en la pagina "Equipment Forms". type: solo melee o ranged. mods/ep/range: diferencia contra `base`.
 * noSolo: no da la reaccion por usar una sola arma de una mano. auto: lo que aplica el modulo; el resto es a mano.
 */
export const FORMS = {
  form: {
    heavy: { label: "Heavy - +4 Dice Max", text: "[M] Heavy", type: "melee", base: "hybrid", mods: { attackMax: 4 }, auto: "+4 Dice Max" },
    multipurpose: { label: "Multipurpose - Two Forms", text: "[M] Multipurpose", type: "melee", base: "hybrid" },
    versatileVariant: { label: "Versatile (Variant)", text: "[M] Versatile (Variant)", type: "melee", base: "versatile" },
    suppressing: { label: "Suppressing - Disadvantage", text: "[R] Suppressing", type: "ranged", base: "hybrid" },
    reactiveVariant: { label: "Reactive (Variant)", text: "[R] Reactive (Variant)", type: "ranged", base: "reactive" },
    recoilVariant: { label: "Recoil (Variant)", text: "[R] Recoil (Variant)", type: "ranged", base: "recoil" },
    healing: { label: "Healing Weapon", text: "Healing Weapon", base: "hybrid" },
    innateVariant: { label: "Innate (Variant)", text: "Innate (Variant)", base: "innate" },
    passive: { label: "Passive - -2 EP", text: "Passive", base: "hybrid", ep: -2, auto: "-2 EP" },
  },
  hand: {
    innate: { label: "Innate - 0 Hands", text: "Innate", base: "off1h", mods: { attackPower: -1 }, handless: true, auto: "no ocupa manos" },
    damned1h: { label: "Damned 1H", text: "Damned 1 Handed", base: "off1h", mods: { attackPower: -1 }, auto: "la reacción extra" },
    damned2h: { label: "Damned 2H - +2 EP", text: "Damned 2 Handed", base: "off2h", mods: { attackPower: -2 }, auto: "+2 EP" },
    unwieldy2h: { label: "Unwieldy 2H", text: "Unwieldy 2 Handed", base: "off2h", mods: { attackPower: -2 }, ep: -2 },
    expressive1h: { label: "Expressive 1H", text: "Expressive 1 Handed", base: "off1h", mods: { attackPower: -1 }, auto: "la reacción extra" },
    expressive2h: { label: "Expressive 2H - +2 EP", text: "Expressive 2 Handed", base: "off2h", mods: { attackPower: -2 }, auto: "+2 EP" },
    revolver1h: { label: "Revolver 1H - +1 Dice Power", text: "[R] Revolver One-Handed", type: "ranged", base: "off1h", noSolo: true, auto: "+1 Dice Power y la reacción extra" },
    semiAuto1h: { label: "Semi-Auto 1H - +1 Dice Power", text: "[R] Semi-Auto One-Handed", type: "ranged", base: "off1h", noSolo: true, auto: "+1 Dice Power y la reacción extra" },
    semiAuto2h: { label: "Semi-Auto 2H - +2 EP, +2 Dice Power", text: "[R] Semi-Auto Two-Handed", type: "ranged", base: "off2h", auto: "+2 EP y +2 Dice Power" },
    boltAction2h: { label: "Bolt Action 2H - +2 EP, +2 Dice Power, +4 Range", text: "[R] Bolt Action Two-Handed", type: "ranged", base: "off2h", range: 4, auto: "+2 EP, +2 Dice Power y +4 de rango" },
    leverAction2h: { label: "Lever Action 2H - +2 EP, +2 Dice Max", text: "[R] Lever Action Two-Handed", type: "ranged", base: "off2h", mods: { attackPower: -2, attackMax: 2 }, auto: "+2 EP y +2 Dice Max" },
    doubleBarrel2h: { label: "Double Barrel 2H - +2 EP, +2 Dice Max", text: "[R] Double Barrel Two-Handed", type: "ranged", base: "off2h", mods: { attackPower: -2, attackMax: 2 }, auto: "+2 EP y +2 Dice Max" },
  },
  outfit: {
    armoredVariant: { label: "Armored (Variant)", text: "Armored (Variant)", base: "armored", mods: { blockPower: -1, blockMax: 2 }, auto: "todo" },
    swiftVariant: { label: "Swift (Variant)", text: "Swift (Variant)", base: "swift", mods: { evadePower: -1, evadeMax: 2 }, auto: "todo" },
    innate: { label: "Innate", text: "Innate", base: "none" },
    versatile: { label: "Versatile", text: "Versatile", base: "none" },
    countering: { label: "Countering", text: "Countering", base: "none" },
    strategic: { label: "Strategic - +2 EP", text: "Strategic", base: "none", ep: 2, auto: "+2 EP" },
    spiked: { label: "Spiked", text: "Spiked", base: "none" },
    scrappy: { label: "Scrappy - +2 EP", text: "Scrappy", base: "none", ep: 2, auto: "+2 EP" },
    reassuring: { label: "Reassuring", text: "Reassuring", base: "none", reduceStatus: true, auto: "todo" },
    slippery: { label: "Slippery", text: "Slippery", base: "none" },
  },
};

/** Nombre en el sistema de las formas oficiales que usamos de base, para reemplazarlo en la ficha del personaje. */
const BASE_LABELS = {
  hybrid: ["FormPropertyHybridMelee", "FormPropertyHybridRanged"], innate: ["FormPropertyInnateMelee", "FormPropertyInnateRanged"],
  versatile: ["FormPropertyVersatile"], reactive: ["FormPropertyReactive"], recoil: ["FormPropertyRecoil"],
  off1h: ["HandPropertyOff1H"], off2h: ["HandPropertyOff2H"],
  none: ["OutfitPropertyNone"], armored: ["OutfitPropertyArmored"], swift: ["OutfitPropertySwift"],
};

const slotsOf = (item) => (item?.type === "weapon" ? ["form", "hand"] : item?.type === "outfit" ? ["outfit"] : []);
const textOf = (slot, form) => FORM_TEXTS[`${slot}/${form.text}`] ?? "";

export function createForms(moduleId) {
  /** Forma elegida, solo si sigue vigente: si algo cambio la forma oficial o el tipo de arma, manda el sistema. */
  function chosen(item, slot) {
    const saved = item?.flags?.[moduleId]?.forms?.[slot];
    const form = saved && FORMS[slot][saved];
    if (!form || (form.type && form.type !== (item.system.weaponType === "ranged" ? "ranged" : "melee"))) return null;
    const official = (item._source ?? item).system?.[FIELDS[slot]] || (slot === "outfit" ? "none" : "");
    return official === form.base ? { id: saved, ...form } : null;
  }

  function applyToItem(item, { applyDiceBonuses, computeEffectSummary }) {
    const forms = slotsOf(item).map((slot) => chosen(item, slot)).filter(Boolean);
    if (!forms.length) return;
    const data = item.system;
    const mods = Object.fromEntries(DICE.map((key) => [key, forms.reduce((sum, form) => sum + (form.mods?.[key] ?? 0), 0)]));
    const local = { ...data.alwaysActiveCombatMods };
    for (const key of DICE) local[key] = (Number(local[key]) || 0) + mods[key];
    data.alwaysActiveCombatMods = local; // lo leen las tiradas de clash

    const add = (field, die) => { data[field] = applyDiceBonuses(data[field], { power: mods[`${die}Power`], max: mods[`${die}Max`] }); };
    if (item.type === "weapon") {
      add("offensiveDiceComputed", "attack");
      data.range += forms.reduce((sum, form) => sum + (form.range ?? 0), 0);
    } else {
      add("blockDiceComputed", "block");
      add("evadeDiceComputed", "evade");
    }
    const ep = forms.reduce((sum, form) => sum + (form.ep ?? 0), 0);
    if (ep) {
      data.epMax += ep;
      data.effectsSummary = computeEffectSummary(data.effects, data.epMax);
    }
    if (forms.some((form) => form.handless)) data.handProperty = "handless";
  }

  /** Diferencia entre las reacciones que corresponden por las armas en mano y las que da el sistema. */
  function reactionDelta(items) {
    const held = items.filter((item) => item.type === "weapon" && item.system.equipped)
      .map((item) => ({ hand: chosen(item, "hand"), melee: item.system.weaponType !== "ranged", property: item.system.handProperty }));
    const oneHanded = held.filter((w) => w.property === "off1h" || w.property === "def1h");
    const counted = oneHanded.length + held.filter((w) => w.hand?.handless).length; // el sistema las cuenta como 1H
    const is = (id) => (w) => w.hand?.id === id;
    let due = 0;
    if (oneHanded.length === 1) due = oneHanded[0].hand?.noSolo ? 0 : 1;
    else if (oneHanded.some(is("revolver1h")) && oneHanded.some((w) => w.melee)) due = 1;
    else if (oneHanded.filter(is("semiAuto1h")).length >= 2) due = 1;
    return due - (counted === 1 ? 1 : 0);
  }

  function applyToActor(actor) {
    const attributes = actor.system?.attributes;
    if (!attributes?.reactions || (actor.type !== "character" && actor.type !== "npc")) return;
    const items = [...actor.items];
    const delta = reactionDelta(items);
    if (delta) attributes.reactions.max = Math.max(0, (Number(attributes.reactions.max) || 0) + delta);

    // Reassuring: el sistema usa (Justice + Rank) x 2; sumar una vez mas da el x 3.
    if (items.some((item) => item.system.equipped && chosen(item, "outfit")?.reduceStatus)) {
      const extra = (Number(actor.system.abilities?.jus?.value) || 0) + (Number(attributes.rank?.value) || 0);
      if (extra > 0) attributes.reduceStatus = { ...attributes.reduceStatus, misc: (Number(attributes.reduceStatus?.misc) || 0) + extra };
    }
  }

  /** Cambio para guardar una opcion del menu: "hb:heavy" o el valor de una forma oficial. */
  function selectionUpdate(slot, value) {
    const id = value.startsWith("hb:") ? value.slice(3) : null;
    return {
      [`system.${FIELDS[slot]}`]: id ? FORMS[slot][id].base : value,
      [`flags.${moduleId}.forms.${slot}`]: id,
    };
  }

  /** Agrega las formas al menu de la ficha del objeto y debajo muestra que hace la elegida. */
  function extendItemSheet(item, element, { enabled, editable }) {
    const type = item.system.weaponType === "ranged" ? "ranged" : "melee";
    for (const slot of slotsOf(item)) {
      const select = element.querySelector(`select[name="system.${FIELDS[slot]}"]`);
      const current = chosen(item, slot);
      if (!select || (!enabled && !current)) continue;
      const group = document.createElement("optgroup");
      group.label = "overCLAW";
      for (const [id, form] of Object.entries(FORMS[slot])) {
        if (form.type && form.type !== type) continue;
        if (!enabled && id !== current.id) continue;
        const option = document.createElement("option");
        option.value = `hb:${id}`;
        option.textContent = form.label;
        group.append(option);
      }
      select.append(group);
      if (current) {
        select.value = `hb:${current.id}`;
        const hint = document.createElement("p");
        hint.className = "hint";
        hint.style.cssText = "white-space: pre-line; flex-basis: 100%; margin: 0;";
        hint.textContent = `${textOf(slot, current)}\n${current.auto ? `Automático: ${current.auto}. Lo demás, a mano.`.replace("todo. Lo demás, a mano", "todo") : "Se resuelve a mano."}`;
        select.closest(".resource")?.after(hint);
      }
      // Sin name, el formulario del sistema no lo guarda: el valor no es una forma oficial.
      select.removeAttribute("name");
      if (!editable) continue;
      select.addEventListener("change", (event) => {
        event.stopPropagation();
        item.update(selectionUpdate(slot, select.value));
      });
    }
  }

  /** En la ficha del personaje, cambia la etiqueta de la forma oficial por la elegida. */
  function relabelActorSheet(actor, element, localize) {
    for (const row of element.querySelectorAll(".item[data-item-id]")) {
      const item = actor.items.get(row.dataset.itemId);
      const tags = row.querySelector(".item-tags");
      if (!item || !tags) continue;
      for (const slot of slotsOf(item)) {
        const form = chosen(item, slot);
        if (!form) continue;
        const names = BASE_LABELS[form.base].map((key) => localize(`PMTTRPG.${key}`));
        let tag = [...tags.querySelectorAll(".tag")].find((t) => names.includes(t.textContent.trim()));
        if (!tag) {
          tag = document.createElement("span");
          tag.className = "tag";
          tags.append(tag);
        }
        tag.textContent = form.label;
        tag.title = textOf(slot, form);
      }
    }
  }

  /** Suma las formas despues de los calculos del sistema. */
  function patch({ ItemClass, ActorClass, ...helpers }) {
    const wrap = (cls, after) => {
      const original = cls.prototype.prepareData;
      cls.prototype.prepareData = function (...args) {
        const result = original.apply(this, args);
        try { after(this); } catch (error) { console.error(`${moduleId} | Equipment Forms`, error); }
        return result;
      };
    };
    wrap(ItemClass, (item) => applyToItem(item, helpers));
    wrap(ActorClass, applyToActor);
  }

  return { chosen, reactionDelta, selectionUpdate, extendItemSheet, relabelActorSheet, patch };
}
