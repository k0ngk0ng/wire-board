export type MapOption = { id: string; name: string; size: string; theater: '温带' | '雪地' };

export const DEFAULT_MAP_ID = 'EIGHT';

export const MAP_OPTIONS: readonly MapOption[] = [
  { id: 'EIGHT', name: '卡洛登荒原', size: '126×64', theater: '温带' },
  { id: 'PATHBYND', name: '彼岸之路', size: '96×96', theater: '温带' },
  { id: 'CENTRAL', name: '中央冲突', size: '96×96', theater: '温带' },
  { id: 'OREGARDN', name: '矿石花园', size: '96×96', theater: '温带' },
  { id: 'NEARFAR', name: '咫尺天涯', size: '64×64', theater: '温带' },
  { id: 'OPENWAR', name: '全面战争', size: '126×126', theater: '温带' },
  { id: 'DESOLATE', name: '极地荒原', size: '96×96', theater: '雪地' },
  { id: 'NORTHNW', name: '西北偏北', size: '96×96', theater: '雪地' },
  { id: 'SUPORE', name: '超级矿石花园', size: '126×126', theater: '温带' },
  { id: 'ARENAVAL', name: '竞技场山谷', size: '126×126', theater: '温带' },
  { id: 'BRIDGEHD', name: '超级桥头堡', size: '126×126', theater: '温带' },
  { id: 'COMBATZN', name: '战区争霸', size: '126×126', theater: '温带' },
  { id: 'THEBERG', name: '冰山要塞', size: '126×126', theater: '雪地' },
  { id: 'WATCHSTP', name: '步步惊心', size: '126×126', theater: '雪地' },
];

export const MAP_IDS = new Set(MAP_OPTIONS.map(option => option.id));
