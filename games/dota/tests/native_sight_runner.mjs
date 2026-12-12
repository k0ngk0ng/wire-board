import {DotaVision}from "../shared/vision.mjs";

export function prepare(input){
 const {vision:data,cases}=JSON.parse(input);
 const vision=new DotaVision(data);
 const {columns,rows,baseBlockers}=vision;
 const size=columns*rows;
 const buffer=(type,initial)=>{
  const raw=new type(size+2).fill(97);
  const cells=raw.subarray(1,size+1);
  if(initial)cells.set(initial);
  return {raw,cells};
 };
 const values=buffer(Uint8Array),explored=buffer(Uint8Array);
 const ground=buffer(Int16Array,vision.ground),blockers=buffer(Int16Array,baseBlockers);
 vision.ground=ground.cells;
 vision.blockers=blockers.cells;
 let current;
 function reset(index){
  DotaVision.nativeReveal=globalThis.dotaReveal;
  current=cases[index];
  values.cells.fill(0);
  explored.cells.fill(0);
  if(current.initial)explored.cells.set(vision.initial);
  if(current.omit)explored.cells.fill(19);
  for(const index of current.remembered??[])explored.cells[index]=1;
  blockers.cells.set(baseBlockers);
  for(const [cell,height]of current.changes??[])blockers.cells[cell]=height;
 }
 function run(){
  const memory=current.omit?undefined:explored.cells;
  for(const source of current.sources)vision.reveal(values.cells,source,source.radius,source.flying,memory);
 }
 return {reset,run,values:values.raw,explored:explored.raw,ground:ground.raw,blockers:blockers.raw};
}
