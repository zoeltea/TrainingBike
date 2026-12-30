import type { RiderProfile } from '../../types/cycling';
const frames = [
  ['polygon-helios-a8x', 'Polygon Helios A8X', 'road_allround', 'POLYGON', 7.5, 0.308, 0.004, 86.0, 84.0],
  [
    'specialized-tarmac-sl8',
    'Specialized S-Works Tarmac SL8',
    'road_allround',
    'S-WORKS',
    6.8,
    0.3,
    0.0039,
    92.0,
    94.0,
  ],
  ['pinarello-dogma-f', 'Pinarello Dogma F', 'road_allround', 'PINARELLO', 6.9, 0.303, 0.0039, 90.0, 92.0],
  ['giant-tcr-sl', 'Giant TCR Advanced SL', 'road_allround', 'GIANT', 6.7, 0.312, 0.004, 82.0, 95.0],
  ['cervelo-s5', 'Cervélo S5', 'road_aero', 'CERVÉLO', 7.5, 0.285, 0.0038, 98.0, 78.0],
  ['canyon-aeroad-cfr', 'Canyon Aeroad CFR', 'road_aero', 'CANYON', 7.3, 0.288, 0.0038, 96.0, 83.0],
  ['trek-madone-g8', 'Trek Madone SLR Gen 8', 'road_aero', 'TREK', 7.2, 0.29, 0.0038, 95.0, 85.0],
  [
    'specialized-aethos',
    'Specialized S-Works Aethos',
    'road_climbing',
    'S-WORKS',
    6.1,
    0.326,
    0.004,
    74.0,
    100.0,
  ],
  ['canyon-ultimate-cfr', 'Canyon Ultimate CFR', 'road_climbing', 'CANYON', 6.4, 0.316, 0.004, 82.0, 97.0],
  [
    'polygon-strattos-s8d',
    'Polygon Strattos S8D',
    'road_climbing',
    'POLYGON',
    7.9,
    0.322,
    0.0041,
    76.0,
    80.0,
  ],
  ['cervelo-p5', 'Cervélo P5', 'tt_triathlon', 'CERVÉLO', 8.4, 0.238, 0.0037, 100.0, 62.0],
  ['canyon-speedmax-cfr', 'Canyon Speedmax CFR', 'tt_triathlon', 'CANYON', 8.5, 0.24, 0.0037, 99.0, 60.0],
  ['polygon-tambora-g8x', 'Polygon Tambora G8X', 'gravel', 'POLYGON', 8.9, 0.348, 0.005, 68.0, 76.0],
  ['specialized-crux-pro', 'Specialized Crux Pro', 'gravel', 'SPECIALIZED', 7.8, 0.342, 0.0049, 72.0, 84.0],
  ['polygon-syncline-c5', 'Polygon Syncline C5', 'mtb_xc', 'POLYGON', 10.8, 0.398, 0.0066, 48.0, 66.0],
  ['scott-spark-rc', 'Scott Spark RC World Cup', 'mtb_xc', 'SCOTT', 10.1, 0.392, 0.0064, 52.0, 72.0],
  ['colnago-y1rs', 'Colnago Y1Rs', 'road_aero', 'COLNAGO', 7.4, 0.286, 0.0038, 97.0, 82.0],
] as const;
const rims = [
  ['lightweight-meilenstein', 'Lightweight Meilenstein Evo', '24mm', -0.42, 0.004, 0.0, 74.0, 100.0],
  ['shimano-da-c36', 'Shimano Dura-Ace C36', '36mm', -0.25, -0.002, 0.0, 82.0, 95.0],
  ['entity-wr3-38', 'Entity WR3 Carbon 38', '38mm', -0.1, 0.0, 0.0, 78.0, 86.0],
  ['roval-rapide-clx2', 'Roval Rapide CLX II', '51/60mm', 0.0, -0.011, -0.0001, 94.0, 86.0],
  ['enve-ses-45', 'ENVE SES 4.5', '50/56mm', -0.05, -0.01, -0.0001, 93.0, 88.0],
  ['dtswiss-arc-1100-50', 'DT Swiss ARC 1100 Dicut 50', '50mm', 0.02, -0.01, 0.0, 92.0, 85.0],
  ['zipp-454-nsw', 'Zipp 454 NSW', '58mm Sawtooth', -0.08, -0.013, -0.0001, 96.0, 88.0],
  ['zipp-858-super9', 'Zipp 858 NSW + Super-9 Disc', '85mm + Disc', 0.32, -0.02, -0.0002, 100.0, 62.0],
  ['dtswiss-arc-disc', 'DT Swiss ARC 1100 Disc', '80mm + Disc', 0.35, -0.019, -0.0002, 99.0, 60.0],
  ['zipp-303-xplr', 'Zipp 303 XPLR SW', '42mm Gravel', -0.12, -0.004, -0.0003, 74.0, 82.0],
  ['entity-xcd-29', 'Entity XCD 29 Carbon', '29×2.2" MTB', 0.0, 0.0, 0.0, 50.0, 70.0],
  ['dtswiss-xrc-1200', 'DT Swiss XRC 1200 Spline 29', '29×2.2" XC', -0.28, -0.002, -0.0004, 54.0, 80.0],
  ['trispoke-disc', 'Tri-Spoke Aero + Rear Disc', 'Tri-Spoke + Disc', 0.28, -0.021, -0.0002, 100.0, 61.0],
] as const;
export type BikeTypeId = (typeof frames)[number][2];
export const categories = {
  road_allround: 'All-Round',
  road_aero: 'Aero',
  road_climbing: 'Climbing',
  tt_triathlon: 'TT',
  gravel: 'Gravel',
  mtb_xc: 'MTB',
};
const paints = [
  '#de4124',
  '#dedede',
  '#9b222b',
  '#174681',
  '#14a499',
  '#eceae3',
  '#274ebb',
  '#69364a',
  '#608a81',
  '#102c56',
  '#dc233c',
  '#262935',
  '#c49452',
  '#78659c',
  '#17775e',
  '#cec74a',
  '#1c2026',
];
export const bikes = frames.map(([id, name, type, logo, weightKg, cda, crr, aero, climb], i) => ({
  id,
  name,
  type,
  logo,
  weightKg,
  cda,
  crr,
  aero,
  climb,
  paint: paints[i],
}));
const logos = [
  'LIGHTWEIGHT',
  'DURA-ACE',
  'ENTITY',
  'ROVAL',
  'ENVE',
  'DT SWISS',
  'ZIPP',
  'ZIPP',
  'DT SWISS',
  'ZIPP',
  'ENTITY',
  'DT SWISS',
  'ZIPP',
];
export const wheels = rims.map(([id, name, profile, deltaWeightKg, deltaCda, deltaCrr, aero, climb], i) => {
  const disc = profile.includes('Disc');
  const types: BikeTypeId[] =
    id === 'zipp-303-xplr'
      ? ['gravel']
      : profile.includes('29×')
        ? ['mtb_xc']
        : disc
          ? ['tt_triathlon', 'road_aero']
          : ['road_allround', 'road_aero', 'road_climbing'];
  if (id === 'zipp-454-nsw') types.push('tt_triathlon');
  return { id, name, profile, deltaWeightKg, deltaCda, deltaCrr, aero, climb, types, disc, logo: logos[i] };
});
export type RiderProfileAppearance = Pick<RiderProfile, 'avatar' | 'bikeSetup'>;
export interface BikeSetupConfig {
  bikeModelId: string;
  bikeType: BikeTypeId;
  wheelsetId: string;
  frameColor: string;
  accentColor: string;
  useFactoryPaint: boolean;
  autoApplyPhysics: boolean;
}
export const traits = {
  body: ['male_lean', 'male_athletic', 'male_power', 'female_lean', 'female_athletic'],
  skin: ['#f4cfb4', '#e9b58e', '#ce9168', '#ad704a', '#854f35', '#523327'],
  hair: ['short_fade', 'buzz', 'medium_wave', 'ponytail', 'bun', 'sport_hijab', 'bald'],
  beard: ['none', 'stubble', 'beard'],
  helmet: ['aero_vented', 'aero_closed', 'tt_teardrop', 'mtb_visor', 'urban_shell'],
  glasses: ['shield_mirror', 'sport_clear', 'classic_dark', 'none'],
  pattern: ['pro_chevron', 'bandung_highland', 'polka_kom', 'aero_stripes', 'gradient_fade', 'classic_solid'],
  coverage: ['short_bib', 'long_tights'],
  socks: ['low', 'mid', 'aero_tall'],
} as const;
export type RiderAvatarConfig = { [K in keyof typeof traits]: (typeof traits)[K][number] } & {
  hairColor: string;
  helmetColor: string;
  shoeColor: string;
};
const base: RiderAvatarConfig = {
  body: 'male_lean',
  skin: traits.skin[2],
  hair: 'short_fade',
  beard: 'none',
  helmet: 'aero_vented',
  glasses: 'shield_mirror',
  pattern: 'pro_chevron',
  coverage: 'short_bib',
  socks: 'mid',
  hairColor: '#30231e',
  helmetColor: '#f2f1ea',
  shoeColor: '#fafafa',
};
export const presets: Record<string, RiderAvatarConfig> = {
  pro_climber: base,
  pro_sprinter: {
    ...base,
    body: 'male_power',
    hair: 'buzz',
    beard: 'stubble',
    helmet: 'aero_closed',
    pattern: 'aero_stripes',
  },
  endurance_woman: {
    ...base,
    body: 'female_athletic',
    hair: 'ponytail',
    glasses: 'sport_clear',
    pattern: 'gradient_fade',
  },
  hijab_cyclist: {
    ...base,
    body: 'female_lean',
    hair: 'sport_hijab',
    coverage: 'long_tights',
    hairColor: '#242b45',
    pattern: 'bandung_highland',
  },
  trail_explorer: {
    ...base,
    body: 'male_athletic',
    hair: 'medium_wave',
    beard: 'beard',
    helmet: 'mtb_visor',
    glasses: 'sport_clear',
    pattern: 'polka_kom',
  },
  tt_specialist: { ...base, helmet: 'tt_teardrop', socks: 'aero_tall', pattern: 'classic_solid' },
};
export function color(value: unknown, fallback: string) {
  return typeof value === 'string' && /^#[a-f0-9]{6}$/i.test(value) ? value : fallback;
}
export function avatarOf(input?: Partial<RiderAvatarConfig>) {
  const result = { ...base };
  for (const key of Object.keys(traits) as (keyof typeof traits)[]) {
    const v = input?.[key];
    if (v && (traits[key] as readonly string[]).includes(v)) Object.assign(result, { [key]: v });
  }
  for (const key of ['hairColor', 'helmetColor', 'shoeColor'] as const)
    result[key] = color(input?.[key], base[key]);
  if (result.hair === 'sport_hijab') result.coverage = 'long_tights';
  return result;
}
export function equipment(input: Partial<BikeSetupConfig> = {}) {
  const bike = bikes.find((b) => b.id === input.bikeModelId) ?? bikes[0];
  const compatible = wheels.filter((w) => w.types.includes(bike.type));
  const wheel =
    compatible.find((w) => w.id === input.wheelsetId) ??
    compatible.find((w) => w.id === 'entity-wr3-38') ??
    compatible[0];
  const useFactoryPaint = input.useFactoryPaint !== false;
  const setup: BikeSetupConfig = {
    bikeModelId: bike.id,
    bikeType: bike.type,
    wheelsetId: wheel.id,
    useFactoryPaint,
    autoApplyPhysics: input.autoApplyPhysics !== false,
    frameColor: useFactoryPaint ? bike.paint : color(input.frameColor, bike.paint),
    accentColor: useFactoryPaint ? '#191e27' : color(input.accentColor, '#191e27'),
  };
  const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max));
  const physics = {
    bikeWeightKg: clamp(bike.weightKg + wheel.deltaWeightKg, 5.5, 16),
    cda: clamp(bike.cda + wheel.deltaCda, 0.215, 0.44),
    crr: clamp(bike.crr + wheel.deltaCrr, 0.0032, 0.009),
    wheelCircumferenceMm: bike.type === 'mtb_xc' ? 2310 : bike.type === 'gravel' ? 2200 : 2105,
  };
  return {
    bike,
    wheel,
    compatible,
    setup,
    physics,
    aero: Math.round((bike.aero + wheel.aero) / 2),
    climb: Math.round((bike.climb + wheel.climb) / 2),
  };
}
export function withGarage(profile: RiderProfile): RiderProfile {
  const { setup, physics } = equipment(
    profile.bikeSetup ?? { autoApplyPhysics: false, useFactoryPaint: false, frameColor: profile.bikeColor },
  );
  return {
    ...profile,
    avatar: avatarOf(profile.avatar),
    bikeSetup: setup,
    bikeColor: setup.frameColor,
    ...(setup.autoApplyPhysics ? physics : {}),
  };
}
export function draftMultiplier(type?: BikeTypeId) {
  return type === 'tt_triathlon' ? 0 : type === 'mtb_xc' ? 0.85 : 1;
}

export interface GlbBikeAssetSpec {
  /** True for Road / Aero / Climbing / TT (uses Blender modular GLB); false for Gravel/MTB procedural fallback */
  useGlb: boolean;
  framesetFile: string;
  wheelsetFile: string;
  frameDecalFile: string | null;
  rimDecalFile: string | null;
}

/**
 * Maps every Garage bike (all 17 models including Gravel & MTB XC) + wheelset (all 13 models)
 * to the modular Blender GLB assets in public/models/.
 */
export function resolveGlbAssetSpec(kit: ReturnType<typeof equipment>): GlbBikeAssetSpec {
  const { bike, wheel } = kit;

  // Frameset silhouette mapping (Polygon Helios / Cervélo S5 / Colnago Y1Rs)
  let framesetFile = 'frameset_polygon_helios.glb';
  if (
    bike.id === 'cervelo-s5' ||
    bike.id === 'cervelo-p5' ||
    bike.id === 'canyon-aeroad-cfr' ||
    bike.id === 'canyon-speedmax-cfr' ||
    bike.id === 'trek-madone-g8'
  ) {
    framesetFile = 'frameset_cervelo_s5.glb';
  } else if (
    bike.id === 'colnago-y1rs' ||
    bike.id === 'pinarello-dogma-f' ||
    bike.id === 'specialized-tarmac-sl8' ||
    bike.id === 'specialized-aethos'
  ) {
    framesetFile = 'frameset_colnago_y1rs.glb';
  }

  // Wheelset profile mapping (all 6 modular GLB wheelsets!)
  let wheelsetFile = 'wheelset_50mm_aero.glb';
  switch (wheel.id) {
    case 'lightweight-meilenstein':
    case 'dtswiss-xrc-1200':
    case 'entity-xcd-29':
      wheelsetFile = 'wheelset_24mm_climbing.glb';
      break;
    case 'shimano-da-c36':
    case 'entity-wr3-38':
    case 'zipp-303-xplr':
      wheelsetFile = 'wheelset_35mm_allround.glb';
      break;
    case 'roval-rapide-clx2':
    case 'enve-ses-45':
    case 'dtswiss-arc-1100-50':
      wheelsetFile = 'wheelset_50mm_aero.glb';
      break;
    case 'zipp-454-nsw':
      wheelsetFile = 'wheelset_60mm_deep_sawtooth.glb';
      break;
    case 'zipp-858-super9':
    case 'dtswiss-arc-disc':
      wheelsetFile = 'wheelset_tt_80mm_disc.glb';
      break;
    case 'trispoke-disc':
      wheelsetFile = 'wheelset_tt_trispoke_disc.glb';
      break;
    default:
      wheelsetFile =
        bike.type === 'mtb_xc'
          ? 'wheelset_24mm_climbing.glb'
          : bike.type === 'gravel'
            ? 'wheelset_35mm_allround.glb'
            : 'wheelset_50mm_aero.glb';
  }

  const frameDecalFile =
    bike.logo === 'POLYGON'
      ? 'decal_frame_polygon.png'
      : bike.logo === 'CERVÉLO'
        ? 'decal_frame_cervelo.png'
        : bike.logo === 'COLNAGO'
          ? 'decal_frame_colnago.png'
          : null;

  const rimDecalFile =
    wheel.logo === 'ENTITY'
      ? 'decal_rim_entity.png'
      : wheel.logo === 'ZIPP'
        ? 'decal_rim_zipp.png'
        : null;

  return { useGlb: true, framesetFile, wheelsetFile, frameDecalFile, rimDecalFile };
}
// Wire v1: keep catalogue and trait indices stable. New values must be appended.
export type AppearanceCompact = number[];
const rgb = (hex: string) => parseInt(hex.slice(1), 16);
function hex(n: number) {
  return '#' + n.toString(16).padStart(6, '0');
}
export function packAppearance(profile: RiderProfileAppearance): AppearanceCompact {
  const a = avatarOf(profile.avatar),
    { bike, wheel, setup } = equipment(profile.bikeSetup);
  return [
    1,
    bikes.indexOf(bike),
    wheels.indexOf(wheel),
    traits.body.indexOf(a.body),
    traits.skin.indexOf(a.skin),
    traits.hair.indexOf(a.hair),
    traits.beard.indexOf(a.beard),
    traits.helmet.indexOf(a.helmet),
    traits.glasses.indexOf(a.glasses),
    traits.pattern.indexOf(a.pattern),
    traits.coverage.indexOf(a.coverage),
    traits.socks.indexOf(a.socks),
    rgb(a.hairColor),
    rgb(a.helmetColor),
    rgb(a.shoeColor),
    rgb(setup.accentColor),
  ];
}
export function unpackAppearance(
  data: AppearanceCompact | undefined,
  frameColor: string,
): RiderProfileAppearance {
  if (
    !Array.isArray(data) ||
    data.length !== 16 ||
    data[0] !== 1 ||
    !data.every((n) => Number.isInteger(n) && n >= 0 && n <= 0xffffff)
  )
    return {};
  const [
    ,
    bike,
    wheel,
    body,
    skin,
    hair,
    beard,
    helmet,
    glasses,
    pattern,
    coverage,
    socks,
    hairColor,
    helmetColor,
    shoeColor,
    accent,
  ] = data;
  return {
    avatar: avatarOf({
      body: traits.body[body],
      skin: traits.skin[skin],
      hair: traits.hair[hair],
      beard: traits.beard[beard],
      helmet: traits.helmet[helmet],
      glasses: traits.glasses[glasses],
      pattern: traits.pattern[pattern],
      coverage: traits.coverage[coverage],
      socks: traits.socks[socks],
      hairColor: hex(hairColor),
      helmetColor: hex(helmetColor),
      shoeColor: hex(shoeColor),
    }),
    bikeSetup: equipment({
      bikeModelId: bikes[bike]?.id,
      wheelsetId: wheels[wheel]?.id,
      frameColor,
      accentColor: hex(accent),
      useFactoryPaint: false,
    }).setup,
  };
}
export function botAppearance(name: string) {
  const woman = /Rina|Nadia|Sari|Tari|Elena|Dina/.test(name);
  const avatar = woman
    ? /Nadia|Tari|Dina/.test(name)
      ? presets.hijab_cyclist
      : presets.endurance_woman
    : name.startsWith('PACER')
      ? presets.pro_climber
      : presets.pro_sprinter;
  const index = name.includes('2.5') ? 7 : name.startsWith('PACER') ? 4 : name.charCodeAt(0) % 10;
  return {
    avatar,
    bikeSetup: equipment({
      bikeModelId: bikes[index].id,
      wheelsetId: wheels[index === 7 ? 0 : index % 2 ? 3 : 6].id,
    }).setup,
  };
}
