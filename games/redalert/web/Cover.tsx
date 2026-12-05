import { useContext } from 'react';
import { AssetsContext } from '../../../web/src/ui/board-host';
import { coverURL } from './publication';
export function Cover() { const base = useContext(AssetsContext); return <img src={coverURL(base)} width={480} height={285} alt="原版红警封面：红色标识、绿色瞄准镜与坦克" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />; }
