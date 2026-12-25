export class ClassicCursor{
 constructor(image,data){
  if(data.version!==1||!image?.complete)throw Error("光标素材尚未就绪");this.frames={};this.current=new WeakMap();
  for(const [name,sequence]of Object.entries(data.frames))this.frames[name]=sequence.map(frame=>{const surface=document.createElement("canvas");surface.width=frame.width;surface.height=frame.height;surface.getContext("2d").drawImage(image,frame.x,frame.y,frame.width,frame.height,0,0,frame.width,frame.height);return {value:'url("'+surface.toDataURL("image/png")+'") '+frame.hotspotX+" "+frame.hotspotY+", default",duration:frame.duration};});
 }
 apply(element,name,time){
  const sequence=this.frames[name]??this.frames.arrow,total=sequence.reduce((sum,frame)=>sum+frame.duration,0);let at=Math.floor(time)%total,frame=sequence[0];for(const candidate of sequence){frame=candidate;if(at<candidate.duration)break;at-=candidate.duration;}
  if(this.current.get(element)!==frame.value){element.style.cursor=frame.value;this.current.set(element,frame.value);}return name;
 }
}
