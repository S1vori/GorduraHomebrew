# Gordura Unida Homebrew

Módulo de Foundry VTT con compendios de homebrew para [Project Moon TTRPG](https://github.com/Leetram519/Project-Moon-TTRPG).
Requiere Foundry 14 y el sistema 0.1.5 o posterior; probado con el 0.2.0. No oficial y sin fines comerciales.

## Instalar

En *Add-on Modules > Install Module*, pegar en *Manifest URL*:

```
https://github.com/S1vori/GorduraHomebrew/releases/latest/download/module.json
```

## Contenido

| Homebrew | Compendios | Estado |
| --- | --- | --- |
| overCLAW 1.1 | Estados, Efectos, Objetos, Reglas | Contenido completo; automatizados 947 de 1266 efectos |
| Boi's Homebrew Effects List | Estados, Efectos, Reglas | Completo salvo Ammo; automatizados 157 de 169 efectos |
| Maxo's Abnormal Mystery Research | Efectos, Plantillas de Mystery, Enemigos, Reglas | Contenido completo; automatizados 27 de 41 efectos |

Los efectos oficiales que el sistema ya trae no se duplican. El detalle está en
[docs/overclaw-import.md](docs/overclaw-import.md), [docs/boi-import.md](docs/boi-import.md) y
[docs/maxo-import.md](docs/maxo-import.md).

La lista de efectos automatizados y de los que siguen a mano está en
[docs/efectos-automatizados.md](docs/efectos-automatizados.md).

El módulo también completa 56 efectos del **sistema base** que vienen sin script; ver
[Efectos del sistema base](#efectos-del-sistema-base).

Cada homebrew se activa solo la primera vez que se abre un mundo con el módulo. Después se prende, se apaga
y se le cambia la prioridad en *Configuración > Project Moon TTRPG > Homebrew Menu*.

## Armar e instalar desde el código

En PowerShell, con Foundry cerrado:

```powershell
.\build.ps1 -Install
```

No hace falta instalar Node: usa el que trae Foundry.

## Publicar una versión

Subir la versión en `module.json` (en `version` y en `download`), hacer commit y push, y correr:

```powershell
.\publish.ps1
```

## Elegir imágenes

Las imágenes propias se guardan en el repositorio y viajan dentro del módulo. Hay dos maneras de elegirlas:

- **Desde Foundry:** desbloquear el compendio, abrir el documento y cambiarle la imagen. Con Foundry cerrado,
  `.\build.ps1 -Images` la guarda en el repositorio; `.\build.ps1 -Install` lo hace solo antes de instalar.
- **Con archivos:** dejar cada imagen en `images/<homebrew>/<tipo>/<nombre>.webp`. Las carpetas están explicadas en
  [images/LEEME.md](images/LEEME.md).

Para volver a la imagen original, borrar el archivo de `images/` o su línea en `src/images.json`. De lo editado en los
compendios solo se conservan las imágenes: cualquier otro cambio se pierde al instalar.

## Actualizar overCLAW

```powershell
python tools\import_overclaw.py "C:\ruta\CLAW.xlsx"
```

Eso regenera los JSON de `src/overclaw/`, que no se editan a mano. Para Boi, reemplazar `src/boi/source.md` con el
texto del Google Doc y correr `python tools\import_boi.py`. Para Maxo, editar `source.md`, `enemies.md` o `sheets.json`
en `src/maxo/` y correr `python tools\import_maxo.py`. Tras actualizar el sistema, correr antes
`.\build.ps1 -SrdIndex`.

## Automatizar

**Efectos:** `tools/auto.cjs` escribe el script a partir del texto. Cada regla reconoce una forma de frase completa; si algo
no encaja, el efecto queda manual. Los textos únicos se escriben a mano en `src/<homebrew>/ee/effects.ee`, que tiene
prioridad. Cada regla o script nuevo necesita un caso en `tools/test.cjs`. Si un homebrew se vuelve a importar, conviene
revisar que el texto de los efectos escritos a mano no haya cambiado.

**Lo que EasyEffects no puede hacer** va en un solo archivo por homebrew: `scripts/boi.js`, `scripts/overclaw.js` y
`scripts/maxo.js`. No importan nada del sistema: `scripts/main.js` les pasa lo que necesitan y les reparte los avisos. Un
script les pide algo con `proc Nombre` y lee sus datos como `(self.claw.dato)` o `(self.mystery.speed)`. Los efectos y
estados que resuelven enteros se explican en `src/<homebrew>/ee/externo.txt` y se prueban en `tools/test.cjs`: el build
pone esa explicación como comentario (`#`) en la celda de EasyEffects y cuenta el efecto como automatizado. Los que se
aplican a mano tienen su motivo en `src/<homebrew>/ee/manual.txt`. Ninguna celda puede quedar vacía: el build falla. Los
datos `claw` que lee un script se explican solos, desde la tabla `FACTS` de `tools/auto.cjs`. El sistema borra
los comentarios al copiar un efecto a un arma, outfit, skill o augment, así que se leen en el efecto, no en el objeto.

**Arreglo del sistema:** `scripts/regen.js` aplica el Regen HP y el Regen ST que el sistema 0.1.5 anota durante un clash y
nunca cura. Funciona aunque los homebrews estén apagados. Si una versión nueva del sistema lo corrige, hay que borrarlo.

**Estados:** cada script de EasyEffects va en `src/<homebrew>/ee/status/<slug>.ee`. El build los
revisa con el parser del sistema y `tools/test.cjs` los ejecuta con su intérprete; cada script nuevo necesita un caso ahí.

La referencia del lenguaje es la [documentación de EasyEffects](https://leetram519.github.io/Project-Moon-TTRPG/). Va por
delante del sistema 0.1.5, que todavía **no** acepta `{ }`, `for each`, `count of`, `within`, `adjacent to` ni `except`.

**Efectos del sistema:** van en `src/base/ee`, con el mismo formato. No forman un compendio: el build genera
`scripts/base-scripts.js` y `scripts/base.js` los suma en memoria. Sus datos se leen como `(self.core.dato)` y se explican en la
tabla `CORE` de `tools/auto.cjs`.

### Efectos del sistema base

Funcionan con los efectos del sistema, también en fichas que ya existen: no hay que volver a agregarlos. El script aparece en la
celda de EasyEffects del objeto, pero no se guarda en la ficha. Se apaga en *Configuración > PMTTRPG Private Homebrew > Automatizar
efectos del sistema base*. Si una versión nueva del sistema automatiza alguno, el módulo deja de sumar el suyo.

- **Los que dicen Clash Win o Lose** necesitan que se elija uno en el objeto. Mientras falte, la celda lo avisa.
- **Target for...:** en el menú de acciones, *Mark Target* (1 Action). Si hay un solo personaje señalado con Foundry, marca a ese. Cada
  augment tiene un objetivo: marcar a otro mueve la marca, que dura hasta el final del combate. El beneficio es solo de quien marcó.
- **Slasher y Slayer Stance:** en el menú de acciones, *Stance* (1 Reaction). Se quita la anterior.
- **Regeneration Storage:** pregunta antes de cada curación en combate. Lo guardado se usa desde el menú de acciones (1 Reaction), uno
  mismo o un aliado adyacente. Al terminar el combate ofrece gastar lo que quede.
- **Turbulence:** pregunta antes de cada daño de ST cuánto pasar a SP. No se puede en Panic.
- **Cavalry Charge, Momentum y Follow Through:** cuentan el último tramo en línea recta del turno. Un mismo tramo no sirve para dos
  ataques.
- **Lone Fighter:** cuenta los ataques de los aliados contra el objetivo en esta ronda y la anterior; otras acciones, no.
- **Circle Throw:** la dirección se elige con flechas, en un diálogo.
- **Critical y Devastation Conversion:** se aplican antes de la tirada de crítico y cuentan lo que va a sumar ese mismo clash, leyendo el
  texto de los efectos. Un efecto escrito de otra forma no se cuenta.
- **Target for Aid:** el sistema no dice cuántas Reactions costó proteger; cada protección cura 5 HP.
- **Target for Fanaticism:** limita la acción Reduce Status del marcado, no la de quien lo ayuda.
- **[R] Charge Ammo:** sin 2 Charge avisa y dispara con desventaja.
- **Script propio:** si alguien ya había escrito uno para estos efectos, se aplicaría dos veces. Hay que borrarlo o apagar la opción.
- **Sistema 0.1.5:** Trading Wounds y las dos Conversion necesitan un aviso que quizá esa versión no tenga; con el 0.2.0 funcionan.

### Attack Replacement y ataques de más

Los efectos que cambian un ataque por varios, por un área o por una línea sacan una tarjeta por ataque, tanto los del sistema como los de
overCLAW y Boi's. También en fichas que ya existen. La lista está en
[docs/efectos-automatizados.md](docs/efectos-automatizados.md). Se apaga en *Configuración > PMTTRPG Private Homebrew > Automatizar Attack
Replacement*. Las reglas están en `scripts/replacements.js` y el flujo en `scripts/attack-flow.js`; se prueban en `tools/test-attacks.cjs`.

- **Cómo se usa:** se ataca como siempre. Si hay que elegir, quien ataca marca el área, la línea o los objetivos en el mapa; cancelar deja
  un solo ataque, sin el -2. Al resolverse el primero salen los demás: todos juntos, o uno detrás de otro en Multi-hit.
- **Cada ataque es un clash aparte:** quien se defiende paga cada respuesta. Los que no son el principal no gastan Action ni Light, usan
  los bonos del primero, aplican los estados a la mitad y no le dan nada a quien ataca. El Critical de quien ataca va solo en el principal.
- **Principal de un área:** quien esté en el centro; si no hay nadie, el objetivo elegido al atacar. En una línea, el primero.
- **Sin la condición del efecto** (Haste, Charge, Combo...) es un ataque común, sin el -2.
- **Paredes y aliados:** las líneas se frenan en las paredes, no en los personajes. No se ataca a aliados, salvo que el efecto lo diga.
- **Counter con Multi-hit contra un Multi-hit:** repetir ese Counter no gasta otra Reaction ni Light, hasta la cantidad de golpes que tenga.
- **Killzone, Striker Stance y Feel The Heat** preguntan cuando se cumple la condición. **Losing Grip** está en el menú de acciones.
- **Límites:** las áreas, líneas y alcances necesitan casillas cuadradas; sin mapa, los objetivos se eligen de una lista. Si quien atacó se
  desconecta antes de que se resuelva el primero, los demás no salen. Lo que un efecto pregunta en un diálogo no se repite en los secundarios.
- **Efectos que reaccionan al daño aplicado** (*On Dealing Damage* y parecidos, como Bloodthirst): se activan enteros en cada ataque, porque
  el sistema los corre recién al apretar el botón de daño.

### Estados con límites conocidos

- **Rhythm:** los stacks indican el movimiento; 5 es el Final. No se quita al salir de Stagger.
- **Shock:** no se quita al salir de Stagger.
- **Taunted:** el +1 o -1 y la pérdida de stacks son automáticos; que un Taunted mayor reemplace a otro, no.
- **Aggro:** manual, la redirección la resuelve la acción Protect del sistema.
- **Combo, Style, Ammo, Bloodfeast, Healing Efficiency, Lodge, Prescript y Unlock:** los lleva `scripts/overclaw.js`. Combo
  solo cuenta para quien tenga un efecto que lo nombre.
- **Máximo de Ammo:** es la suma de lo que entra en las armas equipadas, y ningún efecto lo pasa, tampoco Ammo Feed, Bandolier
  o Ammo Reserves. Si ninguna tiene cargador (Cylinder, Internal Magazine, etc.) no hay máximo. Al cambiar a un arma con
  menos capacidad no se pierde Ammo, pero tampoco se gana hasta bajar del máximo.
- **Reload:** las armas empiezan descargadas. En el menú de acciones, *Reload* llena un arma con cargador por las reacciones
  que pide su efecto (si no alcanzan, cada acción vale por 2) o le mete una bala gratis, una vez por turno. Cuenta como
  Discard. Si un efecto dice que se recarga gratis, hay que destildar el costo en ese menú.
- **Bloodfeast total:** al lado de la bandeja de estados hay un cartel con la suma de todos los personajes del combate, o de
  la escena si no hay combate. Lo ven todos; el GM ve además cuánto tiene cada uno al pasar el mouse. La descripción del
  estado también dice el total.

### Hazards y Difficult Terrain

Un Hazard es una Region de Foundry con el comportamiento *Hazard*. Se ve con el color de su tipo y un ícono en cada casilla.

- **Colocarlos (GM):** botón *Hazards* (triángulo) en los controles de Regions. Se elige tipo, forma, dado, rondas y a quién no
  afecta, y después el lugar. El mismo botón los quita todos. También se puede agregar el comportamiento a una Region dibujada a
  mano, o borrar uno solo como cualquier Region.
- **Colocarlos (jugadores):** solo con sus efectos y objetos. Clic marca o desmarca una casilla, *Listo* o Enter termina y Escape
  cancela. Tiene que haber un GM conectado.
- **Aplicar:** 1d6 del estado por casilla pisada, y 1d6 más por terminar el turno adentro. Cada casilla afecta a cada personaje
  una vez por turno. El movimiento forzado cuenta; un teletransporte, solo la casilla de llegada. Un token grande recibe una
  aplicación por paso. Fuera de combate cada arrastre cuenta como un turno.
- **Altura:** ocupan 1 SQR desde el suelo, así que volar por encima no los activa. Se cambia en la elevación de la Region.
- **Aparecer encima de alguien** no aplica nada en el momento.
- **Duración:** la ronda en que se crea cuenta como la primera. Dejan de contar al terminar la última y se borran
  solos unos segundos después, o con el combate. Los que
  no tienen rondas quedan hasta que alguien los borre.
- **Difficult Terrain y Sticky Floor:** suman 1 SQR de costo por casilla. Dos encimados cuestan lo mismo que uno.
- **Tear Gas:** resta X a las Reactions de quien está adentro. La reducción por resistir Exhaust Fumes (Rank 2 a 4) va a mano: no
  hay forma de saber quién la tiene.
- **Cleansing Gas:** tira Fortitude al entrar o al empezar el turno. Quedar Staggered adentro dura una ronda más. No calcula paredes.
- **Thick Fog:** solo avisa la desventaja en Insight.
- **Granadas, Molotov, Cleanser y Caltrops:** al usarlas piden dónde va el área. El alcance es 3 + Fortitude o Justice (la mayor), o
  15 con un Grenade Launcher en mano. La tirada de ataque sigue a mano. Los Caltrops se levantan borrando la Region.
- **Hazard Ammo:** el tipo se elige la primera vez que se dispara y queda anotado en esa munición. Dura hasta el fin de la próxima ronda.
- **Heavy Duty Boots:** cuentan si están equipadas. Con Rank 2 o más en el objeto valen como T2.

### Por qué hay efectos que siguen a mano

- Mueven, agarran o lanzan personajes a un lugar que hay que elegir en el mapa, o crean paredes.
- Dan ataques, reacciones o turnos de más, o reemplazan el ataque por varios.
- Dependen de una decisión del GM, de la narración o de objetos y brazos que la ficha no registra.
- Cambian una regla del sistema que no avisa (empates, dados repetidos, tablas de Panic, Weaknesses).

### Efectos con límites conocidos

- **Con aviso en el chat:** varios efectos hacen su parte de números y dejan un mensaje con lo que falta mover o elegir.
- **Mystery de Maxo's:** en combate, prender el augment es manifestarlo. Si no alcanza lo que pide, no se prende. Fuera de
  combate no cobra nada.
- **Target for Dueling:** en el menú de acciones, *Mark Target* (1 Action). Pone el estado *Mark [Dueling]*. Quien marcó y el marcado
  pierden N de Dice Power al atacar a cualquier otro. Cuenta a quién iba el ataque, aunque lo intercepten con Protect. En los
  ataques múltiples decide el objetivo principal. No resta si el rival de duelo está en 0 HP.
- **Target Spotter:** suma 1 por cada aliado que marcó al objetivo, sin importar N. Quien marcó no recibe el bono de su propia marca.
- **Medic's Mark:** se pone sobre aliados, y funciona como *Target for Tending*.
- **Crippling Mark:** como los *[Status+]* del sistema, cuenta los estados que subieron en el clash; lo que se aplica con On Hit o para la
  ronda siguiente no suma. En los ataques secundarios tampoco. Si el marcado se da Smoke solo, también cuenta.
- **Uncontrollable Monster:** vale con cualquier Panic, porque el sistema no guarda qué lo causó.
- **Persistence (augment):** para reiniciar la cuenta de tiradas hay que apagarlo y prenderlo.
- **Transferencias (Compulsion, RupturiaManiac, etc.):** preguntan la dirección en cada golpe, aunque el texto la fije al
  adquirir el efecto. Los *maniac* oficiales hacen lo mismo.
- **Marked Target:** el script no comprueba que el objetivo esté marcado.
- **Consumir un recurso propio (Charge - X):** se paga al usar la skill. Si no alcanza, no se gasta ni se aplica nada.
- **Mínimo de stacks (Enfeeble, Chainsmoker, etc.):** se repone al equipar, al empezar el combate y en cada ronda.
- **"To self or ally" (Charge - Boost, etc.):** se aplica a quien usa la skill, como en los oficiales.
- **Dar algo a un aliado:** pregunta a quién. Los que se reparten a todos los que estén cerca miden la distancia en la escena.
- **Action Skills:** se usan desde la ficha; pregunta si pagar la Action y la Light.
- **Skills que piden Combo:** si no alcanza, el efecto no se aplica, pero nada impide usar la skill.

### Equipment Forms de overCLAW

Con overCLAW activo, los menús Form, Hand y Outfit Property suman las formas de overCLAW, y debajo se ve qué hace la
elegida. El sistema solo guarda sus propias formas: el objeto conserva una oficial y la elegida va en un flag del módulo
(`scripts/forms.js`), que suma la diferencia.

- **Automático:** bonos fijos de dado, EP, rango y manos, el Reduce Status de Reassuring y la reacción de Revolver y
  Semi-Auto 1H. El resto se resuelve a mano con el texto.
- **Reacción de Revolver y Semi-Auto 1H:** cambia el máximo, así que al cambiar de arma en combate se nota recién
  cuando se recargan las reacciones.
- **Innate (0 manos):** se lleva como *Worn* y no aparece en Change Weapons.
- **Tras actualizar el sistema:** revisar esto primero, porque se engancha a sus cálculos internos.

### Boi's Homebrew

- **Shin (reglas):** va en su propia pestaña (ver *Pestañas Shin y E.G.O*). Es un *augment* con los efectos de la carpeta
  Shin, y sus puntos salen del Rank de Shin.
- **Shin (estado):** automatiza el efecto base: menos daño y SP al final de la ronda. Los modificadores que lo cambian, como
  Half-Assed o A Bloody Past, se tienen en cuenta solos. La descripción del estado muestra las condiciones y los efectos
  del Shin de quien lo tiene (los de sus augments activos). Se arma al leerla y no se guarda.
  El nombre se muestra como "Shin - " y la Occupation del personaje o, si está vacía, su nombre; por dentro se sigue
  llamando Shin.
- **Mang:** suma Power y daño. Quitar los stacks y perder el SP al terminar la skill es manual.
- **Tilted:** al recibir un golpe avisa cuántos SQR mover; el movimiento y el daño por choque son manuales.
- **Immobilized y Stunned:** ponen en 0 el movimiento, y Stunned también acciones y reacciones, hasta el final de la
  ronda siguiente.
- **Sin Ammo:** el estado y los efectos de munición no se importan porque suponen las balas de las reglas base. Se usan los
  de Ammo ReLoaded, que trae overCLAW.
- **Marked For Vengeance:** lo resuelve el módulo (`scripts/boi.js`). Desde la ronda 2, *Vengeance's Mark* va a quien más
  daño de HP hizo en la ronda anterior a los aliados de quien tiene el augment, sin contarlo a él. Si nadie los lastimó, no
  cambia; si el marcado cae, pasa al siguiente; al borrar el combate se quita. Solo cuenta el daño con atacante conocido.
- **Engraving Tattoo:** ofrece los seis Marks oficiales contra enemigos, tenga o no el personaje esos augments. Quitar el Mark
  del objetivo anterior es manual.
- **Old Bones:** cuenta *Vengeance's Mark* y los Marks oficiales que estén puestos como estado.
- **Blade's Art:** solo limita sus stacks a Rank + 3.

### Maxo's Abnormal Mystery Research

- **Awakened Mystery:** los ataques son armas *innate* y Block y Evade son skills, con los dados del documento. Equipar el arma
  para usarla. Los 10 SP se descuentan a mano; en la pestaña E.G.O las skills Awakened no gastan Light.
- **Manifested y Fathom Mystery:** son *augments* aparte. Prenderlos en combate es activar el Mystery: el módulo revisa y cobra
  los requisitos. El mapa del Fathom es manual, y también apagarlo al quedar Staggered o en Panic.
- **Puntos:** Manifested tiene Rank × 2 + 4, Awakened (Rank + 3) × 2 y Permanent Rank × 4 + 4 (Tool, 4 menos). A un arma
  u outfit Permanent se le suman los puntos extra de sus formas. En Dual Weapons, restar 4 a cada una.
- **Partial Manifestation y Partial Distortion:** son estados. El personaje tiene que estar en un combate iniciado para recibir las
  Counter Reactions. El Awakened de un solo uso se gasta en su primer clash y se borra la ronda siguiente; un Evade ganado se
  puede reciclar hasta entonces.
- **Potency+ e Intensity+:** hay una versión por estado. Como en las skills *Estado+* oficiales, solo ven lo que se aplica en
  el momento: lo que llega la ronda siguiente, como Rupture sin Instant Rupture, no cuenta.
- **Sanity Quickfix:** el sistema ya trae las dos fórmulas de SP en *Configuración > Project Moon TTRPG*.
- **Enemigos:** el HP es el del PDF, más bajo que el de la fórmula actual del sistema. El compendio de Maxo usa efectos de
  overCLAW. Los efectos marcados {C} en el PDF llevan el texto de la lista de efectos de Maxo
  (`src/maxo/mced.json`), que es más nueva: algunos costos cambiaron. Las diferencias figuran en
  [docs/maxo-enemies.md](docs/maxo-enemies.md). Sus comportamientos y eventos están en la ficha, en la pestaña del GM.

## Pestañas Shin y E.G.O

El GM las habilita o las quita desde el menú de la ventana de la ficha (los tres puntos), tanto en personajes como en
enemigos. Shin necesita Boi's activo y E.G.O necesita Maxo's.

- **Quitar** no borra nada: esconde la pestaña con sus objetos, los apaga y no deja prenderlos. Si es Shin, también quita sus stacks.
- **Fichas de antes:** si ya tenían Shin o un Mystery, la pestaña aparece sola y el Rank de Shin es el del personaje.
- **Rank de Shin:** *Subir Rank* descuenta los Ego Shards de la tabla (6, 12, 18, 24, 30 y 36). El GM puede corregirlo a mano. Los
  enemigos usan su propio Rank si no se cambia.
- **Mover un objeto:** en su ventana, pestaña *Advanced*, menú *Sección*. Un jugador solo ve las secciones habilitadas.

El código está en `scripts/sections.js`. Muda las filas que ya dibujó el sistema, así que conviene revisarlo si una versión nueva
cambia la ficha.

## Importar fichas de Google Sheets

Pasa a Foundry una ficha de personaje completa (V1.6 o V1.5): stats, Bio, armas, outfits, tools, augments, skills, inventario, Mysteries y estados.

1. En la pestaña **Actors**, **Importar ficha**. Para actualizar un personaje que ya existe, la misma opción está en el menú de la ventana de su ficha.
2. Pegá el link, con la ficha compartida como «Cualquier persona con el enlace», o elegí el archivo de Archivo > Descargar > Microsoft Excel (.xlsx).
3. Revisá la vista previa. **Para decidir** pregunta lo que la ficha no aclara, por ejemplo si un efecto «On Atk» se aplica al ganar o al perder. Muestra qué hace el efecto, si es la versión positiva o la negativa y qué dice la descripción del objeto. Si el personaje o algún objeto no tiene nombre, se puede escribir ahí. **Para revisar** lista lo que no coincide o queda a mano.

El GM puede crear personajes y enemigos. Un jugador importa sobre su propia ficha, o crea una si Foundry le permite crear actores.

Al volver a importar se actualiza el mismo personaje: cambia lo que cambió en la ficha y conserva HP, ST, SP y Light actuales, estados, imagen, lo equipado y los objetos agregados en Foundry. Si algo se editó en Foundry, pregunta cuál queda.

Límites:

- El retrato no se puede leer: en Google Sheets es un dibujo pegado. Se elige al importar o después.
- Techniques y la sección Special / Homebrew no existen en el sistema: quedan en Notes. Las skills de tipo Action quedan como Stat.
- Un efecto que no está en ningún compendio activo queda con su texto, sin automatizar.
- HP, ST, SP y Light máximos los calcula Foundry. Si no coinciden con la ficha, lo avisa.

La lectura está en `scripts/sheet-reader.js` y la conversión en `scripts/importer.js`. `tools/import_sheet.py` genera `scripts/sheet-texts.js`, con los textos de los efectos que solo trae la ficha.

## Créditos

Boi's Homebrew Effects List es obra de Boi. overCLAW es obra del Team overCLAW. Maxo's Abnormal
Mystery Research es obra de Sygian Maksym y colaboradores. Los créditos completos están en el compendio de reglas.
