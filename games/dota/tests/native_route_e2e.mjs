import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {existsSync}from "node:fs";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {spawnSync}from "node:child_process";
import {fileURLToPath,pathToFileURL}from "node:url";
import path from "node:path";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {DotaMovement,encodeOperation,decodeOperation}from "../shared/movement.mjs";

const root=fileURLToPath(new URL("../../../",import.meta.url));
const base=path.join(root,".local","dota");
const out=path.join(base,"validation","native-route");
const asset=name=>readFile(path.join(base,"assets",name));
const result=name=>path.join(out,name);
const sha=data=>createHash("sha256").update(data).digest("hex");
const cases=[];
const manifest=JSON.parse(await asset("manifest.json"));
const source=await asset(manifest.assets["dota-pathing.bin"].file);
const combat=await asset("combat.json"),data=JSON.parse(combat);
const copy=new Uint8Array(source),movement=new DotaMovement(copy);
const cell=(x,y)=>(y+256)*512+x+256;
const fixed=point=>point.map(value=>Math.round(value*256));
const edits=[];
let grid="map",reset=true;
for(const directory of ["tmp","build","modules","path","home","tests"])await mkdir(result(directory),{recursive:true});
assert.equal(typeof globalThis.dotaFindRoute,"undefined");
assert(!DotaMovement.nativeRoute);
assert.equal(sha(source),manifest.assets["dota-pathing.bin"].sha256);
function selectGrid(key){
 grid=key;
 reset=true;
 edits.length=0;
 if(key==="map")movement.cells.set(source.subarray(16));
 else movement.cells.fill(key==="solid"?2:0);
 movement.clearance.fill(0);
}
function edit(index,mask){
 assert(index>=0&&index<movement.cells.length);
 movement.cells[index]=mask;
 edits.push([index,mask]);
}
function run(group,name,start,point){
 if(edits.length)movement.clearance.fill(0);
 const [x,y]=point.map(Math.round);
 assert([x,y,...start].every(Number.isSafeInteger));
 [movement.x,movement.y]=start;
 const precise=movement.walkable(x,y);
 const center=movement.freeCell(Math.floor(x/32)+256,Math.floor(y/32)+256);
 const now=process.hrtime.bigint(),route=movement.findRoute(x,y);
 const durationUs=Number((process.hrtime.bigint()-now)/1000n);
 const row={group,name,grid,reset,edits:edits.splice(0),startX:start[0],startY:start[1],x,y,precise,center,route,durationUs};
 cases.push(row);
 reset=false;
 return row;
}
const playerTeams=[0,0,0,0,0,1,1,1,1,1];
const opening=DotaMatch.open(new Uint8Array(source),data,"duel",{selection:"ap",playerTeams});
const waveAt=opening.draft.opening.waveAt;
opening.advance(waveAt-4);
for(let actor=0;actor<playerTeams.length;actor++){
 const pick=encodeOperation({actor,type:"pick",arg:actor,sequence:1,frame:opening.frame+2});
 assert(opening.apply(decodeOperation(pick)));
}
opening.advance(4);
assert.equal(opening.wave,1);
assert(opening.players.every(Boolean));
const wave=[...opening.units.values()].filter(unit=>unit.kind==="creep"&&unit.hp>0);
assert.equal(wave.length,24);
const river=opening.vision.height(-500*256,-920*256);
for(const unit of wave){
 const team=unit.team===0?"sentinel":"scourge";
 const record=data.lanes[unit.lane][team];
 assert(opening.vision.height(unit.x,unit.y)>river);
 const sample=run("wave",team+"-"+unit.lane+"-"+unit.id,[unit.x,unit.y],record.waypoints[0]);
 assert(sample.route.length>0);
}
opening.advance();
for(const unit of wave){
 const reference=cases.find(row=>row.name.endsWith("-"+unit.id));
 assert(reference);
 assert.deepEqual(unit.route.at(-1),reference.route.at(-1));
}
for(const team of ["sentinel","scourge"])for(const lane of ["top","middle","bottom"]){
 const record=data.lanes[lane][team],name=team+"-"+lane;
 const [x,y]=fixed(record.spawn);
 const starts=[[x,y],[x+8192,y],[x,y+8192],fixed(record.rangedSpawn)];
 for(const [index,start]of starts.entries())run("offsets",name+"-"+index,start,record.waypoints[0]);
 run("turn",name+"-enemy-base",fixed(record.waypoints[0]),record.waypoints[1]);
}
for(const [index,building]of data.structures.entries()){
 if(building.role!=="tower"&&building.role!=="ancient")continue;
 const [x,y]=building.xy;
 run("map-structures",building.id,fixed([Math.trunc(x/2),Math.trunc(y/2)]),[x,y]);
 if(index===0)assert(!movement.walkable(x,y));
}
for(let i=0;i<36;i++){
 const start=fixed([-4738+i*4,-5340+i*13]);
 run("moving","cross-river-"+i,[start[0]+i,start[1]-i],[-1850+i*91,-720+i*39]);
}
for(const [i,unit]of data.structures.filter(row=>row.role==="baseBuilding").entries()){
 const [x,y]=unit.xy,start=fixed([x+512,y+256]);
 run("map-changes","building-"+i+"-closed",start,[x,y]);
 for(const [index,mask]of unit.pathingCells)edit(index,movement.cells[index]&~mask);
 const open=run("map-changes","building-"+i+"-opened",start,[x,y]);
 assert(open.precise);
 for(const [index]of unit.pathingCells)edit(index,source[index+16]);
}
run("map-changes","restore-last",fixed([-4752,-5344]),[-562,-652]);
assert.deepEqual(movement.cells,new Uint8Array(source.subarray(16)));
let seed=814923;
function random(maximum){
 seed=(Math.imul(1664525,seed)+1013904223)>>>0;
 return seed%maximum;
}
for(let i=0;i<32;i++){
 const x=random(3900000)-1950000,y=random(3900000)-1950000;
 run("random-map","seeded-"+i,[x,y],[random(16384)-8192,random(16384)-8192]);
}
selectGrid("clear");
for(const [index,x]of [-8193,-8192,-8169,-8168,-8167,8167,8168,8169,8191,8192,8193].entries()){
 const y=16;
 run("rim","x-"+index,fixed([x<0?-7952:7952,y]),[x,y]);
 run("rim","y-"+index,fixed([y,x<0?-7952:7952]),[y,x]);
}
for(const x of [-8192,8191])for(const y of [-8192,8191])run("rim","corner-"+x+"-"+y,fixed([x,y]),[x,y]);
for(const n of [-8193,-8192,-8191,-1,0,1,8191,8192,8193]){
 run("fixed-boundaries","start-x-"+n,[n,-1],[128,71]);
 run("fixed-boundaries","start-y-"+n,[1,n],[-128,-71]);
}
assert.deepEqual(run("same","same-cell",fixed([-11,-22]),[-26,-29]).route,[fixed([-26,-29])]);
edit(cell(1,0),2);
for(const x of [7,8,9]){
 const row=run("endpoint","adjacent-"+x,fixed([-400,16]),[x,16]);
 assert.equal(row.precise,x<=8);
 if(row.precise){
  assert(!row.center);
  assert.deepEqual(row.route.at(-1),fixed([x,16]));
 }
}
edit(cell(1,0),0);
edit(cell(1,1),2);
const tie=run("endpoint","stable-equal-distance",fixed([-272,-272]),[4,4]);
assert(tie.precise&&!tie.center);
assert.deepEqual(tie.route.slice(-2),[fixed([16,-16]),fixed([4,4])]);
edit(cell(1,1),0);
edit(cell(-2,-2),2);
const negative=run("endpoint","negative-entry",fixed([144,144]),[-4,-4]);
assert(negative.precise&&!negative.center);
for(let j=-7;j<=7;j++){
 edit(cell(-1,j),2);
 edit(cell(2,j),2);
}
const narrow=run("endpoint","isolated-exact-destination",fixed([480,16]),[32,16]);
assert(narrow.precise&&!narrow.center);
assert.deepEqual(narrow.route,[]);
selectGrid("clear");
const symmetric=fixed([-368,16]);
for(let j=-5;j<=5;j++)edit(cell(0,j),10);
const upper=run("heap","equal-cost-detour",symmetric,[400,16]);
assert(upper.route.length>0);
for(let j=6;j<16;j++)edit(cell(0,j),2);
run("heap","changed-detour",symmetric,[400,16]);
for(let j=-5;j<16;j++)edit(cell(0,j),0);
const direct=run("heap","restored-direct",symmetric,[400,16]);
assert(upper.route.some(point=>point[1]!==16*256));
assert(direct.route.every(point=>point[1]===16*256));
for(let i=0;i<24;i++){
 const index=cell(-2+i%6,0);
 edit(index,i%2===0?2:0);
 run("dynamic","same-slice-"+i,fixed([-288,16]),[8+i,16]);
}
selectGrid("clear");
for(let i=-256;i<256;i++)edit(cell(0,i),2);
assert.deepEqual(run("search-limit","split-walkable-half",fixed([-512,16]),[512,16]).route,[]);
selectGrid("solid");
for(let i=11;i<=13;i++)for(let j=-1;j<=1;j++)edit(cell(i,j),0);
assert.deepEqual(run("endpoint","ring-12",fixed([400,16]),[16,16]).route,[fixed([400,16])]);
for(let j=-1;j<=1;j++)edit(cell(11,j),2);
for(let j=-1;j<=1;j++)edit(cell(14,j),0);
assert.deepEqual(run("endpoint","ring-13",fixed([432,16]),[16,16]).route,[]);
selectGrid("solid");
for(let j=-3;j<=-1;j++)for(let i=-3;i<=-1;i++)edit(cell(i,j),0);
for(let j=-2;j<=0;j++)for(let i=-2;i<=0;i++)edit(cell(i,j),0);
assert.deepEqual(run("corner","blocked-diagonal",fixed([-48,-48]),[-16,-16]).route,[]);
selectGrid("map");
const again=run("map-changes","original-restored",[cases[0].startX,cases[0].startY],[cases[0].x,cases[0].y]);
assert.deepEqual(again.route,cases[0].route);
const groups={};
for(const row of cases)groups[row.group]=(groups[row.group]??0)+1;
const summary={implementation:"DotaMovement.findRoute",ruleVersion,playerTeams,waveAt,gridFile:manifest.assets["dota-pathing.bin"].file,gridSha256:sha(source),combatSha256:sha(combat),movementSha256:sha(await readFile(path.join(root,"games/dota/shared/movement.mjs"))),groups,cases:cases.length,points:cases.reduce((n,row)=>n+row.route.length,0),routesSha256:sha(JSON.stringify(cases.map(row=>row.route))),waveUs:cases.filter(row=>row.group==="wave").reduce((sum,row)=>sum+row.durationUs,0)};
await writeFile(result("reference.json"),JSON.stringify({summary,cases})+"\n");
console.log(JSON.stringify(summary));
if(!process.argv.includes("--reference-only")){
 const local=path.join(base,"cache/go-mod/cache/download");
 const env={...process.env,GOENV:"off",GOWORK:"off",GOSUMDB:"off",GOTOOLCHAIN:"local",GOFLAGS:"-mod=readonly -buildvcs=false",GOCACHE:result("build"),GOMODCACHE:result("modules"),GOPATH:result("path"),GOTMPDIR:result("tmp"),TMPDIR:result("tmp"),HOME:result("home"),GOTELEMETRY:"off"};
 if(existsSync(local))env.GOPROXY=pathToFileURL(local).href+","+(process.env.GOPROXY??"https://proxy.golang.org");
 const flags=process.argv.includes("--race")?["-race"]:[];
 env.DOTA_ROUTE_PROFILE=process.argv.includes("--profile")?"1":"0";
 env.DOTA_ROUTE_RACE=flags.length?"1":"0";
 env.DOTA_ROUTE_REFERENCE="fresh";
 const inputs=["games/dota/server/route.go","games/dota/server/route_e2e_test.go"].filter(file=>existsSync(path.join(root,file)));
 const response=spawnSync("go",["test",...flags,"-count=1","-run","^TestNativeRoute","-v",...inputs],{env,cwd:root,encoding:"utf8",timeout:180000});
 await writeFile(result(flags.length?"race.log":"go.log"),response.stdout+response.stderr);
 process.stdout.write(response.stdout);
 process.stderr.write(response.stderr);
 if(response.error)throw response.error;
 assert.equal(response.status,0);
}
