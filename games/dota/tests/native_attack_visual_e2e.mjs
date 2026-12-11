import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {spawnSync}from "node:child_process";
import {createRequire}from "node:module";
import vm from "node:vm";

if(!process.execArgv.includes("--experimental-vm-modules")){const result=spawnSync(process.execPath,["--experimental-vm-modules",...process.execArgv,...process.argv.slice(1)],{stdio:"inherit"});process.exit(result.status??1);}
const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/combat-framework/",base);await mkdir(out,{recursive:true});
const report={passed:false,scope:"Actual BattleEffects flight and impact methods with original missile paths and isolated model allocation; no pixels or native Warcraft runtime observed",cases:[],nativeRuntimeObserved:false,pixelsObserved:false};await writeFile(new URL("native-attack-visual.json",out),JSON.stringify(report));
try{
 const three=createRequire(new URL("../../../web/package.json",import.meta.url))("three"),original=JSON.parse(await readFile(new URL("assets/combat.json",base))),source=await readFile(new URL("../web/battle-effects.mjs",import.meta.url),"utf8"),context=vm.createContext({performance,Map,Set,Math,Number,RegExp}),imports={"./effect-emitters.mjs":{EffectEmitters:class{}},"../shared/navigation.mjs":{fixed:256},three,"../shared/hero-kits/registry.mjs":{heroVisuals:()=>[]},"./lightning.mjs":{NativeLightning:class{}},"../shared/ability-commands.mjs":{abilityCommand:()=>({abilityId:"fixture"})},"./terrain-ripples.mjs":{TerrainRipples:class{}},"./model-attachments.mjs":{nativeModelTree:instance=>[instance]}};report.threeRevision=three.REVISION;
 const module=new vm.SourceTextModule(source,{context});await module.link(async name=>{const value=imports[name];assert(value,"Unexpected renderer dependency "+name);return new vm.SyntheticModule(Object.keys(value),function(){for(const [key,item]of Object.entries(value))this.setExport(key,item);},{context});});await module.evaluate();
 function fixture(effect,ability={}){
  const paths=[],bursts=[],source={id:1,kind:"hero",key:"sniper",team:0,x:0,y:0,facing:0},target={id:2,kind:"hero",key:"sven",team:1,x:100*256,y:0,facing:0},melee={...original.heroes.sven,projectile:null},match={frame:1,round:1,players:[],units:new Map([[1,source],[2,target]]),effects:[effect],visibleTo(){return true;},blueprint(unit){return unit===source?melee:original.heroes.sven;}};
  const effects=Object.create(module.namespace.BattleEffects.prototype);Object.assign(effects,{data:{abilities:{fixture:ability}},world:{battle:{static:new Map(),dynamic:new Map()},height:()=>0,camera:{},models:{load:()=>({model:{sequences:[{name:"Death",interval:[0,100]}]}})}},flights:new Map(),frame:0,team:0,nearby:()=>true,syncStatuses(){},syncAttachments(){},observe(){},release(){},spawn(path,team,sequence,oneShot,scale){paths.push({path,scale});return {source:{model:{sequences:[{name:"Stand",interval:[0,100]}]}},sequenceIndex:0,elapsed:0,position:{x:0,y:0,z:0,set(x,y,z){Object.assign(this,{x,y,z});}},rotation:{},updateAnimation(){}};},burst(...args){bursts.push(args);}});return {effects,match,paths,bursts};
 }
 {
  const path=original.heroes.luna.projectile,captured={model:path,speed:1500,arcBasisPoints:1500,launchX:10,launchY:20,launchZ:150,impactZ:70,scale:"1.5"},shot={kind:"attack",source:1,target:2,x:0,y:0,begin:1,at:11,projectile:captured},{effects,match,paths,bursts}=fixture(shot);effects.sync(match,0);assert.equal(paths.length,1);assert.equal(paths[0].path,path);assert.equal(Number(paths[0].scale),1.5);const flight=[...effects.flights.values()][0];assert.equal(flight.mesh.position.x,10);assert.equal(flight.mesh.position.y,20);assert.equal(flight.mesh.position.z,150);assert.equal(flight.launchZ,150);assert.equal(flight.impactZ,70);assert.equal(flight.arc,0.15);match.frame++;effects.sync(match,0);assert.equal(paths.length,1);assert.equal(flight.path,path);effects.event({kind:"attackImpact",source:1,target:2,model:path,x:100,y:0,height:70,scale:"1.5",team:0},match);assert.equal(bursts[0][0],path);assert.equal(bursts[0][3],70);assert.equal(Number(bursts[0][7]),1.5);report.cases.push("captured-original-attack-model-offset-height-scale-arc-and-impact-survive-current-melee-source-definition");
 }
 {
  const path=original.heroes.luna.projectile,{effects,match}=fixture({kind:"attack",source:1,target:2,x:0,y:0,begin:1,at:11,projectile:{model:path,speed:1500,launchX:10,launchY:0,launchZ:60,impactZ:60,facingMilliRadians:1571}});effects.sync(match,0);const flight=[...effects.flights.values()][0];assert.equal(flight.mesh.position.x,10*Math.cos(1.571));assert.equal(flight.mesh.position.y,10*Math.sin(1.571));report.cases.push("captured-firing-facing-retains-original-launch-offset-after-source-turns-before-first-render");
 }
 {
  const path=original.heroes.luna.projectile,{effects,match,paths,bursts}=fixture({kind:"spell",source:1,target:2,skill:0,x:0,y:0,begin:1,at:11},{projectile:{model:path},arcBasisPoints:1000,flight:{height:60,scale:1}});effects.sync(match,0);assert.equal(paths[0].path,path);effects.event({kind:"impact",source:1,target:2,skill:0,x:100,y:0},match);assert.equal(bursts[0][0],path);report.cases.push("original-spell-projectile-object-model-fallback-is-always-a-model-path-for-flight-and-impact");
 }
 {
  const {effects,match,paths}=fixture({kind:"spell",source:1,target:2,skill:0,x:0,y:0,begin:1,at:11,projectile:{model:null,speed:1500}},{projectile:original.heroes.luna.projectile});effects.sync(match,0);assert.equal(paths.length,0);report.cases.push("captured-explicit-null-missile-remains-model-free-after-current-ability-gains-a-model");
 }
 {
  const path=original.heroes.sniper.projectile,captured=original.heroes.luna.projectile,{effects,match,paths}=fixture({kind:"spell",source:1,target:2,skill:0,x:0,y:0,begin:1,at:11,projectile:{model:captured,speed:1500,arcBasisPoints:1500,launchX:4,launchY:5,launchZ:160,impactZ:62,scale:"1.2"}},{projectile:path,flight:{height:60,scale:1}});effects.sync(match,0);assert.equal(paths[0].path,captured);const flight=[...effects.flights.values()][0];assert.equal(flight.launchZ,160);assert.equal(flight.impactZ,62);assert.equal(flight.arc,0.15);assert.equal(flight.mesh.position.x,4);assert.equal(flight.mesh.position.y,5);report.cases.push("captured-spell-descriptor-precedes-current-ability-model-flight-height-and-arc");
 }
 report.passed=true;
}finally{await writeFile(new URL("native-attack-visual.json",out),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
