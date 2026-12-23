import assert from "node:assert/strict";
import {readFile,mkdir,writeFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {inflateSync} from "node:zlib";
import {catalog,ruleVersion} from "../shared/catalog.mjs";

const root=new URL("../../../",import.meta.url),base=new URL(".local/starcraft/assets/",root),out=new URL(".local/starcraft/validation/",root),report={passed:false,ruleVersion,cases:[],errors:[]};await mkdir(out,{recursive:true});
async function pixel(filename,x,y){
 const image=await readFile(new URL(filename,base)),width=image.readUInt32BE(16),parts=[];
 for(let at=8;at<image.length;){const length=image.readUInt32BE(at);if(image.toString("ascii",at+4,at+8)==="IDAT")parts.push(image.subarray(at+8,at+8+length));at+=length+12;}
 const pixels=inflateSync(Buffer.concat(parts)),offset=y*(width*4+1)+1+x*4;assert.equal(pixels[y*(width*4+1)],0);return [...pixels.subarray(offset,offset+4)];
}
async function bounds(filename,frame){
 const image=await readFile(new URL(filename,base)),width=image.readUInt32BE(16),parts=[];
 for(let at=8;at<image.length;){const length=image.readUInt32BE(at);if(image.toString("ascii",at+4,at+8)==="IDAT")parts.push(image.subarray(at+8,at+8+length));at+=length+12;}
 const pixels=inflateSync(Buffer.concat(parts));let left=36,top=34,right=0,bottom=0,count=0;
 for(let y=0;y<34;y++)for(let x=0;x<36;x++){const row=(frame[1]+y)*(width*4+1);assert.equal(pixels[row],0);if(pixels[row+1+(frame[0]+x)*4+3]){left=Math.min(left,x);top=Math.min(top,y);right=Math.max(right,x+1);bottom=Math.max(bottom,y+1);count++;}}
 return {rect:[left,top,right-left,bottom-top],count};
}
try{
 const hud=JSON.parse(await readFile(new URL("hud.json",base))),manifest=JSON.parse(await readFile(new URL("manifest.json",base)));
 assert.equal(hud.version,"1.16.1");assert.equal(hud.executable,"ad6b58b27b8948845ccfa69bcfcc1b10d6aa7a27a371ee3e61453925288c6a46");
 for(const race of ["terran","protoss","zerg"])for(const part of ["left","center","portrait","commands","portrait-frame"]){
  const image=hud.consoles[race][part],file=manifest.files.find(file=>file.path===image);assert(file,race+" "+part);
  const bytes=await readFile(new URL(image,base));assert.equal(createHash("sha256").update(bytes).digest("hex"),file.sha256);
 }
 assert.equal(hud.icons.width,36);assert.equal(hud.icons.height,34);assert.equal(hud.icons.frames.length,390);
 report.iconAlignment=[];
 for(const [icon,expected]of [[0,[2,1,32,31]],[7,[2,1,32,32]],[37,[2,1,32,32]],[64,[2,1,32,31]],[106,[2,1,32,32]],[228,[4,3,27,28]],[229,[4,3,27,28]],[230,[3,3,29,28]],[231,[4,4,28,25]],[234,[7,7,22,20]],[236,[5,4,26,26]],[254,[5,3,26,27]],[255,[4,3,27,28]],[282,[5,3,26,27]],[283,[5,3,26,27]],[286,[4,3,27,27]],[311,[6,6,23,22]]]){
  const actual=await bounds(hud.icons.image,hud.icons.frames[icon]);report.iconAlignment.push({icon,expected,...actual});assert.deepEqual(actual.rect,expected,"Visible command artwork must be centered without stretching: "+icon);
  assert.deepEqual(hud.icons.sourceRects[icon],[0,0,expected[2],expected[3]]);assert.deepEqual(hud.icons.drawRects[icon],expected);
 }
 for(const race of ["terran","protoss","zerg"]){const layout=hud.commandLayouts[race];assert.deepEqual([layout.x,layout.y,layout.width,layout.height],[496,354,144,126]);assert.equal(layout.slots.length,9);for(const [slot,rect]of layout.slots.entries())assert.deepEqual([rect.x,rect.y,rect.width,rect.height],[(race==="zerg"?4:9)+slot%3*46,(race==="zerg"?7:4)+Math.floor(slot/3)*40,36,34]);assert(manifest.observed[layout.source]);}
 assert.equal(hud.wireframe.width,64);assert.equal(hud.wireframe.height,64);assert.equal(hud.wireframe.frames.length,228);
 assert.equal(hud.group.frames.length,131);assert.equal(hud.transport.frames.length,106);
 const move=hud.icons.frames[228],workerWire=hud.wireframe.frames[7];
 assert.deepEqual(await pixel(hud.icons.image,move[0]+14,move[1]+3),[40,24,12,255],"Command palette lookup differs from the original");
 assert.deepEqual(await pixel(hud.wireframe.image,workerWire[0]+27,workerWire[1]+1),[32,144,112,255],"Healthy wireframe palette differs from the original");
 for(const [unit,icon,slot]of [[0,228,0],[0,255,4],[7,234,6],[7,235,7],[11,309,7],[11,312,8],[5,245,6]])assert(hud.buttonSets[unit].some(button=>button.icon===icon&&button.slot===slot),unit+" "+icon);
 assert.equal(hud.buttonSets[8].find(button=>button.icon===252).hotkey,"c");assert.equal(hud.buttonSets[38].find(button=>button.icon===259).hotkey,"u");assert.equal(hud.buttonSets[143].find(button=>button.icon===146).hotkey,"u");
 for(const [unit,menu,kind,slot]of [[7,"basic","command-center",0],[7,"basic","supply-depot",1],[7,"advanced","factory",0],[64,"advanced","stargate",1]]){
  const set=hud.buttonSets[hud.menus[unit][menu]];assert(set.some(button=>button.icon===catalog[kind].id&&button.slot===slot));
 }
 for(const kind of ["marine","scv","probe","zealot","drone","zergling","command-center","nexus","hatchery"]){
  const portrait=hud.portraits[kind];assert(portrait,kind);assert.equal(portrait.width,60);assert.equal(portrait.height,56);assert(portrait.frames.length>1,kind);
  const image=await readFile(new URL(portrait.image,base));assert.equal(image.readUInt32BE(16),portrait.width*4);assert.equal(image.readUInt32BE(20),portrait.height*4);
 }
 for(const name of ["game\\tconsole.pcx","game\\pconsole.pcx","game\\zconsole.pcx","unit\\cmdbtns\\cmdicons.grp","unit\\wirefram\\wirefram.grp","arr\\portdata.dat","arr\\portdata.tbl"])assert(manifest.observed[name],name);
 report.cases=["three-original-console-skins","native-command-and-wireframe-atlases","centered-visible-command-artwork-with-native-size","executable-command-slots-and-build-pages","original-animated-portraits"].map(name=>({name,passed:true}));report.passed=true;
}catch(error){report.errors.push(error.stack);console.error(error.stack);}
await writeFile(new URL("hud-assets.json",out),JSON.stringify(report,null,2)+"\n");if(!report.passed)process.exitCode=1;
