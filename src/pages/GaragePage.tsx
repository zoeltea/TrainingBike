import { useMemo, useState } from 'react';
import { RotateCcw, Save, ShieldAlert } from 'lucide-react';
import { GaragePreview3D } from '../components/GaragePreview3D';
import { useAppStore } from '../store/useAppStore';
import { useOnlineStore } from '../store/useOnlineStore';
import {
  bikes,
  categories,
  equipment,
  traits,
  presets,
  withGarage,
  type BikeSetupConfig,
  type RiderAvatarConfig,
} from '../core/garage/catalog';
import { solveSpeedMs } from '../core/physics';

const TRAIT_LABELS: Record<keyof typeof traits, string> = {
  body: 'Siluet Tubuh',
  skin: 'Warna Kulit',
  hair: 'Rambut / Hijab',
  beard: 'Kumis / Jenggot',
  helmet: 'Model Helm',
  glasses: 'Kacamata',
  pattern: 'Pola Jersey',
  coverage: 'Model Pakaian',
  socks: 'Tinggi Kaus Kaki',
};

const PRESET_LABELS: Record<string, { title: string; subtitle: string }> = {
  pro_climber: { title: 'Pro Climber', subtitle: 'Ramping · Vented Aero' },
  pro_sprinter: { title: 'Pro Sprinter', subtitle: 'Power Build · Aero Closed' },
  endurance_woman: { title: 'Endurance (Wanita)', subtitle: 'Atletis · Ponytail Dinamis' },
  hijab_cyclist: { title: 'Hijab Sport Cyclist', subtitle: 'Sport Hijab · Long Tights' },
  trail_explorer: { title: 'Trail / Gravel Explorer', subtitle: 'Helm Visor MTB · Kasual' },
  tt_specialist: { title: 'Aero TT Specialist', subtitle: 'Helm Teardrop · Aero Socks' },
};

const OPTION_LABELS: Record<string, string> = {
  male_lean: 'Pria Ramping',
  male_athletic: 'Pria Atletis',
  male_power: 'Pria Berotot / Sprinter',
  female_lean: 'Wanita Ramping',
  female_athletic: 'Wanita Atletis',
  short_fade: 'Pendek Fade',
  buzz: 'Buzz Cut',
  medium_wave: 'Sedang Bergelombang',
  ponytail: 'Ponytail (Dinamis)',
  bun: 'Sanggul / Bun',
  sport_hijab: 'Sport Hijab',
  bald: 'Botak / Plontos',
  none: 'Tidak Ada',
  stubble: 'Tipis (Stubble)',
  beard: 'Jenggot Penuh',
  aero_vented: 'Aero Vented (Road)',
  aero_closed: 'Aero Closed (Sprinter)',
  tt_teardrop: 'TT Teardrop + Visor',
  mtb_visor: 'MTB Visor Trail',
  urban_shell: 'Urban Commuter',
  shield_mirror: 'Shield Mirror Pro',
  sport_clear: 'Sport Clear Lens',
  classic_dark: 'Klasik Hitam',
  pro_chevron: 'Pro Chevron',
  bandung_highland: 'Kontur Bandung / Lembang',
  polka_kom: 'Polka Dot KOM',
  aero_stripes: 'Aero Grand Tour Stripes',
  gradient_fade: 'Gradasi Modern',
  classic_solid: 'Solid Minimalis',
  short_bib: 'Lengan Pendek + Bib Pendek',
  long_tights: 'Lengan Panjang + Celana Panjang',
  low: 'Pendek (Low)',
  mid: 'Sedang (Mid)',
  aero_tall: 'Tinggi (Aero Tall)',
};

const CARD_CLASS =
  'rounded-lg border border-white/10 bg-[#171a1f] p-3 text-left aria-pressed:border-[#f05423] aria-pressed:bg-[#2c1c18] hover:border-orange-400/70 transition-colors cursor-pointer';

const TABS = ['Karakter', 'Sepeda', 'Wheelset'] as const;

function stars(score: number) {
  const filled = Math.max(1, Math.min(5, Math.round(score / 20)));
  return '★'.repeat(filled) + '☆'.repeat(5 - filled);
}

export function GaragePage() {
  const profile = useAppStore((s) => s.profile);
  const locked = useAppStore((s) => s.rideStatus !== 'idle');
  const [changes, setChanges] = useState<Partial<typeof profile>>({});
  const [saving, setSaving] = useState(false);
  const [tab, setTab] = useState(0);
  const [filter, setFilter] = useState('');

  const draft = useMemo(() => withGarage({ ...profile, ...changes }), [profile, changes]);
  const kit = equipment(draft.bikeSetup);
  const { bike, wheel, setup } = kit;
  const avatar = draft.avatar!;

  const setKit = (patch: Partial<BikeSetupConfig>) =>
    setChanges({ ...changes, bikeSetup: { ...setup, ...patch } });
  const dress = (patch: Partial<RiderAvatarConfig>) =>
    setChanges({ ...changes, avatar: { ...avatar, ...patch } });

  const speed = (gradePct: number) =>
    (solveSpeedMs({ ...draft, gradePct, riderWeightKg: draft.weightKg, powerW: draft.ftp }) * 3.6).toFixed(1);

  const lightweightScore = Math.max(12, Math.min(100, Math.round(((13.0 - draft.bikeWeightKg) / 7.2) * 100)));

  const resetDefaults = () => {
    setChanges({
      avatar: presets.pro_climber,
      bikeSetup: equipment({ bikeModelId: bikes[0].id, useFactoryPaint: true, autoApplyPhysics: true }).setup,
      jerseyColor: '#f05423',
    });
  };

  async function save() {
    if (locked || saving) return;
    setSaving(true);
    const store = useAppStore.getState();
    try {
      await store.updateProfile({ avatar, bikeSetup: setup, jerseyColor: draft.jerseyColor });
      setChanges({});
      const online = useOnlineStore.getState();
      if (online.sessionMode === 'online') await online.syncNow(useAppStore.getState().profile);
    } catch {
      store.showToast('Gagal menyelesaikan penyimpanan Garage.', 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-5 text-[#f4f4f2]">
      <header className="flex flex-wrap justify-between gap-3 items-center border-b border-white/[0.08] pb-4">
        <div>
          <div className="text-[11px] font-mono uppercase tracking-[0.16em] text-[#f05423]">
            3D Showroom · Avatar, Bikes &amp; Wheelsets
          </div>
          <h1 className="font-display text-3xl font-bold uppercase tracking-tight">Garage</h1>
          <p className="text-xs text-zinc-400 mt-0.5">
            {locked
              ? 'Pratinjau terkunci selama sesi bersepeda aktif (selesaikan/jeda sesi untuk mengganti sepeda)'
              : `${bike.name} · ${wheel.name}`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={locked || saving}
            onClick={resetDefaults}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-3.5 py-2 text-xs font-medium text-zinc-300 hover:text-white hover:border-white/25 disabled:opacity-40 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Reset Default
          </button>
          <button
            type="button"
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#f05423] hover:bg-[#ff6534] px-5 py-2 text-sm font-semibold text-white disabled:opacity-50 cursor-pointer transition-colors"
            disabled={locked || saving}
            onClick={() => void save()}
          >
            <Save className="w-4 h-4" />
            {saving ? 'Menyimpan…' : 'Simpan & Pakai'}
          </button>
        </div>
      </header>

      <div className="grid xl:grid-cols-[1.38fr_1fr] gap-5 items-start">
        <div className="space-y-4 min-w-0">
          <GaragePreview3D profile={draft} />

          <section className="rounded-xl border border-white/10 bg-[#14171b] p-4 space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-2">
                <strong className="rounded bg-[#f05423]/15 border border-[#f05423]/30 text-[#ff865f] px-2.5 py-1">
                  {bike.name}
                </strong>
                <strong className="rounded bg-white/[0.06] border border-white/10 px-2.5 py-1 text-zinc-200">
                  {wheel.name}
                </strong>
              </div>
              <span className="font-mono text-[11px] text-zinc-400">
                {categories[bike.type]} · {wheel.profile}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-4">
              <div>
                <div className="flex justify-between gap-1 text-zinc-300">
                  <span>Aero</span>
                  <strong className="font-mono text-orange-300">{kit.aero}/100</strong>
                </div>
                <div className="mt-1.5 h-1.5 rounded-full bg-white/10 overflow-hidden">
                  <div className="bg-orange-500 h-full rounded-full" style={{ width: `${kit.aero}%` }} />
                </div>
              </div>
              <div>
                <div className="flex justify-between gap-1 text-zinc-300">
                  <span>Climb</span>
                  <strong className="font-mono text-emerald-300">{kit.climb}/100</strong>
                </div>
                <div className="mt-1.5 h-1.5 rounded-full bg-white/10 overflow-hidden">
                  <div className="bg-emerald-500 h-full rounded-full" style={{ width: `${kit.climb}%` }} />
                </div>
              </div>
              <div>
                <div className="flex justify-between gap-1 text-zinc-300">
                  <span>Ringan</span>
                  <strong className="font-mono text-sky-300">{draft.bikeWeightKg.toFixed(2)} kg</strong>
                </div>
                <div className="mt-1.5 h-1.5 rounded-full bg-white/10 overflow-hidden">
                  <div className="bg-sky-400 h-full rounded-full" style={{ width: `${lightweightScore}%` }} />
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/[0.07]">
              <div className="flex flex-wrap gap-4 font-mono text-zinc-400">
                <span>CdA {draft.cda.toFixed(3)} m²</span>
                <span>Crr {draft.crr.toFixed(4)}</span>
                <span>
                  FTP {draft.ftp} W · {draft.weightKg} kg
                </span>
              </div>
              <div className="flex flex-wrap gap-4 font-mono text-sm text-[#f4f4f2]">
                <span>
                  Datar 0%: <strong className="text-orange-300">{speed(0)} km/h</strong>
                </span>
                <span>
                  Lembang 7%: <strong className="text-emerald-300">{speed(7)} km/h</strong>
                </span>
              </div>
            </div>

            {bike.type === 'tt_triathlon' && (
              <div className="flex items-center gap-2 rounded-lg bg-amber-950/60 border border-amber-500/35 px-3 py-2 text-amber-200 font-mono text-[11px]">
                <ShieldAlert className="w-4 h-4 shrink-0 text-amber-400" />
                <span>TT AERO · NO DRAFT (0%) — Tercepat untuk solo Time Trial, tanpa slipstream peloton.</span>
              </div>
            )}
            {!setup.autoApplyPhysics && (
              <p className="text-zinc-400">
                Mode Manual aktif: Berat, CdA, Crr, dan estimasi kecepatan mengikuti nilai manual di halaman Profil.
              </p>
            )}
          </section>
        </div>

        <section className="min-w-0 space-y-4 text-sm rounded-xl border border-white/[0.08] bg-[#131519] p-4">
          <div className="grid grid-cols-3 border-b border-white/10">
            {TABS.map((label, i) => (
              <button
                key={label}
                type="button"
                onClick={() => setTab(i)}
                aria-pressed={tab === i}
                className="py-2.5 text-xs font-semibold uppercase tracking-wider border-b-2 border-transparent text-zinc-400 hover:text-zinc-200 aria-pressed:text-orange-400 aria-pressed:border-orange-500 cursor-pointer"
              >
                {label}
              </button>
            ))}
          </div>

          <fieldset disabled={locked || saving} className="space-y-4 disabled:opacity-70">
            {tab === 0 ? (
              <>
                <div>
                  <div className="text-[11px] font-mono uppercase tracking-wider text-zinc-400 mb-2">
                    Preset Karakter 1-Klik
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {Object.entries(presets).map(([id, value]) => {
                      const meta = PRESET_LABELS[id];
                      return (
                        <button
                          key={id}
                          type="button"
                          className={CARD_CLASS}
                          aria-pressed={JSON.stringify(value) === JSON.stringify(avatar)}
                          onClick={() => dress(value)}
                        >
                          <div className="text-xs font-semibold text-[#f4f4f2]">{meta?.title ?? id}</div>
                          {meta?.subtitle && (
                            <div className="text-[10px] text-zinc-400 mt-0.5">{meta.subtitle}</div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  {(Object.keys(TRAIT_LABELS) as (keyof typeof TRAIT_LABELS)[]).map((key) => (
                    <label key={key} className="text-xs text-zinc-400">
                      {TRAIT_LABELS[key]}
                      {key === 'skin' ? (
                        <div className="flex flex-wrap gap-1.5 mt-2">
                          {traits.skin.map((skin) => (
                            <button
                              key={skin}
                              type="button"
                              aria-label={skin}
                              aria-pressed={avatar.skin === skin}
                              className="size-6 rounded-full border border-white/20 aria-pressed:ring-2 ring-white cursor-pointer"
                              style={{ backgroundColor: skin }}
                              onClick={() => dress({ skin })}
                            />
                          ))}
                        </div>
                      ) : (
                        <select
                          className="block mt-1 w-full rounded-lg bg-[#1d2027] border border-white/10 p-2 text-xs text-white"
                          disabled={key === 'coverage' && avatar.hair === 'sport_hijab'}
                          value={avatar[key]}
                          onChange={(e) => dress({ [key]: e.target.value })}
                        >
                          {traits[key].map((v) => (
                            <option key={v} value={v}>
                              {OPTION_LABELS[v] ?? v.replaceAll('_', ' ')}
                            </option>
                          ))}
                        </select>
                      )}
                    </label>
                  ))}
                </div>

                <div className="grid grid-cols-4 gap-2 pt-2 border-t border-white/[0.07]">
                  {(['hairColor', 'helmetColor', 'shoeColor', 'jerseyColor'] as const).map((key, i) => (
                    <label key={key} className="text-[11px] text-zinc-400">
                      {['Rambut/Hijab', 'Helm', 'Sepatu', 'Jersey'][i]}
                      <input
                        className="block mt-1 w-full h-8 rounded cursor-pointer bg-transparent"
                        type="color"
                        value={key === 'jerseyColor' ? (draft.jerseyColor ?? '#f05423') : avatar[key]}
                        onChange={(e) =>
                          key === 'jerseyColor'
                            ? setChanges({ ...changes, jerseyColor: e.target.value })
                            : dress({ [key]: e.target.value })
                        }
                      />
                    </label>
                  ))}
                </div>
              </>
            ) : (
              <>
                {tab === 1 ? (
                  <>
                    <div className="flex flex-wrap gap-1.5">
                      {Object.entries({ '': 'Semua', ...categories }).map(([id, name]) => (
                        <button
                          key={id}
                          type="button"
                          aria-pressed={filter === id}
                          className="rounded-md bg-white/5 border border-white/[0.06] px-2.5 py-1 text-xs text-zinc-300 aria-pressed:bg-[#f05423]/15 aria-pressed:border-[#f05423]/40 aria-pressed:text-orange-300 cursor-pointer"
                          onClick={() => setFilter(id)}
                        >
                          {name}
                        </button>
                      ))}
                    </div>
                    <div className="flex items-center gap-4 flex-wrap text-xs text-zinc-300">
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={setup.useFactoryPaint}
                          onChange={(e) => setKit({ useFactoryPaint: e.target.checked })}
                        />
                        Warna Pabrikan
                      </label>
                      {!setup.useFactoryPaint &&
                        (['frameColor', 'accentColor'] as const).map((key) => (
                          <label key={key} className="inline-flex items-center gap-1.5">
                            <span>{key === 'frameColor' ? 'Cat Frame' : 'Aksen'}</span>
                            <input
                              type="color"
                              className="w-7 h-6 rounded cursor-pointer"
                              value={setup[key]}
                              onChange={(e) => setKit({ [key]: e.target.value })}
                            />
                          </label>
                        ))}
                    </div>
                  </>
                ) : (
                  <label className="flex items-center gap-2 text-xs text-zinc-200 rounded-lg bg-white/[0.03] border border-white/[0.07] px-3 py-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={setup.autoApplyPhysics}
                      onChange={(e) => setKit({ autoApplyPhysics: e.target.checked })}
                    />
                    <span>
                      <strong>Auto-Sync Fisika Sepeda</strong> (berat, CdA &amp; Crr otomatis mengikuti sepeda + wheelset)
                    </span>
                  </label>
                )}

                <div className="grid gap-2 max-h-[54vh] overflow-y-auto pr-1">
                  {(tab === 1 ? bikes.filter((b) => !filter || b.type === filter) : kit.compatible).map(
                    (item) => (
                      <button
                        type="button"
                        className={CARD_CLASS}
                        key={item.id}
                        aria-pressed={item.id === (tab === 1 ? bike.id : wheel.id)}
                        onClick={() => setKit(tab === 1 ? { bikeModelId: item.id } : { wheelsetId: item.id })}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <strong className="text-xs text-[#f4f4f2]">{item.name}</strong>
                          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-white/[0.06] text-zinc-300">
                            {item.logo}
                          </span>
                        </div>
                        <div className="text-[11px] text-zinc-400 mt-1 font-mono">
                          {'weightKg' in item
                            ? `${categories[item.type]} · ${item.weightKg.toFixed(1)} kg · CdA ${item.cda.toFixed(3)}`
                            : `${item.profile} · Δ ${item.deltaWeightKg >= 0 ? '+' : ''}${item.deltaWeightKg.toFixed(2)} kg · ΔCdA ${item.deltaCda >= 0 ? '+' : ''}${item.deltaCda.toFixed(3)}`}
                        </div>
                        <div className="mt-1.5 text-[11px] font-mono text-orange-300 flex flex-wrap gap-3">
                          <span>
                            Aero {stars(item.aero)} {item.aero}
                          </span>
                          <span className="text-emerald-300">
                            Climb {stars(item.climb)} {item.climb}
                          </span>
                        </div>
                      </button>
                    ),
                  )}
                </div>
              </>
            )}
          </fieldset>
        </section>
      </div>
    </div>
  );
}
