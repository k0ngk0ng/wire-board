import {registerHooks} from "node:module";

function element(){
  return {
    children:[],dataset:{},style:{},attributes:{},
    append(node){this.children.push(node);},
    replaceChildren(...children){this.children=children;},
    setAttribute(key,value){this.attributes[key]=value;},
    click(){if(!this.disabled)this.onclick?.();}
  };
}

export async function commandButtons(match,hero,scene,cast,menu=""){
  const web=new URL("../../../web/package.json",import.meta.url).href;
  const hook=registerHooks({resolve(specifier,context,next){
    if(!specifier.startsWith(".")&&!specifier.includes(":"))return next(specifier,{...context,parentURL:web});
    return next(specifier,context);
  }});
  const old=globalThis.document;
  try{
    const {DotaHUD}=await import("../web/hud.mjs");
    globalThis.document={createElement:element};
    const hud=Object.assign(Object.create(DotaHUD.prototype),{
      root:{...element(),querySelector:element},details:element(),bag:element(),name:element(),portraitFocus:element(),
      iconKey:hero.key,assets:{urls:new Set()},commands:element(),selectionCommands:scene.commands,
      timeIndicator:{update(){}},cooldownOverlay:{update(){},sync(){}},autocastOverlay:{sync(){}},abilityInputs:{update(){}}
    });
    hud.update(match,hero.actor,{id:hero.key,battleId:hero.id},menu,{intent:()=>null,cast});
    return hud.commands.children;
  }finally{
    if(old===undefined)delete globalThis.document;
    else globalThis.document=old;
    hook.deregister();
  }
}
