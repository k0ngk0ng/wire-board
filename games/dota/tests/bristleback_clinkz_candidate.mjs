import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import {parseArgs} from "node:util";

const base=new URL("../../../.local/dota/",import.meta.url);
const digest=bytes=>createHash("sha256").update(bytes).digest("hex");
const mapSha="326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495";
const jassSha="0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347";
const definitions={
 bristleback:{id:"H008",tavern:"n01P",button:[3,0],abilities:["A0FW","A0GP","A0M3","A0FV"],hotkeys:["G","R","K","W"]},
 clinkz:{id:"E004",tavern:"n005",button:[1,0],abilities:["A030","A2UO","A025","A04Q"],hotkeys:["T","R","W","E"]},
};

export function parseCandidate(defaultIsolated=false){
 const {values,positionals}=parseArgs({allowPositionals:true,options:{
  registered:{type:"boolean"},isolated:{type:"boolean"},"phase-gate":{type:"boolean"},
  combat:{type:"string"},assets:{type:"string"},sha256:{type:"string"},
 }});
 assert(positionals.length<=3&&(!positionals.length||!values.combat&&!values.assets&&!values.sha256),"Supply combat, SHA and assets either by name or position");
 const isolated=values.isolated||defaultIsolated&&!values.registered;
 assert(!(isolated&&values.registered),"Choose either registered or isolated verification");
 const [combat=values.combat,sha256=values.sha256,assets=values.assets]=positionals;
 if(sha256)assert.match(sha256,/^[0-9a-f]{64}$/);
 const directory=assets?pathToFileURL(assets.replace(/\/?$/,"/")):new URL("assets/",base);
 return {isolated,sha256,directory,combat:combat?pathToFileURL(combat):new URL("combat.json",directory)};
}

export async function loadCandidate(options,keys,heroes){
 const {directory,combat,sha256,isolated}=options;
 const [raw,manifestBytes]=await Promise.all([readFile(combat),readFile(new URL("manifest.json",directory))]);
 const data=JSON.parse(raw),manifest=JSON.parse(manifestBytes),combatSha256=digest(raw);
 if(sha256)assert.equal(combatSha256,sha256,"Unexpected combat SHA-256");
 assert.equal(manifest.sources["DotA v6.83d.w3x"],mapSha);
 assert.equal(data.source.mapSha256,mapSha);
 assert.equal(data.source.members["scripts\\war3map.j"].sha256,jassSha);
 async function payload(name){
  const record=manifest.assets[name];
  assert(record,"Missing asset "+name);
  assert.match(record.file,/^[a-f0-9]{64}\.[a-z0-9]+$/);
  const bytes=await readFile(new URL(record.file,directory));
  assert.equal(bytes.length,record.bytes,name);
  assert.equal(digest(bytes),record.sha256,name);
  return bytes;
 }
 const grid=new Uint8Array(await payload("dota-pathing.bin"));
 const input={combat:combat.pathname,combatSha256,pathingSha256:digest(grid),manifestSha256:digest(manifestBytes),heroCount:Object.keys(data.heroes).length,isolatedRegistration:isolated,formal:!isolated,verifiedAssets:{}};
 if(!isolated)assert.deepEqual(Object.keys(data.heroes),heroes,"Registry and combat indices do not match");
 for(const key of keys){
  assert(heroes.includes(key),key+" is not registered");
  if(isolated){
   const candidateBytes=await readFile(new URL("validation/"+key+"/data.json",base));
   const candidate=JSON.parse(candidateBytes);
   data.heroes[key]=candidate.hero;
   Object.assign(data.abilities,candidate.abilities);
   Object.assign(data.summonedUnits??={},candidate.summonedUnits);
   input.candidateSha256=digest(candidateBytes);
  }
  const definition=definitions[key],hero=data.heroes[key];
  assert(hero,"Missing actual "+key+" hero data");
  for(const field of ["id","tavern","button","abilities"])assert.deepEqual(hero[field],definition[field],key+" "+field);
  assert.deepEqual(hero.abilities.map(id=>data.abilities[id].hotkey),definition.hotkeys);
  if(isolated)continue;
  const resources=new Set(data.heroKits[key].resources);
  const critical=[hero.model,hero.portrait,hero.icon,...hero.abilities.flatMap(id=>[data.abilities[id].icon,data.abilities[id].researchIcon])];
  if(key==="clinkz"){
   const arrow=data.abilities.A2UO;
   assert.equal(arrow.castAbility,"AHfa");
   critical.push(hero.projectile,arrow.autocast.activateIcon,arrow.autocast.deactivateIcon,arrow.variants[0].projectile.model);
  }else{
   for(const id of ["e00X","e00E","e02E"])assert.equal(data.summonedUnits[id]?.id,id);
   critical.push(data.abilities.A0FW.acid.projectile.visual.model,data.abilities.A0GP.missile.model,data.abilities.A0FV.aura.buff.model);
  }
  for(const bank of ["Select","Move","Attack","Ready",...key==="clinkz"?["WindWalk"]:[]]){
   const paths=data.sounds[key+bank];
   assert(paths?.length,key+bank);
   critical.push(...paths);
  }
  for(const name of critical)assert(resources.has(name),key+" resource closure missing "+name);
  await Promise.all([...resources].map(payload));
  input.verifiedAssets[key]=resources.size;
 }
 return {data,grid,input};
}
