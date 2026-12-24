import {catalog,fixedScale,attackWeapon} from "../shared/catalog.mjs";
import {researchCatalog,combatUpgradeLevel,upgradeLevel} from "../shared/research.mjs";
import {energyMaximum} from "../shared/abilities.mjs";
import {spellCatalog} from "../shared/spells.mjs";
import "./hud.css";

export class ClassicHud{
 static async create(root,images,data,map){
  const backgrounds={};
  for(const parts of Object.values(data.consoles))for(const filename of Object.values(parts)){
   const source=images[filename];if(!source?.complete||!source.naturalWidth)throw Error("控制台素材初始化失败");const canvas=document.createElement("canvas");canvas.width=source.naturalWidth;canvas.height=source.naturalHeight;canvas.getContext("2d").drawImage(source,0,0);backgrounds[filename]=canvas.toDataURL("image/png");
  }
  return new ClassicHud(root,images,data,map,backgrounds);
 }
 constructor(root,images,data,map,backgrounds){
  this.root=root;this.images=images;this.data=data;this.map=map;this.backgrounds=backgrounds;this.race="";this.statsKey="";
  this.grid=root.querySelector(".sc-command-grid");this.tooltip=root.querySelector(".sc-command-tooltip");this.wire=root.querySelector(".sc-wireframe");this.portrait=root.querySelector(".sc-portrait");this.stats=root.querySelector(".sc-unit-stats");
  this.productionLabel=document.createElement("div");this.productionLabel.className="sc-production-label";this.productionBar=document.createElement("div");this.productionBar.className="sc-production-track";this.productionBar.setAttribute("role","progressbar");this.productionBar.setAttribute("aria-valuemin","0");this.productionBar.setAttribute("aria-valuemax","1000");this.productionBar.hidden=true;this.productionFill=document.createElement("span");this.productionFill.className="sc-production-fill";this.productionBar.append(this.productionFill);root.querySelector(".sc-production").replaceChildren(this.productionLabel,this.productionBar);
  this.hp=document.createElement("span");this.hp.className="sc-hitpoints";this.shields=document.createElement("span");this.shields.className="sc-shields";this.energy=document.createElement("span");this.energy.className="sc-energy";root.querySelector(".sc-unit-health").replaceChildren(this.shields,this.hp,this.energy);
  root.classList.add("sc-classic");this.enableCommands();this.resize();
 }
 enableCommands(){
  this.commandPointers=new Set();this.commandPress=null;this.commandRelease=null;this.commandTouch=false;this.commandRuns=new WeakMap();this.commandEpoch=0;
  const release=()=>this.releaseCommands();
  const pointer=event=>{
   if(event.pointerType==="mouse"){if(event.type==="pointerdown"){this.commandTouch=false;this.releaseCommands();}return;}
   const target=event.target.closest?.("[data-sc-command]"),button=target&&this.grid.contains(target)?target:null;
   if(event.type==="pointerdown"){
    this.commandRelease=null;
    this.commandPointers.add(event.pointerId);if(button)this.commandTouch=true;
    this.commandPress=this.commandPointers.size===1&&event.isPrimary&&event.button===0&&button&&!button.disabled?{id:event.pointerId,button,x:Math.round(event.clientX*64),y:Math.round(event.clientY*64),valid:true,epoch:this.commandEpoch}:null;return;
   }
   const press=this.commandPress;
   if(press?.id===event.pointerId){
    const dx=Math.round(event.clientX*64)-press.x,dy=Math.round(event.clientY*64)-press.y;
    if(!press.button.isConnected||press.button.disabled||!this.grid.contains(press.button)||document.elementFromPoint(event.clientX,event.clientY)?.closest("[data-sc-command]")!==press.button||dx*dx+dy*dy>512*512)press.valid=false;
    if(["pointerup","pointercancel","lostpointercapture"].includes(event.type)){
     this.commandPress=null;const execute=event.type==="pointerup"&&press.valid&&this.commandPointers.size===1;this.commandPointers.delete(event.pointerId);this.commandRelease=execute?press:null;return;
    }
   }
   if(["pointerup","pointercancel","lostpointercapture"].includes(event.type))this.commandPointers.delete(event.pointerId);
  };
  for(const type of ["pointerdown","pointermove","pointerup","pointercancel","lostpointercapture"])document.addEventListener(type,pointer,{capture:true});
  document.addEventListener("pointerup",event=>{const press=this.commandRelease;if(press?.id!==event.pointerId)return;this.commandRelease=null;if(press.epoch===this.commandEpoch&&!event.defaultPrevented&&press.button.isConnected&&!press.button.disabled&&this.grid.contains(press.button))this.commandRuns.get(press.button)?.(event);});
  window.addEventListener("blur",release);document.addEventListener("visibilitychange",release);document.addEventListener("fullscreenchange",release);
 }
 releaseCommands(){this.commandPointers?.clear();this.commandPress=null;this.commandRelease=null;this.commandEpoch=(this.commandEpoch??0)+1;}
 resize(){
  if(!this.root.dataset.scInput)this.root.dataset.scInput=navigator.maxTouchPoints>0?"touch":"mouse";
  const compact=this.root.clientWidth<=700,header=this.root.querySelector(".sc-top").clientHeight,scale=compact||this.root.clientHeight<=480?1.1:Math.max(1.2,Math.floor(Math.min(this.root.clientWidth/640,(this.root.clientHeight-header)/480)*20)/20),mapScale=this.root.clientWidth<=360?.48:compact?.64:scale;
  this.root.style.setProperty("--sc-ui-scale",String(scale));this.root.style.setProperty("--sc-map-scale",String(mapScale));
  const minimap=this.root.querySelector(".sc-minimap"),factor=128/Math.max(this.map.width,this.map.height),width=this.map.width*factor,height=this.map.height*factor;
  minimap.style.width=width*mapScale+"px";minimap.style.height=height*mapScale+"px";minimap.style.left=(6+(128-width)/2)*mapScale+"px";minimap.style.bottom=(2+(128-height)/2)*mapScale+"px";
 }
 production(label,remaining,total){
  this.productionLabel.textContent=label;const active=Number.isSafeInteger(remaining)&&Number.isSafeInteger(total)&&total>0;this.productionBar.hidden=!active;
  if(active){const value=Math.max(0,Math.min(1000,Math.floor((total-remaining)*1000/total)));this.productionBar.setAttribute("aria-label",label);this.productionBar.setAttribute("aria-valuenow",String(value));this.productionFill.style.width=value/10+"%";}
 }
 skin(race){
  if(this.race===race)return;this.race=race;this.root.dataset.scHudRace=race;
  for(const [part,filename]of Object.entries(this.data.consoles[race]))this.root.style.setProperty("--sc-hud-"+part,'url("'+this.backgrounds[filename]+'")');
  this.root.querySelector(".sc-minimap-panel").dataset.scHudImage=this.data.consoles[race].left;
 }
 frame(canvas,atlas,index){
  if(canvas.width!==atlas.width||canvas.height!==atlas.height){canvas.width=atlas.width;canvas.height=atlas.height;}
  const brush=canvas.getContext("2d");brush.clearRect(0,0,canvas.width,canvas.height);brush.imageSmoothingEnabled=false;
  const coordinates=atlas.frames[index];if(!coordinates)return;
  brush.drawImage(this.images[atlas.image],coordinates[0],coordinates[1],atlas.width,atlas.height,0,0,atlas.width,atlas.height);
 }
 unitIcon(kind,transport=false){
  const canvas=document.createElement("canvas"),id=catalog[kind].id,preferred=transport?this.data.transport:this.data.group,atlas=preferred.frames[id]?preferred:this.data.wireframe;
  canvas.className="sc-selection-icon";this.frame(canvas,atlas,id);return canvas;
 }
 begin(units,menu){
  this.units=units;const leading=units.find(unit=>unit.kind==="larva")??units[0];this.unit=leading;this.table=leading?catalog[leading.kind].id:0;
  if(menu)this.table=this.data.menus[this.table]?.[menu]??this.table;
  this.grid.replaceChildren();this.occupied=new Set();this.tooltip.hidden=true;
  const layout=this.data.commandLayouts[this.race];
  for(let slot=0;slot<9;slot++){const rect=layout.slots[slot],cell=document.createElement("div");cell.className="sc-command-slot";cell.dataset.scSlot=slot;cell.style.left="calc("+(layout.x+rect.x-492-5)+"px*var(--sc-ui-scale))";cell.style.bottom="calc("+(480-layout.y-rect.y-rect.height-3)+"px*var(--sc-ui-scale))";this.grid.append(cell);}
 }
 button(label,command,caption,run,hotkey){
  const icons={move:228,patrol:254,rally:286,lift:282,land:283,stop:229,attack:230,hold:255,gather:231,repair:232,recharge:308,"nuclear-strike":311,"nydus-exit":134,"return-cargo":233,"select-larvae":35,load:309,unload:312,cancel:236,"cancel-mode":236,"cancel-build":236,cloak:this.units.some(unit=>unit.cloaked)?253:252,burrow:this.units.every(unit=>unit.burrowed)?260:259};
  const defaults={move:0,patrol:3,rally:5,lift:8,land:8,stop:1,attack:2,hold:4,gather:4,repair:3,recharge:0,"nuclear-strike":8,"nydus-exit":0,"return-cargo":5,"select-larvae":0,load:7,unload:8,cancel:8,"cancel-mode":8,"cancel-build":8,cloak:6,burrow:8};
  let icon=icons[command],slot=defaults[command],argument;
  if(command==="basic-build"||command==="advanced-build"){
   slot=command==="basic-build"?6:7;icon=this.data.buttonSets[this.table]?.find(button=>button.slot===slot&&button.argument>=228)?.icon;
  }else if(command==="siege"){icon=this.units.every(unit=>unit.kind==="siege-tank-deployed")?246:245;slot=6;}
  else if(command.startsWith("merge-")){const spec=catalog[command.slice(6)];icon=spec.id;argument=spec.id;}
  else if(command.startsWith("cast-")){const spec=spellCatalog[command.slice(5)];icon=spec.commandIcon??spec.icon;argument=spec.id;}
  else for(const prefix of ["train-","build-","addon-","morph-","research-"])if(command.startsWith(prefix)){
   const kind=command.slice(prefix.length),spec=prefix==="research-"?researchCatalog[kind]:catalog[kind];icon=prefix==="research-"?spec.commandIcon??spec.icon:spec.id;argument=spec.id;break;
  }
  const records=this.data.buttonSets[this.table]??[],record=records.find(button=>button.icon===icon&&(argument===undefined||button.argument===argument))??records.find(button=>button.icon===icon);
  if(record)slot=record.slot;
  if(slot===undefined||this.occupied.has(slot))slot=Array.from({length:9},(value,index)=>index).find(index=>!this.occupied.has(index));
  if(slot===undefined)return;
  this.occupied.add(slot);const button=document.createElement("button");button.dataset.scCommand=command;button.dataset.scIcon=icon??236;button.dataset.scSlot=slot;button.setAttribute("aria-label",label);
  const key=(record?.hotkey??hotkey??(/^[A-Z]$/.test(caption)?caption:null))?.toUpperCase(),description=label+(key?" ("+key+")":"")+(caption&&!/^[A-Z]$/.test(caption)?" · "+caption:"");if(key){button.dataset.scHotkey=key.toLowerCase();button.setAttribute("aria-keyshortcuts",key);}button.setAttribute("aria-description",description);
  const canvas=document.createElement("canvas");canvas.className="sc-command-icon";this.frame(canvas,this.data.icons,icon??236);button.append(canvas);
  const show=()=>{this.tooltip.textContent=description;this.tooltip.hidden=false;};button.addEventListener("pointerenter",show);button.addEventListener("focus",show);button.addEventListener("pointerleave",()=>{this.tooltip.hidden=true;});button.addEventListener("blur",()=>{this.tooltip.hidden=true;});this.commandRuns.set(button,run);button.onclick=event=>{if(event.detail!==0&&(this.commandTouch||event.pointerType&&event.pointerType!=="mouse"||event.sourceCapabilities?.firesTouchEvents))return;return run(event);};this.grid.children[slot].append(button);
 }
 update(game,units,cargo,actor=0){
  this.skin(game.players[actor].race);const unit=units[0],single=units.length===1;this.root.dataset.scSelection=units.length>1?"group":unit?"single":"empty";this.root.dataset.scCargo=String(cargo.length>0);
  this.root.querySelector(".sc-unit-title").textContent=single?catalog[unit.kind].label:"";
  this.hp.textContent=single?["mineral","geyser"].includes(unit.kind)?"剩余 "+unit.amount:Math.ceil(unit.hp/fixedScale)+" / "+catalog[unit.kind].hp:"";
  this.shields.hidden=!single||!catalog[unit.kind].shields;this.shields.textContent=single&&catalog[unit.kind].shields?Math.ceil(unit.shields/fixedScale)+" / "+catalog[unit.kind].shields:"";
  const energy=single&&unit.actor===actor&&catalog[unit.kind].hasEnergy;this.energy.hidden=!energy;this.energy.textContent=energy?Math.floor(unit.energy/fixedScale)+" / "+Math.floor(energyMaximum(game,unit)/fixedScale):"";this.root.style.setProperty("--sc-health-lines",String(single?1+Number(Boolean(catalog[unit.kind].shields))+Number(Boolean(energy)):1));this.root.dataset.scEnergy=String(Boolean(energy));
  if(single)this.frame(this.wire,this.data.wireframe,catalog[unit.kind].id);else this.wire.getContext("2d").clearRect(0,0,this.wire.width,this.wire.height);
  const portrait=unit?this.data.portraits[unit.kind]:null,brush=this.portrait.getContext("2d");brush.clearRect(0,0,this.portrait.width,this.portrait.height);
  if(portrait){const index=Math.floor(performance.now()*portrait.fpsNumerator/(1000*portrait.fpsDenominator))%portrait.frames.length;this.frame(this.portrait,portrait,index);}
  const stats=[];
  if(single&&unit.actor>=0&&!cargo.length){
   const spec=catalog[unit.kind];
   for(const weapon of [attackWeapon(unit.kind,"marine"),attackWeapon(unit.kind,"wraith")].filter((weapon,index,array)=>weapon&&array.findIndex(other=>other?.id===weapon.id)===index)){
    const damage=weapon.damage+weapon.bonus*combatUpgradeLevel(game,unit.actor,weapon.upgrade),hits=weapon.hits*weapon.factor;stats.push({icon:weapon.icon,value:damage+(hits>1?"×"+hits:"")});
   }
   const armor=researchCatalog[Object.keys(researchCatalog).find(kind=>researchCatalog[kind].type!=="technology"&&researchCatalog[kind].id===spec.armorUpgrade)];
   if(armor)stats.push({icon:armor.icon,value:spec.armor+combatUpgradeLevel(game,unit.actor,spec.armorUpgrade)+(unit.kind==="ultralisk"&&upgradeLevel(game,unit.actor,"chitinous-plating")?2:0)});
   if(spec.shields)stats.push({icon:researchCatalog["plasma-shields"].icon,value:upgradeLevel(game,unit.actor,"plasma-shields")});
   if(unit.kind==="vulture"&&upgradeLevel(game,unit.actor,"spider-mines"))stats.push({icon:243,value:unit.mines});
   if(unit.acidSpores.length)stats.push({icon:catalog.devourer.airWeapon.icon,value:unit.acidSpores.length});
  }
  const key=JSON.stringify(stats);if(key!==this.statsKey){this.statsKey=key;this.stats.replaceChildren();for(const stat of stats){const item=document.createElement("div");item.className="sc-stat";const canvas=document.createElement("canvas");this.frame(canvas,this.data.icons,stat.icon);const value=document.createElement("span");value.textContent=stat.value;item.append(canvas,value);this.stats.append(item);}}
 }
}
