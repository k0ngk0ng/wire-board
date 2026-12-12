import type {OptionsProps}from "../../../web/src/game-api/module";

const selections={ap:"全阵营选择",ar:"全随机",normal:"阵营选择",sd:"三选一"} as const;
export type RoomOptions={selection:keyof typeof selections;easy:boolean;playerTeams?:number[];factions?:(0|1)[]};
export const defaultOptions:RoomOptions={selection:"ap",easy:false};

export function Options({value,onChange,disabled}:OptionsProps<RoomOptions>){
 const current={...defaultOptions,...value};
 return <div className="form-grid" style={{gridTemplateColumns:"repeat(auto-fit, minmax(min(150px, 100%), 1fr))",alignItems:"end"}}>
  <label style={{marginBottom:0}}>
   选人模式
   <select aria-label="选人模式" value={current.selection} disabled={disabled}
    onChange={event=>onChange({...current,selection:event.currentTarget.value as RoomOptions["selection"]})}>
    {Object.entries(selections).map(([id,name])=><option key={id} value={id}>{name}</option>)}
   </select>
  </label>
  <label style={{display:"flex",alignItems:"center",gap:8,minHeight:50,marginBottom:0}}>
   <input type="checkbox" checked={current.easy} disabled={disabled}
    style={{width:18,height:18,minHeight:18,margin:0,padding:0}}
    onChange={event=>onChange({...current,easy:event.currentTarget.checked})}/>
   简单模式 (EM)
  </label>
 </div>;
}
