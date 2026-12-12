import {fortifyVisuals}from "../fortify.mjs";
import {svenKit}from "./sven.mjs";
import {sniperKit}from "./sniper.mjs";
import {skeletonKingKit}from "./skeleton-king.mjs";
import {lichKit}from "./lich.mjs";
import {lunaKit}from "./luna.mjs";
import {zeusKit}from "./zeus.mjs";
import {axeKit}from "./axe.mjs";
import {vengefulSpiritKit}from "./vengeful-spirit.mjs";
import {linaKit}from "./lina.mjs";
import {bountyHunterKit}from "./bounty-hunter.mjs";
import {antiMageKit}from "./anti-mage.mjs";
import {phantomAssassinKit}from "./phantom-assassin.mjs";
import {ursaKit}from "./ursa.mjs";
import {crystalMaidenKit}from "./crystal-maiden.mjs";
import {lionKit}from "./lion.mjs";
import {shadowShamanKit}from "./shadow-shaman.mjs";
import {juggernautKit}from "./juggernaut.mjs";
import {dazzleKit}from "./dazzle.mjs";
import {warlockKit}from "./warlock.mjs";
import {witchDoctorKit}from "./witch-doctor.mjs";
import {omniknightKit}from "./omniknight.mjs";
import {centaurKit}from "./centaur.mjs";
import {shadowFiendKit}from "./shadow-fiend.mjs";
import {leshracKit}from "./leshrac.mjs";

import {ogreMagiKit}from "./ogre-magi.mjs";

import {windrunnerKit}from "./windrunner.mjs";

import {razorKit}from "./razor.mjs";

import {dragonKnightKit}from "./dragon-knight.mjs";

import {baneKit}from "./bane.mjs";

import {drowRangerKit}from "./drow-ranger.mjs";

import {viperKit}from "./viper.mjs";
import {queenOfPainKit}from "./queen-of-pain.mjs";
import {sandKingKit}from "./sand-king.mjs";
import {tidehunterKit}from "./tidehunter.mjs";
import {venomancerKit}from "./venomancer.mjs";
import {silencerKit}from "./silencer.mjs";
import {earthshakerKit}from "./earthshaker.mjs";
import {tinkerKit} from "./tinker.mjs";
import {rikiKit} from "./riki.mjs";
import {deathProphetKit} from "./death-prophet.mjs";
import {nightStalkerKit} from "./night-stalker.mjs";
import {bristlebackKit} from "./bristleback.mjs";
import {clinkzKit} from "./clinkz.mjs";
import {bloodseekerKit} from "./bloodseeker.mjs";
import {jakiroKit} from "./jakiro.mjs";
import {pudgeKit} from "./pudge.mjs";
import {abaddonKit} from "./abaddon.mjs";
import {necrolyteKit} from "./necrolyte.mjs";
import {naturesProphetKit} from "./natures-prophet.mjs";
import {slardarKit} from "./slardar.mjs";
import {facelessVoidKit} from "./faceless-void.mjs";
import {huskarKit} from "./huskar.mjs";
import {lifestealerKit} from "./lifestealer.mjs";
import {pugnaKit} from "./pugna.mjs";
import {weaverKit} from "./weaver.mjs";
import {spiritBreakerKit} from "./spirit-breaker.mjs";
import {templarAssassinKit} from "./templar-assassin.mjs";
import {skywrathMageKit} from "./skywrath-mage.mjs";
import {treantProtectorKit} from "./treant-protector.mjs";
import {disruptorKit} from "./disruptor.mjs";
import {legionCommanderKit} from "./legion-commander.mjs";
import {ancientApparitionKit} from "./ancient-apparition.mjs";
import {nyxAssassinKit} from "./nyx-assassin.mjs";
import {spectreKit} from "./spectre.mjs";
import {kunkkaKit} from "./kunkka.mjs";
import {miranaKit} from "./mirana.mjs";
import {puckKit} from "./puck.mjs";
import {chaosKnightKit} from "./chaos-knight.mjs";
import {enchantressKit} from "./enchantress.mjs";
import {darkSeerKit} from "./dark-seer.mjs";
import {tinyKit} from "./tiny.mjs";
import {gyrocopterKit} from "./gyrocopter.mjs";
import {stormSpiritKit} from "./storm-spirit.mjs";
import {chenKit} from "./chen.mjs";
import {undyingKit} from "./undying.mjs";
import {slarkKit} from "./slark.mjs";
import {batriderKit} from "./batrider.mjs";
import {pitLordKit} from "./pit-lord.mjs";
import {winterWyvernKit} from "./winter-wyvern.mjs";
import {phantomLancerKit} from "./phantom-lancer.mjs";
import {beastmasterKit} from "./beastmaster.mjs";
import {trollWarlordKit} from "./troll-warlord.mjs";
import {keeperOfTheLightKit} from "./keeper-of-the-light.mjs";
import {magnusKit} from "./magnus.mjs";
import {shadowDemonKit} from "./shadow-demon.mjs";
import {lycanKit} from "./lycan.mjs";
import {broodmotherKit} from "./broodmother.mjs";
import {tuskKit} from "./tusk.mjs";
import {medusaKit} from "./medusa.mjs";
import {oracleKit} from "./oracle.mjs";
import {elderTitanKit} from "./elder-titan.mjs";
import {loneDruidKit} from "./lone-druid.mjs";
import {clockwerkKit} from "./clockwerk.mjs";
import {terrorbladeKit} from "./terrorblade.mjs";
import {phoenixKit} from "./phoenix.mjs";
import {timbersawKit} from "./timbersaw.mjs";
import {emberSpiritKit} from "./ember-spirit.mjs";
import {earthSpiritKit} from "./earth-spirit.mjs";
import {enigmaKit} from "./enigma.mjs";
import {invokerKit} from "./invoker.mjs";
import {brewmasterKit} from "./brewmaster.mjs";
import {morphlingKit} from "./morphling.mjs";
import {nagaSirenKit} from "./naga-siren.mjs";
import {techiesKit} from "./techies.mjs";
import {meepoKit} from "./meepo.mjs";
import {visageKit} from "./visage.mjs";
import {alchemistKit} from "./alchemist.mjs";
import {wispKit} from "./wisp.mjs";
import {obsidianDestroyerKit} from "./obsidian-destroyer.mjs";
import {doomKit} from "./doom.mjs";
import {arcWardenKit} from "./arc-warden.mjs";
import {rubickKit} from "./rubick.mjs";
import {powerupVisuals}from "../powerups.mjs";

const kits = {
  sven: svenKit,
  sniper: sniperKit,
  skeletonKing: skeletonKingKit,
  lich: lichKit,
  luna: lunaKit,
  zeus: zeusKit,
  axe: axeKit,
  vengefulSpirit: vengefulSpiritKit,
  lina: linaKit,
  bountyHunter: bountyHunterKit,
  antiMage: antiMageKit,
  phantomAssassin: phantomAssassinKit,
  ursa: ursaKit,
  crystalMaiden: crystalMaidenKit,
  lion: lionKit,
  shadowShaman: shadowShamanKit,
  juggernaut: juggernautKit,
  dazzle: dazzleKit,
  warlock: warlockKit,
  witchDoctor: witchDoctorKit,
  omniknight: omniknightKit,
  centaur: centaurKit,
  shadowFiend: shadowFiendKit,
  leshrac: leshracKit,
  ogreMagi: ogreMagiKit,
  windrunner: windrunnerKit,
  razor: razorKit,
  dragonKnight: dragonKnightKit,
  bane: baneKit,
  drowRanger: drowRangerKit,
  viper: viperKit,
  queenOfPain: queenOfPainKit,
  sandKing: sandKingKit,
  tidehunter: tidehunterKit,
  venomancer: venomancerKit,
  silencer: silencerKit,
  earthshaker: earthshakerKit,
  tinker: tinkerKit,
  riki: rikiKit,
  deathProphet: deathProphetKit,
  nightStalker: nightStalkerKit,
  bristleback: bristlebackKit,
  clinkz: clinkzKit,
  bloodseeker: bloodseekerKit,
  jakiro: jakiroKit,
  pudge: pudgeKit,
  abaddon: abaddonKit,
  necrolyte: necrolyteKit,
  naturesProphet: naturesProphetKit,
  slardar: slardarKit,
  facelessVoid: facelessVoidKit,
  huskar: huskarKit,
  lifestealer: lifestealerKit,
  pugna: pugnaKit,
  weaver: weaverKit,
  spiritBreaker: spiritBreakerKit,
  templarAssassin: templarAssassinKit,
  skywrathMage: skywrathMageKit,
  treantProtector: treantProtectorKit,
  disruptor: disruptorKit,
  legionCommander: legionCommanderKit,
  ancientApparition: ancientApparitionKit,
  nyxAssassin: nyxAssassinKit,
  spectre: spectreKit,
  kunkka: kunkkaKit,
  mirana: miranaKit,
  puck: puckKit,
  chaosKnight: chaosKnightKit,
  enchantress: enchantressKit,
  darkSeer: darkSeerKit,
  tiny: tinyKit,
  gyrocopter: gyrocopterKit,
  stormSpirit: stormSpiritKit,
  chen: chenKit,
  undying: undyingKit,
  slark: slarkKit,
  batrider: batriderKit,
  pitLord: pitLordKit,
  winterWyvern: winterWyvernKit,
  phantomLancer: phantomLancerKit,
  beastmaster: beastmasterKit,
  trollWarlord: trollWarlordKit,
  keeperOfTheLight: keeperOfTheLightKit,
  magnus: magnusKit,
  shadowDemon: shadowDemonKit,
  lycan: lycanKit,
  broodmother: broodmotherKit,
  tusk: tuskKit,
  medusa: medusaKit,
  oracle: oracleKit,
  elderTitan: elderTitanKit,
  loneDruid: loneDruidKit,
  clockwerk: clockwerkKit,
  terrorblade: terrorbladeKit,
  phoenix: phoenixKit,
  timbersaw: timbersawKit,
  emberSpirit: emberSpiritKit,
  earthSpirit: earthSpiritKit,
  enigma: enigmaKit,
  invoker: invokerKit,
  brewmaster: brewmasterKit,
  morphling: morphlingKit,
  nagaSiren: nagaSirenKit,
  techies: techiesKit,
  meepo: meepoKit,
  visage: visageKit,
  alchemist: alchemistKit,
  wisp: wispKit,
  obsidianDestroyer: obsidianDestroyerKit,
  doom: doomKit,
  arcWarden: arcWardenKit,
  rubick: rubickKit,
};
export const heroKeys=Object.freeze(Object.keys(kits));

export function heroKit(key){return kits[key];}

export function broadcastHeroKits(match,hook,...args){
 if(hook==="onSpellEffect"||hook==="onSpellEndCast"||hook==="onAttackStart")match.itemEvent?.(hook,...args);
 const selected=new Set();
 for(const hero of match.players){
  if(!hero||selected.has(hero.key))continue;
  selected.add(hero.key);heroKit(hero.key)?.[hook]?.(match,...args);
 }
}

export function heroVisuals(match){
 return [...match.players.flatMap(hero=>hero?heroKit(hero.key)?.visuals?.(match,hero)??[]:[]),...powerupVisuals(match),...fortifyVisuals(match),...(match.itemVisuals?.()??[])];
}
