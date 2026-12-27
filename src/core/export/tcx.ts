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
 * Export an ActivityRecord to Garmin Training Center XML (.tcx) format (100% offline).
 * Compatible with Strava, Garmin Connect, Intervals.icu, and GoldenCheetah.
 */
export function exportActivityToTcx(activity: ActivityRecord): string {
  const startIso = new Date(activity.startedAt).toISOString();
  const trackpoints = activity.points
    .map((p) => {
      const iso = new Date(p.timestamp).toISOString();
      const speedMs = (p.speedKmh / 3.6).toFixed(2);
      const hrXml =
        p.heartRateBpm > 0
          ? `
            <HeartRateBpm>
              <Value>${Math.round(p.heartRateBpm)}</Value>
            </HeartRateBpm>`
          : '';
      const cadXml =
        p.cadenceRpm > 0
          ? `
            <Cadence>${Math.round(p.cadenceRpm)}</Cadence>`
          : '';
      const posXml =
        p.lat !== undefined && p.lon !== undefined
          ? `
            <Position>
              <LatitudeDegrees>${p.lat.toFixed(6)}</LatitudeDegrees>
              <LongitudeDegrees>${p.lon.toFixed(6)}</LongitudeDegrees>
            </Position>`
          : '';

      return `          <Trackpoint>
            <Time>${iso}</Time>${posXml}
            <AltitudeMeters>${p.elevationM.toFixed(1)}</AltitudeMeters>
            <DistanceMeters>${p.distanceM.toFixed(1)}</DistanceMeters>${hrXml}${cadXml}
            <Extensions>
              <ns3:TPX>
                <ns3:Speed>${speedMs}</ns3:Speed>
                <ns3:Watts>${Math.round(p.powerW)}</ns3:Watts>
              </ns3:TPX>
            </Extensions>
          </Trackpoint>`;
    })
    .join('\n');

  const avgHrXml =
    activity.summary.avgHrBpm > 0
      ? `
        <AverageHeartRateBpm><Value>${activity.summary.avgHrBpm}</Value></AverageHeartRateBpm>
        <MaximumHeartRateBpm><Value>${activity.summary.maxHrBpm}</Value></MaximumHeartRateBpm>`
      : '';

  return `<?xml version="1.0" encoding="UTF-8"?>
<TrainingCenterDatabase
  xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2"
  xmlns:ns3="http://www.garmin.com/xmlschemas/ActivityExtension/v2"
  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <Activities>
    <Activity Sport="Biking">
      <Id>${startIso}</Id>
      <Notes>${escapeXml(activity.title)}</Notes>
      <Lap StartTime="${startIso}">
        <TotalTimeSeconds>${activity.summary.durationSec}</TotalTimeSeconds>
        <DistanceMeters>${activity.summary.distanceM}</DistanceMeters>
        <MaximumSpeed>${(activity.summary.maxSpeedKmh / 3.6).toFixed(2)}</MaximumSpeed>
        <Calories>${Math.round(activity.summary.totalWorkKj * 1.05)}</Calories>${avgHrXml}
        <Intensity>Active</Intensity>
        <Cadence>${activity.summary.avgCadenceRpm}</Cadence>
        <TriggerMethod>Manual</TriggerMethod>
        <Track>
${trackpoints}
        </Track>
      </Lap>
      <Creator xsi:type="Device_t">
        <Name>TrainingBike Offline</Name>
      </Creator>
    </Activity>
  </Activities>
</TrainingCenterDatabase>
`;
}
