async function surfaceView(x,y,distance){
  placePickUnit("sven",x-140,y);
  stream.state.unitBodies.invalidate();
  stream.state.vision.update(stream.state,true);
  world.distance=distance;
  center(x,y);
  await pickFrames();
  return clientPoint(x,y);
}
function surfaceOracle(origin,radius){
  const terrain=world.terrain;
  const scene=new THREE.Scene();
  const material=new THREE.ShaderMaterial({
    side:THREE.DoubleSide,
    uniforms:{image:{value:world.models.texture(world.sceneData.targetAreaTexture)},origin:{value:origin},diameter:{value:2*radius}},
    vertexShader:"varying vec3 location;void main(){location=position;gl_Position=projectionMatrix*(modelViewMatrix*vec4(position,1.0));}",
    fragmentShader:`varying vec3 location;uniform sampler2D image;uniform vec3 origin;uniform float diameter;
    void main(){
      vec2 uv=(location.xy-origin.xy)/diameter+0.5;
      float amount=texture2D(image,clamp(uv,0.,1.)).a;
      if(any(greaterThan(abs(uv-0.5),vec2(0.5))))amount=0.;
      gl_FragColor=vec4(amount,0.5+(location.z-origin.z)/512.,0.,1.);
    }`,
  });
  for(const mesh of terrain.group.children)if(mesh.isMesh&&mesh.material!==terrain.waterMaterial)scene.add(new THREE.Mesh(mesh.geometry,material));
  return {scene,material};
}
function surfaceStats(off,on,reference,width){
  const areas={all:{expected:0,missing:0},higher:{expected:0,missing:0},lower:{expected:0,missing:0},floor:{expected:0,missing:0}};
  let changed=0,outside=0,first=null,green=0,red=0;
  for(let index=0;index<off.length;index+=4){
    const dr=on[index]-off[index],dg=on[index+1]-off[index+1],db=on[index+2]-off[index+2];
    const altered=Math.max(Math.abs(dr),Math.abs(dg),Math.abs(db))>=3;
    if(altered){
      changed++;
      if(reference[index]===0)outside++;
      if(dg>dr)green++;
      if(dr>dg)red++;
    }
    if(reference[index]<128)continue;
    const level=reference[index+1];
    const region=level>135?"higher":level<120?"lower":"floor";
    areas.all.expected++;areas[region].expected++;
    if(!altered){
      areas.all.missing++;areas[region].missing++;
      first??={x:index/4%width,y:off.length/(4*width)-1-Math.floor(index/4/width),region};
    }
  }
  return {areas,changed,outside,first,green,red};
}
async function surfaceProbe(){
  await pickFrames();
  const targeting=pickInputs.input.targeting,area=targeting.area,range=targeting.range;
  const pointer=pickInputs.input.pointer;
  const match=stream.state,hero=match.hero(0),rank=match.rank(hero,0);
  const aim=world.groundAt(pointer.x,pointer.y),x=hero.x/fixed,y=hero.y/fixed;
  const owner=new THREE.Vector3(x,y,world.height(x,y));
  const renderer=world.renderer,scene=world.scene,terrain=world.terrain;
  const width=world.canvas.width,height=world.canvas.height;
  const buffer=new THREE.WebGLRenderTarget(width,height);
  const before={viewport:renderer.getViewport(new THREE.Vector4()),scissor:renderer.getScissor(new THREE.Vector4()),test:renderer.getScissorTest(),target:renderer.getRenderTarget()};
  const visibility=new Map([...scene.children,...terrain.group.children,area,range].map(child=>[child,child.visible]));
  const result={active:area.visible&&range.visible,mode:targeting.mode,width,height,fog:field.fog.active,aim:aim.toArray(),source:owner.toArray(),texture:world.sceneData.targetAreaTexture};
  const draw=(subject=scene,camera=world.camera)=>{
    const pixels=new Uint8Array(width*height*4);
    renderer.setRenderTarget(buffer);renderer.setViewport(0,0,width,height);renderer.setScissorTest(false);renderer.clear();
    renderer.render(subject,camera);renderer.readRenderTargetPixels(buffer,0,0,width,height,pixels);
    return pixels;
  };
  const full=()=>{
    renderer.setScissorTest(false);
    field.fog.render();
    return draw(field.fog.screen,field.fog.camera);
  };
  try{
    area.visible=range.visible=false;
    const background=full();
    area.visible=range.visible=true;
    const foreground=full();
    result.fullChanges=0;
    for(let i=0;i<background.length;i+=4)if(Math.abs(foreground[i+1]-background[i+1])>2)result.fullChanges++;
    for(const child of scene.children)if(child!==terrain.group)child.visible=false;
    for(const mesh of terrain.group.children)if(mesh.material===terrain.waterMaterial)mesh.visible=false;
    area.visible=range.visible=false;
    const off=draw();
    for(const [label,indicator,origin,radius]of [["area",area,aim,rank.aoe],["range",range,owner,rank.castRange]]){
      const oracle=surfaceOracle(origin,radius);
      const reference=draw(oracle.scene);
      oracle.material.dispose();
      indicator.visible=true;
      const on=draw();
      indicator.visible=false;
      result[label]={radius,...surfaceStats(off,on,reference,width)};
    }
  }finally{
    for(const [child,visible]of visibility)child.visible=visible;
    renderer.setRenderTarget(before.target);renderer.setViewport(before.viewport);renderer.setScissor(before.scissor);renderer.setScissorTest(before.test);buffer.dispose();
  }
  return result;
}
Object.assign(window.registeredEffects,{surfaceView,surfaceProbe});
