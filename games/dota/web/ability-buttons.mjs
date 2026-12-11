export function abilityButtonVisible(ability){
 const button=ability?.button;return Array.isArray(button)&&button.length===2&&Number.isSafeInteger(button[0])&&Number.isSafeInteger(button[1])&&button[0]>=0&&button[0]<4&&button[1]>=0&&button[1]<3;
}
