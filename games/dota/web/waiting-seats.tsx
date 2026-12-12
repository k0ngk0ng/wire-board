import {Leaf,Plus,Skull} from "lucide-react";
import type {GameRoom,WaitingSeatsProps} from "../../../web/src/game-api/module";
import type {RoomOptions} from "./room-options";
import "./waiting-seats.css";

const sides=[
  {id:"dota-sentinel",label:"近卫",icon:Leaf},
  {id:"dota-scourge",label:"天灾",icon:Skull},
] as const;

function members(room:GameRoom,options?:Partial<RoomOptions>){
  const seats:[number[],number[]]=[[],[]];
  const values=options?.factions??options?.playerTeams;
  room.seats.forEach((_,actor)=>{
    const team=values?.[actor];
    seats[team===0||team===1?team:actor%2].push(actor);
  });
  return seats;
}

export function factionGroups(room:GameRoom){
  const teams=members(room,room.options as Partial<RoomOptions>|undefined);
  return sides.map(({id,label},team)=>({id,label,seats:teams[team]}));
}

export function startBlockReason(room:GameRoom,options:RoomOptions){
  if(members(room,options).some(team=>team.length===0))return "近卫和天灾各需至少一人才能开局。";
}

export function WaitingSeats({room,options,busy,prepare,renderSeat}:WaitingSeatsProps<RoomOptions>){
  const teams=members(room,options);
  const capacity=teams.map(group=>group.length);
  for(let i=room.seats.length;i<Math.min(room.capacity,10);i++)capacity[capacity[0]<=capacity[1]?0:1]++;
  const self=room.seats[room.you];
  const canMove=room.status==="waiting"&&self&&!self.left&&!self.bot&&!room.spectating&&!busy;
  return (
    <div className="dota-factions">
      <div className="dota-faction-columns">
        {sides.map(({id,label,icon:Icon},team)=>{
          const actors=teams[team];
          const own=actors.includes(room.you);
          const vacancies=capacity[team]-actors.length;
          const available=!own&&actors.filter(actor=>!room.seats[actor].bot).length<5;
          const join=()=>{if(canMove&&available)prepare({type:"faction",team});};
          return (
            <section key={id} className="dota-faction" data-dota-faction={team} aria-label={label}>
              <header className="dota-faction-heading">
                <Icon size={18} aria-hidden="true"/>
                <h3>{label}</h3>
                {own&&<span className="dota-faction-own">我方</span>}
                <span className="dota-faction-count">{actors.length} / {capacity[team]}</span>
              </header>
              {actors.map(actor=>(
                <div key={room.seats[actor].id} className="dota-faction-player" aria-current={room.you===actor?true:undefined}>
                  {renderSeat(actor)}
                </div>
              ))}
              {vacancies>0&&(
                <div className="dota-faction-vacancies">
                  {Array.from({length:vacancies},(_,slot)=>(
                    <button key={slot} type="button" className="dota-faction-vacancy" data-dota-vacancy={slot}
                      data-join-faction={team} disabled={!canMove||!available} onClick={join}
                      aria-label={own?label+"空位":"加入"+label}>
                      <Plus size={17} aria-hidden="true"/>
                      {!slot&&!own&&<span>加入{label}</span>}
                    </button>
                  ))}
                </div>
              )}
              {!vacancies&&available&&self&&!room.spectating&&(
                <button type="button" className="dota-faction-join" data-join-faction={team} disabled={!canMove} onClick={join}>
                  加入{label}
                </button>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
