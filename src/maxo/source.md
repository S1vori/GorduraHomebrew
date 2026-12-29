<!-- Texto de "Maxo's Abnormal Mystery Research" (PDF), pasado a Markdown. Lo lee tools/import_maxo.py. -->

# Introduction

Hi, it’s me again, you may know me from Maxo’s City Exploration Diary, or MCED for short, and I am back to deliver the Distortion/Abnormality Rework that I promised was gonna be in that document but then we had to cut for time. Also, it’s a separate document and not an update to that one because of two reasons:

• 1: That document turned out to be hella large from all the damage type icons and phones have trouble loading it, so I’m not adding anything to it until I fix that issue.
• 2: This rework is actually meant to go hand in hand with a different extension entirely, the In The Pines prewritten campaign module, being written by my buddy Piksel_Graphics. Most of the Abnormalities in this document will end up there as well.

## Anything else you need?

This doc is mainly meant as a rework, however, there will definitely be examples of Abnormalities and Distortions. Of course, they will be made with vanilla status effects, but I will include several made using effects from the Custom Status Effects List we cooked up while making MCED, mainly because we had some great ideas while making those.

Obviously, you should probably look at In The Pines once that releases, since it will feature these custom rules heavily. It will also be full of Abnormalities you may use for your own purposes.

That's it. Nothing remains beside reminding you that you can change these rules or abnormalities when you implement them into your campaign. Tweaking is encouraged, whether you want to make an enemy with custom status effects entirely vanilla, or because some may be too strong or too weak in the context of your campaign. PLEASE take the builds of your players into account.

# Basics

First off, let’s establish the baselines, because for the better functionality of our Abnormalities and Distortions, we need to first touch up the systems that interact with them. This includes a new set of rules for Manifesting Mysteries, which also hinges on Sanity. We’re basically redoing the whole thing from the ground up, so bear with us here for a sec.

## Sanity Quickfix

The distinctly low amount of SP in the system doesn’t provide much leeway, and makes effects based on SP Loss extremely punishing, double so since recovering from Panic leaves you at only 1 SP. So, for the sake of a smoother experience and making experimentation easier, until the CR dev team changes Sanity, let’s roll with these simple adjustments:

• When recovering from Panic, your SP returns to half of your max SP. (rounded down.)
• Change the Sanity Scaling Formula to ONE of the below:
  • [15 + (Rank*3) + (Prudence*3)]
  • [15 + (Prudence*6)]
• Optional Rule: Strength in Numbers When you suffer SP damage from the effects of Pressure, you take 5 less SP damage if the amount of allies is equal to or higher than the enemy’s Rank.

Important Note: If you use effects or custom effects that deal sanity damage to opponents, when those effects are used on any Abnormality or Distortion, they simply do regular HP damage instead.

## Distinctions

The Community Rulebook doesn't seem to make a distinction between Abnormalities and Distortions, and there is precedence to running them the same way, but for the sake of accuracy, let’s make that distinction, as Abnormalities and Distortions have some key differences to look out for when running them.

• Abnormalities: Give off Enkephalin Ratings, Produce Enkephalin, Functionally Immortal.
  • Aberrations: Alternative variants of already existing Abnormalities.
• Distortions: Don’t give off Enkephalin Ratings or produce any Enkephalin. Not Immortal. Can be turned back into a human.
  • HF Distortions: People who have Distorted but seem to stay relatively sane. For example: The Reverberation Ensemble.
• Partial Manifestation/Distortion: Someone still developing a Mystery or slowly turning into a Distortion.

There’s also our good old pal Risk Levels. They’re almost entirely cosmetic, but they serve as a decent guideline for making your Abnormalities in particular.

Zayin: Rank 1-2, 12-14 Enkephalin Boxes
Mostly easy to manage, but don’t be fooled, some have a catch.

Teth: Rank 2-3, 12-14 Enkephalin Boxes
Will stab you when given the chance.

He: Rank 3-4, 16-18 Enkephalin Boxes
Here’s where the fun and danger really starts to pick up.

Waw: Rank 4-5, 20-24 Enkephalin Boxes
Big threats that should not be underestimated under any circumstance.

Aleph: Rank 5+, 30-35 Enkephalin Boxes
EXTREMELY deadly by default, but some of them can get MUCH worse than others.

# Manifestation

Roleplay is a big factor in Manifesting Mysteries or Distorting, because even if the aftermath of Library of Ruina made it far easier for people to Distort than it already was, most random schmucks with no ideology would probably suffer Ego Death, the scientific kind, before manifesting or distorting. Regardless, whatever conviction drives your character, neither Mysteries or Distortions happen without Pain, Trial and Tribulation. To reflect this, I propose a system similar to Mutilation and Scars, which functions with our Sanity Quickfix Rules:

## Tribulation and Trauma

When a character reaches 0 in their Sanity Points, they undergo Tribulation. When asked for Tribulation, you roll a Luck Roll and compare it with the next Table:

| Result (2d6) | Description |
| --- | --- |
| 2 to 4 | Inescapable: You enter Panic as normal and suffer 1 Trauma. |
| 5 to 9 | Bad Trip: You can choose to enter Panic or suffer 1 Trauma. |
| 10 and 11 | Momentary Panic: You enter Panic, but your character will take only 1 Action to do any Panic related behavior, and you go back to normal on your next turn, without new Trauma. |
| 12 | Premature Manifestation: You may attempt to Manifest a Mystery as per Resolving Your Trauma and Partial Manifestation Rules, with the exception that you cannot Distort. Then, recover SP as if you recovered from Panic. |

Note: When picking to suffer 1 Trauma instead of entering panic, you recover half of your max SP, just as if you recovered from Panic.

Trauma CANNOT be reduced by any means other than Resolving Your Trauma.

A character can only have up to 4 Trauma, no matter the source.

If a character would gain a fifth Trauma, they instead experience Ego Death and immediately enter a catatonic state, equivalent to death.

Optionally: If the GM and Player BOTH AGREE, 1 Trauma can be applied to the character when facing a situation that would warrant receiving Trauma from.

### Resolving Your Trauma

There are two ways your Character may attempt to Resolve Their Trauma:

• Small Steps: Tackling only one Trauma, a healthy solution which may take place during a Psychiatrist session or deep talk between friends, very dependent on Roleplay, doesn’t allow for Manifesting or Distorting.
• Facing The Fear: Tackling all your Trauma at once, a high risk solution which may take place only during combat or high stakes/stressing situations, usually at the start of the Character's round, allows for Manifesting or Distorting.

To determine whether your Character succeeds or fails, you must attempt multiple Challenge Rolls using your Character's Highest Stat as many times as many Traumas you’re tackling, each with a penalty equal to your [Rank]. Each Challenge yields Resolution Points based on the result, and the final result is determined using the table below.

• Failure: 1 RP.
• Partial Success: 2 RP.
• Complete Success: 3 RP.

| Final Result | 1 Trauma (1 Challenge) | 2 Traumas (2 Challenges) | 3 Traumas (3 Challenges) | 4 Traumas (4 Challenges) |
| --- | --- | --- | --- | --- |
| Distort | [Impossible] | 2-3 | 3-4 | 4-6 |
| Fail | 1-2 | 4 | 5-6 | 7-8 |
| Succeed | 3 | 5 | 7-8 | 9-10 |
| Manifest | [Impossible] | 6 | 9 | 11-12 |

Additionally, when any Character is tackling their Traumas, any Ally, who is capable of communicating with them, can help them one time, by doing a challenge roll with their highest stat, replacing this Characters worst result if theirs was better.

#### Interpreting Final Result

When getting a Distort result, the Character becomes a Distortion. In the case you don’t have a sheet at the ready, use an example from Partial Distortion.

When getting a Fail result, the Characters’ Traumas remain unchanged.

When getting a Succeed result, the Characters’ Traumas are reduced by the amount that was Tackled.

When getting a Manifest result, the Characters' Traumas are reduced to 0, and Character develops a Mystery. In the case you don’t have a sheet at the ready, use an example from Partial Manifestation.

# Mysteries (E.G.O)

Disclaimer, just like in the community rulebook, Mysteries are inherently strong, and meant to be tide turners. Once one is introduced into your campaign, the balancing will shift drastically, but I tried to at least make them fun and customizable if nothing else.

## Creating a Mystery

The rules to making a Mystery may look a little complicated at first, but they’re actually pretty straightforward. Although initially you have to decide on a “path” for your Mystery, making one from there is the same way as a weapon or outfit.

There three “paths” for Mysteries are as follows:

• 1. Awakened - based on LoR E.G.O Pages and Limbus E.G.O
• 2. Permanent - based on things like Moses’ Pipe.
• 3. Manifested - based on transformations like Xiao and Gebura’s E.G.O
  • 3.1. Fathoms - a subtype based on things like YuRia’s Workshop.

When creating your Mystery, choosing one of these paths is your first, and then you progress from there using the guides below. The Rank of your Mystery is the same as the Rank of the character, and changes automatically when they Rank Up.

### Awakened Mysteries

Roleplay wise, the reason for why your Mystery is a single powerful move may be different, the campaign may be tied into Limbus, or maybe that’s just how your power materialized naturally. No matter the reason, you now have a nuke of some kind up your sleeve, and you better make good use of it.

This type of Mystery takes the form of a singular skill, that instead of using your Weapon or Outfit, has its own dice rolls, and features a slightly higher EP limit than a regular skill would. Of course, your Augment effects still apply to your Awakened Mysteries.

When creating an Awakened Mystery, you follow the regular Skill Creation Rules, with the exception of Light Cost being replaced by Sanity Cost.

An Awakened Mystery has a starting base cost of 10 SP, but you can increase its Base EP by [Mystery Rank] for every 5 SP you add to the base cost.

#### Awakened Mystery Creation Table

| Rank | 0 | 1 | 2 | 3 | 4 | 5 | Math |
| --- | --- | --- | --- | --- | --- | --- | --- |
| EP | 6 | 8 | 10 | 12 | 14 | 16 | (Rank+3)*2 |

| Type Choices | Effect | Dice Roll |
| --- | --- | --- |
| Melee Attack | Choose the Damage Type of this skill on creation. 2 SQR Range. | 1d16 + [Mystery Rank]. Then your Attack modifier. |
| Ranged Attack | Choose the Damage Type of this skill on creation. 10 SQR Range. | 1d14 + [Mystery Rank]. Then your Attack modifier. |
| Mass Attack | Choose the Damage Type of this skill on creation. 4 SQR Range. Hits 1 “Original Target” and up to [Rank] Extra targets. Extra Targets do not need to spend a reaction to respond to this attack. Clash [Result] effects like status application activate only once for each Target, including the User. On Use effects only activate one time. | 1d12 + [Mystery Rank]. Then your Attack modifier. |
| Block | Deals Stagger Damage on Clash Win like an Armored Outfit. | 1d8 + [2 + Mystery Rank]. Then your Block modifier. |
| Evade | Can be recycled with regular penalties until a Clash Lose or Round Ends. | 1d12 + [Mystery Rank]. Then your Evade modifier. |
| Action | +4 EP. (Not supported in CR 3.1) | None |

### Permanent Mysteries

The ones that are always in play instead of just when you need them to. These, as far as I’m aware, can be anything, from a weapon to a pipe, with no exact limits. Heck, YuRia’s Workshop is evidence that your Mystery could literally be a Pocket Dimension, so in the case of Permanent Mysteries, go wild, they can literally be anything.

They aren’t that complicated rules wise, you just make one like in the Community Rulebook, but since this is it’s own Item and not a bunch of effects applied to an already existing item, I summed up the actual EP amount you have for spending.

(Don’t mind that outfits and weapons get 2 more points at Rank 0, take it as a treat.)

#### Permanent Mystery Creation Table

| Rank | 0 | 1 | 2 | 3 | 4 | 5 | Math |
| --- | --- | --- | --- | --- | --- | --- | --- |
| EP | 4 | 8 | 12 | 16 | 20 | 24 | (Rank*4)+4 |

| Type Choices | Description |
| --- | --- |
| Weapon | Following the Weapon rules as normal. |
| Dual Weapons | The base EP for both weapons is changed to (Rank*4). |
| Outfit | Following the Outfit rules as normal. |
| Tool | Tool Mysteries are automatically Compact and Reusable. Max EP -4. |
| Special | You can follow Special Item Mysteries as in the Rulebook, or try to convince your GM to allow your Mystery to be a Bike/Car or Pocket Dimension or whatever else. In those cases, come up with your own scaling system. |

### Manifested Mysteries

And finally, the ones everyone loves, the classic transformations, the moment the player gets to enter phase 2. For many, this will be the default and most obvious choice. Visually, it can be pretty much anything, perhaps you want a completely different form with altered weaponry, or all you got was an eerie glow, it doesn’t really matter, flavor it your own way.

Rules wise, your Mystery is a set of passive effects that can be activated whenever you can act or react, as long as you meet the requirements you choose during its creation, if any. The cost of these requirements is negative, which means that they work just like purchasing any negative effects from the standard effects list. Treat all Mystery Effects as if they were “On [Condition]”, the condition being whether your Mystery is Active or not. You can deactivate your Mystery for free, but it also instantly deactivates on its own when you become Staggered or enter Panic.

#### Manifested Mystery Creation Table

| Rank | 0 | 1 | 2 | 3 | 4 | 5 | Math |
| --- | --- | --- | --- | --- | --- | --- | --- |
| EP | 4 | 6 | 8 | 10 | 12 | 14 | (Rank*2)+4 |

#### Mystery Effects

| Effect Name | Cost | Effect |
| --- | --- | --- |
| Raise Attack | 6*N | Increases the character’s Attack Modifier by N. |
| Raise Block | 6*N | Increases the character’s Block Modifier by N. |
| Raise Evade | 6*N | Increases the character’s Evade Modifier by N. |
| Action Surge | 6 | Give the character one extra Action. |
| Retaliate | 4*N | Give the character N extra Counter Reactions. |
| Prowess | 8 | For every 3 points of difference in your favor between this character’s and the Target’s (([Current Speed]+Haste)-Bind), gain 1 Dice Power in a Clash, up to 3. |
| Potency+ | 2*N | Apply an additional N of ONE CHOSEN harmful status on any Clash [Result]. Does not activate if the status isn’t already being applied. Same functionality as any Status+ Skill Effect (Max 3)<br>(Harmful statuses that DIRECTLY cause damage to HP, ST, or Sanity. Like: Burn, Bleed, Tremor, Ruin, etc.) |
| Intensity+ | 2*N | Apply an additional N of ONE CHOSEN resource status on any Clash [Result]. Does not activate if the status isn’t already being applied. Same functionality as any Status+ Skill Effect (Max 3)<br>(Resource statuses that get spent or work like conditionals. Like: Charge, Smoke, Combo, Poise, etc.) |
| Authority+ | 6*N | When applying status effects to allies via Ally Buff Skill Effects: Apply an additional N of ONE CHOSEN status effect on any Clash [Result]. This activates once per target. (Max 3)<br>(Anything that’s not already covered by Intensity+ works.) |
| Mysterious Function | ??? | Append an Augmentation Effect or a Functional Part to your Mystery. Go to Functional Part Repository for the available Functional Parts. You can’t have the same Functional Part or Augmentation Effects on your Augmentation and Mystery, unless it’s a repeatable Part. |

#### Activation Requirements

| Effect Name | Cost | Effect |
| --- | --- | --- |
| Reaction Cost | -4*N | Activating the Mystery Costs N Reactions. You cannot activate your Mystery if you have less than N Reactions. |
| Action Cost | -6*N | Activating the Mystery Costs N Actions. You cannot activate your Mystery if you have less than N Actions. |
| Sanity Cost | -4*N | Activating the Mystery Costs N*5 SP. You cannot activate your Mystery at less than N*5 SP. |
| Sanity Drain | -2*N | If your Mystery was activate at any point during a Round, the character loses N*2 SP at the end of said Round. You cannot activate your Mystery at less than N*2 SP. |
| Health Threshold | -2*N | You can only activate your Mystery when the Character’s HP is at [100 - N*20]% (rounded down) or lower. (Max 4) |
| Reverse Threshold | -2*N | You can only activate your Mystery when the Character’s HP is above [N*20]% (rounded down). If you fall below that threshold while your Mystery is active, it deactivates. (Max 4) |
| Delay Activation | -8 | The character forfeits all of their Reactions for this Turn. You can’t activate your Mystery if the character has already used a Reaction this turn.<br>Instead of immediately becoming active, your Mystery activates at the start of your Next Turn. |

## Partial Manifestation

This is a safety net for when you Manifest before you have any idea for what your Mystery should be, but the session still has to go on, and getting one now might not fit the current situation or your character thematically, especially if you rush it on the spot. You can use the effects listed below as a form of “Partial Manifestation”.

(You may also take this as a tweak to the Partial Manifestation effect of rolling a 12 for Mutilation.)

• 1. Character recovers their HP, ST and SP by half of their max value.
• 2. They get +2 Power to all Actions and Reactions for the rest of the Battle.
• 3. They get 1 More action for the rest of the Battle.
• 4. They’re granted one of the following:
  • a. A single use of an Awakened Mystery with a Rank equal to their own. Any type, except Action, with no effects on it.
  • b. 3 turns of being under the Manifested Mystery Effect [Retaliate] x3.
  • c. A full restoration of their Light.

### Optional: Fathom Mysteries

Fathoms Mysteries are a TYPE of Manifested Mystery, one that manifests on the environment instead of yourself, like what Dongbeak does in the middle of her fight, even if that could have been influenced by the Golden Bough. Also, in Distortion Detective, people who Distort will also distort the area around them, which is similar to the environment shifting around the Abnormalities while in Mirror Dungeon for example, and how certain EGO users change the background in the Library. I’ll dub that occurrence “Innate Fathoms” and expand on it in Emotional Resonance.

Getting to the rules, they count as a variant of a Manifested Mystery, so you CAN’T HAVE BOTH. A character has to use a “Establish Fathom” action to activate their Fathom Mystery, ON TOP of any requirements chosen during its creation, if any. The default range and size of a Fathom is 5 SQRs across in both directions with you at the center, and everyone within that range, provided that the Fathom has enough unoccupied and traversable space to let everyone inside, is transported into the Fathom. The Owner of said Fathom chooses the placement of everybody that was brought inside upon Establishment. By default the Fathom takes up a 5 by 5 SQRs space on the original map it was Established but has its own Map with an “edge” that requires spending an Action to either leave or enter said Fathom.

When creating your Fathom Mystery, use the following rules:

• 1. The visual flair of your Fathom is purely flavor, do whatever you want.
• 2. The Fathom can’t obscure travel to a point where you can’t get from one traversable SQR side to any other traversable SQR, you have to be able to travel through it, even if through a chokepoint. It also needs at least one SQR tile at the edge where someone can stand and exit or enter the Fathom.
• 3. Fathoms have a table with their own extra effects, but they can also use the regular Manifested mystery effects table, activation requirements included.
  • 3.1. A regular effect (not activation requirement) bought at the default price applies to EVERYONE inside the Fathom.
  • 3.2. Buying it at double the price makes it apply only to allies.
  • 3.3. You can make the price negative to make it apply only to enemies.
  • 3.4. The Raise Attack, Block or Evade effects CAN’T be bought at all.
• 4. The effects that alter how your Fathom operates in regards to the original map, marked with ★, do not stack and can't be on the same Fathom.
• 5. You could POTENTIALLY have the inside of the Fathom not be a square but a rectangle or something if your GM is fine with that.

On the next page below is a table with all the extra effects available specifically for Fathoms. Use those when creating your Fathom Mystery.

(Do however experiment with custom rules as long as your GM allows for it.)

#### Fathom Extra Effects

| Effect Name | Cost | Effect |
| --- | --- | --- |
| Barrier ★ | 2*N | The Fathom gains a hard barrier in the original map it was established in, and can no longer be entered or exited. The Barrier has 30*N HP, is immune to all statuses, but can be attacked, and the Fathom will deactivate entirely if the Barrier runs out of HP. |
| Borderless ★ | -4 | The Fathom is no longer a separate Map, it simply appears on top of the current place you’re in and stays there. Entering and exiting no longer take any additional action, you pass as you please. |
| Centered | 6 | The Fathom is ALWAYS centered around you. Instead of spending your Movement to actually traverse, you remain in the middle while everyone else is subject to the Movement instead.<br>If your Fathom is BORDERLESS however, your entire domain moves across the original map along with you.<br>(If you have actual “buildings” inside your Fathom is is going to be a fucking map management nightmare.) |
| Pocket Dimension ★ | 4 | Your Fathom Map leaves no trace on the original map. It exists at all times, the Establish action only brings people inside. When they exit, they either appear where they were originally brought inside, or in a random location, whichever your GM prefers. |
| Practical Use | ?? | Your Fathom gets a function outside of gameplay, like YuRia’s. Whether it’s something like allowing for item crafting or weapon upgrades or something relevant specifically to your campaign. For that reason, I can’t put a price on it for you, discuss with your GM. |

#### Fathom Building Blocks

| Effect Name | Cost | Effect |
| --- | --- | --- |
| Extra Space | 2*N | Increase the size of your Fathom Map from 5 by 5 ([25] SQRs) to 5+N by 5+N ([(5+N)²] SQRs). You can choose to keep your Fathom 5 by 5 on the outside while the inside is bigger. (NO MAX) |
| Less Space | -2*N | Decrease the size of your Fathom Map from 5 by 5 ([25] SQRs) to 5-N by 5-N ([(5-N)²] SQRs). You can choose to keep your Fathom 5 by 5 on the outside while the inside is smaller. (Max 2) |
| Impassable | N | Your Fathom Map gets to have up to [Total Fathom Size ÷ 5]*N (Rounded Down) SQRs that can’t be walked through. |
| Concealing | N | Your Fathom Map gets to have up to [Total Fathom Size ÷ 5]*N (Rounded Down) SQRs that can’t be seen through. |
| Blockade | 2*N | Your Fathom Map gets to have up to [Total Fathom Size ÷ 5]*N (Rounded Down) SQRs that count as solid walls. |
| Hazard | 2*N | Your Fathom Map gets to have up to [Total Fathom Size ÷ 5]*N (Rounded Down) SQRs with one Hazard of your choosing. |
| Difficult | 2*N | Your Fathom Map gets to have up to [Total Fathom Size ÷ 5]*N (Rounded Down) SQRs of Difficult Terrain. |

## Emotional Resonance

Additionally to the above, there’s Emotional Resonance, which is how we handle the clashing of Fathoms, Innate Fathoms and how other Mysteries interact with it. Anybody with a Mystery can have Innate Fathoms, as in just an environment with whatever flavor you want and NO mechanic attached to it, none, this shouldn’t even change the map, it's just visuals. If you want a fathom with any gameplay effects you HAVE to have an actual Fathom Mystery. This is still useful however, because upon contact with any “Irregular Space”, anything from a Pocket Dimension, The Floors of the Library, The Limbus Dungeons or just a regular Fathom, so long as you have a Mystery of your own, you may attempt Emotional Resonance, a check that allows you to establish your Innate Fathom to null whatever effects the battlefield has.

(Or just makes you look cool if the battlefield had nothing special tied to it anyway.)

Emotional Resonance is akin to an opposed roll against the owner of the Fathom or Irregular Space, if there is one that is. If there isn't, or if the GM decides this rule doesn’t apply to whatever scenario you’re in, you just succeed. The roll itself is [Rank]d6 +[Your Highest Stat], simple enough, whoever gets the higher number on this roll, wins, and their Fathom/Innate Fathom is established or remains as was.

Now, when to roll for Emotional Resonance? Depends on the Mystery:

• Fathom: Every time two Fathoms are being Established at the same time, or if a Fathom is being Established while inside another Fathom or an Irregular Space with an actual owner.
• Manifested: This triggers ONLY if the Manifested Mystery is triggered while inside a Fathom or Irregular Space, doesn’t happen if you go into one of those with your Manifested Mystery already activated.
• Awakened: You can do Emotional Resonance every time you cast it, but your Innate Fathom will only stay for one round and then the battlefield returns to what it was before. You can do this without an Irregular Space too if you really want that Limbus/Ruina feel but I think that’d just run the charm dry.
• Permanent: They can’t, lol.
• Any Abnormal Mystery can follow these rules as well.

On top of that, any Abnormality or Distortion MAY always have an Innate Fathom active, regardless of circumstance, provided they don’t already have a Fathom.

Speaking of which…

# Distortions & Abnormalities

Now, after having reworked Mysteries, we can finally get to the reasons why this document was made in the first place, Distortions and Abnormalities. Creating either follows the same process, and the differences are laid out where they’re relevant. There’s also the obvious lore and roleplay differences between the two, but I trust that you know and understand that already.

As a universal rule Abnormalities have no SP, cannot go into Panic and Instead of dying they enter an egg-like recovery state, remaining dormant for a period of time. The GM choses the length of the recovery period, but it should be decently long. Meanwhile, Distortions start off at 0 SP, ignoring Tribulation and Panic rules. If their SP is maxed out at any point, they Undistort, turning back into a regular character.

## Creation Process

When making an Abnormality or Distortion, you make a character sheet like with any other character or enemy, making an Outfit, Skills and Weapons, but of course they also count as either an Abno or Distortion, and can make use of All 3 Mystery paths at the same time, but following the rules set below, and without having more than 1 Permanent Mystery. In the case that a pre-existing character Distorts, you use their regular stat sheet, giving them the effects from the table, and temporarily removing or replacing their weapons, outfits or tools as needed. A Distorted Character or Abnormality always has their Manifested Mystery active, if they have one.

| If the Distortion/Abnormality has: | Then they must follow this rule: |
| --- | --- |
| Awakened Mystery | They either only use it once per battle, or have a Behaviors related condition for using it that can be prevented by the opposing characters. They do not experience the SP Cost, but also cannot raise it. |
| Permanent Mystery Weapon or Dual Weapon | That is the only weapon/weapons they’re allowed to have. No tools are permitted, but they can obviously have an Outfit. |
| Permanent Mystery Outfit | When attacked, unless responding with the Counter Reactions granted by the Manifested Mystery Effect “Retaliate”, they must respond with a Block or Evade. |
| Permanent Mystery Tool or Special | They cannot have any Tool besides the Mystery. The Mystery can be only used once, or have a Behaviors related condition for using it that can be prevented by the opposing characters. |
| Manifested Mystery Fathoms Included | + 4EP, BUT You cannot make use of Activation Conditions when creating it. |

## Behaviors

These are essentially just your Taboos and other gimmicks streamlined into one system. Behaviors are not a set of Effects, they are simply guidelines for how the Abnormality or Distortion operates. Although the main use of this would be setting conditions for things, like their Mystery usage or giving your creation “phases”, you can put just about anything here, like responses to being Managed or unique interactions like One Sin’s ability to one-shot White Night. It’s generally a good idea to give clear hints to the players about what the Behaviors are, either through roleplay, NPCs or the environment to avoid frustration among the players.

However, you may also implement the “Distortion Adjustments” here, like giving them extra actions to deal with the amount of PCs/Characters they’re fighting, or increasing their health along the same principle.

## Exceptions

There are two exceptions to this system that function rather differently, those being HF Distortions and Tool Abnormalities.

HF, or rather, “High Functioning” Distortions, are the term I opted to use to describe individuals who seem to remain full people after Distorting, like the members of the Reverberation Ensemble. They’re more like a regular Character with a constantly active set of Mysteries, so they don’t follow the rules of ignoring Panic and Tribulation, they start off with full SP, but the caveat is that they also cannot Undistort through SP, and might have no Events or Management. Whether they can be saved, or distort even further, is up in the air. (Up to the story/GM.)

Tool Abnormalities on the other hand, aren’t even characters, but objects with unique properties and effects. You can probably just run them like a Permanent Special Mystery that’s just an object not tied to anybody, kind of like E.G.O Gifts, although the two aren’t the same.

## Managing Abnormalities and Distortions

There’s not much to change here, Management work is fine as is, the only thing I wanted to touch on originally was the rewards/effects of it, but I don’t like how the Rulebook just says “this should automatically generate” without an explanation when it comes to work preferences, so I threw a hissy fit and reworked the whole thing.

### Events

I’d like to make the addition of bringing over the Limbus Dungeon Events to the system. An Abnormality or Distortion may have an Event occur once you run into it, during Combat and maybe as it dies/is suppressed. These events are Roleplay heavier segments that may include regular interaction, Choices and Management. Tool Abnormalities may have an Event that happens the first time you find them, before they start functioning as intended.

Choices are usually options presented to the players by the Abno/Distortion, often involving a literal choice question that must be answered by the Characters, but they can also require some sort of action. Choices may have Behaviors tied to them, like using an Awakened or Special Mystery, or granting a benefit and punishments depending on what the Choice was. They may also lead into Management.

### Management

Managing an Abnormality or Distortion has been simplified into Checks ala Limbus. However, when doing a Management Check, all PCs present may join it at their discretion. Characters can join into the Management Check as it’s happening, in an attempt to salvage the result. If a Management is successful, the GM can allow another Management, Event or Choice, instead of entering combat.

All standard Abnormalities and Distortion have a Counter that starts at 4. When it’s maxed out, the Abno/Distortion becomes “docile” towards the PCs, when it drops to 0, it becomes hostile. When doing a Management Check, you roll with a Stat of your choice, and then the sum of all the participating PCs results is compared to the Requirement. If that Stat is Plus for the Abno/Distortion, you get advantage on your roll, and if it's Minus, you get disadvantage. On a Success, the Counter goes up by 1, and on a Failure it goes down by 1.

| Abno/Distortion Rank | 0 | 1 | 2 | 3 | 4 | 5 | EX |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Counter Max | 5 | 6 | 6 | 7 | 7 | 8 | 8 |
| Management Preferences | 3 Plus | 2 Plus | 2 Plus, 1 Minus | 2 Plus, 2 Minus | 1 Plus, 1 Minus | 1 Plus, 2 Minus | 2 Minus |
| Check Requirement | Over 6*PCs | Over 8*PCs | Over 10*PCs | Over 12*PCs | Over 14*PCs | Over 16*PCs | Over ([Rank*2]+6)*PCs |

(Not every Character needs to use the same Stat for the Check.)

### Success/Rewards

This is pretty simple, just a few things that should always happen on success or when finishing a suppression/killing the enemy.

In the case of Distortions, every single Successful Management, should restore a portion of their SP. This may not immediately Undistort them, but with more than one encounter, or with some SP restoring items, they may be saved.

With Abnormalities, it’s a little bit complicated. If you successfully manage it, they become docile, and if you have some sort of Enkephalin gathering equipment, you get a supply of Enkephalin in accordance with their Risk Level. Although, you still need the containers to hold it all.

### Abnormal Mysteries

Additionally to the rewards listed above, if you happen to have the means to, be it Lobotomy Corp Tech, Limbus Mcguffins, campaign related stuff or something to do with your Character, you may extract Abnormal Mysteries from the Abnormalities.

(and maybe Distortions, but that ain’t canon)

All Abnormal Mysteries, be it Borrowings, Synchronizations, E.G.O Gear or E.G.O Gifts, must be related to an item within your inventory, and take up a slot of some kind on your Stat Sheet. Most of these may be Tools Slots, but E.G.O Gear will obviously take Weapon and Outfit slots. These Mysteries are tied to the physical object, and not the character, therefore they CAN BE LOST.

#### Abnormal Mystery Creation Table

| Types | Description |
| --- | --- |
| Borrowing | An Awakened Mystery, Rank equal to the Rank of the Abnormality it was extracted from. Has a Base SP Cost of [5 + Rank*5]. |
| Synchronization | A Manifested Mystery, Rank equal to the Rank of the Abnormality it was extracted from. Has a Base SP Drain of [Rank+4] SP per turn. |
| E.G.O Gear | Permanent Weapon, Dual Weapons and Outfit Mysteries, Rank equal to the Rank of the Abnormality it was extracted from. When YOUR Rank is lower than the Rank of the Gear, you suffer [Rank+4] SP damage every Clash, but not on One-Sided Attacks. |
| E.G.O Gifts | Permanent Tool and Special Mysteries, Rank equal to the Rank of the Abnormality it was extracted from. Using the Tools costs [Rank*4] SP, but Specials can have their own rules. |

### Corrosion

With the exception of Gifts, when a Character has any Abnormal Mystery, Corrosion replaces Panic’s Stat-based behaviors. A Corroded Character must follow the Behaviors of the Abno their highest rank Abnormal Mystery comes from, until Panic is stopped. This includes everything, even Events. (This can be done by the Player themselves.)

## Partial Distortion

Just like Partial Manifestation, this is a safety net to fall back on when you Distort before you have a Distorted Stat Sheet at the ready. However, according to Distortion Detective, people who have begun Distorting develop features invisible to the naked eye, which Moses was capable of seeing. This process can be long, so maybe you can be saved before you fully Distort.

• 1. Character ignores Panic and Tribulation rules for the rest of the Battle. They will experience Tribulation as soon as the fight ends if they don’t recover SP during the Battle.
• 2. They recover all of their Light.
• 3. They get +3 Power to all Actions and Reactions for the rest of the Battle.
• 4. They get 3 turns of being under the Manifested Mystery Effect [Retaliate] x3.
• 5. When the Character uses the Dash action, and they move through SQRs occupied by enemies, they can freely push enemies aside, or in the same direction the Character is moving. This can deal Force Damage, using the Character’s unspent Movement, when the enemy touches a wall.

# Credits

• Sygian Maksym (me): Well, I did come up with most of it and then took the time to actually make it.
• WillOfTheWinds: Contributed a lot of the ideas, for rules especially, since we came up with half of this while discussing with each other.
• ShoelaceMan: An amazing artist and a bro. Drew Die Kriegsmaschine, Basilisoup, and Draugr Beetle.
• Cynami: Another artist friend, drew The Mirage of Neon Lights.
• Piksel_Graphics: The Main Creator of In The Pines. Moral Support, helped finish up some stat sheets before release, came in clutch with behavior tweaks.
• Derpete: Member of the CR 1.0 Dev Team. Caught me up on Distortion Detective, which gave me a lot more EGO knowledge, is the only reason why Fathoms became part of this document. Thanks Bro.

And you! For (presumably) reading the document and even checking out the credits!

# Changelog Section I guess

### November 3rd

The SP Cost of Awakened Mysteries, Borrowings and the activation requirement for Manifested Mysteries Sanity Cost have been changed.

• Awakened Mysteries now have a static base SP cost of 10 instead of costing 0 and then their cost increasing by 10 every use. The “Increase EP for extra cost” has been changed to scale on 5s instead of 10s too.
• Borrowings now have a base SP cost of [5 + Rank*5].
• Sanity Cost activation now costs 5*N SP instead of 10*SP.

Changed the Rolls for Melee, Ranged and Block Awakening Mysteries

• Melee from 1d12 + [Rank] to 1d16 + [Rank]
• Ranged from 1d12 + [Rank] to 1d14 + [Rank]
• Block from 1d10 + [Rank] to 1d8 + [2 + Rank]

Also added MASS ATTACK Awakened Mysteries. For shits and Giggles. Enjoy.

### November 4th

The Manifested Mystery effects Potency+, Intensity+ and Authority+ have been adjusted to only increase the application of one specific status chosen when picking the effect.

Mysterious Function now also allows for Augmentation Effects to be used in your Mystery.

Delayed Activation now throws away all your actions and reactions like its Skill counterpart.

Added Fathom Mysteries as a proper subtype of mysteries instead of just being a thing tacked onto Manifested mysteries as an optional buy with very loosely defined rules.

### November 9th

Updated the Emotional Resonance rules.

### November 12-13th

Updated all the Example Enemies stat sheets.
