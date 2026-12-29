/**
 * Arreglo del sistema 0.1.5: dentro de un clash, "regen hp" y "regen st" solo suman a clash.bonuses.<lado>.regenHP / regenST y
 * nadie aplica esa cuenta, asi que el Regen HP y el Regen ST oficiales no curaban. Aca se cobra y se deja en cero.
 */
const REGEN = [["regenHP", "hp", "Regen HP", "healFromRegenHP"], ["regenST", "st", "Regen ST", "healFromRegenST"]];

/** hasEffect(actor, nombre): si un augment activo tiene ese efecto. */
export async function payRegen(sys, { clash, attacker, defender }, hasEffect) {
  const due = [];
  // Primero se vacia todo, antes de cualquier espera: el sistema copia esta cuenta apenas vuelve el aviso.
  for (const [side, actor] of [["attacker", attacker], ["defender", defender]]) {
    const bag = clash?.bonuses?.[side];
    for (const [field, pool, label, flag] of actor && bag ? REGEN : []) {
      const amount = Math.round(Number(bag[field]) || 0);
      if (bag[field]) bag[field] = 0;
      if (amount > 0) due.push({ actor, pool, label, flag, amount });
    }
  }
  for (const { actor, pool, label, flag, amount } of due) {
    // Regeneration Versatility (oficial) reconoce estas curaciones por un flag que solo dura mientras se aplican.
    const versatile = hasEffect(actor, "Regeneration Versatility");
    if (versatile) await sys.mark(actor, { set: { [flag]: 1 } });
    try { await sys.run(actor, "applyDamage", { amount, options: { op: "heal", pool, sourceLabel: label, healer: actor } }); }
    finally { if (versatile) await sys.mark(actor, { unset: [flag] }); }
  }
}
