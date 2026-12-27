import type { ActivityRecord } from '../../types/cycling';

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Export an ActivityRecord with GPS trackpoints to standard GPX 1.1 XML
 * with Garmin TrackPointExtension (HR, Cadence) + Power extensions.
 * Recognized natively by Strava, Komoot, RideWithGPS, and Intervals.icu.
 */
export function exportActivityToGpx(activity: ActivityRecord): string {
  const startIso = new Date(activity.startedAt).toISOString();
  const trkpts = activity.points
    .filter(
      (p) =>
        typeof p.lat === 'number' &&
        typeof p.lon === 'number' &&
        Number.isFinite(p.lat) &&
        Number.isFinite(p.lon),
    )
    .map((p) => {
      const iso = new Date(p.timestamp).toISOString();
      const hrTag = p.heartRateBpm > 0 ? `<gpxtpx:hr>${Math.round(p.heartRateBpm)}</gpxtpx:hr>` : '';
      const cadTag = p.cadenceRpm > 0 ? `<gpxtpx:cad>${Math.round(p.cadenceRpm)}</gpxtpx:cad>` : '';
      return `      <trkpt lat="${p.lat!.toFixed(6)}" lon="${p.lon!.toFixed(6)}">
        <ele>${p.elevationM.toFixed(1)}</ele>
        <time>${iso}</time>
        <extensions>
          <power>${Math.round(p.powerW)}</power>
          <gpxtpx:TrackPointExtension>${hrTag}${cadTag}</gpxtpx:TrackPointExtension>
        </extensions>
      </trkpt>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="TrainingBike 3D"
  xmlns="http://www.topografix.com/GPX/1/1"
  xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1"
  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
  xsi:schemaLocation="http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd">
  <metadata>
    <name>${escapeXml(activity.title)}</name>
    <time>${startIso}</time>
  </metadata>
  <trk>
    <name>${escapeXml(activity.title)}</name>
    <type>VirtualRide</type>
    <trkseg>
${trkpts}
    </trkseg>
  </trk>
</gpx>
`;
}
