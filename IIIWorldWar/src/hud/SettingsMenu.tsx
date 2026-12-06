import { useEffect, useState, type ReactNode } from 'react';
import { applyTextScale } from '../App';
import { audio } from '../audio/audio';
import { saveSettings, inTauri } from '../ipc/bridge';
import { DEFAULT_SETTINGS, type GameSettings } from '../ipc/types';
import { LANGUAGES, useT } from '../i18n';
import { useGame } from '../store/gameStore';
import { sim } from '../sim/controller';
import type { ModInfo } from '../sim/types';

function ModsTab() {
  const t = useT();
  const [mods, setMods] = useState<ModInfo[] | null>(null);
  useEffect(() => {
    void sim.listMods().then(setMods).catch(() => setMods([]));
  }, []);
  return (
    <div className="py-2">
      <p className="text-sm text-olive-400">{t(inTauri ? 'mods.folder' : 'mods.webOnly')}</p>
      <ul className="mt-3">
        {mods?.length === 0 && <li className="py-3 text-ink-600">{t('mods.empty')}</li>}
        {mods?.map((m) => (
          <li key={m.id} className="flex items-baseline justify-between border-b border-ink-700/60 py-2">
            <span className="font-semibold">
              {m.name} <span className="font-mono text-xs text-ink-600">{m.version}</span>
            </span>
            <span className={`font-mono text-xs ${m.error ? 'text-alert-500' : m.enabled ? 'text-radar-400' : 'text-ink-600'}`}>
              {m.error ?? (m.enabled ? '✔' : t('mods.disabled'))}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

type Tab = 'display' | 'graphics' | 'interface' | 'audio' | 'mods';

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[13rem_1fr] items-center gap-4 border-b border-ink-700/60 py-2.5">
      <div>
        <div className="font-semibold tracking-wide">{label}</div>
        {hint && <div className="text-xs text-ink-600">{hint}</div>}
      </div>
      <div className="flex items-center gap-2">{children}</div>
    </div>
  );
}

function Choice<T extends string | number>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="flex flex-wrap gap-1">
      {options.map((o) => (
        <button
          key={String(o.value)}
          className="hud-btn !px-3 text-sm"
          data-active={o.value === value}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Slider({
  value,
  min,
  max,
  step,
  onChange,
  format,
}: {
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  format: (v: number) => string;
}) {
  return (
    <>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-64 accent-[var(--color-brass-400)]"
      />
      <span className="w-20 font-mono text-sm text-brass-300">{format(value)}</span>
    </>
  );
}

const RESOLUTIONS: [number, number][] = [
  [1280, 720],
  [1600, 900],
  [1920, 1080],
  [2560, 1440],
  [3840, 2160],
];

export function SettingsMenu() {
  const t = useT();
  const open = useGame((s) => s.settingsOpen);
  const setOpen = useGame((s) => s.setSettingsOpen);
  const current = useGame((s) => s.settings);
  const [draft, setDraft] = useState<GameSettings>(current);
  const [tab, setTab] = useState<Tab>('display');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setDraft(current);
      setErr(null);
    } else {
      // İptal edilen canlı önizlemeyi geri al
      document.documentElement.style.setProperty('--text-scale', String(current.interface.textScale || 1));
    }
  }, [open, current]);

  if (!open) return null;

  const patch = <K extends keyof GameSettings>(k: K, v: Partial<GameSettings[K]>) =>
    setDraft((d) => ({ ...d, [k]: { ...d[k], ...v } }));

  const apply = async () => {
    setBusy(true);
    setErr(null);
    try {
      const applied = await saveSettings(draft);
      useGame.setState({ settings: applied });
      setOpen(false);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const d = draft;
  return (
    <div className="pointer-events-auto absolute inset-0 z-40 flex items-center justify-center bg-black/55">
      <div className="hud-panel flex max-h-[85vh] w-[46rem] flex-col">
        <div className="hud-ribbon flex items-center justify-between px-5 py-2.5">
          <h2 className="hud-title text-xl">{t('settings.title')}</h2>
          <span className="font-mono text-xs text-ink-600">
            {t(inTauri ? 'settings.storeNative' : 'settings.storeWeb')}
          </span>
        </div>
        <div className="flex gap-1 px-5 pt-3">
          {(
            [
              ['display', t('settings.tab.display')],
              ['graphics', t('settings.tab.graphics')],
              ['interface', t('settings.tab.interface')],
              ['audio', t('settings.tab.audio')],
              ['mods', t('settings.tab.mods')],
            ] as [Tab, string][]
          ).map(([id, label]) => (
            <button key={id} className="hud-btn text-sm" data-active={tab === id} onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-2">
          {tab === 'display' && (
            <>
              <Field label={t('display.windowMode')} hint={t('display.windowMode.hint')}>
                <Choice
                  value={d.display.windowMode}
                  onChange={(windowMode) => patch('display', { windowMode })}
                  options={[
                    { value: 'windowed', label: t('display.windowed') },
                    { value: 'borderless', label: t('display.borderless') },
                    { value: 'fullscreen', label: t('display.fullscreen') },
                  ]}
                />
              </Field>
              <Field label={t('display.windowSize')} hint={t('display.windowSize.hint')}>
                <Choice
                  value={d.display.windowedSize.join('x')}
                  onChange={(v) =>
                    patch('display', { windowedSize: v.split('x').map(Number) as [number, number] })
                  }
                  options={RESOLUTIONS.map(([w, h]) => ({ value: `${w}x${h}`, label: `${w}×${h}` }))}
                />
              </Field>
            </>
          )}

          {tab === 'graphics' && (
            <>
              <Field label={t('graphics.renderScale')} hint={t('graphics.renderScale.hint')}>
                <Slider
                  value={d.graphics.renderScale}
                  min={0.5}
                  max={2}
                  step={0.05}
                  onChange={(renderScale) => patch('graphics', { renderScale })}
                  format={(v) => `${Math.round(v * 100)}%`}
                />
              </Field>
              <Field label={t('graphics.antialiasing')}>
                <Choice
                  value={d.graphics.antialiasing}
                  onChange={(antialiasing) => patch('graphics', { antialiasing })}
                  options={[
                    { value: 'off', label: t('settings.off') },
                    { value: 'fxaa', label: 'FXAA' },
                    { value: 'smaa', label: 'SMAA' },
                  ]}
                />
              </Field>
              <Field label={t('graphics.terrainQuality')} hint={t('graphics.terrainQuality.hint')}>
                <Choice
                  value={d.graphics.terrainQuality}
                  onChange={(terrainQuality) => patch('graphics', { terrainQuality })}
                  options={[
                    { value: 'low', label: t('graphics.low') },
                    { value: 'medium', label: t('graphics.medium') },
                    { value: 'high', label: t('graphics.high') },
                    { value: 'ultra', label: t('graphics.ultra') },
                  ]}
                />
              </Field>
              <Field label={t('graphics.exaggeration')}>
                <Slider
                  value={d.graphics.terrainExaggeration}
                  min={0}
                  max={4}
                  step={0.1}
                  onChange={(terrainExaggeration) => patch('graphics', { terrainExaggeration })}
                  format={(v) => `${v.toFixed(1)}×`}
                />
              </Field>
              <Field label={t('graphics.bloom')}>
                <Choice
                  value={d.graphics.bloom ? 1 : 0}
                  onChange={(v) => patch('graphics', { bloom: v === 1 })}
                  options={[
                    { value: 1, label: t('settings.on') },
                    { value: 0, label: t('settings.off') },
                  ]}
                />
              </Field>
              <Field label={t('graphics.fpsLimit')}>
                <Choice
                  value={d.graphics.fpsLimit}
                  onChange={(fpsLimit) => patch('graphics', { fpsLimit })}
                  options={[
                    { value: 30, label: '30' },
                    { value: 60, label: '60' },
                    { value: 120, label: '120' },
                    { value: 144, label: '144' },
                    { value: 0, label: t('graphics.unlimited') },
                  ]}
                />
              </Field>
              <Field label={t('graphics.showFps')}>
                <Choice
                  value={d.graphics.showFps ? 1 : 0}
                  onChange={(v) => patch('graphics', { showFps: v === 1 })}
                  options={[
                    { value: 1, label: t('settings.on') },
                    { value: 0, label: t('settings.off') },
                  ]}
                />
              </Field>
            </>
          )}

          {tab === 'mods' && <ModsTab />}

          {tab === 'audio' && (
            <>
              {(['master', 'music', 'sfx'] as const).map((k) => (
                <Field key={k} label={t(`audio.${k}`)}>
                  <Slider
                    value={d.audio[k]}
                    min={0}
                    max={1}
                    step={0.05}
                    onChange={(v) => {
                      patch('audio', { [k]: v });
                      audio.setVolumes({ ...d.audio, [k]: v }); // canlı önizleme
                    }}
                    format={(v) => `${Math.round(v * 100)}%`}
                  />
                </Field>
              ))}
              <div className="pt-2 text-xs text-ink-600">{t('audio.hint')}</div>
            </>
          )}

          {tab === 'interface' && (
            <>
              <Field label={t('interface.uiScale')} hint={t('interface.uiScale.hint')}>
                <Choice
                  value={d.interface.uiScale}
                  onChange={(uiScale) => patch('interface', { uiScale })}
                  options={[
                    { value: 0, label: t('interface.auto') },
                    { value: 0.9, label: '90%' },
                    { value: 1, label: '100%' },
                    { value: 1.25, label: '125%' },
                    { value: 1.5, label: '150%' },
                    { value: 2, label: '200%' },
                  ]}
                />
              </Field>
              <Field label={t('interface.textScale')} hint={t('interface.textScale.hint')}>
                <Slider
                  value={d.interface.textScale}
                  min={0.85}
                  max={1.6}
                  step={0.05}
                  onChange={(textScale) => {
                    patch('interface', { textScale });
                    // Canlı önizleme: kaydırırken yazılar hemen değişir (İptal eski değere döner)
                    applyTextScale(textScale);
                  }}
                  format={(v) => `${Math.round(v * 100)}%`}
                />
              </Field>
              <Field label={t('interface.cameraSpeed')}>
                <Slider
                  value={d.interface.cameraPanSpeed}
                  min={0.25}
                  max={4}
                  step={0.05}
                  onChange={(cameraPanSpeed) => patch('interface', { cameraPanSpeed })}
                  format={(v) => `${v.toFixed(2)}×`}
                />
              </Field>
              <Field label={t('interface.cinematics')} hint={t('interface.cinematics.hint')}>
                <Choice
                  value={d.interface.cinematics ? 1 : 0}
                  onChange={(v) => patch('interface', { cinematics: v === 1 })}
                  options={[
                    { value: 1, label: t('settings.on') },
                    { value: 0, label: t('settings.off') },
                  ]}
                />
              </Field>
              <Field label={t('interface.edgePan')} hint={t('interface.edgePan.hint')}>
                <Choice
                  value={d.interface.edgePan ? 1 : 0}
                  onChange={(v) => patch('interface', { edgePan: v === 1 })}
                  options={[
                    { value: 1, label: t('settings.on') },
                    { value: 0, label: t('settings.off') },
                  ]}
                />
              </Field>
              <Field label={t('interface.language')}>
                <Choice
                  value={d.interface.language}
                  onChange={(language) => patch('interface', { language })}
                  options={LANGUAGES.map((l) => ({ value: l.code, label: l.native }))}
                />
              </Field>
            </>
          )}
        </div>

        {err && <div className="px-5 font-mono text-xs text-alert-500">{err}</div>}
        <div className="flex justify-between border-t border-brass-400/20 px-5 py-3">
          <button className="hud-btn text-sm" onClick={() =>
              setDraft({ ...DEFAULT_SETTINGS, interface: { ...DEFAULT_SETTINGS.interface, language: d.interface.language } })
            }>
            {t('settings.defaults')}
          </button>
          <div className="flex gap-2">
            <button className="hud-btn text-sm" onClick={() => setOpen(false)}>
              {t('settings.cancel')}
            </button>
            <button className="hud-btn text-sm" data-active="true" disabled={busy} onClick={apply}>
              {t('settings.apply')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
