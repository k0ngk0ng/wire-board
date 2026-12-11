import * as THREE from "three";

export class BuildingShadows {
  constructor(world,definitions){
    this.world=world;
    const terrain=world.terrain;
    this.columns=terrain.columns*4;this.rows=terrain.rows*4;
    this.origin=terrain.environment.centerOffset;
    const original=new Uint8Array(world.assets.bytes.get("war3map.shd"));
    if(original.length!==this.columns*this.rows)throw Error("原图静态阴影尺寸不匹配");
    this.base=Uint8Array.from(original,value=>Math.round(value/2));
    this.values=new Uint8Array(this.base.length);
    const sources=new Map();
    this.records=definitions.map(def=>{
      const object=world.objects.find(o=>o.sourceId===def.id);
      if(!object)throw Error("建筑阴影缺少原单位 "+def.id);
      let mask=sources.get(def.texture);
      if(!mask){
        const image=world.assets.image(def.texture);
        const data=image.getContext("2d").getImageData(0,0,image.width,image.height).data;
        mask={width:image.width,height:image.height,data};sources.set(def.texture,mask);
      }
      return {def,object,mask,visible:object.instance.visible};
    });
    this.texture=new THREE.DataTexture(this.values,this.columns,this.rows,THREE.RedFormat);
    this.texture.magFilter=this.texture.minFilter=THREE.LinearFilter;this.texture.unpackAlignment=1;
    this.texture.generateMipmaps=false;this.texture.flipY=false;
    this.rebuild();this.bindTerrain();
  }

  rebuild(){
    this.values.set(this.base);
    for(const {def,mask,visible}of this.records){
      if(!visible)continue;
      const left=Math.floor((def.x-this.origin[0])/32)-def.originPixel[0];
      const top=Math.floor((def.y-this.origin[1])/32)+def.originPixel[1];
      for(let y=0;y<mask.height;y++)for(let x=0;x<mask.width;x++){
        const row=top-y,column=left+x,index=(y*mask.width+x)*4;
        if(row<0||column<0||row>=this.rows||column>=this.columns)continue;
        if(mask.data[index]===255&&mask.data[index+1]===0&&mask.data[index+2]===0)continue;
        const shade=Math.round(mask.data[index+3]/2),dest=row*this.columns+column;
        this.values[dest]=Math.max(this.values[dest],shade);
      }
    }
    this.texture.needsUpdate=true;
  }

  bindTerrain(){
    const origin=new THREE.Vector2(...this.origin),size=new THREE.Vector2(this.columns*32,this.rows*32);
    this.world.terrain.group.traverse(object=>{
      if(!object.material)return;
      const material=object.material;
      material.onBeforeCompile=shader=>{
        shader.uniforms.dotaShadowMap={value:this.texture};
        shader.uniforms.dotaShadowOrigin={value:origin};shader.uniforms.dotaShadowSize={value:size};
        shader.vertexShader="varying vec2 dotaShadowPosition;\n"+shader.vertexShader.replace(/void main\s*\(\s*\)\s*\{/,"void main(){dotaShadowPosition=(modelMatrix*vec4(position,1.0)).xy;");
        shader.fragmentShader="uniform sampler2D dotaShadowMap;uniform vec2 dotaShadowOrigin;uniform vec2 dotaShadowSize;varying vec2 dotaShadowPosition;\n"+shader.fragmentShader;
        const shade="gl_FragColor.rgb*=1.0-texture2D(dotaShadowMap,(dotaShadowPosition-dotaShadowOrigin)/dotaShadowSize).r;\n";
        if(shader.fragmentShader.includes("#include <colorspace_fragment>"))shader.fragmentShader=shader.fragmentShader.replace("#include <colorspace_fragment>",shade+"#include <colorspace_fragment>");
        else shader.fragmentShader=shader.fragmentShader.replace(/}\s*$/,shade+"}");
      };
      material.customProgramCacheKey=()=>"dota-original-terrain-shadow-1";material.needsUpdate=true;
    });
  }

  update(){
    let changed=false;
    for(const record of this.records){
      const visible=record.object.instance.visible;
      if(record.visible!==visible){record.visible=visible;changed=true;}
    }
    if(changed)this.rebuild();
  }

  inspect(){
    return {buildings:this.records.length,visible:this.records.filter(r=>r.visible).length,cells:this.values.reduce((n,v)=>n+(v>0?1:0),0),maximum:Math.max(...new Set(this.values)),anchors:this.records.map(r=>({id:r.def.id,origin:r.def.originPixel,visible:r.visible}))};
  }
}

export class UnitShadows {
  constructor(world){
    this.world=world;this.batches=new Map();this.records=[];
    this.static=world.sceneData.unitShadows.map(def=>({def,object:world.objects.find(o=>o.sourceId===def.id)})).filter(r=>r.object);
  }

  batch(def,count){
    const key=def.texture+":"+def.onWater;
    let batch=this.batches.get(key);
    if(!batch||batch.capacity<count){
      const capacity=Math.max(32,batch?.capacity*2||0,count),positions=new Float32Array(capacity*16*3),uv=new Float32Array(capacity*16*2),indices=[];
      for(let i=0;i<capacity;i++)for(let y=0;y<4;y++)for(let x=0;x<4;x++){
        const vertex=i*16+y*4+x;uv[vertex*2]=x/3;uv[vertex*2+1]=1-y/3;
        if(x<3&&y<3){const a=vertex;indices.push(a,a+1,a+4,a+1,a+5,a+4);}
      }
      if(batch){this.world.scene.remove(batch.mesh);batch.mesh.geometry.dispose();batch.mesh.material.dispose();}
      const geometry=new THREE.BufferGeometry();geometry.setAttribute("position",new THREE.BufferAttribute(positions,3).setUsage(THREE.DynamicDrawUsage));geometry.setAttribute("uv",new THREE.BufferAttribute(uv,2));geometry.setIndex(indices);
      const material=new THREE.MeshBasicMaterial({map:this.world.models.texture(def.texture),color:0x000000,opacity:this.world.sceneData.shadowColor[0]/255,transparent:true,depthWrite:false,side:THREE.DoubleSide,forceSinglePass:true,polygonOffset:true,polygonOffsetFactor:-1});
      const mesh=new THREE.Mesh(geometry,material);mesh.frustumCulled=false;mesh.renderOrder=def.onWater?2.5:1;
      this.world.scene.add(mesh);batch={mesh,capacity,count:0};this.batches.set(key,batch);
    }
    return batch;
  }

  update(){
    const world=this.world,groups=new Map();this.records=[];
    const add=(object,def)=>{
      if(!def||!object.instance.visible||object.unit?.hp===0||object.unit?.hidden)return;
      if(Math.abs(object.x-world.cameraTarget[0])>world.distance*(world.camera.aspect+1)||Math.abs(object.y-world.cameraTarget[1])>world.distance*2)return;
      const key=def.texture+":"+def.onWater,records=groups.get(key)??[];
      records.push({object,def});groups.set(key,records);
    };
    for(const {object,def}of this.static)add(object,def);
    for(const object of world.battle?.dynamic.values()??[])add(object,world.battle.appearance(object.unit).shadow);
    for(const batch of this.batches.values())batch.count=0;
    for(const records of groups.values()){
      const batch=this.batch(records[0].def,records.length),position=batch.mesh.geometry.attributes.position;
      for(const [index,{object,def}]of records.entries()){
        const left=object.x-def.offsetX,bottom=object.y-def.offsetY;
        for(let y=0;y<4;y++)for(let x=0;x<4;x++){
          const px=left+def.width*x/3,py=bottom+def.height*y/3;
          const z=def.onWater?Math.max(world.height(px,py),world.terrain.waterHeight(px,py)):world.height(px,py);
          position.setXYZ(index*16+y*4+x,px,py,z+3);
        }
        this.records.push({id:object.battleId??object.sourceId,key:object.unit?.key,x:object.x,y:object.y,left,bottom,width:def.width,height:def.height,onWater:def.onWater,texture:def.texture,batchKey:def.texture+":"+def.onWater,index,vertexOffset:index*16,indexOffset:index*54,indexCount:54});
      }
      batch.count=records.length;batch.mesh.geometry.setDrawRange(0,records.length*54);position.needsUpdate=true;
    }
    for(const batch of this.batches.values())if(!batch.count)batch.mesh.geometry.setDrawRange(0,0);
  }

  inspect(){return {visible:this.records.length,drawCalls:[...this.batches.values()].filter(b=>b.count>0).length,records:this.records};}
}
