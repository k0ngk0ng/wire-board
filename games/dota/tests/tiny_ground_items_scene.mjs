function groundItemPoint(drop){
 const object=field.ground.get(drop.id);
 if(!object)throw Error("Ground item did not render: "+drop.itemId);
 const initial=clickable(object),points=[];
 for(let y=initial[1]-28;y<=initial[1]+28;y+=2)for(let x=initial[0]-24;x<=initial[0]+24;x+=2){
  const loc=world.framePoint(x,y);
  if(world.pick(loc.x,loc.y,[object])===object)points.push({x,y});
 }
 if(!points.length)return initial;
 const center=points.reduce((a,b)=>({x:a.x+b.x/points.length,y:a.y+b.y/points.length}),{x:0,y:0});
 const delta=point=>(point.x-center.x)**2+(point.y-center.y)**2;
 for(const point of points.sort((a,b)=>delta(a)-delta(b))){
  const loc=world.framePoint(point.x,point.y);
  if(document.elementFromPoint(point.x,point.y)===world.canvas&&world.pick(loc.x,loc.y)===object)return [point.x,point.y];
 }
 return initial;
}

async function groundItemSetup(itemId){
 const match=stream.state,hero=match.hero(0),rider=match.hero(1);
 hero.nextAttack=rider.nextAttack=match.frame+10000;
 const rune={id:match.nextId++,itemId,charges:1,...worldPoint(-505,915)};
 const ordinary={id:match.nextId++,itemId:"I0FG",charges:1,...worldPoint(-1020,1075)};
 match.drops.push(rune,ordinary);match.vision.update(match,true);sync();
 await new Promise(resolve=>requestAnimationFrame(resolve));
 return {hero:hero.id,passenger:rider.id,mana:hero.mana,rune:{...rune,screen:groundItemPoint(rune)},ordinary:{...ordinary,screen:groundItemPoint(ordinary)}};
}

function groundItemState(){
 const match=stream.state,hero=match.hero(0),rider=match.hero(1);
 return {frame:match.frame,mana:hero.mana,drops:match.drops.map(d=>d.id),inventory:hero.inventory,passenger:{x:rider.x,y:rider.y},
  landing:match.events.find(event=>event.kind==="tinyLanding"),flight:hero.skillState?.tiny?.tosses?.[0],targeting:window.dota.inspect().targeting};
}
Object.assign(window.registeredEffects,{groundItemSetup,groundItemState});
