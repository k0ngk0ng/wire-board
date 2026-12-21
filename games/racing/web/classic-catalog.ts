import vehicles from "./classic-vehicles.json" with { type: "json" };
import type { ClassicPalette } from "./classic-paint";

export type ClassicVehicleDefinition = {
  id: string;
  name: string;
  sourceName: string;
  previewKey?: string;
  paintKey?: string;
  dimensions: number[];
  colors: ClassicPalette[];
  maxSpeedKmh: number;
  mass: number;
  groundOffset: number;
};
export const classicVehicles = vehicles as ClassicVehicleDefinition[];
const classicSeatDefaults = ["p911", "fm50", "ldia", "mcf1", "ccor"] as const;
export const classicDefaultVehicleForSeat = (seat: number) =>
  classicSeatDefaults[
    ((Math.trunc(Number.isFinite(seat) ? seat : 0) % classicSeatDefaults.length) +
      classicSeatDefaults.length) %
      classicSeatDefaults.length
  ];
export const classicVehicleByID = (id: string) =>
  classicVehicles.find((vehicle) => vehicle.id === id) ?? classicVehicles[0];
export const classicDefaultTrack = "shanghai";
export const classicTrackNames = {
  shanghai: "上海国际赛车场",
  france: "法国乡间公路",
  coastal: "海豚湾",
  uk: "凯尔特遗迹",
  park: "金迪亚克公园",
  germany: "德国乡间公路",
} as const;

export const modernCars = ["tesla", "mustang", "veyron"] as const;
export type ModernCar = (typeof modernCars)[number];
export function isModernCar(id: string): id is ModernCar {
  return modernCars.some(model => model === id);
}

export const importedCars = ["evo10", "spyderrs", "octavia", "model3", "ae86"] as const;
export type ImportedCar = (typeof importedCars)[number];
export function isImportedCar(id: string): id is ImportedCar {
  return importedCars.some(model => model === id);
}
