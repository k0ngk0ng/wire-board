import type {GameModule} from "../../../web/src/game-api/module";

declare const catalog: Omit<GameModule,"Board">;
export default catalog;
