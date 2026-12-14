function frameButton(button){
 const bounds=button.getBoundingClientRect(),image=button.querySelector("canvas");
 const x=Math.round(bounds.left+bounds.width/2),y=Math.round(bounds.top+bounds.height/2);
 return {id:button.dataset.command??"item-"+button.dataset.item,slot:button.dataset.item??null,
  title:button.getAttribute("aria-label"),point:[x,y],area:button.style.gridArea,disabled:button.disabled,
  count:button.querySelector(".dota-command-count")?.textContent??null,
  cancel:Boolean(image&&image.toDataURL()===world.assets.image(world.sceneData.commands.CmdCancel.icon).toDataURL()),
  top:document.elementFromPoint(x,y)?.closest("button")===button};
}
function setupInterface(hero,side){
 const m=new DotaMatch(stream.grid,stream.data,"duel",{playerTeams:[side,1-side]});
 m.round=++round;key=hero;
 if(!m.pick(0,heroes.indexOf(hero))||!m.pick(1,heroes.indexOf(hero==="sven"?"sniper":"sven")))throw Error("Hero selection failed");
 m.advance();
 for(const u of m.units.values()){
  if(u.kind!=="hero")u.hp=0;
  u.idleAggro=false;u.order={type:"hold"};u.nextAttack=99999;
 }
 m.giveExperience(m.hero(0),15200);
 for(let arg=0;arg<4;arg++)m.command({actor:0,type:"learn",arg});
 for(const [i,u]of m.players.entries())Object.assign(u,worldPoint(-960+i*285,832),{mana:u.maxMana,hp:u.maxHp,gold:5000});
 m.unitBodies.invalidate();m.vision.update(m,true);
 install(m.checkpoint());operations.length=0;pointers.length=0;sync();
}
async function interfaceState(){
 await pickFrames();
 const m=stream.state,h=m.hero(0);
 const commands=[...document.querySelectorAll(".dota-commands button,.dota-inventory button")].map(frameButton);
 return {commands,hero:h.key,team:h.team,mana:h.mana,gold:h.gold,items:h.inventory.map(e=>e?.id??null),
  intent:window.dota.inspect().targeting.intent,selected:world.selected?.id,shop:world.selected?.shop?.id??null,ops:operations.length,last:operations.at(-1),pointer:pointers.at(-1),
  box:Boolean(document.querySelector(".dota-selection-box:not([hidden])")),tip:document.querySelector(".dota-unit-tip:not([hidden])")?.textContent??""};
}
async function interfaceSkills(hero){
 setupInterface(hero,0);
 const m=stream.state,h=m.hero(0);
 h.inventory[0]=m.itemRules.newEntry("I04H",0);h.inventory[5]=m.itemRules.newEntry("I05I",0);
 m.syncInventory(h);world.distance=1550;center(-865,832);await pickFrames();
 return {...await interfaceState(),enemy:clickable(field.dynamic.get(m.hero(1).id)),self:clickable(field.dynamic.get(h.id))};
}
async function interfaceShop(side,index,zoom){
 setupInterface("sven",side);
 const [x,y]=index===0?[-4544,1152]:[3200,-64],m=stream.state,h=m.hero(0);
 const entry=world.objects.find(o=>o.type==="uC74"&&o.x===x&&o.y===y),model=entry?.instance.nativePose?.source.model;
 const paths=[[1,0],[-1,0],[0,-1],[0,1],[1,1],[-1,-1],[-1,1],[1,-1]];
 const direction=paths.find(([dx,dy])=>[96,125,158,190,220,250,280,310,340].every(offset=>m.nav.walkable(x+dx*offset,y+dy*offset)));
 if(!direction)throw Error("Merchant route missing "+index);
 const [dx,dy]=direction;
 m.forcePosition(h,(x+dx*340)*fixed,(y+dy*340)*fixed);
 world.distance=zoom;center(x,y);await pickFrames();
 const points=[];
 for(const z of [34,65,102])for(const offset of [-20,0,20]){
  const point=clientPoint(x+offset,y,z),f=world.framePoint(...point);
  points.push({point,hit:world.pick(f.x,f.y)?.shop?.id??null,field:document.elementFromPoint(...point)===world.canvas});
 }
 const offset=Math.floor(124/Math.hypot(dx,dy));
 return {id:entry?.shop?.id??null,orderId:entry?.shop?.orderId??null,points,walk:clientPoint(x+dx*offset,y+dy*offset),side,
  hero:[h.x,h.y],shapes:model?.collisionShapes.length??0,model:entry?.model,zoom,center:points[4].point};
}
async function interfaceWalk(){
 for(let n=0;n<30;n++)advance();
 const m=stream.state,h=m.hero(0);
 const pawnable=m.shops.some(s=>s.type==="uC74"&&Math.hypot(s.x-h.x,s.y-h.y)<=m.data.economyRules.pawnRange*fixed);
 const object=field.dynamic.get(h.id);
 const gap=()=>Math.hypot(object.goalX-object.x,object.goalY-object.y);
 for(let i=0;i<40&&gap()>1;i++)await pickFrames();
 if(gap()>1)throw Error("Hero model did not arrive at shop");
 return {position:[h.x,h.y],op:operations.at(-1),team:h.team,pawnable,self:clickable(object)};
}
Object.assign(window.registeredEffects,{interfaceState,interfaceSkills,interfaceShop,interfaceWalk});
