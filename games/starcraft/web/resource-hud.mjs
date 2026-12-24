export class ClassicResources{
 constructor(canvas,menu,images,data){this.canvas=canvas;this.menu=menu;this.image=images[data.image];this.data=data;this.key="";canvas.width=data.layout.width;canvas.height=data.layout.height;const [x,y,width,height]=data.font.menu.rect;menu.width=width;menu.height=height;menu.getContext("2d").drawImage(this.image,x,y,width,height,0,0,width,height);}
 update(game,actor,race,supply){
  const player=game.players[actor];if(!Object.hasOwn(this.data.icons.gas,race)){race=player.race;supply=game.supply(actor,race);}const values=[String(player.minerals),String(player.gas),Math.ceil(supply.used)+"/"+Math.floor(supply.capacity)],key=race+":"+values.join(":");if(key===this.key)return;this.key=key;
  const brush=this.canvas.getContext("2d"),layout=this.data.layout,icons=[this.data.icons.mineral,this.data.icons.gas[race],this.data.icons.supply[race]];brush.clearRect(0,0,this.canvas.width,this.canvas.height);brush.imageSmoothingEnabled=false;
  for(let index=0;index<3;index++){const [x,y,width,height]=icons[index];brush.drawImage(this.image,x,y,width,height,layout.columns[index],layout.iconY,width,height);let left=layout.columns[index]+layout.valueX;for(const char of values[index]){const glyph=this.data.font.glyphs[char];if(!glyph)throw Error("缺少原版资源数字："+char);const [x,y,width,height]=glyph.rect;brush.drawImage(this.image,x,y,width,height,left,layout.textY,width,height);left+=glyph.advance;}}
  this.canvas.dataset.scResourceRace=race;this.canvas.setAttribute("aria-label","水晶矿 "+values[0]+"，瓦斯 "+values[1]+"，补给 "+values[2]);
 }
}
