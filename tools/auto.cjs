/**
 * Genera el script de EasyEffects de un efecto a partir de su texto.
 *
 * Solo traduce textos que entiende completos: cada regla compara la frase entera y, si algo no
 * encaja (tambien en la version negativa), devuelve null y el efecto queda manual.
 * Las plantillas siguen el estilo de los efectos oficiales.
 */

const fs = require("fs");
const path = require("path");

/** Texto plano: estados como {Burn}, formulas con N como <2*N>. */
function plain(html, stackMax) {
  return (html ?? "")
    .replace(/\[\[\/status (.+?\]?)\]\]/g, "{$1}")
    .replace(/<[^>]+>/g, " ")
    .replace(/&lt;/g, "‹").replace(/&gt;/g, "›").replace(/&amp;/g, "&")
    .replace(/\[([\dN+\-*/ ]*N[\dN+\-*/ ]*)\]/g, "<$1>")
    .replace(/[’‘]/g, "'")
    .replace(/\((after|before) resistances?\) (damage|dmg)/gi, "$2 $1 resistances")
    .replace(/[(\[](after|before) resistances?[)\]]/gi, "$1 resistances")
    .replace(/ ?This is not affected by \{[^}]+\}\+/g, "")
    // "(Max 5)" al final repite el maximo de N, que ya limita la ficha; cualquier otro tope se deja.
    .replace(/\(max\.? ?(\d+)\)/gi, (all, max) => (Number(max) === stackMax ? " " : all))
    .replace(/\s+/g, " ").replace(/ ([.,;:])/g, "$1").replace(/[\s.]+$/, "").trim();
}

const A = "(<[^>]+>|\\d+)";
const S = "\\{([^}]+)\\}";
const LIST = `(${A.replace("(", "(?:")} \\{[^}]+\\}(?: stacks?)?(?:(?:, and|,| and) ${A.replace("(", "(?:")} \\{[^}]+\\}(?: stacks?)?)*)`;
const rx = (source) => new RegExp(`^${source}$`, "i");

const amount = (raw) => (raw.startsWith("<") ? `(${raw.slice(1, -1)})` : raw);
const quoted = (name) => (/^[A-Za-z]+$/.test(name) ? name : `"${name}"`);
const count = (who, name) => (who === "self" ? `(self.status.${quoted(name)})` : `(target.status.${quoted(name)})`);
const paren = (n) => (n.startsWith("(") ? n : `(${n})`);
const POOL = { hp: "hp", st: "st", stagger: "st", sp: "sp", sanity: "sp", light: "light" };

const SELF = "(?:the )?(?:character|user|self|yourself)";
const TARGET = "(?:the )?(?:target|enemy)";

function statusList(text) {
  return [...text.matchAll(new RegExp(`${A} ${S}`, "g"))].map(([, n, name]) => ({ n: amount(n), name }));
}

/** Una accion simple ("Inflict 2 Burn next round") -> lineas de EasyEffects, o null. */
function clause(text) {
  // "N stacks of {X}" es lo mismo que "N {X}"; Taunted [Character] es el que pone quien usa el efecto.
  const t = text.trim().replace(/^inflicts /i, "inflict ").replace(/(<[^>]+>|\d+) stacks? of \{/gi, "$1 {").replace(/^((?:inflict|apply) .*\{Taunted\}) \[Character\]/i, "$1 to the target");
  let m = t.match(rx(`(?:then )?(inflict|apply|gain|add|lose|remove|(?:${SELF}|you) gains?|${TARGET} gains?|(?:${SELF}|you) loses?|${TARGET} loses?) ${LIST}(?: (?:to|on|from) (?:(${TARGET})|(${SELF})))?( (?:on|in |for )?(?:the )?next round)?(?: (?:to|on) (?:(${TARGET})|(${SELF})))?`));
  if (m) {
    const verb = m[1].toLowerCase();
    const losing = /lose|remove/.test(verb);
    const toTarget = m[3] || m[6];
    const toSelf = m[4] || m[7];
    if (losing && m[5]) return null;
    let who = toTarget ? "target" : toSelf ? "self" : null;
    if (!who) {
      if (/^inflict/.test(verb) || /target|enemy/.test(verb)) who = "target";
      else if (/gain|^lose|loses?$/.test(verb)) who = "self";
      else return null;
    }
    const when = m[5] ? " next round" : "";
    const word = losing ? "lose" : who === "target" ? "inflict" : "gain";
    return statusList(m[2]).map(({ n, name }) => `${word} ${n} ${quoted(name)}${when} on ${who}`);
  }
  m = t.match(rx(`(?:give|grant|apply) ${LIST} to (?:an|one) ally( next round)?(?: \\(self if no target\\))?`));
  if (m) {
    return [`proc Give on self with ${statusList(m[1]).map(({ n, name }) => `${paren(n)} as ${name.replace(/ /g, "_")}`).join(", ")}${m[2] ? ", (1) as nextRound" : ""}`];
  }
  m = t.match(rx(`heal one ally for ${A} (hp|st|sp)`));
  if (m) return [`proc Give on self with ${paren(amount(m[1]))} as ${m[2].toLowerCase()}`];
  const pools = "(hp|st|sp|sanity|stagger)(?: and (hp|st|sp|sanity|stagger))?";
  m = t.match(rx(`(deal|take|(?:${SELF}|you) takes?|inflict) ${A} (?:additional |extra )?${pools} (?:damage|dmg)( (?:after|before) resistances?)?(?: (?:to|on) (?:(${TARGET})|(${SELF})))?`));
  if (m) {
    const who = m[7] || (/take/i.test(m[1])) ? "self" : m[6] ? "target" : null;
    if (!who) return null;
    const both = m[4] ? ` and ${POOL[m[4].toLowerCase()]}` : "";
    const timing = m[5] ? (/after/i.test(m[5]) ? " after resistances" : " before resistances") : "";
    return [`deal ${amount(m[2])} ${POOL[m[3].toLowerCase()]}${both} damage${timing} to ${who}`];
  }
  m = t.match(rx(`(?:recover|regain|heal|restore) ${A} (hp|st|sp|sanity|light)(?: (?:to|on) ${SELF})?`));
  if (m) {
    const pool = POOL[m[2].toLowerCase()];
    return [`heal ${amount(m[1])} ${pool} damage on self`];
  }
  return null;
}

/** Varias acciones unidas por "and" o comas. */
function actions(text) {
  if (!text) return null;
  const whole = clause(text);
  if (whole) return whole;
  const parts = text.split(/(?:,? and|,|;|\.) (?=(?:inflict|apply|gain|lose|deal|take|recover|regain|heal|the (?:character|target))\b)/i);
  if (parts.length < 2) return null;
  const all = parts.map(clause);
  return all.every(Boolean) ? all.flat() : null;
}

const chain = (list) => list.join(" and ");
const lines = (list) => list.map((l) => `${l};`).join("\n");

function polarity(positive, negative) {
  if (positive && negative) return `positive:\n${positive}\nnegative:\n${negative}`;
  return positive ? positive : `negative:\n${negative}`;
}

/** Triggers segun la columna "Proc On" del compendio. null = no hay un momento claro. */
function triggers(e) {
  const proc = e.proc.toLowerCase();
  const kit = e.appliesTo === "weapon" || e.appliesTo === "skill";
  if (proc === "after resolved") return ["Clash Win", "Clash Lose"];
  if (/burst|condition|critical|devastat/.test(proc)) return null;
  const only = proc.match(/^on clash (win|lose) with \[?(block|evade)\]?$/);
  if (only) return [`Clash ${only[1] === "win" ? "Win" : "Lose"} with ${only[2] === "block" ? "Block" : "Evade"}`];
  if (proc === "on hit") return ["Clash Win with Attack"];
  if (/either/.test(proc)) return ["Clash Win with CHOICE", "Clash Lose with CHOICE"];
  if (/clash win/.test(proc)) return ["Clash Win with CHOICE"];
  if (/clash lose/.test(proc)) return ["Clash Lose with CHOICE"];
  if (/clash.*\[result\]/.test(proc)) return ["Clash RESULT with CHOICE"];
  if (/^on (\[stat\] )?use/.test(proc) && kit) return ["On Use"];
  return null;
}

const blocks = (heads, body) => heads.map((h) => `[${h}]\n${body}`).join("\n\n");

/** Accion sobre los dados segun el objeto que lleva el efecto. */
function dice(e, kind, n, target = "") {
  const on = target ? " on target" : "";
  if (e.appliesTo === "augment") return `${kind} CHOICE ${n}${on}`;
  return `${kind} attack ${n}${on} and ${kind} defense ${n}${on}`;
}

const DICE_KIND = { power: "power", max: "dice max" };

/** Efecto "momento + accion", con version negativa opcional. */
function simple(e, wrap = (list) => lines(list)) {
  const heads = triggers(e);
  if (!heads) return null;
  const pos = e.pos ? actions(e.pos) : null;
  const neg = e.neg ? actions(e.neg) : null;
  if ((e.pos && !pos) || (e.neg && !neg)) return null;
  return blocks(heads, polarity(pos && wrap(pos), neg && wrap(neg)));
}

/** Condiciones que los scripts pueden leer: [texto, expresion, momento]. self.claw son los datos de scripts/overclaw.js. */
const CONDITIONS = [
  [rx(`(?:when (?:attacking|clashing) and )?on \\{Rhythm\\} Resonance,? (.+)`), () => "(self.claw.resonance) == 1"],
  [rx(`if \\{Ammo\\} is (?:spent|consumed), (.+)`), () => "(self.claw.ammo) >= 1"],
  [rx("if the target had not acted this round yet, (.+)"), () => "(target.claw.acted) == 0"],
  [rx("if the target had acted this round, (.+)"), () => "(target.claw.acted) == 1"],
  [rx("if the attack is one-sided, (.+)"), () => "(self.claw.onesided) == 1"],
  [rx(`if the character is reacting to an attack redirected with \\{Aggro\\}, (.+)`), () => "(self.claw.redirected) == 1"],
  [rx(`(?:on hit, )?(?:when hitting|if the character hits) a target that has a tool lodged into them, (.+)`), () => "(target.status.Lodge) >= 1"],
  [rx(`(?:at|if the character has) ${A}(?:\\+| or more) \\{(Unlock|Combo)\\},? (.+)`), (n, name) => `(self.status.${name}) >= ${amount(n)}`],
  [rx(`if the target has \\{Taunted\\} \\[Character\\],? (.+)`), () => "(self.claw.taunts) == 1"],
];
const SUFFIXES = [
  [rx("if the character is not participating in a \\{Rhythm\\} Resonance with this clash, (.+)"), () => "(self.claw.resonance) == 0"],
  [rx("(.+) if the character is not part of a \\{Rhythm\\} Resonance with this clash"), () => "(self.claw.resonance) == 0"],
  [rx("(.+) if you (?:use|are using) a lodge tool with this weapon"), () => "(self.claw.tool) == 1"],
  [rx("(.+) if you aren't using a lodge tool with this weapon"), () => "(self.claw.tool) == 0"],
  [rx("(.+) if the (?:target|attacker) has a tool lodged in them"), () => "(target.status.Lodge) >= 1"],
  [rx("(.+) if the attacker doesn't have a tool lodged in them"), () => "(target.status.Lodge) == 0"],
  [rx("(.+) if the target has \\{Taunted\\} \\[Character\\]"), () => "(self.claw.taunts) == 1"],
  [rx("(.+) if the target has another character's \\{Taunted\\}"), () => "(self.claw.taunts) == 2"],
];
/** "Increase the Dice Power by N" del que usa el efecto o del objetivo. */
function diceClause(text, e) {
  const gain = text.match(rx(`gain \\+?${A} dice (power|max)(?: up)?`));
  const m = gain ? [null, "gain", "", gain[2], gain[1]]
    : text.match(rx(`(increase|decrease|reduce) (the target's |the |offensive )?(?:(?:block and evade|blo and evd|evade and block|defensive) )?dice (power|max) by ${A}`));
  if (!m) return null;
  const way = /decrease|reduce/i.test(m[1]) ? "down" : "up";
  const on = /target/i.test(m[2] ?? "") ? " on target" : "";
  if (e.appliesTo === "outfit") return `${DICE_KIND[m[3].toLowerCase()]} ${way} defense ${amount(m[4])}${on}`;
  return `${DICE_KIND[m[3].toLowerCase()]} ${way} attack ${amount(m[4])}${on} and ${DICE_KIND[m[3].toLowerCase()]} ${way} defense ${amount(m[4])}${on}`;
}
/** "condicion, accion" -> { need, does, isDice }. */
function guarded(text) {
  for (const [re, need] of CONDITIONS) {
    const m = text.match(re);
    if (m) return { need: need(...m.slice(1)), rest: m.at(-1) };
  }
  for (const [re, need] of SUFFIXES) {
    const m = text.match(re);
    if (m) return { need: need(), rest: m[1] };
  }
  return null;
}

const RULES = [
  function inflictOrGain(e) {
    return simple(e);
  },

  function vengeance(e) {
    const m = e.pos.match(/^this effect only activates when against a vengeance's marked target\. ?(.+)$/i);
    if (!m || e.neg) return null;
    return simple({ ...e, pos: m[1] }, (list) => `require ${count("target", "Vengeance's Mark")} >= 1 then ${chain(list)};`);
  },

  function markedTarget(e) {
    // Igual que el SRD: que el objetivo este marcado lo controla quien usa la skill.
    const m = e.pos.match(/^this skill must be used against your marked target\. ?(.+)$/i);
    return m && !e.neg ? simple({ ...e, pos: m[1] }) : null;
  },

  function winAndLose(e) {
    const m = e.pos.match(/^on clash win, (.+?)\. ?on clash lose, (.+)$/i);
    if (!m || e.neg) return null;
    const [win, lose] = [actions(m[1]), actions(m[2])];
    return win && lose ? `[Clash Win]\n${lines(win)}\n\n[Clash Lose]\n${lines(lose)}` : null;
  },

  function consume(e) {
    const m = e.pos.match(rx(`(?:consume|spend) ${A} ${S}(?: stacks?)?( (?:on|from) (?:the )?target)?(?: to|\\.) (.+)`));
    if (!m || e.neg) return null;
    const [, n, name, onTarget] = m;
    // Como en los oficiales, "to self or ally" se aplica a quien usa la skill: el sistema no deja elegir un aliado.
    const rest = m[4].replace(/^give /i, "apply ").replace(/\b(?:to )?(?:self|yourself) or (?:an )?ally\b/i, "to self");
    const list = actions(rest);
    const boost = rest.match(rx(`increase the (?:skill's )?dice (power|max) by ${A}`));
    if (boost && e.appliesTo === "skill" && !onTarget) {
      const kind = `${DICE_KIND[boost[1].toLowerCase()]} up`;
      return ["attack", "defense"].map((die) =>
        `[On Clash With ${die}]\nspend ${amount(n)} ${quoted(name)} to ${kind} ${die} ${amount(boost[2])};`).join("\n\n");
    }
    const heads = triggers(e);
    if (!list || !heads) return null;
    if (onTarget || heads[0] === "On Use") {
      return blocks(heads, `spend ${amount(n)} ${quoted(name)}${onTarget ? " on target" : ""} to ${chain(list)};`);
    }
    if (e.appliesTo !== "skill") return null;
    // El recurso propio se paga al usar la skill, gane o pierda; el efecto sale solo si se pudo pagar.
    const flag = `paid-${e.slug}`;
    return `[On Use]\nset flag "${flag}" on item to 0;\nspend ${amount(n)} ${quoted(name)} to set flag "${flag}" on item to 1;\n\n`
      + blocks(heads, `require (item.flag."${flag}") == 1 then ${chain(list)};`);
  },

  function bonusOrVigor(e) {
    // "Gain 1 Dice Power Up if ..." es lo mismo que "If ..., gain 1 Dice Power Up".
    const text = e.pos
      .replace(/\. ?(?:dice power )?type chosen (?:at|on) effect acquisition$/i, "")
      .replace(/ (?:at the moment of|on) (?:offensive\/defensive clash|attack\/defense)/i, "")
      .replace(/^gain (.+?) if at (.+)$/i, "If the character has $2, gain $1")
      .replace(/^gain (.+?) (if the (?:target|character) .+)$/i, "$2, gain $1")
      .replace(/^when you have /i, "If the character has ");
    const m = text.match(rx(`if the (target|character) (?:has|had) (?:${A}(?: or more|\\+)? )?${S}(?: stacks?)?, (?:the character )?(?:gains?|increase the) (.+)`));
    if (!m || e.neg) return null;
    const [, whoRaw, min, name] = m;
    let rest = m[4];
    const who = whoRaw.toLowerCase() === "target" ? "target" : "self";
    const need = min ? amount(min) : "1";
    const check = (extra = "") => `require ${count(who, name)} >= ${extra ? `(${need} + ${extra})` : need} then`;
    const shared = rest.match(rx(`(.+?)\\. ?if you have an effect of the same name on your augment, increase the amount of ${S} required by (\\d+)`));
    if (shared) rest = shared[1];
    rest = rest.replace(/\. ?\(dice power type chosen on effect acquisition\)$/i, "");

    let action;
    let head = "On Clash Start";
    let r = rest.match(rx(`dice (power|max) by ${A}`));
    if (r && e.appliesTo === "skill") action = dice(e, `${DICE_KIND[r[1].toLowerCase()]} up`, amount(r[2]));
    r = rest.match(rx(`${A} (offensive & defensive |offensive |defensive )?dice (power|max)(?: up)?`));
    if (r && e.appliesTo === "skill" && /^defensive/i.test(r[2] ?? "")) {
      head = "On Clash Start with Defense";
      action = `${DICE_KIND[r[3].toLowerCase()]} up defense ${amount(r[1])}`;
    } else if (r && e.appliesTo === "augment") {
      const kind = `${DICE_KIND[r[3].toLowerCase()]} up`;
      const side = r[2]?.trim().toLowerCase();
      if (side?.includes("&")) {
        action = `${kind} attack ${amount(r[1])} and ${kind} defense ${amount(r[1])}`;
      } else if (side) {
        const die = side === "offensive" ? "attack" : "defense";
        head = `On Clash Start with ${die === "attack" ? "Attack" : "Defense"}`;
        action = `${kind} ${die} ${amount(r[1])}`;
      } else {
        head = "On Clash Start with CHOICE";
        action = `${kind} CHOICE ${amount(r[1])}`;
      }
    }
    if (!action) return null;
    // Misma marca que usa el sistema (hasBurnVigor), para que tambien la lean las skills oficiales.
    const flag = `has${name.replace(/[^A-Za-z]/g, "")}Vigor`;
    if (shared) {
      return `[${head}]\nrequire hasFlag "${flag}" self == 0 then ${check()} ${action};\n`
        + `require hasFlag "${flag}" self == 1 then ${check(shared[3])} ${action};`;
    }
    const script = `[${head}]\n${check()} ${action};`;
    if (e.appliesTo !== "augment" || !/Vigor/.test(e.name)) return script;
    // Marca que leen las skills del mismo nombre para pedir mas stacks.
    const on = `set flag "${flag}" on self to 1;`;
    const off = `clear flag "${flag}" on self;`;
    return `${script}\n\n[On Combat Start]\n${on}\n\n[On Equip]\n${on}\n\n[On Combat End]\n${off}\n\n[On Unequip]\n${off}`;
  },

  function statusResistance(e) {
    const m = e.pos.match(rx(`reduce (?:the )?(?:(?:hp|st|sp|sanity|stagger) )?(?:damage|dmg) taken from ${S} by ${A}`));
    if (!m) return null;
    // Ese estado descuenta de la curacion y no pasa por [On Taking Damage].
    if (m[1] === "Healing Inefficiency") return null;
    if (e.neg && !rx(`increases? (?:the )?(?:(?:hp|st|sp|sanity|stagger) )?(?:damage|dmg) taken from ${S} by ${A}`).test(e.neg)) return null;
    return `[On Taking ${m[1]} Damage]\n`
      + polarity(`reduce damage by ${amount(m[2])};`, e.neg && `increase damage by ${amount(m[2])};`);
  },

  function minimumStacks(e) {
    const text = e.pos || e.neg;
    let m = text.match(rx(`you have a minimum of ${A} ${S}(?: and ${S})? at all times`));
    const smoke = m ? null : text.match(rx(`your minimum ${S} is ${A} instead of 0\\. ?whenever you would be below this amount, gain .+`));
    if (smoke) m = [null, smoke[2], smoke[1]];
    if (!m || (e.pos && e.neg)) return null;
    const line = [m[2], m[3]].filter(Boolean)
      .map((name) => `require ${count("self", name)} < ${amount(m[1])} then set ${quoted(name)} to ${amount(m[1])};`)
      .join("\n");
    return ["On Equip", "On Combat Start", "Start of Round"].map((h) => `[${h}]\n${e.pos ? "" : "negative:\n"}${line}`).join("\n\n");
  },

  function roundBonus(e) {
    if (e.neg) return null;
    let m = e.pos.match(rx(`in the first round of combat, all successful attacks/counters made by the character inflict \\+${A} ${S}( next round)?`));
    if (m) return `[Clash Win with Attack]\nrequire (round) == 1 then inflict ${amount(m[1])} ${quoted(m[2])}${m[3] ?? ""} on target;`;
    m = e.pos.match(rx(`all attacks/counters made by this unit inflict \\+${A} ${S}( next round)? after ${A} rounds`));
    return m && `[Clash Win with Attack]\nrequire (round) > ${amount(m[4])} then inflict ${amount(m[1])} ${quoted(m[2])}${m[3] ?? ""} on target;`;
  },

  function transfer(e) {
    if (e.neg) return null;
    const m = e.pos.match(rx(`on clash win with attack(?:/| or )counter, transfer up to ${A} (?:already present stacks of )?${S} from self to (?:the )?target or (?:from )?target to self(?:,? \\(?chosen on effect acquisition\\)?)?`));
    if (!m) return null;
    const [n, name] = [amount(m[1]), quoted(m[2])];
    const move = (from, to) => `let $taken = (min(${from}.status.${name}, ${n}));\n`
      + `require ($taken) > 0 then ${to === "target" ? "inflict" : "gain"} ($taken) ${name} on ${to} and lose ($taken) ${name} on ${from};`;
    return `[Clash Win with Attack]\ncreate dialog "${e.name}: ${m[2]}":\n  give as "Self → Target",\n  take as "Target → Self"\n  to self;\n\n`
      + `[On Dialog Answer give]\n${move("self", "target")}\n\n[On Dialog Answer take]\n${move("target", "self")}`;
  },

  function randomTable(e) {
    const heads = triggers(e);
    if (!heads) return null;
    const side = (text, who) => {
      const m = text.match(new RegExp(`^(?:inflict|apply) at \\[random\\] (.+?);? to the ${who}( next round)?$`, "i"));
      if (!m) return null;
      const rows = m[1].split(/; ?/).map((row) => row.match(rx(`(\\d+)-(\\d+): ${A} ${S}`)));
      if (!rows.every(Boolean)) return null;
      const verb = who === "target" ? "inflict" : "gain";
      return `roll 1d10 as random;\n${rows.map(([, from, to, n, name]) =>
        `require (random) >= ${from} and (random) <= ${to} then ${verb} ${amount(n)} ${quoted(name)}${m[2] ?? ""} on ${who === "target" ? "target" : "self"};`).join("\n")}`;
    };
    const pos = side(e.pos, "target") ?? side(e.pos, "character");
    const neg = e.neg && side(e.neg, "character");
    if (!pos || (e.neg && !neg)) return null;
    return blocks(heads, polarity(pos, neg));
  },

  function become(e) {
    const m = (e.neg || "").match(rx(`you become ${S}`));
    const heads = triggers(e);
    return m && !e.pos && heads ? blocks(heads, `negative:\ngain 1 ${quoted(m[1])} on self;`) : null;
  },

  function onBurstOrCritical(e) {
    if (e.neg) return null;
    let m = e.pos.match(rx(`on ${S} burst, (.+)`));
    let head = m && `On ${m[1]} Burst`;
    let rest = m?.[2];
    if (!m) {
      m = e.pos.match(/^\[?on (critical|devastation)(?: hit)?\]?,? (.+)$/i);
      head = m && (m[1].toLowerCase() === "critical" ? "On Critical" : "On DevastatingHit");
      rest = m?.[2];
    }
    const list = m && actions(rest);
    if (!list) return null;
    // El burst propio tambien avisa a la skill usada: ahi "target" es uno mismo y no corresponde.
    return `[${head}]\n${/Burst$/.test(head) ? `require (self.uuid) != (target.uuid) then ${chain(list)};` : lines(list)}`;
  },

  function conditional(e) {
    if (e.neg) return null;
    const heads = triggers(e);
    const m = e.pos.match(rx(`if (?:the )?(target|character) has (?:${A}(?:\\+| or more)? )?${S}(?: stacks?)?, (.+)`));
    if (!heads || !m) return null;
    const who = m[1].toLowerCase() === "target" ? "target" : "self";
    const have = count(who, m[3]);
    const need = `require ${have} >= ${m[2] ? amount(m[2]) : 1} then`;
    let r = m[4].match(rx(`inflict ${S} equal to half of the ${S} stacks, to a maximum of ${A}`));
    if (r && r[2] === m[3]) {
      return blocks(heads, `${need} inflict (min(${have.slice(1, -1)} //f 2, ${amount(r[3])})) ${quoted(r[1])} on target;`);
    }
    r = m[4].match(rx(`deal \\+?${A} (hp|st|sp) (?:damage|dmg) \\((after resistances?, )?cannot exceed (?:the )?target's ${S}\\)`));
    if (r && who === "target" && r[4] === m[3]) {
      return blocks(heads, `${need} deal (min(${have.slice(1, -1)}, ${amount(r[1])})) ${r[2].toLowerCase()} damage${r[3] ? " after resistances" : ""} to target;`);
    }
    const list = actions(m[4]);
    return list ? blocks(heads, `${need} ${chain(list)};`) : null;
  },

  /** Condiciones de overCLAW + accion. Los dados se cambian al empezar el clash; lo demas, segun "Proc On". */
  function clawCondition(e) {
    let head = null;
    const side = (text) => {
      if (!text) return null;
      const found = guarded(text);
      if (!found) return undefined;
      const boost = e.appliesTo === "augment" && triggers(e) === null && /with \[attack\/defense\]/i.test(e.proc)
        ? found.rest.match(rx(`gain \\+?${A} dice power(?: up)?`)) : null;
      const does = boost ? `power up CHOICE ${amount(boost[1])}` : diceClause(found.rest, e) ?? (actions(found.rest) && chain(actions(found.rest)));
      const at = boost ? ["On Clash Start with CHOICE"] : diceClause(found.rest, e) ? [e.appliesTo === "outfit" ? "On Clash Start with Defense" : "On Clash Start"]
        : triggers(e) ?? (e.proc === "On [Condition]" && e.appliesTo !== "augment" ? ["Clash Win", "Clash Lose"] : null)
        ?? (/^on \[?clash win\]?$/i.test(e.proc) ? ["Clash Win"] : null);
      if (!does || !at || (head && head.join() !== at.join())) return undefined;
      head = at;
      return `require ${found.need} then ${does};`;
    };
    const [pos, neg] = [side(e.pos), side(e.neg)];
    return pos === undefined || neg === undefined || !head ? null : blocks(head, polarity(pos, neg));
  },

  function plusStatus(e) {
    if (e.neg) return null;
    // "Shin - X+" de Boi: lo mismo, solo mientras se tenga Shin.
    const shin = e.pos.match(rx(`while you have \\{Shin\\}: (?:inflict|gain|increase) an additional \\+${A} ${S} with \\[[^\\]]+\\] effects\\. this does not activate if .+, and activates once per target, including the user`));
    const m = shin ?? e.pos.match(rx(`inflict/gain \\+${A} ${S} on any clash \\[result\\]\\. ?do(?:es)? not trigger if you aren't inflicting ${S}, and triggers once per target \\(including the user\\)`))
      // Potency+ e Intensity+ van en un augment, que el sistema dispara despues del arma y la skill.
      ?? e.pos.match(rx(`apply an additional ${A} of ${S} on any clash \\[result\\]\\. ?does not activate if the status isn['’]t already being applied\\..*`))
      ?? e.pos.match(rx(`inflict additional ${A} ${S} on any clash \\[result\\]\\. this does not activate if you are otherwise not inflicting .+`))
      ?? e.pos.match(rx(`gain an additional ${A} ${S} on any clash \\[result\\]\\. this does not activate if you are otherwise not applying .+`));
    if (!m) return null;
    const [n, name] = [amount(m[1]), quoted(m[2])];
    const flag = m[2].toLowerCase().replace(/[^a-z]/g, "");
    const extra = ["target", "self"].map((who) => {
      const key = `${flag}Before${who === "target" ? "Target" : "Self"}`;
      return `require ${shin ? `${count("self", "Shin")} >= 1 and ` : ""}${count(who, m[2])} > (item.flag.${key}) then inflict ${n} ${name} on ${who};`;
    }).join("\n");
    return `[On Clash Start]\nset flag "${flag}BeforeTarget" on item to ${count("target", m[2])};\n`
      + `set flag "${flag}BeforeSelf" on item to ${count("self", m[2])};\n\n[On Clash Win]\n${extra}\n\n[On Clash Lose]\n${extra}`;
  },

  function dicePower(e) {
    let m = e.pos.match(rx(`decrease the target's dice power by ${A}`));
    if (m && e.appliesTo === "skill" && rx(`increase the target's dice power by ${A}`).test(e.neg)) {
      const n = amount(m[1]);
      const side = (way) => `power ${way} attack ${n} on target;\npower ${way} defense ${n} on target;`;
      return `[On Clash Start]\n${polarity(side("down"), side("up"))}`;
    }
    m = e.pos.match(rx(`when st is less than or equal to ${A}%, increase the dice power by ${A}`));
    if (m && !e.neg) {
      return `[On Clash Start]\nrequire (self.st%) <= ${amount(m[1])} then ${dice(e, "power up", amount(m[2]))};`;
    }
    m = !e.pos && e.neg.match(rx(`in the first round of combat, gain ${A} offensive & defensive dice power down`));
    return m ? `[On Clash Start]\nnegative:\nrequire (round) == 1 then power down attack ${amount(m[1])} and power down defense ${amount(m[1])};` : null;
  },

  function startOf(e) {
    const HEADS = [
      [/^(?:at the )?start of (?:the |each )?round,? /i, "Start of Round"], [/^on round start,? /i, "Start of Round"],
      [/^\[?(?:when |on )?combat (?:start|begins)\]?,? /i, "On Combat Start"], [/^at the start of your turn,? /i, "Start of Turn"],
    ];
    let head = null;
    const side = (text) => {
      if (!text) return null;
      const found = HEADS.find(([re]) => re.test(text));
      if (!found || (head && head !== found[1])) return undefined;
      head = found[1];
      let rest = text.replace(found[0], "").replace(/^(?:the character )?gains? /i, "gain ");
      const panic = rest.match(/\.? ?this effect is deactivated when in panic$/i);
      if (panic) rest = rest.slice(0, panic.index);
      const guard = panic ? "require (self.sp) > 0 then " : "";
      let m = rest.match(rx(`(?:gain|apply) (\\d+) ${S}(?: to the character)? for every 25% of max (hp|sanity) lost\\.? \\(max of (\\d+) ${S}\\)`));
      if (m) {
        const pool = POOL[m[3].toLowerCase()];
        const times = Number(m[4]) / Number(m[1]);
        return `${guard}gain ${m[1]} ${quoted(m[2])} on self per (min(${times}, (100 - self.${pool}%) //f 25));`;
      }
      if (panic) return undefined;
      m = rest.match(rx(`gain 1 ${S} for every (\\d+) ${S} on character(?:\\.? \\(max ${A} ${S}\\))?`));
      if (m) {
        const each = `self.status.${quoted(m[3])} //f ${m[2]}`;
        return `gain ${m[4] ? `(min(${each}, ${amount(m[4])}))` : `(${each})`} ${quoted(m[1])} on self;`;
      }
      m = rest.match(rx(`gain ${S} equal to ${S}\\. \\(max ${A}\\)`));
      if (m) return `gain (min(self.status.${quoted(m[2])}, ${amount(m[3])})) ${quoted(m[1])} on self;`;
      m = rest.match(rx(`gain ${A} ${S} and ${S} if the character has (\\d+)\\+ stacks of ${S}`));
      if (m) return `require ${count("self", m[5])} >= ${m[4]} then gain ${amount(m[1])} ${quoted(m[2])} on self and gain ${amount(m[1])} ${quoted(m[3])} on self;`;
      const list = actions(rest);
      return list ? lines(list) : undefined;
    };
    const [pos, neg] = [side(e.pos), side(e.neg)];
    if (pos === undefined || neg === undefined || !head) return null;
    return `[${head}]\n${polarity(pos, neg)}`;
  },

  function alwaysActive(e) {
    if (/^give the character one extra counter reaction$/i.test(e.pos) && !e.neg) return "[Always Active]\ngain 1 Counter Reaction;";
    const m = e.pos.match(rx(`increase your dash movement by ${A}`));
    if (!m || !rx(`decrease your dash movement by ${A}`).test(e.neg)) return null;
    return `[Always Active]\n${polarity(`gain ${amount(m[1])} dashSquares;`, `lose ${amount(m[1])} dashSquares;`)}`;
  },
];

/** Devuelve { script, rule } o null si el efecto queda manual. */
function autoScript(effect) {
  // Lodge Tools: las clava y repite scripts/overclaw.js.
  if (effect.folder[0] === "Lodge Tools") return null;
  const e = {
    ...effect,
    pos: plain(effect.positive, effect.stackMax),
    neg: plain(effect.negative, effect.stackMax),
    slug: effect.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
    proc: effect.customNotes.match(/Proc original: (.+?)\.(?: |$)/)?.[1] ?? "",
  };
  for (const rule of RULES) {
    const script = rule(e);
    if (script) return { script, rule: rule.name };
  }
  return null;
}

/**
 * Scripts escritos a mano: src/<homebrew>/ee/effects.ee, por "tipo/Nombre".
 * Las lineas "#? " son sus casos de prueba (los lee test.cjs) y no forman parte del script.
 */
const handwritten = new Map();
const handCases = new Map();
/** "=== a || b": b usa el script de a y queda cubierto por sus casos. */
const sharedCases = new Map();

const MOVEMENTS = ["First Movement", "Second Movement", "Third Movement", "Fourth Movement", "Final Movement"];
/**
 * Abreviaturas de los scripts escritos a mano:
 *   [EITHER]                        el mismo bloque para Clash Win y Clash Lose con la opcion de la ficha
 *   PU(x) PD(x) MU(x) MD(x)         dado: power up / power down / dice max up / dice max down, en ataque y defensa; tPU(x)... al objetivo
 *   @pay (n) Combo                  paga al usar la skill; PAID es cierto si se pudo pagar
 *   @movement clave                 elige el Movement al equipar o al empezar el combate; IN_MOVEMENT(clave) es cierto durante ese Movement
 *   @reduce, SHIELD(x)              reduce en x el dano HP y ST que se reciba de este clash
 *   @offer [HEAD] cond => "?": a;   pregunta Yes/No y con Yes hace la accion
 *   THROWN                          reacciones descartadas por esta skill
 *   @types [HEAD] cond => accion    pregunta el tipo de dano al usarlo y reemplaza {T}
 *   @choose clave "Titulo": A, B    elige una opcion igual que @movement; CHOSEN(clave) da su numero, desde 1
 */
function macros(script, name) {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const ask = (key, title, options) => {
    const ids = options.map((_, i) => `${key}${i + 1}`);
    const dialog = `create dialog "${title}":\n${ids.map((id, i) => `  ${id} as "${options[i]}"`).join(",\n")}\n  to self;`;
    return [`[On Equip]\n${dialog}`, `[On Combat Start]\nrequire hasFlag "${key}" item == 0 then ${dialog}`,
      ...ids.map((id, i) => `[On Dialog Answer ${id}]\nset flag "${key}" on item to ${i + 1};`)].join("\n\n");
  };
  const title = name.slice(name.indexOf("/") + 1).replace(/"/g, "'");
  return script
    .replace(/^#.*\n/gm, "")
    .replace(/^@pay (.+)$/gm, (_, cost) => `[On Use]\nset flag "paid-${slug}" on item to 0;\nspend ${cost} to set flag "paid-${slug}" on item to 1;`)
    .replace(/\bPAID\b/g, `(item.flag."paid-${slug}") == 1`)
    .replace(/^@movement (\w+)$/gm, (_, key) => ask(key, `${title}: Movement`, MOVEMENTS))
    // @types [HEAD] condicion => accion con {T}: pregunta el tipo de dano y ejecuta la accion con Blunt, Slash o Pierce.
    .replace(/^@types (\[.+?\]) (.*?)=> ((?:.|\n)+?;)$/gm, (_, head, need, action) => {
      const id = `t${slug.replace(/-/g, "")}`;
      const kinds = ["Blunt", "Slash", "Pierce"];
      return [`${head}\n${need ? `require ${need}then ` : ""}create dialog "${title}":\n${kinds.map((k) => `  ${id}${k} as "${k}"`).join(",\n")}\n  to self;`,
        ...kinds.map((k) => `[On Dialog Answer ${id}${k}]\n${action.replace(/\{T\}/g, k)}`)].join("\n\n");
    })
    // @offer [HEAD] condicion => "pregunta": accion;   pregunta si gastar y solo entonces lo hace.
    .replace(/^@offer (\[.+?\]) (.*?) => "(.+?)": ((?:.|\n)+?;)$/gm, (_, head, need, question, action) => {
      const id = `o${slug.replace(/-/g, "")}`;
      return `${head}\n${need ? `require ${need} then ` : ""}create dialog "${title}: ${question}":\n  ${id}Yes as "Yes",\n  ${id}No as "No"\n  to self;\n\n[On Dialog Answer ${id}Yes]\n${action}`;
    })
    .replace(/\bTHROWN\b/g, "(item.flag.discarded + item.flag.amnesia + min(item.flag.trade, item.flag.discarded))")
    // @reduce: baja el dano de este clash en lo que diga SHIELD(x).
    .replace(/^@reduce$/gm, `[On Clash Start]\nset flag "shield-${slug}" on item to 0;\n\n${["HP", "ST"].map((pool) =>
      `[On Taking ${pool} Attack Damage]\nrequire hasFlag "shield-${slug}" item == 1 then reduce damage by (item.flag."shield-${slug}") after resistances;`).join("\n\n")}`)
    .replace(/\bSHIELD(\((?:[^()]|\([^()]*\))*\))/g, (_, n) => `set flag "shield-${slug}" on item to ${n}`)
    .replace(/^@choose (\w+) "(.+?)": (.+)$/gm, (_, key, about, options) => ask(key, `${title}: ${about}`, options.split(/, ?/)))
    .replace(/\bIN_MOVEMENT\((\w+)\)/g, (_, key) => `hasFlag "${key}" item == 1 and (self.status.Rhythm) == (item.flag.${key})`)
    .replace(/\bCHOSEN\((\w+)\)/g, (_, key) => `(item.flag.${key})`)
    .replace(/\b(t?)([PM])([UD])(\((?:[^()]|\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\))*\))/g, (_, target, kind, way, n) => {
      const verb = `${kind === "P" ? "power" : "dice max"} ${way === "U" ? "up" : "down"}`;
      const on = target ? " on target" : "";
      return `${verb} attack ${n}${on} and ${verb} defense ${n}${on}`;
    })
    // Una linea sin require no admite "and": van en dos.
    .replace(/^((?:power|dice max) .+?) and ((?:power|dice max) .+;)$/gm, "$1;\n$2")
    .split(/\n\n(?=\[)/).flatMap((block) => (block.startsWith("[EITHER]")
      ? ["Win", "Lose"].map((result) => block.replace("[EITHER]", `[Clash ${result} with CHOICE]`)) : [block])).join("\n\n");
}
function loadHandwritten(homebrew) {
  if (handwritten.has(homebrew)) return handwritten.get(homebrew);
  const file = path.resolve(__dirname, "..", "src", homebrew, "ee", "effects.ee");
  const scripts = new Map();
  if (fs.existsSync(file)) {
    for (const block of fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n").split(/^=== /m).slice(1)) {
      const end = block.indexOf("\n");
      const key = block.slice(0, end).trim();
      const body = block.slice(end + 1).split("\n");
      const [first, ...others] = key.split(" || ");
      for (const name of [first, ...others]) {
        if (scripts.has(name)) throw new Error(`${homebrew}: script repetido ${name}`);
        scripts.set(name, macros(body.filter((line) => !line.startsWith("#? ")).join("\n").trim(), name));
        if (name !== first) sharedCases.set(`${homebrew}/${name}`, `${homebrew}/${first}`);
      }
      handCases.set(`${homebrew}/${first}`, body.filter((line) => line.startsWith("#? ")).map((line) => line.slice(3)));
    }
  }
  handwritten.set(homebrew, scripts);
  return scripts;
}

/** Una linea de EasyEffects empieza con "#" para ser comentario. */
const comment = (text) => text.replace(/(.{1,95})(?:\s+|$)/g, "# $1\n").trim();

const notes = new Map();
/** src/<homebrew>/ee/externo.txt: que hace el JavaScript del modulo con cada efecto y estado. */
function loadNotes(homebrew) {
  if (notes.has(homebrew)) return notes.get(homebrew);
  const file = path.resolve(__dirname, "..", "src", homebrew, "ee", "externo.txt");
  const found = new Map();
  for (const line of fs.existsSync(file) ? fs.readFileSync(file, "utf8").split(/\r?\n/) : []) {
    if (!line.trim() || line.startsWith("//")) continue;
    const at = line.indexOf(" = ");
    const key = line.slice(0, at);
    if (at < 0 || found.has(key)) throw new Error(`${homebrew}/ee/externo.txt: linea repetida o sin " = ": ${line}`);
    found.set(key, line.slice(at + 3).trim());
  }
  notes.set(homebrew, found);
  return found;
}
/** "[Lodge] *" vale para las herramientas que aplican un estado; las de familias ([Type]) siguen a mano. */
const noteOf = (homebrew, key) => loadNotes(homebrew).get(key)
  ?? (/^skill\/\[Lodge\] (?:Inflict|Gain|Increase) (?!\[)/.test(key) ? loadNotes(homebrew).get("skill/[Lodge] *") : undefined);
const manuals = new Map();
/** src/<homebrew>/ee/manual.txt: por que se aplica a mano un efecto, o que parte le falta a su script. */
function loadManual(homebrew) {
  if (manuals.has(homebrew)) return manuals.get(homebrew);
  const file = path.resolve(__dirname, "..", "src", homebrew, "ee", "manual.txt");
  const found = new Map();
  let reason = "";
  for (const line of fs.existsSync(file) ? fs.readFileSync(file, "utf8").split(/\r?\n/) : []) {
    if (!line.trim() || line.startsWith("//")) continue;
    if (line.startsWith("## ")) { reason = line.slice(3).trim(); continue; }
    const [key, own] = line.split(/ = (.*)/s);
    if (found.has(key)) throw new Error(`${homebrew}/ee/manual.txt: repetido "${key}"`);
    found.set(key, (own ?? reason).trim());
  }
  manuals.set(homebrew, found);
  return found;
}

/** El comentario de un estado o efecto: que hace el JavaScript y que queda a mano. */
function noteFor(homebrew, key, scripted = false) {
  const text = noteOf(homebrew, key);
  const manual = loadManual(homebrew).get(key);
  const lines = [];
  if (text && key === "status/Aggro") lines.push(comment(text));
  else if (text) {
    const where = /scripts\/\w+\.js/.test(text) ? "" : `: scripts/${homebrew}.js`;
    lines.push(scripted ? `# Este script se completa con el código del módulo${where}` : `# Funciona con el código del módulo${where}`, comment(text));
  }
  if (manual) lines.push(...(scripted ? [comment(`Tené en cuenta: ${manual}`)] : [/scripts\/\w+\.js/.test(manual) ? "# Manual en parte:" : "# Manual: este efecto se aplica a mano.", comment(manual)]));
  return lines.join("\n");
}

/** Lo que los scripts le piden al JavaScript con "proc Nombre". */
const PROCS = {
  Give: "pregunta a qué aliado darle lo que sigue.", Force: "empuja al objetivo en el mapa y tira el daño si choca.", Pull: "atrae al objetivo en el mapa.",
  Area: "reparte lo que sigue entre los personajes que estén a esa distancia.", Drink: "consume Bloodfeast de la reserva de todos.",
  Awakened: "crea un Awakened Mystery de un solo uso.", Discard: "anota las Reactions descartadas.", Taunt: "aplica Taunted a nombre de quien corresponde.", Shove: "empuja en el mapa y daña por lo que no se pudo mover.",
  Fall: "tira el daño de caída.", Remix: "pregunta qué estado convertir en otro.", DriveIn: "activa las Lodge Tools que tiene clavadas.",
  Hazard: "coloca Hazards o terreno en el mapa.",
  Relodge: "pasa una Lodge Tool clavada a otro personaje.", Pool: "junta lo de todos los aliados en uno solo.",
  Ward: "da lo que sigue al objetivo marcado que se está protegiendo.", Brand: "pregunta qué Mark poner y marca al objetivo.", "Shift Mark": "pasa una Mark puesta a otro personaje.",
  "Force Damage": "tira esa cantidad de d8 de daño de Force.", "Circle Throw": "pregunta la dirección y empuja al objetivo en el mapa.",
  "Trade Wounds": "suma el HP recuperado en el clash y, si llega al doble de amount, aplica ese Bleed.",
  "Reduce Statuses": "pregunta qué estados bajar, como un Reduce Status.", Reenergize: "pregunta cuánto Overcharge consumir y da 8 Charge por cada uno.",
  SpreadTruth: "baja el Frenzy propio como un Reduce Status y se lo pasa a un enemigo.", "Electric Justice": "da Charge según el estado más alto del objetivo.",
};
/** Los datos que el JavaScript les pasa a los scripts como (self.claw.dato). */
const FACTS = {
  acted: "1 si ya actuó en la ronda", advantage: "1 si tiró con ventaja o desventaja", ammo: "Ammo gastado en este clash",
  ammoCombat: "Ammo gastado en el combate", ammoLast: "Ammo gastado en la ronda anterior", ammoRound: "Ammo gastado en la ronda",
  attacking: "1 si es quien ataca", blood: "Bloodfeast de la reserva de todos", blooded: "1 si ganó Bloodfeast en la ronda",
  byHand: "1 si los ataques de más se hacen a mano, porque la opción de Attack Replacement está apagada",
  bloodFeasts: "veces que consumió 32 o más de Bloodfeast en la ronda", bloodMeals: "veces que consumió 8 o más de Bloodfeast en la ronda",
  cigar: "1 si usó Aftershow Cigar", damageType: "tipo de daño del clash", debuffs: "cuántos estados negativos distintos tiene",
  discarded: "Reactions descartadas en este clash", discards: "Reactions descartadas en la ronda", discardsLast: "Reactions descartadas en la ronda anterior",
  distance: "casillas hasta el rival", efficiencyLast: "Healing Efficiency ganada en la ronda anterior", emptied: "1 si un Discard lo dejó sin Reactions en la ronda anterior",
  enemySmoke: "Smoke que suman los enemigos", guarded: "1 si el rival se defiende con Block o Evade", hunger: "1 o 2 si se cumple la condición de Hunger",
  inside: "1 si está dentro de ese Hazard", gained: "stacks de ese estado que ganó en la ronda", inflicting: "stacks de ese estado que aplica este ataque",
  keep: "activaciones en las que el estado no baja", lastDiscard: "Reactions del último Discard", marked: "1 si el rival tiene una marca de este personaje",
  misses: "acciones de la ronda en las que no consumió 8 o más de Bloodfeast", moved: "casillas movidas en la ronda", movedLast: "casillas movidas en la ronda anterior",
  natural: "número que salió en el dado del ataque", naturalMax: "1 si el dado del ataque salió al máximo", nearest: "casillas hasta el personaje más cercano",
  nearestAlly: "casillas hasta el aliado más cercano", onesided: "1 si el objetivo no reaccionó", panicking: "1 si está en Panic",
  played: "Movements completos desde que empezó el Rhythm", playedAll: "Movements completos en el combate", prescript: "1 si es el objetivo del Prescript",
  provoked: "1 si el Taunted que tiene es del rival, 2 si es de otro", range: "rango del arma", ranged: "1 si tiene equipada un arma a distancia",
  reactingWith: "con qué se defiende: block, evade o counter", redirected: "1 si recibió el ataque en lugar de otro", resonance: "1 si hay Resonance en este clash",
  resonances: "Resonances de la ronda", rhythmSkip: "Movements que se saltean", roll: "resultado de su tirada en este clash", selfTaunt: "1 si el Taunted que tiene es propio",
  taunts: "1 si el rival tiene Taunted de este personaje, 2 si es de otro", took: "daño de ese estado recibido en este clash", tool: "1 si usa una herramienta en este clash",
  venom: "daño de más por cada 10 de Poison", staggered: "1 si está Staggered",
};
/** Lo mismo para los efectos del sistema base: (self.core.dato). */
const CORE = {
  charge: "casillas recorridas en línea recta justo antes del ataque cuerpo a cuerpo", toward: "de esas casillas, las que lo acercaron al objetivo",
  lone: "1 si se cumple la condición de Lone Fighter", fallen: "aliados con 0 HP", stances: "1 si tiene Slasher Stance, 2 Slayer Stance, 3 las dos",
  poise: "Poise propio más el que va a ganar en este clash", poiseGain: "Poise que va a ganar en este clash",
  ruin: "Ruin del objetivo más el que va a aplicar en este clash", ruinGain: "Ruin que va a aplicar en este clash",
  turbulence: "daño de ST que se eligió recibir en SP", halved: "la mitad de lo que puede bajar con Reduce Status",
};
/** Explica lo que un script usa del JavaScript del modulo. */
function legend(script) {
  const used = [...new Set([...script.matchAll(/\bproc (?:"([^"]+)"|(\w+))/g)].map((m) => m[1] ?? m[2]))].filter((name) => PROCS[name]);
  const lines = used.map((name) => comment(`proc ${name} (código del módulo): ${PROCS[name]}`));
  for (const name of new Set([...script.matchAll(/\bclaw\.(\w+)/g)].map((m) => m[1]))) {
    if (!FACTS[name]) throw new Error(`Falta explicar claw.${name}`);
    lines.push(comment(`claw.${name} (lo calcula scripts/overclaw.js): ${FACTS[name]}.`));
  }
  for (const name of new Set([...script.matchAll(/\bcore\.(\w+)/g)].map((m) => m[1]))) {
    if (!CORE[name]) throw new Error(`Falta explicar core.${name}`);
    lines.push(comment(`core.${name} (lo calcula scripts/base.js): ${CORE[name]}.`));
  }
  if (/\bmystery\.speed/.test(script)) lines.push("# mystery.speed (lo calcula scripts/maxo.js): Speed + Haste - Bind.");
  if (/\bmystery\.half/.test(script)) lines.push("# mystery.halfHp, halfSt y halfSp (los calcula scripts/maxo.js): la mitad del máximo, redondeada para abajo.");
  return lines.join("\n");
}

/** Script de un efecto: el escrito a mano si existe, si no el generado. */
function scriptFor(homebrew, effect) {
  const script = loadHandwritten(homebrew).get(`${effect.appliesTo}/${effect.name}`);
  return script ? { script, rule: "handwritten" } : autoScript(effect);
}
/** Lo que va en la celda de EasyEffects: el script con sus comentarios, o solo el comentario si lo resuelve el JavaScript. */
function cellFor(homebrew, effect) {
  const script = scriptFor(homebrew, effect)?.script ?? "";
  return [noteFor(homebrew, `${effect.appliesTo}/${effect.name}`, !!script), legend(script), script].filter(Boolean).join("\n");
}
const isAutomated = (homebrew, effect) => !!scriptFor(homebrew, effect) || !!noteOf(homebrew, `${effect.appliesTo}/${effect.name}`);

/** scripts/base-scripts.js: lo que scripts/base.js les suma en memoria a los efectos del sistema. */
function baseScripts() {
  const dir = path.resolve(__dirname, "..", "src", "base");
  const effects = {};
  for (const effect of JSON.parse(fs.readFileSync(path.join(dir, "effects.json"), "utf8"))) {
    const key = `${effect.appliesTo}/${effect.name}`;
    const script = loadHandwritten("base").get(key) ?? "";
    effects[key] = { note: [noteFor("base", key, !!script), legend(script)].filter(Boolean).join("\n"), script };
  }
  const halved = fs.readFileSync(path.join(dir, "ee", "status", "mark-fanaticism.ee"), "utf8").trim();
  const statuses = { "Mark [Fanaticism]": `# Reduce Status baja la mitad.\n${legend(halved)}\n${halved}` };
  return `// Lo genera el build a partir de src/base.\nexport const BASE_EFFECTS = ${JSON.stringify(effects, null, 1)};\nexport const BASE_STATUSES = ${JSON.stringify(statuses, null, 1)};\n`;
}

module.exports = { autoScript, baseScripts, cellFor, handCases, isAutomated, legend, loadManual, loadNotes, noteFor, sharedCases, loadHandwritten, plain, scriptFor };
