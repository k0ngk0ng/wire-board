import { Cover } from './Cover';
export default { id: 'redalert', name: '红色警戒', description: '2～8 人实时战略遭遇战。建立基地、采集矿石，指挥盟军或苏军争夺战场。', category: 'realtime', minPlayers: 2, maxPlayers: 8, playerCounts: [2, 3, 4, 5, 6, 7, 8], requiresFullTable: false, supportsBots: true, realtime: true, ownsSounds: true, viewportFit: true, viewportAspect: 16 / 10, fullscreenToolbarOverlay: true, Cover } as const;
