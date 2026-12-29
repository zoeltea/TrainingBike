import { BANDUNG_OPEN_NODES, type BandungRegion, type OpenMapNode } from '../core/routes/bandungNetworkData';
import type { SavedLocation } from '../types/cycling';

export const groupedNodes: Record<BandungRegion, OpenMapNode[]> = {
  utara: [],
  pusat: [],
  timur: [],
  selatan: [],
  barat: [],
};
for (const n of BANDUNG_OPEN_NODES) {
  groupedNodes[n.region].push(n);
}

interface BandungLocationOptionsProps {
  /** Optional user auto-saved custom locations persisted in IndexedDB */
  savedLocations?: SavedLocation[];
}

export function BandungLocationOptions({ savedLocations = [] }: BandungLocationOptionsProps = {}) {
  const savedByRegion: Record<BandungRegion, SavedLocation[]> = {
    utara: [],
    pusat: [],
    timur: [],
    selatan: [],
    barat: [],
  };
  for (const loc of savedLocations) {
    if (savedByRegion[loc.region]) {
      savedByRegion[loc.region].push(loc);
    }
  }

  return (
    <>
      {(['utara', 'pusat', 'timur', 'selatan', 'barat'] as BandungRegion[]).map((reg) => (
        <optgroup key={reg} label={`Bandung ${reg.charAt(0).toUpperCase() + reg.slice(1)}`}>
          {savedByRegion[reg].map((loc) => (
            <option key={loc.id} value={loc.id}>
              ★ {loc.name}
            </option>
          ))}
          {groupedNodes[reg].map((n) => (
            <option key={n.id} value={n.id}>
              {n.name}
            </option>
          ))}
        </optgroup>
      ))}
    </>
  );
}
