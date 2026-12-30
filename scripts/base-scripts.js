// Lo genera el build a partir de src/base.
export const BASE_EFFECTS = {
 "augment/Target for Aid": {
  "note": "# Funciona con el código del módulo: scripts/base.js\n# En el menú de acciones: Mark Target, 1 Action. Cada estado que el aliado marcado recibe de este\n# personaje le cura 3 HP. Al protegerlo con Protect, recupera 5 HP por cada Reaction usada.",
  "script": ""
 },
 "augment/Target for Analysis": {
  "note": "# Funciona con el código del módulo: scripts/base.js\n# En el menú de acciones: Mark Target, 1 Action. Al marcar, avisa en privado una resistencia\n# débil. Ganarle un clash con un tipo que le hace Weak o Fatal le da 2 de Fragile de ese tipo la\n# ronda siguiente. Si no tiene ninguna, el objetivo elige el tipo entre sus resistencias más\n# bajas.",
  "script": ""
 },
 "augment/Target for Assassination": {
  "note": "# Funciona con el código del módulo: scripts/base.js\n# En el menú de acciones: Mark Target, 1 Action. Cada golpe al marcado hace 3 de HP más, y otros\n# 3 por cada Rupture Burst, Tremor Burst, Critical y Devastating Hit.",
  "script": ""
 },
 "augment/Target for Encirclement": {
  "note": "# Funciona con el código del módulo: scripts/base.js\n# En el menú de acciones: Mark Target, 1 Action. Al terminar la ronda, el personaje y sus aliados\n# a 2 SQR o menos del marcado ganan 2 Haste para la siguiente.",
  "script": ""
 },
 "augment/Target for Exploitation": {
  "note": "# Funciona con el código del módulo: scripts/base.js\n# En el menú de acciones: Mark Target, 1 Action. Cada golpe al marcado da 2 Charge.",
  "script": ""
 },
 "augment/Target for Fanaticism": {
  "note": "# Funciona con el código del módulo: scripts/base.js\n# En el menú de acciones: Mark Target, 1 Action. El marcado reduce la mitad con Reduce Status y\n# no puede bajar Renewed Blaze, Deep Chill ni Hemorrhage.",
  "script": ""
 },
 "augment/Target for Subjugation": {
  "note": "# Funciona con el código del módulo: scripts/base.js\n# En el menú de acciones: Mark Target, 1 Action. Ganarle un clash al marcado le hace 2 de daño de\n# SP y recupera 2 SP.",
  "script": ""
 },
 "augment/Target for Tending": {
  "note": "# Funciona con el código del módulo: scripts/base.js\n# En el menú de acciones: Mark Target, 1 Action. Durante el turno propio aparece Tending: 1\n# Reaction para usar Reduce Status en el marcado a cualquier distancia.",
  "script": ""
 },
 "skill/Branding Strike": {
  "note": "# proc Brand (código del módulo): pregunta qué Mark poner y marca al objetivo.",
  "script": "[Clash RESULT]\nproc Brand on target with (1) as own;"
 },
 "skill/Target Shift": {
  "note": "# proc Shift Mark (código del módulo): pasa una Mark puesta a otro personaje.",
  "script": "[Clash RESULT]\nproc \"Shift Mark\" on self;"
 },
 "skill/Overcharge - Loaded Branding": {
  "note": "# proc Brand (código del módulo): pregunta qué Mark poner y marca al objetivo.",
  "script": "[Clash RESULT]\nrequire (self.status.Overcharge) >= 2 then create dialog \"Overcharge - Loaded Branding: Consume 2 Overcharge to Mark the target?\":\n  oskilloverchargeloadedbrandingYes as \"Yes\",\n  oskilloverchargeloadedbrandingNo as \"No\"\n  to self;\n\n[On Dialog Answer oskilloverchargeloadedbrandingYes]\nspend 2 Overcharge to proc Brand on target with (0) as own;"
 },
 "augment/Slasher Stance": {
  "note": "# Funciona con el código del módulo: scripts/base.js\n# En el menú de acciones: 1 Reaction para activarla. Saca la Stance anterior. El efecto en los\n# críticos lo hace el estado Critical del sistema.",
  "script": ""
 },
 "augment/Slayer Stance": {
  "note": "# Funciona con el código del módulo: scripts/base.js\n# En el menú de acciones: 1 Reaction para activarla. Saca la Stance anterior. El efecto en los\n# críticos lo hace el estado Critical del sistema.",
  "script": ""
 },
 "skill/Stance Swap": {
  "note": "# core.stances (lo calcula scripts/base.js): 1 si tiene Slasher Stance, 2 Slayer Stance, 3 las\n# dos.",
  "script": "[Clash RESULT Before Results]\nrequire (self.core.stances) == 1 then lose all \"Slayer Stance\" on self and lose all \"Striker Stance\" on self and set \"Slasher Stance\" to 1 on self;\nrequire (self.core.stances) == 2 then lose all \"Slasher Stance\" on self and lose all \"Striker Stance\" on self and set \"Slayer Stance\" to 1 on self;\nrequire (self.core.stances) == 3 then create dialog \"Stance Swap\":\n  stanceSlasher as \"Slasher Stance\",\n  stanceSlayer as \"Slayer Stance\",\n  stanceNo as \"Do not\"\n  to self;\n\n[On Dialog Answer stanceSlasher]\nlose all \"Slayer Stance\" on self;\nlose all \"Striker Stance\" on self;\nset \"Slasher Stance\" to 1 on self;\n\n[On Dialog Answer stanceSlayer]\nlose all \"Slasher Stance\" on self;\nlose all \"Striker Stance\" on self;\nset \"Slayer Stance\" to 1 on self;"
 },
 "skill/Give [Type] Protection": {
  "note": "# proc Give (código del módulo): pregunta a qué aliado darle lo que sigue.",
  "script": "[Clash RESULT]\ncreate dialog \"Give [Type] Protection\":\n  tskillgivetypeprotectionBlunt as \"Blunt\",\n  tskillgivetypeprotectionSlash as \"Slash\",\n  tskillgivetypeprotectionPierce as \"Pierce\"\n  to self;\n\n[On Dialog Answer tskillgivetypeprotectionBlunt]\nproc Give on self with (2*N) as Blunt_Protection, (1) as nextRound;\n\n[On Dialog Answer tskillgivetypeprotectionSlash]\nproc Give on self with (2*N) as Slash_Protection, (1) as nextRound;\n\n[On Dialog Answer tskillgivetypeprotectionPierce]\nproc Give on self with (2*N) as Pierce_Protection, (1) as nextRound;"
 },
 "skill/Give Critical": {
  "note": "# proc Give (código del módulo): pregunta a qué aliado darle lo que sigue.",
  "script": "[Clash RESULT]\nproc Give on self with (N) as Critical;"
 },
 "skill/Give Endurance": {
  "note": "# proc Give (código del módulo): pregunta a qué aliado darle lo que sigue.",
  "script": "[Clash RESULT]\nproc Give on self with (N) as Endurance, (1) as nextRound;"
 },
 "skill/Give Haste": {
  "note": "# proc Give (código del módulo): pregunta a qué aliado darle lo que sigue.",
  "script": "[Clash RESULT]\nproc Give on self with (N) as Haste, (1) as nextRound;"
 },
 "skill/Give Poise": {
  "note": "# proc Give (código del módulo): pregunta a qué aliado darle lo que sigue.",
  "script": "[Clash RESULT]\nproc Give on self with (N) as Poise;"
 },
 "skill/Give Protection": {
  "note": "# proc Give (código del módulo): pregunta a qué aliado darle lo que sigue.",
  "script": "[Clash RESULT]\nproc Give on self with (2*N) as Protection, (1) as nextRound;"
 },
 "skill/Give Stagger Protection": {
  "note": "# proc Give (código del módulo): pregunta a qué aliado darle lo que sigue.",
  "script": "[Clash RESULT]\nproc Give on self with (2*N) as Stagger_Protection, (1) as nextRound;"
 },
 "skill/Give Strength": {
  "note": "# proc Give (código del módulo): pregunta a qué aliado darle lo que sigue.",
  "script": "[Clash RESULT]\nproc Give on self with (N) as Strength, (1) as nextRound;"
 },
 "skill/Bodyguard": {
  "note": "# proc Ward (código del módulo): da lo que sigue al objetivo marcado que se está protegiendo.",
  "script": "[Clash RESULT]\nproc Ward on self with (2*N) as Protection, (N) as Stagger_Protection;"
 },
 "skill/Overcharge - Replicating Shell": {
  "note": "# proc Area (código del módulo): reparte lo que sigue entre los personajes que estén a esa\n# distancia.",
  "script": "[On Use]\nrequire (self.status.Overcharge) >= N then create dialog \"Overcharge - Replicating Shell: Consume N Overcharge?\":\n  oskilloverchargereplicatingshellYes as \"Yes\",\n  oskilloverchargereplicatingshellNo as \"No\"\n  to self;\n\n[On Dialog Answer oskilloverchargereplicatingshellYes]\nspend N Overcharge to proc Area on self with (3) as range, (1) as friends, (N) as pick, (5) as Charge_Barrier, (1) as nextRound;"
 },
 "augment/Altered Psyche [Fawn]": {
  "note": "# Funciona con el código del módulo: scripts/base.js\n# Al entrar en Panic, el tipo siempre es Fawn.",
  "script": ""
 },
 "augment/Altered Psyche [Fight]": {
  "note": "# Funciona con el código del módulo: scripts/base.js\n# Al entrar en Panic, el tipo siempre es Fight.",
  "script": ""
 },
 "augment/Altered Psyche [Flight]": {
  "note": "# Funciona con el código del módulo: scripts/base.js\n# Al entrar en Panic, el tipo siempre es Flight.",
  "script": ""
 },
 "augment/Altered Psyche [Freeze]": {
  "note": "# Funciona con el código del módulo: scripts/base.js\n# Al entrar en Panic, el tipo siempre es Freeze.",
  "script": ""
 },
 "augment/Unstoppable": {
  "note": "# Funciona con el código del módulo: scripts/base.js\n# La primera vez en el combate que entra en Panic, lo saca y recupera todo el SP.",
  "script": ""
 },
 "augment/Blood Cycler": {
  "note": "# Funciona con el código del módulo: scripts/base.js\n# Cada vez que se activa el Bleed de otro personaje a 3 SQR o menos, sea aliado o enemigo, cura 2\n# HP.",
  "script": ""
 },
 "augment/Absorb": {
  "note": "",
  "script": "[On Dealing HP Damage]\nrequire (damage.beforeValue) > 0 and (damage.afterValue) <= 0 then heal (damage.beforeValue) hp damage on self;"
 },
 "augment/Terrorize": {
  "note": "# proc Area (código del módulo): reparte lo que sigue entre los personajes que estén a esa\n# distancia.",
  "script": "[On Dealing HP Damage]\nrequire (damage.beforeValue) > 0 and (damage.afterValue) <= 0 then proc Area on target with (1) as range, (1) as foes, (5) as hurt_sp;"
 },
 "augment/Turbulence": {
  "note": "# Este script se completa con el código del módulo: scripts/base.js\n# Antes de cada daño de ST pregunta cuánto recibir como daño de SP. No se puede en Panic.\n# core.turbulence (lo calcula scripts/base.js): daño de ST que se eligió recibir en SP.",
  "script": "[On Taking ST Damage]\nrequire (self.core.turbulence) >= 1 then reduce damage by (self.core.turbulence) after resistances;"
 },
 "augment/Momentum": {
  "note": "# Tené en cuenta: Necesita un mapa con casillas. Cuenta el último tramo recto recorrido en el\n# turno.\n# core.charge (lo calcula scripts/base.js): casillas recorridas en línea recta justo antes del\n# ataque cuerpo a cuerpo.",
  "script": "[Clash Win with Attack]\nrequire (self.core.charge) >= 4 then deal (N * (self.core.charge - 3)) hp damage to target;"
 },
 "augment/Regeneration Storage [HP]": {
  "note": "# Funciona con el código del módulo: scripts/base.js\n# En combate, antes de cada curación de HP pregunta si guardarla a 1.5, hasta 60. Lo guardado se\n# usa desde el menú de acciones por 1 Reaction, uno mismo o un aliado adyacente. Al terminar el\n# combate ofrece gastar lo que quede.",
  "script": ""
 },
 "augment/Regeneration Storage [ST]": {
  "note": "# Funciona con el código del módulo: scripts/base.js\n# En combate, antes de cada curación de ST pregunta si guardarla a 1.5, hasta 60; la de Evade no\n# se guarda. Lo guardado se usa desde el menú de acciones por 1 Reaction, uno mismo o un aliado\n# adyacente. Al terminar el combate ofrece gastar lo que quede.",
  "script": ""
 },
 "skill/Trading Wounds": {
  "note": "# proc Trade Wounds (código del módulo): suma el HP recuperado en el clash y, si llega al doble\n# de amount, aplica ese Bleed.",
  "script": "[After Clash RESULT]\nproc \"Trade Wounds\" on target with (N) as amount;"
 },
 "augment/Cavalry Charge": {
  "note": "# Tené en cuenta: Necesita un mapa con casillas. Cuenta el último tramo recto recorrido en el\n# turno.\n# core.charge (lo calcula scripts/base.js): casillas recorridas en línea recta justo antes del\n# ataque cuerpo a cuerpo.",
  "script": "[On Clash Start with Attack]\nrequire (self.core.charge) >= 3 then disadvantage on target;"
 },
 "augment/Lone Fighter": {
  "note": "# core.lone (lo calcula scripts/base.js): 1 si se cumple la condición de Lone Fighter.",
  "script": "[On Clash Start with CHOICE]\nrequire (self.core.lone) == 1 then power up attack (N) and power up defense (N);"
 },
 "augment/Remembrance [Strength]": {
  "note": "# core.fallen (lo calcula scripts/base.js): aliados con 0 HP.",
  "script": "[End of Round]\npositive:\nrequire (self.core.fallen) >= 1 then gain 2 Strength next round on self;\nnegative:\nrequire (self.core.fallen) >= 1 then gain 2 Feeble next round on self;"
 },
 "augment/Remembrance [Endurance]": {
  "note": "# core.fallen (lo calcula scripts/base.js): aliados con 0 HP.",
  "script": "[End of Round]\npositive:\nrequire (self.core.fallen) >= 1 then gain 2 Endurance next round on self;\nnegative:\nrequire (self.core.fallen) >= 1 then gain 2 Disarm next round on self;"
 },
 "augment/Status Barrier": {
  "note": "# proc Reduce Statuses (código del módulo): pregunta qué estados bajar, como un Reduce Status.",
  "script": "[Start of Round]\nrequire (self.status.\"Charge Barrier\") >= 1 then proc \"Reduce Statuses\" on self with (2 * self.status.\"Charge Barrier\") as amount;"
 },
 "skill/Critical Conversion": {
  "note": "# core.poise (lo calcula scripts/base.js): Poise propio más el que va a ganar en este clash.\n# core.poiseGain (lo calcula scripts/base.js): Poise que va a ganar en este clash.",
  "script": "[Before Clash Results]\nset flag \"converted\" on item to 0;\nrequire (self.core.poise) >= 10 then set flag \"converted\" on item to (self.core.poiseGain) and set Poise to 1 on self and gain 1 Critical on self;\n\n[After Clash Win]\nrequire (item.flag.converted) >= 1 and (self.status.Poise) >= 2 then lose (min(item.flag.converted, self.status.Poise - 1)) Poise on self;\n\n[After Clash Lose]\nrequire (self.status.Poise) >= 10 then set Poise to 1 on self and gain 1 Critical on self;"
 },
 "skill/Devastation Conversion": {
  "note": "# core.ruin (lo calcula scripts/base.js): Ruin del objetivo más el que va a aplicar en este\n# clash.\n# core.ruinGain (lo calcula scripts/base.js): Ruin que va a aplicar en este clash.",
  "script": "[Clash RESULT Before Results]\nset flag \"converted\" on item to 0;\nrequire (self.core.ruin) >= 10 then set flag \"converted\" on item to (self.core.ruinGain) and set Ruin to 1 on target and inflict 1 Devastation on target;\n\n[After Clash RESULT]\nrequire (item.flag.converted) >= 1 and (target.status.Ruin) >= 2 then lose (min(item.flag.converted, target.status.Ruin - 1)) Ruin on target;"
 },
 "skill/Evaporate": {
  "note": "# proc Reduce Statuses (código del módulo): pregunta qué estados bajar, como un Reduce Status.",
  "script": "[Clash RESULT]\nproc \"Reduce Statuses\" on self with (1) as smoke;"
 },
 "skill/Overcharge - Reenergize": {
  "note": "# proc Reenergize (código del módulo): pregunta cuánto Overcharge consumir y da 8 Charge por cada\n# uno.",
  "script": "[On Use]\nrequire (self.status.Overcharge) >= 1 then proc Reenergize on self;"
 },
 "skill/Overcharge - Refraction Strike": {
  "note": "",
  "script": "[On Clash Start]\nrequire (self.status.Overcharge) >= 1 and (self.reactions) >= 1 then create dialog \"Refraction Strike: consume 1 Overcharge and forfeit how many Reactions?\":\n  refraction1 as \"1\",\n  refraction2 as \"Up to 2\",\n  refraction3 as \"Up to 3\",\n  refraction4 as \"Up to 4\",\n  refraction5 as \"Up to 5\",\n  refraction6 as \"Up to 6\",\n  refractionNo as \"Do not\"\n  to self;\n\n[On Dialog Answer refraction1]\nlet $given = (min(1, self.reactions));\nrequire (self.status.Overcharge) >= 1 and ($given) >= 1 then power up attack ($given) and power up defense ($given) and lose ($given) Reaction on self and lose 1 Overcharge on self;\n\n[On Dialog Answer refraction2]\nlet $given = (min(2, self.reactions));\nrequire (self.status.Overcharge) >= 1 and ($given) >= 1 then power up attack ($given) and power up defense ($given) and lose ($given) Reaction on self and lose 1 Overcharge on self;\n\n[On Dialog Answer refraction3]\nlet $given = (min(3, self.reactions));\nrequire (self.status.Overcharge) >= 1 and ($given) >= 1 then power up attack ($given) and power up defense ($given) and lose ($given) Reaction on self and lose 1 Overcharge on self;\n\n[On Dialog Answer refraction4]\nlet $given = (min(4, self.reactions));\nrequire (self.status.Overcharge) >= 1 and ($given) >= 1 then power up attack ($given) and power up defense ($given) and lose ($given) Reaction on self and lose 1 Overcharge on self;\n\n[On Dialog Answer refraction5]\nlet $given = (min(5, self.reactions));\nrequire (self.status.Overcharge) >= 1 and ($given) >= 1 then power up attack ($given) and power up defense ($given) and lose ($given) Reaction on self and lose 1 Overcharge on self;\n\n[On Dialog Answer refraction6]\nlet $given = (min(6, self.reactions));\nrequire (self.status.Overcharge) >= 1 and ($given) >= 1 then power up attack ($given) and power up defense ($given) and lose ($given) Reaction on self and lose 1 Overcharge on self;"
 },
 "skill/Charge - Repellent Barrier": {
  "note": "# proc Force (código del módulo): empuja al objetivo en el mapa y tira el daño si choca.",
  "script": "[On Clash Start]\nset flag \"barrier\" on item to (self.status.\"Charge Barrier\");\n\n[Clash RESULT]\nrequire (item.flag.barrier) >= 1 then proc Force on target with (min(N, item.flag.barrier)) as squares;"
 },
 "skill/Circle Throw": {
  "note": "# Tené en cuenta: Necesita un mapa con casillas.\n# proc Circle Throw (código del módulo): pregunta la dirección y empuja al objetivo en el mapa.",
  "script": "[Clash RESULT]\nrequire (self.status.Haste) >= N then proc \"Circle Throw\" on target with (N) as squares;"
 },
 "skill/Devastating Force": {
  "note": "# proc Force (código del módulo): empuja al objetivo en el mapa y tira el daño si choca.",
  "script": "[On DevastatingHit]\nrequire (self.uuid) != (target.uuid) and (target.status.Devastation) >= 1 then proc Force on target with (min(N, target.status.Devastation)) as squares;"
 },
 "skill/Follow Through": {
  "note": "# Tené en cuenta: Necesita un mapa con casillas. Cuenta el último tramo recto recorrido en el\n# turno.\n# proc Force Damage (código del módulo): tira esa cantidad de d8 de daño de Force.\n# core.toward (lo calcula scripts/base.js): de esas casillas, las que lo acercaron al objetivo.",
  "script": "[Clash RESULT]\nrequire (self.status.Haste) >= (2*N) and (self.core.toward) >= (2*N) then proc \"Force Damage\" on target with (N) as amount;"
 },
 "skill/Tremor Slam": {
  "note": "# proc Force (código del módulo): empuja al objetivo en el mapa y tira el daño si choca.",
  "script": "[On Tremor Burst]\nrequire (self.uuid) != (target.uuid) and (burst.amount) >= 2 then proc Force on target with (min(N, burst.amount //f 2)) as squares;"
 },
 "skill/Overcharge - Charge Release": {
  "note": "# proc Force Damage (código del módulo): tira esa cantidad de d8 de daño de Force.\n# proc Force (código del módulo): empuja al objetivo en el mapa y tira el daño si choca.",
  "script": "[Clash Win]\nrequire (self.status.Overcharge) >= 2 then create dialog \"Charge Release: consume 2 Overcharge?\":\n  releasePush as \"Force dice (d8): N. Push twice that many SQRs\",\n  releaseHit as \"Force dice (d8): N. No push\",\n  releaseNo as \"Do not\"\n  to self;\n\n[On Dialog Answer releasePush]\nspend 2 Overcharge to proc \"Force Damage\" on target with (N) as amount and proc Force on target with (2*N) as squares, (0) as hurt;\n\n[On Dialog Answer releaseHit]\nspend 2 Overcharge to proc \"Force Damage\" on target with (N) as amount;"
 },
 "weapon/[M] Magnetic Drive": {
  "note": "# proc Force (código del módulo): empuja al objetivo en el mapa y tira el daño si choca.",
  "script": "[Clash Win]\nrequire (max(self.status.Charge //f 6, self.status.Overcharge)) >= 1 then create dialog \"Magnetic Drive\":\n  driveCharge as \"Consume 6 Charge: push 1 SQR\",\n  driveOver as \"Consume 1 Overcharge: push 2 SQRs\",\n  driveNo as \"Do not\"\n  to self;\n\n[On Dialog Answer driveCharge]\nspend 6 Charge to proc Force on target with (1) as squares;\n\n[On Dialog Answer driveOver]\nspend 1 Overcharge to proc Force on target with (2) as squares;"
 },
 "weapon/[R] Loaded Magnet": {
  "note": "# proc Pull (código del módulo): atrae al objetivo en el mapa.",
  "script": "[Clash Win with Attack]\nrequire (max(self.status.Charge //f (3*N), self.status.Overcharge //f N)) >= 1 then create dialog \"Loaded Magnet\":\n  magnetCharge as \"Consume Charge (3 per SQR): pull up to N SQRs\",\n  magnetOver as \"Consume N Overcharge: pull up to three times as far\",\n  magnetNo as \"Do not\"\n  to self;\n\n[On Dialog Answer magnetCharge]\nspend (3*N) Charge to proc Pull on target with (N) as squares;\n\n[On Dialog Answer magnetOver]\nspend N Overcharge to proc Pull on target with (3*N) as squares;"
 },
 "weapon/[R] Charge Ammo": {
  "note": "# Funciona con el código del módulo: scripts/base.js\n# Cada Attack o Counter con esta arma consume 2 Charge en lugar de munición. Sin Charge, el\n# disparo va con desventaja, como cualquier arma sin munición.",
  "script": ""
 }
};
export const BASE_STATUSES = {
 "Mark [Fanaticism]": "# Reduce Status baja la mitad.\n# core.halved (lo calcula scripts/base.js): la mitad de lo que puede bajar con Reduce Status.\n[Always Active]\nlose (self.core.halved) reduceStatusStacks;"
};
