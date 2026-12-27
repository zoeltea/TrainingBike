import type { Workout, WorkoutBlock } from '../../types/cycling';

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function unescapeXml(text: string): string {
  return text
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&');
}

function getAttr(attrString: string, name: string): string | undefined {
  const regex = new RegExp(`${name}=["']([^"']+)["']`, 'i');
  const m = attrString.match(regex);
  return m ? m[1] : undefined;
}

/**
 * Serialize a Workout into standard Zwift Workout (.zwo) XML format.
 * Note: .zwo represents power as a decimal fraction of FTP (e.g., 0.88 = 88% FTP).
 */
export function workoutToZwo(workout: Workout, referenceFtp = 220): string {
  const toFtpFrac = (val: number, unit: 'ftpPct' | 'watts'): string => {
    const frac = unit === 'ftpPct' ? val : val / Math.max(50, referenceFtp);
    return Math.max(0.1, frac).toFixed(2);
  };

  const blockLines: string[] = [];

  for (const b of workout.blocks) {
    const cadenceAttr = b.cadenceTarget ? ` Cadence="${Math.round(b.cadenceTarget)}"` : '';
    const cueChild = b.cueText
      ? `\n      <textevent timeoffset="5" message="${escapeXml(b.cueText)}" />\n    `
      : '';

    if (b.type === 'warmup') {
      const pLow = toFtpFrac(b.powerStart, b.unit);
      const pHigh = toFtpFrac(b.powerEnd ?? b.powerStart, b.unit);
      blockLines.push(
        cueChild
          ? `    <Warmup Duration="${Math.round(b.durationSec)}" PowerLow="${pLow}" PowerHigh="${pHigh}"${cadenceAttr}>${cueChild}</Warmup>`
          : `    <Warmup Duration="${Math.round(b.durationSec)}" PowerLow="${pLow}" PowerHigh="${pHigh}"${cadenceAttr} />`,
      );
    } else if (b.type === 'cooldown') {
      const pHigh = toFtpFrac(b.powerStart, b.unit);
      const pLow = toFtpFrac(b.powerEnd ?? b.powerStart, b.unit);
      blockLines.push(
        cueChild
          ? `    <Cooldown Duration="${Math.round(b.durationSec)}" PowerLow="${pHigh}" PowerHigh="${pLow}"${cadenceAttr}>${cueChild}</Cooldown>`
          : `    <Cooldown Duration="${Math.round(b.durationSec)}" PowerLow="${pHigh}" PowerHigh="${pLow}"${cadenceAttr} />`,
      );
    } else if (b.type === 'intervals') {
      const repeat = Math.max(1, Math.round(b.repeat ?? 1));
      const onDur = Math.round(b.durationSec);
      const offDur = Math.round(b.offDurationSec ?? 60);
      const onPower = toFtpFrac(b.powerStart, b.unit);
      const offPower = toFtpFrac(b.offPower ?? (b.unit === 'ftpPct' ? 0.5 : 100), b.unit);
      blockLines.push(
        cueChild
          ? `    <IntervalsT Repeat="${repeat}" OnDuration="${onDur}" OffDuration="${offDur}" OnPower="${onPower}" OffPower="${offPower}"${cadenceAttr}>${cueChild}</IntervalsT>`
          : `    <IntervalsT Repeat="${repeat}" OnDuration="${onDur}" OffDuration="${offDur}" OnPower="${onPower}" OffPower="${offPower}"${cadenceAttr} />`,
      );
    } else if (b.type === 'freeride') {
      blockLines.push(
        cueChild
          ? `    <FreeRide Duration="${Math.round(b.durationSec)}" FlatRoad="1">${cueChild}</FreeRide>`
          : `    <FreeRide Duration="${Math.round(b.durationSec)}" FlatRoad="1" />`,
      );
    } else {
      const p = toFtpFrac(b.powerStart, b.unit);
      blockLines.push(
        cueChild
          ? `    <SteadyState Duration="${Math.round(b.durationSec)}" Power="${p}"${cadenceAttr}>${cueChild}</SteadyState>`
          : `    <SteadyState Duration="${Math.round(b.durationSec)}" Power="${p}"${cadenceAttr} />`,
      );
    }
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<workout_file>
  <author>${escapeXml(workout.author || 'TrainingBike')}</author>
  <name>${escapeXml(workout.name)}</name>
  <description>${escapeXml(workout.description || '')}</description>
  <sportType>bike</sportType>
  <workout>
${blockLines.join('\n')}
  </workout>
</workout_file>
`;
}

/**
 * Parse a Zwift Workout (.zwo) XML string into a TrainingBike Workout object.
 */
export function parseZwoToWorkout(xml: string, fallbackName = 'Imported ZWO Workout'): Workout {
  const nameMatch = xml.match(/<name[^>]*>([\s\S]*?)<\/name>/i);
  const descMatch = xml.match(/<description[^>]*>([\s\S]*?)<\/description>/i);
  const authorMatch = xml.match(/<author[^>]*>([\s\S]*?)<\/author>/i);

  const workoutSectionMatch = xml.match(/<workout[^>]*>([\s\S]*?)<\/workout>/i);
  if (!workoutSectionMatch) {
    throw new Error('File .zwo tidak memiliki tag <workout>.');
  }

  const body = workoutSectionMatch[1];
  const blockRegex = /<(Warmup|Cooldown|SteadyState|IntervalsT|FreeRide|Ramp)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/gi;
  const blocks: WorkoutBlock[] = [];
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = blockRegex.exec(body)) !== null) {
    const tag = match[1].toLowerCase();
    const attrs = match[2] ?? '';
    const inner = match[3] ?? '';

    const cueMatch = inner.match(/<textevent[^>]*message=["']([^"']+)["']/i);
    const cueText = cueMatch ? unescapeXml(cueMatch[1]) : undefined;
    const cadenceRaw = getAttr(attrs, 'Cadence');
    const cadenceTarget = cadenceRaw ? Number(cadenceRaw) : undefined;
    const id = `zwo-${Date.now()}-${idx++}`;

    if (tag === 'warmup' || tag === 'ramp') {
      const durationSec = Math.max(10, Number(getAttr(attrs, 'Duration') ?? 300));
      const powerStart = Number(getAttr(attrs, 'PowerLow') ?? 0.45);
      const powerEnd = Number(getAttr(attrs, 'PowerHigh') ?? 0.75);
      blocks.push({
        id,
        type: 'warmup',
        label: tag === 'ramp' ? 'Ramp' : 'Warmup',
        durationSec,
        unit: 'ftpPct',
        powerStart,
        powerEnd,
        cadenceTarget,
        cueText,
      });
    } else if (tag === 'cooldown') {
      const durationSec = Math.max(10, Number(getAttr(attrs, 'Duration') ?? 300));
      // In ZWO files, Cooldown often has PowerLow > PowerHigh or PowerLow < PowerHigh; handle gracefully
      const p1 = Number(getAttr(attrs, 'PowerLow') ?? 0.55);
      const p2 = Number(getAttr(attrs, 'PowerHigh') ?? 0.35);
      blocks.push({
        id,
        type: 'cooldown',
        label: 'Cooldown',
        durationSec,
        unit: 'ftpPct',
        powerStart: Math.max(p1, p2),
        powerEnd: Math.min(p1, p2),
        cadenceTarget,
        cueText,
      });
    } else if (tag === 'intervalst') {
      const repeat = Math.max(1, Number(getAttr(attrs, 'Repeat') ?? 3));
      const durationSec = Math.max(5, Number(getAttr(attrs, 'OnDuration') ?? 120));
      const offDurationSec = Math.max(5, Number(getAttr(attrs, 'OffDuration') ?? 120));
      const powerStart = Number(getAttr(attrs, 'OnPower') ?? 1.0);
      const offPower = Number(getAttr(attrs, 'OffPower') ?? 0.5);
      blocks.push({
        id,
        type: 'intervals',
        label: `Intervals ${repeat}x`,
        durationSec,
        unit: 'ftpPct',
        powerStart,
        repeat,
        offDurationSec,
        offPower,
        cadenceTarget,
        cueText,
      });
    } else if (tag === 'freeride') {
      const durationSec = Math.max(10, Number(getAttr(attrs, 'Duration') ?? 300));
      blocks.push({
        id,
        type: 'freeride',
        label: 'Free Ride',
        durationSec,
        unit: 'ftpPct',
        powerStart: 0.7,
        cueText,
      });
    } else {
      const durationSec = Math.max(5, Number(getAttr(attrs, 'Duration') ?? 300));
      const powerStart = Number(getAttr(attrs, 'Power') ?? 0.75);
      blocks.push({
        id,
        type: 'steady',
        label: 'Steady State',
        durationSec,
        unit: 'ftpPct',
        powerStart,
        cadenceTarget,
        cueText,
      });
    }
  }

  if (blocks.length === 0) {
    throw new Error('Tidak ditemukan blok latihan yang dikenali di dalam file .zwo.');
  }

  const now = Date.now();
  return {
    id: `custom-zwo-${now}-${Math.random().toString(36).slice(2, 6)}`,
    name: nameMatch ? unescapeXml(nameMatch[1].trim()) : fallbackName,
    description: descMatch ? unescapeXml(descMatch[1].trim()) : 'Imported from .zwo file',
    category: 'custom',
    isPreset: false,
    author: authorMatch ? unescapeXml(authorMatch[1].trim()) : 'Imported',
    blocks,
    createdAt: now,
    updatedAt: now,
  };
}
