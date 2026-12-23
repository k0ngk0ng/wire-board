const buffers=new WeakMap();

function root(parents,label){let found=label;while(parents[found]!==found)found=parents[found];while(label!==found){const next=parents[label];parents[label]=found;label=next;}return found;}

export function labelTerrain(map,blocked){
 const width=map.width,count=width*map.height,labels=new Int32Array(count);let parents=buffers.get(map);if(!parents||parents.length<count+1){parents=new Int32Array(count+1);buffers.set(map,parents);}let next=0;
 for(let at=0;at<count;at++){
  if(!map.walk[at]||blocked[at])continue;const left=at%width?labels[at-1]:0,above=at>=width?labels[at-width]:0;
  if(!left&&!above){next++;parents[next]=next;labels[at]=next;}
  else if(!left||!above||left===above)labels[at]=left||above;
  else{const first=root(parents,left),second=root(parents,above),lower=Math.min(first,second),upper=Math.max(first,second);parents[upper]=lower;labels[at]=lower;}
 }
 for(let label=1;label<=next;label++)parents[label]=root(parents,label);
 const sizes=[0];let groups=0;
 for(let at=0;at<count;at++){const label=labels[at];if(!label)continue;let value=parents[label];if(value>0){const parent=value;value=parents[parent];if(value>0){groups++;value=-groups;parents[parent]=value;}parents[label]=value;}const group=-value;labels[at]=group;sizes[group]=(sizes[group]??0)+1;}
 return {labels,sizes};
}

export function terrainRuns(map,labels){
 const nodes=[],index=new Int32Array(labels.length).fill(-1),rows=[];
 for(let y=0;y<map.height;y++){const row=[];for(let x=0;x<map.width;x++){if(!labels[y*map.width+x])continue;const left=x,id=nodes.length;while(x+1<map.width&&labels[y*map.width+x+1])x++;nodes.push({left,right:x,y,neighbors:[]});row.push(id);for(let col=left;col<=x;col++)index[y*map.width+col]=id;}rows.push(row);}
 for(let y=1;y<rows.length;y++){const above=rows[y-1],below=rows[y];let first=0,second=0;while(first<above.length&&second<below.length){const a=nodes[above[first]],b=nodes[below[second]];if(a.left<=b.right&&b.left<=a.right){a.neighbors.push(below[second]);b.neighbors.push(above[first]);}if(a.right<=b.right)first++;else second++;}}
 const count=nodes.length*2;return {width:map.width,nodes,index,lower:new Int32Array(count),upper:new Int32Array(count),seen:new Uint32Array(count),targets:new Uint32Array(count),queue:new Uint32Array(count),serial:0};
}

export function preservesTerrainConnections(graph,cells,box){
 if(!cells.length)return true;const {nodes,index,lower,upper,seen,targets,queue,width}=graph;graph.serial=(graph.serial+1)>>>0;if(!graph.serial){seen.fill(0);targets.fill(0);graph.serial=1;}const serial=graph.serial;let pending=0;
 for(let id=0;id<nodes.length;id++){const node=nodes[id],at=id*2,split=node.y>=box.top&&node.y<box.bottom&&node.left<box.right&&node.right>=box.left;lower[at]=node.left;upper[at]=split?Math.min(node.right,box.left-1):node.right;lower[at+1]=split?Math.max(node.left,box.right):1;upper[at+1]=split?node.right:0;}
 function part(cell){const parent=index[cell];if(parent<0)return -1;const x=cell%width,at=parent*2;return x>=lower[at]&&x<=upper[at]?at:x>=lower[at+1]&&x<=upper[at+1]?at+1:-1;}
 for(const cell of cells){const at=part(cell);if(at<0)return false;if(targets[at]!==serial){targets[at]=serial;pending++;}}
 const start=part(cells[0]);queue[0]=start;seen[start]=serial;pending--;let head=0,tail=1;
 while(head<tail&&pending){const at=queue[head++];for(const id of nodes[at>>1].neighbors)for(let side=0;side<2;side++){const next=id*2+side;if(seen[next]===serial||lower[next]>upper[next]||lower[next]>upper[at]||upper[next]<lower[at])continue;seen[next]=serial;queue[tail++]=next;if(targets[next]===serial)pending--;}}
 return pending===0;
}
