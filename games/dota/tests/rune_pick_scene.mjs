const riverLocations=[[-2352,1648],[3008,-2832]];
let currentRune;

function runeRoll(id,side){
 const match=stream.state,producer=match.data.powerups.runeProducer;
 if(id===producer.bountyId)return;
 const slot=producer.selection.powerItems.indexOf(id),clock=(match.draft.opening??match.hero(0).skillState).runeProducer;
 if(slot<0||!clock||clock.first)throw Error("Missing natural rune producer");
 clock.next=match.frame+1;
 const word=seed=>(Math.imul(seed,1664525)+1013904223)>>>0;
 for(let seed=0;seed<10000;seed++){
  const first=word(seed);
  if(first%2!==side||word(first)%5!==slot)continue;
  match.seed=seed;match.advance();return;
 }
 throw Error("No reproducible rune roll");
}

function runeGeometry(object){
 const instance=object.instance,model=instance.source.model;
 instance.updateMatrixWorld(true);
 const [shape]=model.collisionShapes,box=shape.type===0;
 const low=new THREE.Vector3().fromArray(shape.vertices[0]),high=new THREE.Vector3().fromArray(shape.vertices[1]);
 const center=box?low.clone().lerp(high,.5):low.clone(),size=box?high.clone().sub(low).multiplyScalar(.5):new THREE.Vector3().setScalar(shape.boundsRadius);
 const matrix=instance.bones[shape.objectId].matrixWorld,back=matrix.clone().invert();
 const shapeBox=new THREE.Box3().setFromPoints([low,high]),sphere=new THREE.Sphere(low,shape.boundsRadius);
 const meshes=pickMeshes(object),visited=new Set(),hits=[],misses=[];
 for(const dz of [-3,-2,0,2,3])for(const dx of [0,-2,2,-3,3,-16,16]){
  const point=center.clone().add(new THREE.Vector3(dx,0,dz).multiply(size).divideScalar(4)).applyMatrix4(matrix).project(world.camera);
  const client=world.clientPoint((point.x+1)*world.frameWidth/2,(1-point.y)*world.frameHeight/2);
  const screen=[Math.round(client.x),Math.round(client.y)],key=screen.join(",");
  if(visited.has(key)||document.elementFromPoint(...screen)!==world.canvas)continue;
  visited.add(key);
  const caster=pickRay(screen),ray=caster.ray.clone().applyMatrix4(back);
  const local=world.framePoint(...screen);
  const actual=world.pick(local.x,local.y);
  const result={screen,triangles:caster.intersectObjects(meshes,false).length,hit:actual?.groundItem?.id??null};
  if(box?ray.intersectsBox(shapeBox):ray.intersectsSphere(sphere))hits.push(result);
  else if(!result.triangles)misses.push(result);
 }
 const first=hits.find(row=>!row.triangles)??hits[0];
 if(!first)throw Error("No ray inside original rune collision shape");
 return {node:shape.objectId,kind:box?"box":"sphere",center:center.toArray().map(v=>Math.round(v*256)),radius:shape.boundsRadius,
  hits,misses,first,sequence:model.sequences[instance.sequenceIndex].name};
}

async function runePlace(side,id,bottle,distance){
 const match=stream.state,hero=match.hero(0);
 if(hero?.key!=="sven"||match.phase!=="playing")throw Error("Choose Sven first");
 runeRoll(id,side);
 const [x,y]=riverLocations[side];
 const drop=match.drops.find(item=>item.x===x*fixed&&item.y===y*fixed);
 if(drop?.itemId!==id)throw Error("Wrong natural rune "+JSON.stringify(match.drops));
 const offset=side===0?-420:420;
 if(!match.nav.walkable(x+offset,y))throw Error("Unwalkable hero approach");
 world.distance=distance;
 center(x+offset/2,y);
 const hidden=!field.ground.has(drop.id);
 Object.assign(hero,worldPoint(x+offset,y),{idleAggro:false,order:{type:"hold"},nextAttack:9999});
 if(bottle){
  hero.inventory[0]=match.itemRules.newEntry(match.data.runeRules.bottle.empty,0);
  match.syncInventory(hero);
 }
 match.unitBodies.invalidate();match.vision.update(match,true);
 center(x+offset/2,y);
 await pickFrames();
 const object=field.ground.get(drop.id);
 if(!object?.instance.visible)throw Error("Original rune not displayed");
 currentRune={drop,side,x,y};
 const geometry=runeGeometry(object);
 const art=pixels([{kind:"rune",mesh:object.instance}]);
 return {id:drop.id,itemId:id,position:[x,y],frame:match.frame,hero:[hero.x,hero.y],model:object.model,name:object.name,initial:drop.nativeBooleans?.[835]??false,
  hidden,geometry,art,invalid:clientPoint(x+offset/3,y-110),form:match.data.runeRules.bottle.forms[id]};
}

async function runeRead(phase){
 const match=stream.state,hero=match.hero(0),{drop}=currentRune;
 const moved=[];
 if(phase==="approach"){
  for(let i=0;i<65&&match.drops.includes(drop);i++){
   advance();moved.push([hero.x,hero.y]);
  }
 }else if(phase==="ready"){match.advance(10);sync();}
 else if(phase==="return")center(currentRune.x+(currentRune.side===0?-210:210),currentRune.y);
 await pickFrames();
 const item=hero.inventory[0],input=pickInputs.input,targeting=input.targeting,tip=document.querySelector(".dota-unit-tip");
 return {frame:match.frame,hero:[hero.x,hero.y],order:hero.order?.type,selection:world.selected?.id,tip:tip.hidden?null:tip.textContent,
   mode:targeting.mode,area:targeting.area.visible?[targeting.area.projection.x,targeting.area.projection.y].map(Math.round):null,
   slot:item?.id??null,stored:item?.storedRune?.id??null,remaining:match.drops.includes(drop),rendered:field.ground.has(drop.id),
   events:match.events.filter(event=>["pickup","runeBounty","bottleStore","bottleRelease"].includes(event.kind)),pointer:pickInputs.click,
   operations:operations.slice(),moved};
}

Object.assign(window.registeredEffects,{runePlace,runeRead});
