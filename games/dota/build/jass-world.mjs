import {JassVm,realWord}from "./jass-runtime.mjs";

const copy=value=>JSON.parse(JSON.stringify(value));
const view=new DataView(new ArrayBuffer(4));
const raw=name=>[...name].reduce((value,char)=>(value*256+char.charCodeAt(0))>>>0,0);
const integer=(value,maximum=2147483647)=>{
 if(!Number.isSafeInteger(value)||value<0||value>maximum)throw Error("invalid bounded world integer");
 return value;
};
const number=word=>{
 if(!word||!Number.isInteger(word.bits)||word.bits<0||word.bits>4294967295)throw Error("world native requires explicit binary32 word");
 view.setUint32(0,word.bits,true);return view.getFloat32(0,true);
};
const coordinate=word=>{
 const value=number(word),scaled=Math.round(value*256);
 if(!Number.isSafeInteger(scaled)||Math.abs(scaled)>32768*256)throw Error("world coordinate outside reviewed range");
 return scaled;
};

export class JassWorld{
 constructor(program,profile){
  if(profile.schema!==1||profile.scope!=="isolated-original-sven-spell-effect"||profile.coordinateScale!==256||profile.lifeScale!==100||profile.groupOrder!=="handle-id-ascending"||profile.mapScriptSHA256!==program.sources.map.sha256)throw Error("unsupported world proof profile");
  const ability=profile.nativeAbility,rank=ability?.levels?.[11];
  if(ability?.id!==raw("A0X6")||ability.code!=="AHtb"||ability.order!=="thunderbolt"||ability.buff!=="BPSE"||rank?.damageWord!==realWord(0).bits||rank.durationWord!==realWord(2).bits||rank.heroDurationWord!==realWord(2).bits)throw Error("unsupported native A0X6 level-12 profile");
  this.profile=copy(profile);
  this.state={units:{},players:{},operations:[],nativeCalls:[],deadlines:[],bootstrap:{groups:[],mainExecuted:false}};
  this.vm=new JassVm(program,this.natives(),{initialize:false});
  this.vm.initializeGlobals();
  this.vm.setGlobal("LY",this.vm.allocateHandle("hashtable",{entries:{}}));
  for(let index=0;index<120;index++){
   const group=this.vm.native.CreateGroup();this.state.bootstrap.groups.push(group.id);this.array("OJ",index,group);
  }
  this.vm.setGlobal("BJ",this.state.bootstrap.groups[0]);this.vm.setGlobal("CJ",0);
  this.vm.setGlobal("M",this.vm.core.CreateTimer());
  this.vm.core.TimerStart(this.vm.getGlobal("M"),realWord(99999),false,null);
 }

 array(name,index,value){
  const row=this.vm.namedGlobals.get(name);
  if(!row?.array||!Number.isSafeInteger(index)||index<0||index>=8192)throw Error("invalid reviewed global array binding");
  this.vm.state.arrays[row.slot][index]=this.vm.internal(value,row.type,name);
 }

 addPlayer(slot,team){
  integer(slot,15);integer(team,15);
  if(this.state.players[slot])throw Error("duplicate world player");
  const reference=this.vm.allocateHandle("player",{slot,team});this.state.players[slot]=reference.id;return reference;
 }

 addUnit({owner,typeId,x,y,lifeHundredths,types=[],abilities={},spellResistanceBasisPoints=0}){
  this.vm.object(owner,"player");integer(typeId);integer(lifeHundredths,1000000000);integer(spellResistanceBasisPoints,10000);coordinate(x);coordinate(y);
  if(!Array.isArray(types)||types.some(type=>!["hero","structure","ancient","magic-immune","invulnerable","mechanical"].includes(type)))throw Error("unsupported world unit classification");
  for(const [id,rank]of Object.entries(abilities)){integer(Number(id));integer(rank,255);}
  const reference=this.vm.allocateHandle("unit",{});
  this.state.units[reference.id]={id:reference.id,owner:owner.id,typeId,x:copy(x),y:copy(y),facing:realWord(0),lifeHundredths,types:[...types],abilities:{...abilities},spellResistanceBasisPoints,stunUntilUs:0,stunGeneration:0};
  return reference;
 }

 bindHero(slot,reference){
  if(this.unit(reference).owner!==this.state.players[slot])throw Error("hero binding differs from its player");
  this.array("K1",slot,reference);
 }

 unit(reference){
  const id=typeof reference==="number"?reference:reference?.id;
  const unit=this.state.units[id];if(!unit)throw Error("unknown world unit");return unit;
 }

 owner(reference){return this.vm.reference(this.unit(reference).owner);}
 recipients(){return Object.keys(this.state.players).map(Number).sort((a,b)=>a-b);}
 emit(kind,fields,atUs=this.vm.state.timeUs){this.state.operations.push({kind,atUs,...copy(fields)});}

 flush(nowUs){
  this.state.deadlines.sort((left,right)=>left.atUs-right.atUs||left.unit-right.unit||left.generation-right.generation);
  while(this.state.deadlines.length&&this.state.deadlines[0].atUs<=nowUs){
   const task=this.state.deadlines.shift(),unit=this.unit(task.unit);
   if(unit.stunGeneration===task.generation&&unit.stunUntilUs===task.atUs)this.emit("buff-expire",{unit:unit.id,buff:"BPSE",owner:unit.owner,recipients:this.recipients()},task.atUs);
  }
 }

 group(reference){return this.vm.object(reference,"group");}
 table(reference){return this.vm.object(reference,"hashtable").entries;}
 save(reference,parent,child,kind,value){this.table(reference)[parent+":"+child]={kind,value:copy(value)};}
 load(reference,parent,child,kind,fallback){const value=this.table(reference)[parent+":"+child];return value?.kind===kind?value.value:fallback;}
 distanceSquared(left,right){const dx=coordinate(left.x)-coordinate(right.x),dy=coordinate(left.y)-coordinate(right.y);return dx*dx+dy*dy;}
 context(){return this.vm.currentThread?.context??{};}

 natives(){
  const callbacks={
   CreateGroup:()=>this.vm.allocateHandle("group",{units:[]}),
   InitHashtable:()=>this.vm.allocateHandle("hashtable",{entries:{}}),
   SaveInteger:(table,parent,child,value)=>this.save(table,parent,child,"integer",value),
   SaveBoolean:(table,parent,child,value)=>this.save(table,parent,child,"boolean",value),
   SavePlayerHandle:(table,parent,child,value)=>{this.save(table,parent,child,"player",value?.id??0);return true;},
   SaveUnitHandle:(table,parent,child,value)=>{this.save(table,parent,child,"unit",value?.id??0);return true;},
   LoadInteger:(table,parent,child)=>this.load(table,parent,child,"integer",0),
   LoadBoolean:(table,parent,child)=>this.load(table,parent,child,"boolean",false),
   LoadPlayerHandle:(table,parent,child)=>this.vm.reference(this.load(table,parent,child,"player",0)),
   LoadUnitHandle:(table,parent,child)=>this.vm.reference(this.load(table,parent,child,"unit",0)),
   FlushChildHashtable:(table,parent)=>{for(const key of Object.keys(this.table(table)))if(key.startsWith(parent+":"))delete this.table(table)[key];},
   GetTriggerUnit:()=>this.context().triggerUnit??null,
   GetSpellTargetUnit:()=>this.context().spellTargetUnit??null,
   GetUnitAbilityLevel:(reference,id)=>{
    const unit=this.unit(reference);
    return id===raw("BPSE")&&unit.stunUntilUs>this.vm.state.timeUs?1:unit.abilities[id]??0;
   },
   GetOwningPlayer:reference=>this.owner(reference),
   GetPlayerId:reference=>this.vm.object(reference,"player").slot,
   GetUnitTypeId:reference=>this.unit(reference).typeId,
   GetUnitX:reference=>copy(this.unit(reference).x),
   GetUnitY:reference=>copy(this.unit(reference).y),
   SetUnitX:(reference,value)=>{coordinate(value);this.unit(reference).x=copy(value);},
   SetUnitY:(reference,value)=>{coordinate(value);this.unit(reference).y=copy(value);},
   SetUnitFacing:(reference,value)=>{number(value);this.unit(reference).facing=copy(value);},
   Atan2:(y,x)=>realWord(Math.atan2(number(y),number(x))),
   Cos:value=>realWord(Math.cos(number(value))),
   Sin:value=>realWord(Math.sin(number(value))),
   SquareRoot:value=>realWord(Math.sqrt(number(value))),
   CreateUnit:(owner,typeId,x,y,facing)=>{
    const prototype=this.profile.prototypes[typeId];if(!prototype)throw Error("unsupported native unit prototype "+typeId);
    const reference=this.addUnit({owner,typeId,x,y,lifeHundredths:prototype.lifeHundredths,abilities:prototype.abilities});this.unit(reference).facing=copy(facing);
    this.emit("create-unit",{unit:reference.id,typeId,owner:owner.id,x,y,facing,recipients:this.recipients()});return reference;
   },
   KillUnit:reference=>{const unit=this.unit(reference);unit.lifeHundredths=0;this.emit("kill-unit",{unit:unit.id,owner:unit.owner,recipients:this.recipients()});},
   GetFilterUnit:()=>this.context().filterUnit??null,
   GetEnumUnit:()=>this.context().enumUnit??null,
   IsUnitEnemy:(reference,player)=>this.vm.object(this.owner(reference),"player").team!==this.vm.object(player,"player").team,
   IsUnitType:(reference,type)=>{
    const unit=this.unit(reference),value=type.enumValue;
    if(value===this.vm.getGlobal("UNIT_TYPE_DEAD").enumValue)return unit.lifeHundredths===0;
    for(const [name,flag]of [["UNIT_TYPE_HERO","hero"],["UNIT_TYPE_STRUCTURE","structure"],["UNIT_TYPE_ANCIENT","ancient"],["UNIT_TYPE_MAGIC_IMMUNE","magic-immune"]])if(value===this.vm.getGlobal(name).enumValue)return unit.types.includes(flag);
    throw Error("unsupported native unit classification "+value);
   },
   GroupClear:reference=>{this.group(reference).units=[];},
   GroupAddUnit:(group,reference)=>{
    this.unit(reference);const members=this.group(group).units;if(members.includes(reference.id))return false;members.push(reference.id);return true;
   },
   GroupEnumUnitsInRange:(group,x,y,radius,filter)=>{
    const center={x,y},range=coordinate(radius);if(range<0)throw Error("invalid group query radius");
    const context={...this.context()},members=[];
    for(const unit of Object.values(this.state.units).sort((a,b)=>a.id-b.id)){
     if(this.distanceSquared(center,unit)>range*range)continue;
     const reference=this.vm.reference(unit.id),callback=filter&&this.vm.object(filter,"boolexpr").callback;
     if(callback){const thread=this.vm.callCode(callback,{...context,filterUnit:reference});if(thread.status!=="done")throw Error("native filter cannot suspend");if(!thread.result)continue;}
     members.push(unit.id);
    }
    this.group(group).units=members;this.emit("group-enumeration",{group:group.id,x,y,radius,members});
   },
   ForGroup:(group,callback)=>{
    const context={...this.context()};
    for(const id of [...this.group(group).units]){const thread=this.vm.callCode(callback,{...context,enumUnit:this.vm.reference(id)});if(thread.status!=="done")throw Error("native group callback cannot suspend");}
   },
   UnitAddAbility:(reference,id)=>{
    if(id!==this.profile.nativeAbility.id)throw Error("unsupported native ability "+id);
    const unit=this.unit(reference);if(unit.abilities[id])return false;unit.abilities[id]=1;return true;
   },
   SetUnitAbilityLevel:(reference,id,level)=>{
    if(id!==this.profile.nativeAbility.id||level!==12)throw Error("unsupported native ability rank "+level);
    const unit=this.unit(reference);if(!unit.abilities[id])return 0;unit.abilities[id]=level;return level;
   },
   IssueTargetOrder:(reference,order,target)=>this.order(reference,order,target),
   UnitDamageTarget:(source,target,amount,attack,ranged,attackType,damageType,weaponType)=>this.damage(source,target,amount,attack,ranged,attackType,damageType,weaponType),
   AddSpecialEffectTarget:(model,target,attachment)=>{
    const owner=this.unit(target).owner,effect=this.vm.allocateHandle("effect",{model,target:target.id,attachment,owner,destroyed:false});
    this.emit("effect-create",{effect:effect.id,model,target:target.id,attachment,owner,recipients:this.recipients()});return effect;
   },
   DestroyEffect:reference=>{
    const effect=this.vm.object(reference,"effect");if(effect.destroyed)throw Error("effect already destroyed");effect.destroyed=true;
    this.emit("effect-destroy",{effect:reference.id,owner:effect.owner,recipients:this.recipients()});
   },
  };
  return Object.fromEntries(Object.entries(callbacks).map(([name,callback])=>[name,(...args)=>{
   this.flush(this.vm.state.timeUs);
   const frames=this.vm.currentThread?.frames??[];
   this.state.nativeCalls.push({name,atUs:this.vm.state.timeUs,functions:frames.map(frame=>this.vm.frameFunction(frame).name)});
   return callback(...args);
  }]));
 }

 order(reference,order,target){
  const source=this.unit(reference),victim=this.unit(target),ability=this.profile.nativeAbility,level=source.abilities[ability.id];
  if(order!==ability.order||level!==12)throw Error("unsupported native target order "+order);
  const rank=ability.levels[level-1],range=coordinate({bits:rank.rangeWord});
  const reason=victim.lifeHundredths===0?"dead":victim.types.includes("magic-immune")?"magic-immune":victim.types.includes("invulnerable")?"invulnerable":victim.types.includes("mechanical")?"non-organic":this.distanceSquared(source,victim)>range*range?"range":null;
  this.emit("ability-order",{source:source.id,target:victim.id,owner:source.owner,ability:ability.id,level,damageWord:rank.damageWord,accepted:reason===null,reason,recipients:this.recipients()});
  if(reason)return false;
  const duration={bits:victim.types.includes("hero")?rank.heroDurationWord:rank.durationWord};
  victim.stunUntilUs=Math.max(victim.stunUntilUs,this.vm.state.timeUs+this.vm.secondsToUs(duration));victim.stunGeneration++;
  this.state.deadlines.push({unit:victim.id,atUs:victim.stunUntilUs,generation:victim.stunGeneration});
  this.emit("buff-create",{unit:victim.id,buff:ability.buff,owner:victim.owner,untilUs:victim.stunUntilUs,recipients:this.recipients()});return true;
 }

 damage(source,target,amount,attack,ranged,attackType,damageType,weaponType){
  const caster=this.unit(source),victim=this.unit(target);
  if(attack!==true||ranged!==true||attackType.enumValue!==0||damageType.enumValue!==8||weaponType.enumValue!==0)throw Error("unsupported native damage ABI combination");
  const hundredths=Math.round(number(amount)*100);integer(hundredths,1000000000);
  const accepted=victim.lifeHundredths>0&&!victim.types.includes("magic-immune")&&!victim.types.includes("invulnerable");
  const applied=accepted?Math.trunc(hundredths*(10000-victim.spellResistanceBasisPoints)/10000):0;
  victim.lifeHundredths=Math.max(0,victim.lifeHundredths-applied);
  this.emit("damage",{source:caster.id,target:victim.id,owner:caster.owner,amount,appliedHundredths:applied,accepted,attack,ranged,attackType:attackType.enumValue,damageType:damageType.enumValue,weaponType:weaponType.enumValue});return accepted;
 }

 castStormBolt(caster,target){
  const unit=this.unit(caster);this.unit(target);
  const rank=unit.abilities[raw("A190")];if(!Number.isSafeInteger(rank)||rank<1||rank>4)throw Error("spell-effect event requires original A190 rank");
  return this.vm.invoke("T03",[],{triggerUnit:caster,spellTargetUnit:target});
 }

 advanceUs(nowUs){this.vm.advanceUs(nowUs);this.flush(nowUs);}
 inspectUnit(reference){const unit=this.unit(reference);return {...copy(unit),stunned:unit.stunUntilUs>this.vm.state.timeUs};}
 inspect(){return copy(this.state);}
 snapshot(){return {schema:1,profile:JSON.stringify(this.profile),vm:this.vm.snapshot(),world:copy(this.state)};}
 restore(snapshot){
  if(snapshot?.schema!==1||snapshot.profile!==JSON.stringify(this.profile)||!snapshot.world?.units||!snapshot.world?.players||!Array.isArray(snapshot.world.operations)||!Array.isArray(snapshot.world.deadlines))throw Error("invalid world checkpoint or profile");
  this.vm.restore(snapshot.vm);this.state=copy(snapshot.world);
 }
}
