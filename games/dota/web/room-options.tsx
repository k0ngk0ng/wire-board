import type {OptionsProps}from "../../../web/src/game-api/module";

const selections={ap:"全阵营选择",ar:"全随机",normal:"阵营选择",sd:"三选一"} as const;
const preparationTimes=[[30,"30 秒"],[60,"1 分钟"],[90,"1 分 30 秒"],[120,"2 分钟"],[180,"3 分钟"],[0,"原版"]] as const;
export type RoomOptions={selection:keyof typeof selections;easy:boolean;preparationSeconds?:number;playerTeams?:number[];factions?:(0|1)[]};
export const defaultOptions:RoomOptions={selection:"ap",easy:false};

export function Options({value,onChange,disabled}:OptionsProps<RoomOptions>){
 const {preparationSeconds=60,...current}={...defaultOptions,...value};
 const change=(next:RoomOptions,seconds=preparationSeconds)=>onChange(seconds===60?next:{...next,preparationSeconds:seconds});
 return <div className="form-grid" style={{gridTemplateColumns:"repeat(auto-fit, minmax(min(150px, 100%), 1fr))",alignItems:"end"}}>
  <label style={{minWidth:0,marginBottom:0}}>
   选人模式
   <select aria-label="选人模式" value={current.selection} disabled={disabled}
    onChange={event=>change({...current,selection:event.currentTarget.value as RoomOptions["selection"]})}>
    {Object.entries(selections).map(([id,name])=><option key={id} value={id}>{name}</option>)}
   </select>
  </label>
  <label style={{minWidth:0,marginBottom:0}}>
   准备时间
   <select aria-label="准备时间" value={preparationSeconds} disabled={disabled}
    onChange={event=>change(current,Number(event.currentTarget.value))}>
    {preparationTimes.map(([seconds,name])=><option key={seconds} value={seconds}>{name}</option>)}
   </select>
  </label>
  <label style={{display:"flex",alignItems:"center",gap:8,minHeight:50,marginBottom:0}}>
   <input type="checkbox" checked={current.easy} disabled={disabled}
    style={{width:18,height:18,minHeight:18,margin:0,padding:0}}
    onChange={event=>change({...current,easy:event.currentTarget.checked})}/>
   简单模式 (EM)
  </label>
 </div>;
}
