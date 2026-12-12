import assert from "node:assert/strict";
import {readFile,writeFile,mkdir} from "node:fs/promises";
import {DotaMatch,ruleVersion} from "../shared/match.mjs";
import {heroes} from "../shared/combat-rules.mjs";
import {heroKit} from "../shared/hero-kits/registry.mjs";
import {encodeOperation,decodeOperation} from "../shared/movement.mjs";

const base=new URL("../../../.local/dota/assets/",import.meta.url);
const out=new URL("../validation/roster-112/",base);
await mkdir(out,{recursive:true});
const report={passed:false,ruleVersion,heroes:[...heroes],cases:[],maximumBytes:0};
const additions=["deathProphet","nightStalker","bristleback","clinkz","bloodseeker","jakiro","pudge","abaddon","necrolyte","naturesProphet","slardar","facelessVoid"];
const next=["huskar","lifestealer","pugna","weaver","spiritBreaker","templarAssassin","skywrathMage","treantProtector","disruptor","legionCommander"];
try{
 const data=JSON.parse(await readFile(new URL("combat.json",base)));
 const manifest=JSON.parse(await readFile(new URL("manifest.json",base)));
 const grid=new Uint8Array(await readFile(new URL(manifest.assets["dota-pathing.bin"].file,base)));
 assert.deepEqual(heroes.slice(37,51),["tinker","riki",...additions]);
 assert.deepEqual(heroes.slice(51,61),next);
 assert.match(data.heroes.huskar.model,/headhunter_v1\.mdx$/i);
 assert.match(data.heroes.huskar.portrait,/headhunter_v1_portrait\.mdx$/i);
 assert.equal(data.abilities.A0QQ.researchHotkey,"B");
 assert.equal(data.abilities.A0QQ.hotkey,"");
 assert.deepEqual([...heroes].sort(),Object.keys(data.heroes).sort());
 for(const key of heroes){
  const hero=data.heroes[key];
  assert(heroKit(key),key);
  assert.equal(hero.abilities.length,4,key);
  for(const ability of hero.abilities)assert(data.abilities[ability],key+" "+ability);
  for(const file of [hero.model,hero.portrait])if(file)assert(manifest.assets[file.toLowerCase()],file);
 }
 const batch71=['ancientApparition', 'nyxAssassin', 'spectre', 'kunkka', 'mirana', 'puck', 'chaosKnight', 'enchantress', 'darkSeer', 'tiny'];
 assert.deepEqual(heroes.slice(61,71),batch71);
 const batch81=['gyrocopter', 'stormSpirit', 'chen', 'undying', 'slark', 'batrider', 'pitLord', 'winterWyvern', 'phantomLancer', 'beastmaster'];
 assert.deepEqual(heroes.slice(71,81),batch81);
 const batch91=['trollWarlord', 'keeperOfTheLight', 'magnus', 'shadowDemon', 'lycan', 'broodmother', 'tusk', 'medusa', 'oracle', 'elderTitan'];
 assert.deepEqual(heroes.slice(81,91),batch91);
 const batch101=['loneDruid', 'clockwerk', 'terrorblade', 'phoenix', 'timbersaw', 'emberSpirit', 'earthSpirit', 'enigma', 'invoker', 'brewmaster'];
 assert.deepEqual(heroes.slice(91,101),batch101);
 const batch111=['morphling', 'nagaSiren', 'techies', 'meepo', 'visage', 'alchemist', 'wisp', 'obsidianDestroyer', 'doom', 'arcWarden'];
 assert.deepEqual(heroes.slice(101,111),batch111);
 const batch112=['rubick'];
 assert.deepEqual(heroes.slice(111,112),batch112);
 const catalog=JSON.parse(await readFile(new URL("../research/hero-catalog.json",base)));
 const sourceIds=Object.keys(catalog.heroes).sort(),runtimeIds=heroes.map(key=>data.heroes[key].id).sort();
 assert.equal(sourceIds.length,112);
 assert.deepEqual(runtimeIds,sourceIds);
 const occupied=new Set(),abilities=new Set();
 for(const key of heroes){
  const hero=data.heroes[key],native=catalog.heroes[hero.id],cell=[hero.tavern,...hero.button].join("/");
  assert(native.taverns.some(tavern=>tavern.type===hero.tavern),key);
  assert.deepEqual(hero.button,native.button,key);
  assert(!occupied.has(cell),key);
  occupied.add(cell);
  assert.deepEqual([...hero.abilities].sort(),[...native.abilities].sort(),key);
  for(const id of hero.abilities)abilities.add(id);
 }
 assert.deepEqual([...abilities].sort(),Object.keys(catalog.abilities).sort());
 report.catalog={heroIds:runtimeIds.length,slots:occupied.size,skills:abilities.size};
 for(const roster of [heroes.slice(0,10),heroes.slice(10,20),heroes.slice(20,30),heroes.slice(30,40),batch111,[...batch112,...batch111.slice(0,9)],batch91,batch101,batch71,batch81,additions.slice(0,10),[...additions.slice(10),"sven","sniper","deathProphet","bloodseeker","clinkz","abaddon","nightStalker","jakiro"],next]){
  const make=()=>new DotaMatch(grid,data,"duel",{playerTeams:[0,0,0,0,0,1,1,1,1,1]});
  const host=make(),peer=make();
  const order=(actor,type,fields={})=>{
   const bytes=encodeOperation({type,actor,sequence:host.sequences[actor]+1,frame:host.frame+1,...fields});
   report.maximumBytes=Math.max(report.maximumBytes,bytes.byteLength);
   assert(bytes.byteLength<=20);
   for(const match of [host,peer]){
    const op=decodeOperation(bytes);
    assert(match.apply(op),roster[actor]+" "+type);
    assert.equal(match.apply(op),false);
   }
  };
  const advance=count=>{
   for(let index=0;index<count;index++){
    host.advance();peer.advance();
    assert.equal(host.checksum(),peer.checksum());
   }
  };
  roster.forEach((key,actor)=>order(actor,"pick",{arg:heroes.indexOf(key)}));
  advance(1);
  assert.equal(host.phase,"playing");
  assert.deepEqual(host.players.map(hero=>hero.key),roster);
  roster.forEach((key,actor)=>order(actor,"learn",{arg:0}));
  advance(1);
  for(const hero of host.players)assert.equal(hero.skills[0],1,hero.key);
  roster.forEach((key,actor)=>order(actor,"move",{x:actor*32,y:512}));
  advance(12);
  peer.restore(JSON.parse(JSON.stringify(host.checkpoint())));
  advance(12);
  roster.forEach((key,actor)=>order(actor,"stop"));
  advance(4);
  report.cases.push({roster,frames:host.frame,checksum:host.checksum()});
 }
 report.passed=true;
}finally{
 await writeFile(new URL("roster.json",out),JSON.stringify(report,null,2)+"\n");
}
