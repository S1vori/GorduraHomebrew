/**
 * Attack Replacement: que hace cada efecto y las cuentas que no dependen de Foundry. La parte que ataca esta en attack-flow.js.
 *
 * Cada entrada:
 * - kind: same (varios al mismo objetivo), targets (uno por objetivo), area, line, cross (cruz diagonal), reach (todo el alcance),
 *   status (todos los que tengan "status") o volley (un solo clash con el doble de dados).
 * - need: [estado, cuanto] que hace falta para activarlo. pay: quien lo cobra, el script del efecto ("script") o este modulo ("js").
 * - extra(c): cuantos ataques salen ademas del principal. size(c): alcance de la linea, lado de la cruz, etc.
 * - penalty: -2 de Dice Power. scripted: ese -2 ya lo resta el script del efecto.
 * c: { n, range, stacks(estado), blood, discarded, combo }
 */
import { effectN } from "./boi.js";
import { gap, key, shapeCells } from "./hazards.js";

const twice = ({ n }) => Math.min(2, n);
const SRD = { penalty: true, scripted: true, pay: "script" };
const CLAW = { penalty: true, pay: "js" };
const STAR = { kind: "line", star: true, size: ({ range }) => 2 * range };

export const REPLACEMENTS = {
  // Sistema
  "Multi-hit": { ...SRD, kind: "same", extra: twice },
  "Charge - Multi-hit": { ...SRD, kind: "same", need: ({ n }) => ["Charge", 6 * n], extra: twice },
  "Blitz - Multi-Hit": { ...SRD, pay: null, kind: "same", need: ({ n }) => ["Haste", 2 * n], extra: twice },
  "Crowd Fighter": { ...SRD, kind: "targets", extra: () => 2, reach: ({ range }) => range + 1 },
  "Charge - Crowd Fighter": { ...SRD, kind: "targets", need: () => ["Charge", 6], extra: () => 2, reach: ({ range }) => range + 1 },
  "[M] Galeforce": { ...SRD, pay: null, kind: "targets", need: () => ["Haste", 1], extra: () => 2, reach: ({ stacks }) => stacks("Haste") },
  Bombardment: { ...SRD, kind: "area", box: [3, 3] },
  "Charge - Bombardment": { ...SRD, kind: "area", box: [3, 3], need: () => ["Charge", 6] },
  "[M] Whirlwind": { ...SRD, pay: null, kind: "area", box: [3, 3], need: () => ["Haste", 4], moves: true },
  "Shooting Star": { ...SRD, ...STAR },
  "Charge - Shooting Star": { ...SRD, ...STAR, need: () => ["Charge", 6] },
  "[M] Overspeed": { ...SRD, pay: null, kind: "line", need: () => ["Haste", 1], size: ({ stacks }) => stacks("Haste"), moves: true },
  "[R] Overcharge - Adaptive Shot": { ...STAR, penalty: true, pay: "js", need: () => ["Overcharge", 2], bends: 2 },
  // overCLAW
  "Raging Demon [瞬獄殺]": { kind: "same", pay: "script", need: () => ["Combo", 16], extra: () => 2 },
  "Discard - Kōzan [光斬]": { ...CLAW, kind: "same", discards: true, extra: ({ discarded = 0 }) => Math.min(4, discarded) },
  "Discard - Kōzan [光斬] (Variant)": { ...CLAW, kind: "same", discards: true, extra: ({ n, discarded = 0 }) => Math.min(3, n, discarded) },
  "Castigation - Multihit": { ...CLAW, pay: null, kind: "same", need: ({ n }) => ["Unlock", n], extra: twice },
  "[R] Rapid Fire": { ...CLAW, kind: "same", extra: twice, ammo: true },
  "Happy Birthday": { kind: "targets", pay: "js", need: () => ["Combo", 2], combo: true, extra: ({ combo = 0 }) => Math.floor(combo / 2) - 1, reach: ({ range }) => range },
  "[R] Shifting Targets": { ...CLAW, kind: "targets", extra: () => 2, reach: ({ range }) => range + 1, ammo: true },
  "[R] High Noon": { ...CLAW, kind: "targets", extra: ({ n }) => n, reach: ({ range }) => range, ammo: true, revolver: true },
  "[R] Hail of Bullets": { ...CLAW, kind: "area", box: [3, 2], shots: 6 },
  "[M] Malevolent Flame": { ...CLAW, kind: "reach", frenzy: true, everyone: true, main: true, size: ({ range }) => range },
  "[M] Thirsting Blade": { ...CLAW, kind: "cross", need: ({ n }) => ["Bloodfeast", 12 * n], size: ({ n }) => n, everyone: true, choose: true },
  "[R] Piercing Blood": { ...CLAW, kind: "line", need: () => ["Bloodfeast", 16], size: ({ blood }) => Math.floor(blood / 5), everyone: true },
  "The Finale": { ...CLAW, kind: "status", status: "Rhythm", everyone: true, main: true, finale: true },
  Volley: { kind: "volley", pay: "script", need: () => ["Combo", 10] },
};

const stacksNeeded = (rule, c) => {
  const [status, amount] = rule.need?.(c) ?? [];
  return status ? { status, amount } : null;
};
/** Si se cumple lo que pide. foe: Frenzy del objetivo. */
export function ready(name, c) {
  const rule = REPLACEMENTS[name];
  if (rule.frenzy && !(c.stacks("Frenzy") >= 20 || (c.foe ?? 0) >= 10)) return false;
  if (rule.revolver && c.revolver === false) return false;
  if (rule.shots && c.shots !== undefined && c.shots < rule.shots) return false;
  const need = stacksNeeded(rule, c);
  return !need || (need.status === "Bloodfeast" ? c.blood : c.stacks(need.status)) >= need.amount;
}

/**
 * Que reemplazo usa una skill: { name, rule, n, adjust, pay, bends }, o null si no tiene ninguno. Solo vale uno: el primero que se
 * pueda activar. name es null si no se puede ninguno. adjust corrige el Dice Power, porque cada script ya resto su -2.
 */
export function pick(skill, context) {
  const found = Object.keys(REPLACEMENTS).map((name) => ({ name, n: effectN(skill, name) })).filter(({ n }) => n > 0);
  if (!found.length) return null;
  const taken = found.reduce((sum, { name }) => sum + (REPLACEMENTS[name].scripted ? 2 : 0), 0);
  const order = [...(skill.system?.effects ?? [])].map((e) => e.name);
  const usable = found.filter(({ name, n }) => ready(name, { ...context, n })).sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name));
  // Adaptive Shot se suma a la linea que ya tenga la skill, y sola tambien cuenta como Shooting Star.
  const bend = usable.find(({ name }) => REPLACEMENTS[name].bends);
  const one = usable.find((u) => u !== bend) ?? bend;
  if (!one) return { name: null, adjust: taken };
  const rule = REPLACEMENTS[one.name];
  const bends = bend && rule.star ? REPLACEMENTS[bend.name].bends : 0;
  const bill = [one, ...(bends && bend !== one ? [bend] : [])].filter(({ name }) => REPLACEMENTS[name].pay === "js" && !REPLACEMENTS[name].combo)
    .map(({ name, n }) => stacksNeeded(REPLACEMENTS[name], { ...context, n })).filter(Boolean);
  return { name: one.name, rule, n: one.n, adjust: taken - (rule.penalty ? 2 : 0), pay: bill, bends };
}
/** Cuantos ataques de mas da una skill contra un solo objetivo: para contestar un Multi-hit con un Counter. */
export function counterHits(skill, context) {
  const found = pick(skill, context);
  return found?.name && ["same", "targets"].includes(found.rule.kind) ? found.rule.extra({ ...context, n: found.n }) : 0;
}

// ── Casillas ─────────────────────────────────────────────────────────────────

/** Rectangulo de ancho por alto con "at" en el centro (o lo mas cerca). */
export function boxCells([width, height], at) {
  const cells = [];
  const start = { i: at.i - Math.floor((height - 1) / 2), j: at.j - Math.floor((width - 1) / 2) };
  for (let i = 0; i < height; i++) for (let j = 0; j < width; j++) cells.push({ i: start.i + i, j: start.j + j });
  return cells;
}
/** Linea que se corta en la primera casilla tapada. blocked(desde, hasta) dice si hay una pared en el medio. */
export function lineCells(from, at, size, blocked = () => false) {
  if (gap(at, from) === 0 || size <= 0) return [];
  const cells = shapeCells("line", size, { from, at });
  const first = cells[0] && from.reduce((best, one) => (gap(cells[0], [one]) < gap(cells[0], [best]) ? one : best));
  let last = first;
  const free = [];
  for (const cell of cells) {
    if (blocked(last, cell)) break;
    free.push(cell);
    last = cell;
  }
  return free;
}
/** Cruz diagonal: size casillas hacia cada esquina, cada brazo hasta la primera pared. */
export function diagonalCells(from, size, blocked = () => false) {
  const [top, bottom] = [Math.min(...from.map((c) => c.i)), Math.max(...from.map((c) => c.i))];
  const [left, right] = [Math.min(...from.map((c) => c.j)), Math.max(...from.map((c) => c.j))];
  const cells = [];
  for (const [i, j, down, across] of [[top, left, -1, -1], [top, right, -1, 1], [bottom, left, 1, -1], [bottom, right, 1, 1]]) {
    let last = { i, j };
    for (let n = 1; n <= size; n++) {
      const cell = { i: i + down * n, j: j + across * n };
      if (blocked(last, cell)) break;
      cells.push(cell);
      last = cell;
    }
  }
  return cells;
}

/**
 * Quienes quedan adentro. units: { id, cells, ally }. Con order, los devuelve segun la primera casilla que pisan.
 */
export function hitBy(units, cells, { everyone = false } = {}) {
  const at = new Map(cells.map((cell, i) => [key(cell), i]));
  return units.map((unit) => ({ unit, first: Math.min(...unit.cells.map((cell) => at.get(key(cell)) ?? Infinity)) }))
    .filter(({ unit, first }) => first < Infinity && (everyone || !unit.ally)).sort((a, b) => a.first - b.first).map(({ unit }) => unit);
}
/** El principal: quien esta en el centro (area), el primero de la linea, o el que se eligio al atacar. */
export function mainOf(units, { chosen = null, center = null, first = false } = {}) {
  if (first) return units[0] ?? null;
  return (center && units.find((u) => u.cells.some((cell) => key(cell) === key(center)))) ?? units.find((u) => u.id === chosen) ?? units[0] ?? null;
}

// ── Scripts del atacante en los ataques que no son el principal ──────────────

/** Bloques que no se repiten: lo que se hace al usar la skill o al empezar el clash. */
const START = ["on use", "on clash", "on clash start", "on action", "on damage calc"];
/** Bloques que se cambian: de ellos solo quedan los estados al objetivo. */
const RESULT = ["on clash win", "clash win", "on clash lose", "clash lose", "after clash win", "after clash lose", "on clash win before results",
  "clash win before results", "before clash results", "on hit", "on hit before results"];
export const RELAY = "pmhb-extra|";
/** Adelante del nombre de un estado: se aplica la mitad, redondeando hacia abajo. */
export const HALF = "pmhb-half|";
const HEADER = /^\[([^\]]*)\]/;
export function blocksOf(text) {
  const parts = [{ header: null, lines: [] }];
  for (const line of String(text ?? "").replace(/\r\n?/g, "\n").split("\n")) {
    const header = HEADER.exec(line)?.[1];
    if (header !== undefined) parts.push({ header: header.trim(), lines: [line] });
    else parts.at(-1).lines.push(line);
  }
  return parts.map(({ header, lines }) => ({ header, base: header?.toLowerCase().replace(/\s+with\s.*$/, "").replace(/\s+/g, " ") ?? null, text: lines.join("\n") }));
}
/**
 * El script de un objeto para un ataque secundario. Los bloques de resultado pasan a ser un pedido a este modulo (RELAY), para que el
 * sistema espere su respuesta en el mismo lugar. Con mode "main" el objetivo cuenta como principal: los resultados quedan enteros.
 * Con "none" no se repite nada, y con "use" (un Counter repetido) solo falta lo que se hace al usar la skill.
 */
export function quiet(text, id, mode = "half") {
  const relays = [];
  const kept = blocksOf(text).map((block) => {
    if (block.base === null) return block.text;
    if (mode === "use") return ["on use", "on action"].includes(block.base) ? "" : block.text;
    if (START.includes(block.base)) return "";
    if (mode === "main" || !RESULT.includes(block.base)) return block.text;
    if (mode === "none") return "";
    relays.push(block.text);
    return `[${block.header}]\ngain 1 "${RELAY}${id}|${relays.length - 1}" on target;`;
  });
  return { text: kept.filter((part) => part.trim()).join("\n\n"), relays };
}

const HIT = ["target", "attacker", "defender"];
/** De una instruccion ya leida por el sistema, lo que se repite: estados al objetivo, a la mitad; con full, todo lo que le hace al objetivo. */
export function prune(statement, full = false, self = "") {
  const { type } = statement;
  if (type === "LetStatement" || type === "RollStatement") return statement;
  if (["DialogStatement", "MessageStatement", "ForEachStatement"].includes(type) || statement.reactionSpend) return null;
  if (type === "StatementGroup") {
    const statements = statement.statements.map((one) => prune(one, full, self)).filter(Boolean);
    return statements.length ? { ...statement, statements } : null;
  }
  let inherited = "self";
  const actions = (statement.actions ?? []).map((action) => {
    if (action.noun === "flag") return null;
    if (action.target) inherited = action.target;
    const target = action.target ?? inherited;
    const gives = action.verb === "add" && action.noun === "status";
    return HIT.includes(target) && target !== self && (gives || full) ? { ...action, target, ...(gives && !full ? { argument: `${HALF}${action.argument}` } : {}) } : null;
  }).filter(Boolean);
  return actions.length ? { ...statement, actions } : null;
}
