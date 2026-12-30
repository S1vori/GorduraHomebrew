/**
 * Attack Replacement: replacements.js y attack-flow.js con los avisos reales del sistema (registry.js, parser.js, interpreter.js) y una
 * mesa de mentira: casillas, tarjetas y un clash que sigue el mismo orden que clashing.js.
 */
module.exports = async function testAttacks(failures, { scripts, load, compare, Holder, fakeTools }) {
  const { REPLACEMENTS, blocksOf, boxCells, counterHits, diagonalCells, hitBy, lineCells, mainOf, pick, prune, quiet } = await scripts.load("replacements.js");
  const { createAttackFlow, fixRoll } = await scripts.load("attack-flow.js");
  const { parse } = await load("parser.js");
  const { execute } = await load("interpreter.js");
  const { createClashContext, emitAttackConnected, emitClashOutcome, emitClashStarted } = await load("registry.js");
  let cases = 0;
  const check = (label, pairs) => { cases++; compare(failures, `Ataques, ${label}`, pairs); };
  const names = (cells) => cells.map(({ i, j }) => `${i},${j}`).join(" ");

  // ── Reglas ─────────────────────────────────────────────────────────────────

  const skillWith = (effects) => ({ type: "skill", system: { effects: Object.entries(effects).map(([name, stack]) => ({ name, stack, mode: "positive" })) } });
  const context = ({ statuses = {}, ...rest } = {}) => ({ range: 2, blood: statuses.Bloodfeast ?? 0, combo: Math.min(6, statuses.Combo ?? 0), foe: 0, stacks: (name) => statuses[name] ?? 0, ...rest });
  // [efecto, N, contexto donde se activa, contexto donde no (o null si siempre), ataques de mas, ajuste de dado, lo que cobra este modulo]
  const RULES = [
    ["Multi-hit", 2, {}, null, 2, 0, ""], ["Multi-hit", 1, {}, null, 1, 0, ""], ["Charge - Multi-hit", 2, { statuses: { Charge: 12 } }, { statuses: { Charge: 11 } }, 2, 0, ""],
    ["Blitz - Multi-Hit", 1, { statuses: { Haste: 2 } }, { statuses: { Haste: 1 } }, 1, 0, ""], ["Raging Demon [瞬獄殺]", 1, { statuses: { Combo: 16 } }, { statuses: { Combo: 15 } }, 2, 0, ""],
    ["Discard - Kōzan [光斬]", 1, { discarded: 7 }, null, 4, -2, ""], ["Discard - Kōzan [光斬] (Variant)", 2, { discarded: 7 }, null, 2, -2, ""],
    ["Castigation - Multihit", 2, { statuses: { Unlock: 2 } }, { statuses: { Unlock: 1 } }, 2, -2, ""], ["[R] Rapid Fire", 1, {}, null, 1, -2, ""],
    ["Crowd Fighter", 1, {}, null, 2, 0, ""], ["Charge - Crowd Fighter", 1, { statuses: { Charge: 6 } }, { statuses: { Charge: 5 } }, 2, 0, ""], ["[M] Galeforce", 1, { statuses: { Haste: 3 } }, {}, 2, 0, ""],
    ["Happy Birthday", 1, { statuses: { Combo: 9 } }, { statuses: { Combo: 1 } }, 2, 0, ""], ["[R] Shifting Targets", 1, {}, null, 2, -2, ""], ["[R] High Noon", 3, { revolver: true }, { revolver: false }, 3, -2, ""],
    ["Bombardment", 1, {}, null, null, 0, ""], ["Charge - Bombardment", 1, { statuses: { Charge: 6 } }, {}, null, 0, ""], ["[M] Whirlwind", 1, { statuses: { Haste: 4 } }, { statuses: { Haste: 3 } }, null, 0, ""],
    ["[R] Hail of Bullets", 1, { shots: 6 }, { shots: 5 }, null, -2, ""], ["[M] Malevolent Flame", 1, { statuses: { Frenzy: 20 } }, { statuses: { Frenzy: 19 }, foe: 9 }, null, -2, ""],
    ["[M] Malevolent Flame", 1, { foe: 10 }, {}, null, -2, ""], ["[M] Thirsting Blade", 2, { statuses: { Bloodfeast: 24 } }, { statuses: { Bloodfeast: 23 } }, null, -2, "Bloodfeast 24"],
    ["The Finale", 1, {}, null, null, -2, ""], ["Shooting Star", 1, {}, null, null, 0, ""], ["Charge - Shooting Star", 1, { statuses: { Charge: 6 } }, {}, null, 0, ""], ["[M] Overspeed", 1, { statuses: { Haste: 1 } }, {}, null, 0, ""],
    ["[R] Piercing Blood", 1, { statuses: { Bloodfeast: 16 } }, { statuses: { Bloodfeast: 15 } }, null, -2, "Bloodfeast 16"], ["[R] Overcharge - Adaptive Shot", 1, { statuses: { Overcharge: 2 } }, { statuses: { Overcharge: 1 } }, null, -2, "Overcharge 2"],
    ["Volley", 1, { statuses: { Combo: 10 } }, { statuses: { Combo: 9 } }, null, 0, ""],
  ];
  for (const [name, n, on, off, extra, adjust, pay] of RULES) {
    const skill = skillWith({ [name]: n });
    const found = pick(skill, context(on));
    check(name, [found.name, name, found.adjust, adjust, found.pay.map((p) => `${p.status} ${p.amount}`).join(), pay, ...(extra === null ? [] : [found.rule.extra({ ...context(on), n: found.n }), extra])]);
    if (off) check(`${name} sin su condición`, [pick(skill, context(off)).name, null, pick(skill, context(off)).adjust, REPLACEMENTS[name].scripted ? 2 : 0]);
  }
  for (const name of Object.keys(REPLACEMENTS)) if (!RULES.some(([one]) => one === name)) failures.push(`Ataques: falta un caso para ${name}`);
  const star = pick(skillWith({ "Charge - Shooting Star": 1, "[R] Overcharge - Adaptive Shot": 1 }), context({ statuses: { Charge: 6, Overcharge: 2 } }));
  check("reglas sueltas", [pick(skillWith({ "Inflict Burn": 3 }), context()), null, star.name, "Charge - Shooting Star", star.bends, 2, star.pay.map((p) => p.status).join(), "Overcharge", star.adjust, 0,
    pick(skillWith({ "Multi-hit": 1, "Crowd Fighter": 1 }), context()).name, "Multi-hit", pick(skillWith({ "Multi-hit": 1, "Crowd Fighter": 1 }), context()).adjust, 2,
    counterHits(skillWith({ "Multi-hit": 2 }), context()), 2, counterHits(skillWith({ Bombardment: 1 }), context()), 0, counterHits(skillWith({}), context()), 0]);

  const me = [{ i: 5, j: 5 }];
  const wall = (from, to) => from.j < 8 && to.j >= 8;
  check("casillas", [names(boxCells([3, 2], { i: 5, j: 5 })), "5,4 5,5 5,6 6,4 6,5 6,6", names(lineCells(me, { i: 5, j: 7 }, 4)), "5,6 5,7 5,8 5,9", names(lineCells(me, { i: 5, j: 7 }, 4, wall)), "5,6 5,7", lineCells(me, me[0], 4).length, 0,
    names(diagonalCells(me, 2)), "4,4 3,3 4,6 3,7 6,4 7,3 6,6 7,7", names(diagonalCells(me, 3, wall)), "4,4 3,3 2,2 4,6 3,7 6,4 7,3 8,2 6,6 7,7"]);
  const unit = (id, i, j, ally = false) => ({ id, cells: [{ i, j }], ally });
  const crowd = [unit("lejos", 5, 9), unit("cerca", 5, 6), unit("amigo", 5, 7, true)];
  const line = lineCells(me, { i: 5, j: 7 }, 4);
  check("a quién alcanza", [hitBy(crowd, line).map((u) => u.id).join(), "cerca,lejos", hitBy(crowd, line, { everyone: true }).map((u) => u.id).join(), "cerca,amigo,lejos",
    mainOf(crowd, { chosen: "cerca", center: { i: 5, j: 9 } }).id, "lejos", mainOf(crowd, { chosen: "cerca", center: { i: 0, j: 0 } }).id, "cerca", mainOf(crowd, { chosen: "cerca", first: true }).id, "lejos", mainOf([], {}), null]);

  const text = "# nota\n[Always Active]\npower down attack 2;\n\n[On Use]\ngain 1 Haste on self;\n\n[Clash Win with Attack]\ninflict 3 Burn;\ngain 2 Poise on self;\n\n[On Being Hit]\ngain 1 Charge on self;";
  const short = quiet(text, "Item.x");
  check("script recortado", [blocksOf(text).map((b) => b.base).join("|"), "|always active|on use|clash win|on being hit", /On Use/.test(short.text), false, /Always Active/.test(short.text), true, /On Being Hit/.test(short.text), true,
    short.relays.length, 1, short.text.includes('gain 1 "pmhb-extra|Item.x|0" on target;'), true, parse(short.text).blocks.length, 3, quiet(text, "x", "main").text.includes("inflict 3 Burn"), true, quiet(text, "x", "none").relays.length, 0,
    quiet(text, "x", "none").text.includes("Clash Win"), false, quiet(text, "x", "use").text.includes("On Use"), false, quiet(text, "x", "use").text.includes("inflict 3 Burn"), true]);
  const pruned = (source, full) => parse(source).blocks[0].statements.map((one) => prune(one, full)).filter(Boolean).flatMap((s) => s.actions ?? ["let"]);
  const mixed = '[Clash Win]\nlet $x = (2);\ninflict 3 Burn;\ngain 2 Poise on self;\ndeal 5 hp damage to target;\nmessage "hola" on self;';
  check("lo que se repite", [pruned(mixed, false).map((a) => a.argument ?? a).join(), "let,pmhb-half|Burn", pruned(mixed, true).length, 3]);
  class Term { constructor(data) { Object.assign(this, data); } }
  const roll = { data: { pmhbTotal: 9 }, _evaluated: true, _total: 14, terms: [{}] };
  fixRoll(roll, { OperatorTerm: Term, NumericTerm: Term });
  check("total fijo", [roll._total, 9, roll.terms[1].operator, "-", roll.terms[2].number, 5]);

  // ── La mesa ────────────────────────────────────────────────────────────────

  class Fighter extends Holder {
    constructor(id, at, sheet, kit) { super(id, sheet, kit); this.id = id; this.at = at; }
    get items() { const list = super.items; list.get = (id) => list.find((i) => i.id === id) ?? null; for (const i of list) i.actor = this; return list; }
    async addStatusStacks(name, amount) { const order = await this.flow?.status(this, name, amount) ?? null; if (order) super.addStatusStacks(order.name, order.amount); return []; }
  }
  const weapon = (extra = {}, effects = {}) => ["weapon", effects, { equipped: true, range: 2, weaponType: "melee", ...extra }];
  const skill = (effects, easyEffects = "", extra = {}) => ["skill", effects, { equipped: true, lightCost: 2, easyEffects, ...extra }];

  /** fighters: [Fighter]; el primero ataca. picks: lo que se elige en el mapa. */
  function table(fighters, { picks = [], answers = [], dice = [], on = true, homebrews = [], ready = true, walls = () => false } = {}) {
    const messages = new Map();
    const world = { messages, on, launched: [], refused: new Set(), picks, asked: [], moved: [], warned: [] };
    const tokens = new Map(fighters.map((f) => [`T${f.id}`, f]));
    const tokenOf = (actor) => ({ id: `T${actor.id}`, actor });
    const cellsOf = (f) => [{ i: f.at[0], j: f.at[1] }];
    const far = (a, b) => Math.max(Math.abs(a.at[0] - b.at[0]), Math.abs(a.at[1] - b.at[1]));
    const tools = fakeTools({ answers, dice, all: fighters });
    let count = 0;
    const post = (state, flags) => {
      const id = `m${++count}`;
      const message = { id, content: "", flags: { projectmoonttrpg: { clashState: null }, m: flags ? { attack: flags } : {} },
        async update(change) { for (const [path, value] of Object.entries(change)) { const at = path.split("."); const last = at.pop(); const host = at.reduce((o, k) => (o[k] ??= {}), message); host[last] = structuredClone(value); } await flow.updated(message); },
        updateSource(change) { for (const [path, value] of Object.entries(change)) message.flags.m[path.split(".").at(-1)] = structuredClone(value); }, async delete() { messages.delete(id); } };
      messages.set(id, message);
      flow.creating(message);
      message.flags.projectmoonttrpg.clashState = { phase: "pending", attackMessageId: id, ...state };
      return message;
    };
    const system = {
      parse, execute, attackDice: () => "2d8+3", consumeAmmo: async (ammo) => { ammo.system.quantity -= 1; },
      async updateAttackCard(id, state) { messages.get(id).flags.projectmoonttrpg.clashState = structuredClone(state); },
      async initiateAttack(order) {
        if (world.refused.has(order.targetTokenId)) return { ok: false };
        world.launched.push(order);
        const t = order.templateData;
        const message = post({ attackerActorId: order.actorId, attackerTokenId: order.tokenId, attackerItemId: order.itemId, attackerSkillId: t.skillId ?? null, attackerAmmoId: t.ammoId ?? null, attackerDryFire: t.dryFire === true,
          targetActorId: order.targetActorId, targetTokenId: order.targetTokenId, targetName: order.targetName, skipAttackerEconomy: true, damageType: t.damageType });
        await flow.updated(message);
        return { ok: true, state: message.flags.projectmoonttrpg.clashState };
      },
    };
    const flow = createAttackFlow("m", {
      ...tools, fail: (what) => (error) => failures.push(`Ataques, ${what}: ${error.stack}`), enabled: () => world.on, isOn: (id) => homebrews.includes(id), system, tokenOf,
      mine: () => true, canAct: () => true, message: (id) => messages.get(id), messages: () => [...messages.values()], warn: (line) => world.warned.push(line),
      resolve: (actorId, tokenId) => tokens.get(tokenId) ?? fighters.find((f) => f.id === actorId) ?? null,
      target: (actor, tokenId) => { const to = tokens.get(tokenId); return to ? { targetActor: to, targetActorId: to.id, targetTokenId: tokenId, targetCombatantId: null, targetName: to.name, targetImg: "" } : null; },
      shots: (actor) => actor.getStatusStacks("Ammo"), shoot: async (actor, arm, n) => { if (actor.getStatusStacks("Ammo") < n) return false; actor.setStatusStacks("Ammo", actor.getStatusStacks("Ammo") - n); return true; },
      drink: async (actor, n) => actor.removeStatusStacks("Bloodfeast", n), resist: () => ({ multiplier: 2 }), move: async (actor, cell) => { world.moved.push(`${cell.i},${cell.j}`); },
      map: { ready: () => ready, standing: (token) => ({ cells: cellsOf(token.actor) }), blocked: () => walls,
        units: (token) => fighters.map((f) => ({ id: `T${f.id}`, actor: f, name: f.name, cells: cellsOf(f), distance: far(f, token.actor) })),
        async choose({ groups, area, count: most, range, from }) {
          const answer = picks.shift() ?? null;
          world.asked.push({ ids: groups?.map((g) => g.id), most, range, from });
          if (!answer) return null;
          return groups ? answer : { cells: area(answer), points: answer };
        },
        async pick({ size }) { const [at] = picks.shift() ?? []; return at ? boxCells([size, size], at) : null; } },
    });
    for (const f of fighters) f.flow = flow;
    Object.assign(world, { flow, tools, post, bags: [], others: [] });

    /** Quien ataca declara. */
    world.attack = async (from, to, { skill: used = 0, state = {} } = {}) => {
      const message = post({ attackerActorId: from.id, attackerTokenId: `T${from.id}`, attackerItemId: from.items.find((i) => i.type === "weapon").id, attackerSkillId: used === null ? null : from.skill(used)?.id ?? null, targetActorId: to.id, targetTokenId: `T${to.id}`, targetName: to.name, ...state });
      await flow.updated(message);
      return message;
    };
    /** Un clash entero, en el orden de clashing.js. */
    world.clash = async (message, { won = true, type = "block", total = 12, item = null, reply = null, before, during, abort = false } = {}) => {
      const state = message.flags.projectmoonttrpg.clashState;
      const [attacker, defender] = [tokens.get(state.attackerTokenId), tokens.get(state.targetTokenId)];
      const get = (id) => (id ? attacker.items.get(id) : null);
      Object.assign(state, { phase: "rolling", retaliatorActorId: defender.id, retaliatorTokenId: `T${defender.id}`, retaliationType: type, retaliationItemId: item?.id ?? null, retaliatorSkillId: reply?.id ?? null });
      await flow.updated(message);
      if (abort) { state.phase = "pending"; await flow.updated(message); return null; }
      before?.();
      const clash = createClashContext();
      const base = { attacker, defender, attackerItem: get(state.attackerItemId), defenderItem: item, attackerSkill: get(state.attackerSkillId), defenderSkill: reply, retaliationType: type, clash };
      await emitClashStarted({ ...base, side: "attacker" });
      await emitClashStarted({ ...base, side: "defender" });
      await during?.();
      state.clashBonuses = structuredClone(clash.bonuses);
      world.bags.push(clash.bonuses.attacker);
      const fixed = attacker.getRollData?.()?.pmhbTotal;
      Object.assign(state, { attackRollTotal: fixed ?? total, phase: "resolved" });
      const later = flow.updated(message);
      const winner = won ? attacker : defender;
      const hit = won ? { attacker, defender, item: base.attackerItem, attackerSkill: base.attackerSkill, clash } : type === "counter" ? { attacker: defender, defender: attacker, item, attackerSkill: reply, clash } : null;
      await emitClashOutcome({ ...base, winner, loser: won ? defender : attacker, attackerRoll: total, defenderRoll: 5 }, hit);
      if (hit) await emitAttackConnected(hit);
      await later;
      return clash;
    };
    world.cards = () => [...messages.values()];
    world.open = () => world.cards().filter((m) => m.flags.projectmoonttrpg.clashState.phase === "pending");
    const oldHooks = globalThis.Hooks;
    globalThis.Hooks = { on() {}, once() {}, call() {}, off() {}, callAll(name, payload) {
      if (name === "pmttrpg.clashStarted") { flow.clashFirst(payload); for (const one of world.others) one(payload); flow.clashLast(payload); }
      if (name === "pmttrpg.clashEnded") flow.clashEnded(payload);
      if (name === "pmttrpg.attackConnected") flow.attackConnected(payload);
    } };
    world.close = () => { globalThis.Hooks = oldHooks; };
    return world;
  }
  const act = async (label, run) => {
    const old = globalThis.Hooks;
    try { await run(); } catch (error) { failures.push(`Ataques, ${label}: ${error.stack}`); } finally { globalThis.Hooks = old; }
  };
  const burn = "[Always Active]\npower down attack 2;\n\n[On Use]\nlose 1 Charge;\n\n[On Clash Start]\npower up attack 3;\n\n[Clash Win]\ninflict 3 Burn;\ngain 2 Poise on self;\ninflict 1 Bleed;\n\n[Clash Lose]\ninflict 5 Tremor;";

  await act("Multi-hit", async () => {
    const [ana, malo] = [new Fighter("ana", [5, 5], { statuses: { Charge: 5 } }, [weapon(), skill({ "Multi-hit": 2 }, burn)]), new Fighter("malo", [5, 6], {}, [["outfit", {}, { equipped: true, easyEffects: "[On Clash Start]\ngain 1 Haste on self;" }]])];
    const w = table([ana, malo]);
    const script = ana.skill().system.easyEffects;
    const main = await w.attack(ana, malo);
    check("Multi-hit se anota sin preguntar", [w.flow.note(main), "Multi-hit: 3 ataques.", w.asked.length, 0, main.flags.m.attack.targets.length, 2]);
    await w.clash(main);
    check("el principal es un clash común", [malo.statuses.Burn, 3, malo.statuses.Bleed, 1, ana.statuses.Poise, 2, ana.statuses.Charge, 4, w.bags[0].attackPower, 3, w.launched.length, 1]);
    const [second] = w.open();
    const order = w.launched[0];
    check("el segundo no cuesta nada", [order.skipAttackerEconomy, true, order.templateData.consumeSkillLight, false, order.templateData.consumeAmmo, false, order.templateData.skillId, ana.skill().id, w.flow.note(second).startsWith("Multi-hit, ataque 2/3."), true]);
    await w.clash(second, { during: () => check("script recortado durante el clash", [ana.skill().system.easyEffects === script, false, /On Use/.test(ana.skill().system.easyEffects), false]) });
    check("estados a la mitad y nada para quien ataca", [malo.statuses.Burn, 4, malo.statuses.Bleed, 1, ana.statuses.Poise, 2, ana.statuses.Charge, 4, w.bags[1].attackPower, 3, malo.statuses.Haste, 2, ana.skill().system.easyEffects, script]);
    const [third] = w.open();
    await w.clash(third, { won: false });
    check("el tercero perdido", [malo.statuses.Tremor, 2, malo.statuses.Burn, 4, w.open().length, 0, w.launched.length, 2, ana.skill().system.easyEffects, script]);
    await w.flow.updated(main);
    check("no se lanzan dos veces", [w.launched.length, 2]);
  });

  await act("abortado", async () => {
    const [ana, malo] = [new Fighter("ana", [5, 5], {}, [weapon(), skill({ "Multi-hit": 1 }, burn)]), new Fighter("malo", [5, 6])];
    const w = table([ana, malo]);
    await w.clash(await w.attack(ana, malo));
    const [second] = w.open();
    const script = ana.skill().system.easyEffects;
    await w.clash(second, { abort: true });
    check("un clash cancelado devuelve los scripts", [ana.skill().system.easyEffects, script, second.flags.projectmoonttrpg.clashState.phase, "pending"]);
    await w.clash(second);
    check("y se puede volver a responder", [malo.statuses.Burn, 4, ana.skill().system.easyEffects, script]);
  });

  await act("dos a la vez", async () => {
    const [ana, malo, malo2, malo3, amigo] = [new Fighter("ana", [5, 5], {}, [weapon(), skill({ Bombardment: 1 }, burn)]), new Fighter("malo", [5, 6]), new Fighter("malo2", [5, 7]), new Fighter("malo3", [6, 7]), new Fighter("beto", [6, 6])];
    const w = table([ana, malo, malo2, malo3, amigo], { picks: [[{ i: 5, j: 7 }]] });
    const script = ana.skill().system.easyEffects;
    const main = await w.attack(ana, malo);
    const state = main.flags.projectmoonttrpg.clashState;
    check("Bombardment", [state.targetName, "malo2", main.flags.m.attack.targets.map((t) => t.name).join(), "malo,malo3", w.asked[0].range, 2]);
    await w.clash(main);
    const open = w.open();
    check("salen todas juntas y sin el aliado", [open.length, 2]);
    // El segundo clash empieza y termina entero mientras el primero todavia corre.
    await w.clash(open[0], { during: async () => {
      await w.clash(open[1]);
      check("el que sigue corriendo no se entera", [/On Use/.test(ana.skill().system.easyEffects), false, malo3.statuses.Burn, 1]);
    } });
    check("dos clashes simultáneos", [malo.statuses.Burn, 1, malo3.statuses.Burn, 1, malo2.statuses.Burn, 3, ana.statuses.Poise, 2, ana.skill().system.easyEffects, script]);
  });

  await act("armar de nuevo la ficha", async () => {
    const [ana, malo] = [new Fighter("ana", [5, 5], {}, [weapon(), skill({ "Multi-hit": 1 }, burn)]), new Fighter("malo", [5, 6])];
    const w = table([ana, malo]);
    await w.clash(await w.attack(ana, malo));
    const item = ana.skill();
    await w.clash(w.open()[0], { during: () => {
      w.flow.prepared(item);
      check("prepararla dos veces no recorta lo recortado", [w.flow.leaks(item, item.system.easyEffects), true, w.flow.leaks(item, burn), false]);
      item.system.easyEffects = burn; // Foundry lo arma de nuevo desde lo guardado
      w.flow.prepared(item);
      check("y si Foundry la rearma, vuelve a recortarse", [/On Use/.test(item.system.easyEffects), false]);
    } });
    check("al final queda la original", [item.system.easyEffects, burn, malo.statuses.Burn, 4]);
  });

  await act("bonos", async () => {
    const [ana, malo] = [new Fighter("ana", [5, 5], {}, [weapon(), skill({ "Multi-hit": 1 }, burn)]), new Fighter("malo", [5, 6])];
    const w = table([ana, malo]);
    w.others.push(({ side, clash }) => { if (side === "attacker") clash.bonuses.attacker.attackMax += clash.pmhbExtra ? 50 : 4; });
    ana.system.attributes.easyEffectsMods = { attackPower: 5 };
    await w.clash(await w.attack(ana, malo));
    ana.system.attributes.easyEffectsMods = { attackPower: 1 };
    await w.clash(w.open()[0]);
    check("el segundo usa los bonos del primero", [w.bags[0].attackMax, 4, w.bags[1].attackMax, 4, w.bags[1].attackPower, 7, "pmhb" in w.bags[1], false]);
  });

  await act("condiciones", async () => {
    const [ana, malo] = [new Fighter("ana", [5, 5], { statuses: { Haste: 1 } }, [weapon(), skill({ "Blitz - Multi-Hit": 1 })]), new Fighter("malo", [5, 6])];
    const w = table([ana, malo]);
    const main = await w.attack(ana, malo);
    await w.clash(main);
    check("sin Haste es un ataque normal sin el -2", [w.flow.note(main), null, w.bags[0].attackPower, 2, w.launched.length, 0]);
    const plain = await w.attack(ana, malo, { skill: null });
    await w.clash(plain);
    check("un ataque sin skill no se toca", [plain.flags.m.attack, undefined, w.launched.length, 0]);
    w.on = false;
    ana.setStatusStacks("Haste", 9);
    const off = await w.attack(ana, malo);
    await w.clash(off);
    check("apagado no hace nada", [off.flags.m.attack, undefined, w.launched.length, 0, w.flow.byHand("[Attack Replacement / Multi-Hit] Press [T]"), false]);
    w.on = true;
    check("avisos de hacerlo a mano", [w.flow.byHand("[Attack Replacement / Multi-Hit] Press [T]"), true, w.flow.byHand("ana: Volley Attack. Roll"), true, w.flow.byHand("ana: hola"), false]);
  });

  await act("Crowd Fighter", async () => {
    const kit = [weapon(), skill({ "Crowd Fighter": 1 }, burn)];
    const all = [new Fighter("ana", [5, 5], {}, kit), new Fighter("malo", [5, 6]), new Fighter("malo2", [5, 8]), new Fighter("malo3", [5, 9]), new Fighter("beto", [4, 5])];
    const w = table(all, { picks: [["Tmalo2"], null] });
    const main = await w.attack(all[0], all[1]);
    check("Crowd Fighter llega a rango + 1 y sin aliados", [w.asked[0].ids.join(), "Tmalo2", w.asked[0].most, 2, w.flow.note(main), "Crowd Fighter: también a malo2."]);
    await w.clash(main);
    await w.clash(w.open()[0]);
    check("uno por objetivo", [all[2].statuses.Burn, 1, w.launched.length, 1, all[2].statuses.Bleed ?? 0, 0]);
    const cancelled = await w.attack(all[0], all[1]);
    await w.clash(cancelled);
    check("cancelar deja solo el principal, sin el -2", [w.launched.length, 1, w.bags.at(-1).attackPower, 5]);
  });

  await act("líneas", async () => {
    const all = [new Fighter("ana", [5, 5], { statuses: { Overcharge: 2, Haste: 3 } }, [weapon(), skill({ "Shooting Star": 1 }), skill({ "[R] Overcharge - Adaptive Shot": 1 }), skill({ "[M] Overspeed": 1 })]),
      new Fighter("malo", [5, 7]), new Fighter("malo2", [5, 8]), new Fighter("malo3", [7, 7])];
    const w = table(all, { picks: [[{ i: 5, j: 6 }], [{ i: 5, j: 7 }, { i: 7, j: 7 }], [{ i: 5, j: 6 }], ["5,6"]], walls: (from, to) => from.j < 8 && to.j >= 8 });
    const first = await w.attack(all[0], all[2]);
    check("Shooting Star se frena en la pared y el principal es el primero", [first.flags.projectmoonttrpg.clashState.targetName, "malo", first.flags.m.attack.targets.length, 0]);
    const bent = await w.attack(all[0], all[1], { skill: 1 });
    check("Adaptive Shot dobla", [bent.flags.m.attack.targets.map((t) => t.name).join(), "malo3", bent.flags.m.attack.pay[0].status, "Overcharge"]);
    await w.clash(bent);
    check("y cobra 2 Overcharge", [all[0].statuses.Overcharge, 0, w.bags[0].attackPower, -2, w.launched.length, 1]);
    await w.clash(await w.attack(all[0], all[1], { skill: 2 }));
    await new Promise((done) => { setTimeout(done, 5); });
    check("Overspeed ofrece moverse por la línea", [w.moved.join(), "5,6", w.asked.at(-1).ids.join(), "5,6"]);
  });

  await act("overCLAW", async () => {
    const gun = weapon({ weaponType: "ranged", range: 3 });
    const all = [new Fighter("ana", [5, 5], { statuses: { Ammo: 1, Bloodfeast: 30, Combo: 14, Rhythm: 1, Frenzy: 20 } }, [gun, skill({ "[R] Rapid Fire": 2 }), skill({ "[M] Thirsting Blade": 2 }, burn), skill({ "[M] Malevolent Flame": 1 }, burn), skill({ Volley: 1 }), skill({ "Happy Birthday": 1 }), skill({ "[R] Hail of Bullets": 1 }), skill({ "Discard - Kōzan [光斬]": 1 })]),
      new Fighter("malo", [6, 6]), new Fighter("malo2", [7, 7]), new Fighter("beto", [4, 4]), new Fighter("malo3", [5, 9])];
    const [ana, malo, malo2, beto] = all;
    ana.claw.blood = 30;
    const w = table(all, { homebrews: ["overclaw"], picks: [["Tmalo2"], [{ i: 6, j: 6 }]], answers: ["tall"] });
    await w.clash(await w.attack(ana, malo));
    check("Rapid Fire paga cada ataque", [w.launched.length, 1, ana.statuses.Ammo, 0, w.bags[0].attackPower, -2]);
    await w.clash(w.open()[0]);
    check("sin Ammo no sale el tercero", [w.launched.length, 1, w.tools.log.said.at(-1).includes("sin Ammo"), true]);

    const cross = await w.attack(ana, malo2, { skill: 1 });
    check("Thirsting Blade: cruz, aliados incluidos, el principal es el elegido", [cross.flags.projectmoonttrpg.clashState.targetName, "malo2", cross.flags.m.attack.targets.map((t) => t.name).sort().join(), "beto,malo"]);
    await w.clash(cross);
    check("y cobra 24 de Bloodfeast", [ana.statuses.Bloodfeast, 6]);
    for (const m of w.open()) await w.clash(m);

    const [poise, burned] = [ana.statuses.Poise, beto.statuses.Burn];
    const flame = await w.attack(ana, malo, { skill: 2 });
    check("Malevolent Flame alcanza a todos los del rango", [flame.flags.m.attack.targets.map((t) => t.name).sort().join(), "beto,malo2"]);
    await w.clash(flame);
    for (const m of w.open()) await w.clash(m);
    check("y todos cuentan como principal", [beto.statuses.Burn - burned, 3, ana.statuses.Poise - poise, 6]);

    await w.clash(await w.attack(ana, malo, { skill: 3 }));
    check("Volley duplica los dados y no el Power", [w.bags.at(-1).attackAmount, 2, w.bags.at(-1).attackPower, 0]);
    const cake = await w.attack(ana, malo, { skill: 4 });
    await w.clash(cake);
    check("Happy Birthday cobra 2 Combo por ataque", [ana.statuses.Combo, 10, cake.flags.m.attack.targets.length, 1]);
    await w.clash(w.open()[0]);

    ana.setStatusStacks("Ammo", 6);
    const hail = await w.attack(ana, malo, { skill: 5 });
    check("Hail of Bullets, 2x3", [hail.flags.m.attack.targets.map((t) => t.name).join(), "malo2", hail.flags.m.attack.shots, 5]);
    await w.clash(hail);
    check("y paga las otras 5 casillas", [ana.statuses.Ammo, 1]);
    await w.clash(w.open()[0]);

    const before = w.launched.length;
    const discard = await w.attack(ana, malo, { skill: 6 });
    await w.clash(discard, { before: () => { ana.claw.discarded = 2; } });
    while (w.open().length) await w.clash(w.open()[0]);
    check("Kōzan: uno por Reaction descartada", [w.launched.length - before, 2]);
  });

  await act("The Finale", async () => {
    const all = [new Fighter("ana", [5, 5], { hp: 20, st: 10 }, [weapon(), skill({ "The Finale": 1 }, burn)]), new Fighter("malo", [6, 6], { statuses: { Rhythm: 2 } }), new Fighter("beto", [20, 20], { statuses: { Rhythm: 1 } })];
    const [ana, malo, beto] = all;
    const w = table(all, { homebrews: ["overclaw"], answers: ["done"] });
    await w.clash(await w.attack(ana, malo));
    check("The Finale protege a quien ataca", [w.flow.shielded(ana, { fromAttack: true }), true, w.flow.shielded(ana, {}), false]);
    await w.flow.shield(ana, 99, { fromAttack: true, pool: ["hp", "st"] }, async (n, { pool }) => { ana.system.attributes[pool].value -= 2 * n; return { changes: [{ pool, delta: -2 * n }] }; });
    check("no baja de 1", [ana.system.attributes.hp.value, 2, ana.system.attributes.st.value, 2]);
    await w.clash(w.open()[0]);
    await new Promise((done) => { setTimeout(done, 5); });
    check("y al terminar", [beto.statuses.Burn, 3, malo.statuses.Rhythm, 0, beto.statuses.Rhythm, 0, ana.system.attributes.st.value, 0, ana.statuses.Feeble, 3, ana.statuses.Disarm, 3, w.flow.shielded(ana, { fromAttack: true }), false]);
    ana.setStatusStacks("Feeble", 0);
    w.tools.of(ana).finaleWeak = "c";
    await w.flow.newRound({ id: "c" }, all);
    check("Feeble vuelve cada ronda", [ana.statuses.Feeble, 3, malo.statuses.Feeble ?? 0, 0]);
  });

  await act("augments de Multi-hit", async () => {
    for (const [name, burned] of [["Crowd Fighter", 1], ["Crowd Fighter 2", 3]]) {
      const all = [new Fighter("ana", [5, 5], {}, [weapon(), skill({ "Multi-hit": 1 }, burn), ["augment", { [name]: 1 }]]), new Fighter("malo", [5, 6]), new Fighter("malo2", [5, 7])];
      const w = table(all, { homebrews: ["overclaw"], picks: [["Tmalo2"]] });
      await w.clash(await w.attack(all[0], all[1]));
      await w.clash(w.open()[0]);
      check(name, [all[2].statuses.Burn, burned, all[0].statuses.Poise, 2, all[1].statuses.Burn, 3]);
    }
  });

  await act("Counter", async () => {
    const counter = [weapon(), skill({ "Multi-hit": 1 }, "[On Use]\nlose 1 Charge;\n\n[Clash Win]\ninflict 2 Bleed;")];
    const [ana, malo] = [new Fighter("ana", [5, 5], {}, [weapon(), skill({ "Multi-hit": 2 })]), new Fighter("malo", [5, 6], { statuses: { Charge: 5 } }, counter)];
    const w = table([ana, malo]);
    const main = await w.attack(ana, malo);
    main.flags.projectmoonttrpg.clashState.defenderEconomyCommitments = [{ kind: "counter", itemId: malo.kit[0].id, combatantId: "x", tokenId: "Tmalo", declarationId: "d" }];
    const reply = { type: "counter", item: malo.kit[0], reply: malo.skill(), won: false };
    await w.clash(main, reply);
    const [second] = w.open();
    check("el mismo Counter ya está pago", [second.flags.projectmoonttrpg.clashState.defenderEconomyCommitments[0].declarationId, "d", w.flow.note(second).includes("no gasta Reaction ni Light"), true]);
    await w.clash(second, { ...reply, before: () => check("ni gasta Light", [malo.skill().system.lightCost, 0]) });
    const [third] = w.open();
    check("hasta los ataques que tenga", [malo.skill().system.lightCost, 2, third.flags.projectmoonttrpg.clashState.defenderEconomyCommitments, undefined, malo.statuses.Charge, 4, ana.statuses.Bleed, 4]);
  });

  await act("Reroll-Hit", async () => {
    const all = [new Fighter("ana", [5, 5], {}, [weapon({}, { "Reroll-Hit": 1 }), skill({ "Reroll-Hit": 1, "Inflict Burn": 3 }, burn)]), new Fighter("malo", [5, 6]), new Fighter("malo2", [5, 7])];
    const w = table(all, { dice: [6, 8, 6, 7, 5], answers: ["u0", "same"] });
    await w.clash(await w.attack(all[0], all[1]), { total: 15 });
    const open = w.open();
    check("Reroll-Hit repite dos veces", [open.length, 2, open[0].flags.projectmoonttrpg.clashState.targetName, "malo2", open[1].flags.projectmoonttrpg.clashState.targetName, "malo"]);
    for (const m of open) await w.clash(m, { total: 1 });
    check("con el mismo resultado -2 y sin repetir efectos", [open[0].flags.projectmoonttrpg.clashState.attackRollTotal, 13, all[2].statuses.Burn ?? 0, 0, Object.hasOwn(all[0], "getRollData"), false]);
    await w.clash(await w.attack(all[0], all[1]));
    check("el segundo pide 8", [w.open().length, 1]);
    await w.clash(w.open()[0]);
    await w.clash(await w.attack(all[0], all[1]));
    check("con 5 no repite", [w.open().length, 0]);
  });

  await act("ataques de más", async () => {
    const gun = weapon({ weaponType: "ranged", range: 3, formProperty: "highCaliber" });
    const all = [new Fighter("ana", [5, 5], { statuses: { "Striker Stance": 1, Frenzy: 9, Style: 24 } }, [gun, skill({ "Feel The Heat": 1 }), ["augment", { "Losing Grip": 1 }], ["augment", { Killzone: 1 }]]), new Fighter("malo", [5, 6], { hp: 0, st: 0 }), new Fighter("malo2", [5, 7])];
    const [ana, malo, malo2] = all;
    const w = table(all, { homebrews: ["overclaw", "boi"], answers: ["u0", "u0", "u0", "u0", "no", "u0"] });
    const hit = { fromAttack: true, attacker: ana, attackerItem: ana.kit[0] };
    await w.flow.struck(malo, hit, { hp: 5, st: 5 });
    check("Killzone cobra 1 Reaction", [w.launched.length, 1, w.launched[0].targetTokenId, "Tmalo2", ana.system.attributes.reactions.value, 1, w.launched[0].templateData.dryFire, true]);
    await w.flow.struck(malo, hit, { hp: 0, st: 0 });
    await w.flow.struck(malo2, hit, { hp: 60, st: 40 });
    check("solo si lo tumba", [w.launched.length, 1]);
    ana.system.attributes.reactions.value = 0;
    malo.system.attributes.hp.value = 10;
    await w.flow.struck(malo, { ...hit, sourceItems: [ana.skill()] }, { hp: 10, st: 5 });
    check("Feel The Heat", [w.launched.length, 2, w.launched[1].targetTokenId, "Tmalo", ana.statuses.Style, 12]);
    await w.flow.critical(ana, ana.kit[0]);
    await w.flow.critical(ana, ana.kit[0]);
    check("Striker Stance, una vez por ronda", [w.launched.length, 3, w.cards().at(-1).flags.m.attack.adjust, -2]);
    await w.clash(w.cards().at(-1));
    check("con -2 y sin repetir más", [w.bags.at(-1).attackPower, -2, w.launched.length, 3]);
    check("Losing Grip pide 10 de Frenzy", [w.flow.grip(ana).why, "Hacen falta 10 de Frenzy", w.flow.grip(malo), null]);
    ana.setStatusStacks("Frenzy", 10);
    check("Losing Grip", [await w.flow.grip(ana).run(), true, ana.statuses.Frenzy, 12, w.flow.grip(ana).why, "Ya se usó en esta ronda", w.launched.length, 4]);
  });

  await act("Bombardment demorado", async () => {
    for (const [size, picks] of [[3, [[{ i: 5, j: 7 }]]], [2, [[{ i: 5, j: 6 }]]]]) {
      const all = [new Fighter("ana", [5, 5], {}, [weapon({ range: 3 }), skill({ "Shooting Star": 1 }), ["augment", { [`Bombardment ${size}x${size}`]: 1 }]]), new Fighter("malo", [5, 6]), new Fighter("malo2", [5, 7])];
      const w = table(all, { homebrews: ["overclaw"], picks, answers: [`d${size}`] });
      await w.attack(all[0], all[1]);
      check(`Bombardment ${size}x${size}: paga y espera`, [w.cards().length, 0, all[0].system.attributes.light.value, 3]);
      await w.flow.turnStarted(all[0]);
      const [main] = w.open();
      check(`Bombardment ${size}x${size}: cae en su turno`, [main.flags.projectmoonttrpg.clashState.targetName, size === 3 ? "malo2" : "malo", main.flags.m.attack.targets.length, 1, main.flags.m.attack.adjust, 0]);
      await w.clash(main);
      check(`Bombardment ${size}x${size}: y alcanza al resto`, [w.open().length, 1]);
      await w.flow.turnStarted(all[0]);
      check(`Bombardment ${size}x${size}: una sola vez`, [w.open().length, 1]);
    }
  });

  await act("sin mapa", async () => {
    const all = [new Fighter("ana", [5, 5], {}, [weapon(), skill({ Bombardment: 1 })]), new Fighter("malo", [5, 6]), new Fighter("malo2", [5, 7])];
    const w = table(all, { ready: false, answers: ["u0", "u1"] });
    const main = await w.attack(all[0], all[1]);
    check("sin mapa se elige de una lista", [main.flags.m.attack.targets.map((t) => t.name).join(), "malo2"]);
    w.refused.add("Tmalo2");
    await w.clash(main);
    check("si el sistema no deja atacar, sigue", [w.launched.length, 0]);
  });

  return `Attack Replacement: ${cases} casos correctos`;
};
