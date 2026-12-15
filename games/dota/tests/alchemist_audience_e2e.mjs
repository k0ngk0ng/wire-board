import assert from "node:assert/strict";
import {mkdir,writeFile}from "node:fs/promises";
import {createRequire}from "node:module";
import {fileURLToPath}from "node:url";

const root=new URL("../../../",import.meta.url),out=new URL(".local/dota/validation/alchemist/",root);
await mkdir(out,{recursive:true});
const require=createRequire(new URL("web/package.json",root));
const bundle=await require("esbuild").build({stdin:{contents:'export {BattleEffects}from "../web/battle-effects.mjs";export {heroKit}from "../shared/hero-kits/registry.mjs";',resolveDir:fileURLToPath(new URL("./",import.meta.url))},platform:"node",format:"esm",write:false,bundle:true,nodePaths:[fileURLToPath(new URL("web/node_modules",root))]});
const {BattleEffects,heroKit}=await import("data:text/javascript;base64,"+Buffer.from(bundle.outputFiles[0].contents).toString("base64"));
const hero={id:8,team:0,actor:2,key:"sven",hp:1000,x:0,y:0};
const match={data:{rules:{}},players:[hero],units:new Map([[hero.id,hero]]),corpses:[],round:1,frame:10,visibleTo:()=>true,vision:{stateAt:()=>2}};
const model="war3mapimported\\unstableconcoctionrangedisplay3.mdx";
const appearance={kind:"attachment",source:hero.id,target:hero.id,skill:1,model,attachment:"origin",sequence:"stand",loop:true,begin:0,until:80,x:0,y:0};
const definitions=[{...appearance,key:"public"},{...appearance,key:"local",audienceActor:2,audienceTeams:[0],observers:false},{...appearance,key:"team",audienceTeams:[0],observers:true},{...appearance,key:"other",audienceTeams:[1],observers:true}];
heroKit(hero.key).visuals=()=>definitions;
const battle={dynamic:new Map([[hero.id,{instance:{visible:true},scale:1}]]),static:new Map(),localActor:2,actor:0,observer:false};
const effects=Object.create(BattleEffects.prototype),empty={sync(){}};
let releases=0;
Object.assign(effects,{world:{battle},attachments:new Map(),skillEffects:new Map(),lightnings:empty,terrainRipples:empty,abilitySplats:empty,nearby:()=>true,spawn:()=>({}),positionStatus:()=>true,release:()=>{releases++;}});
const report={passed:false,scope:"BattleEffects attachment audience routing with a controlled visible unit and renderer callbacks",records:[]};
try{
 for(const [actor,team,observer,expected]of [[2,0,false,["local","public","team"]],[1,0,false,["public","team"]],[6,1,false,["other","public"]],[2,0,false,["local","public","team"]],[-1,0,true,["other","public","team"]]]){
  Object.assign(battle,{localActor:actor,actor:team,observer});
  effects.syncAttachments(match,team);
  const actual=[...effects.attachments.keys()].sort();
  report.records.push({actor,team,observer,actual,expected,releases});
  assert.deepEqual(actual,expected);
 }
 battle.dynamic.get(hero.id).instance.visible=false;
 effects.syncAttachments(match,0);
 assert.equal(effects.attachments.size,0);
 assert(releases>=6);
 report.passed=true;
}finally{
 await writeFile(new URL("audience.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
