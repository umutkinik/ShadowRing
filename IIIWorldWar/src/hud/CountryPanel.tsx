import { cssColor, politicalColor } from '../engine/palette';
import { countryName, formatCompact, formatUsd, formatUsdCompact, tData, useLang, useT } from '../i18n';
import { useGame } from '../store/gameStore';

function Row({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-ink-700/70 py-1.5">
      <span className="hud-label">{label}</span>
      <span className={mono ? 'font-mono text-sm' : 'text-end text-base font-semibold'}>{value}</span>
    </div>
  );
}

export function CountryPanel() {
  const t = useT();
  const lang = useLang();
  const selectedId = useGame((s) => s.selectedId);
  const country = useGame((s) => (s.selectedId ? s.countries[s.selectedId - 1] : undefined));
  const select = useGame((s) => s.select);
  const focusCountry = useGame((s) => s.focusCountry);
  if (!country) return null;

  const gdpUsd = country.gdp_md * 1e6;
  const perCapita = country.pop_est > 0 ? gdpUsd / country.pop_est : 0;
  const name = countryName(country, lang);

  return (
    <aside className="hud-panel pointer-events-auto absolute start-3 top-20 w-80 p-4">
      <div className="flex items-start justify-between">
        <div>
          <div className="hud-label">
            {t('country.target')} · {country.iso3}
          </div>
          <h2 className="hud-title mt-1 text-2xl leading-tight">{name}</h2>
          {country.name_long !== name && <div className="text-sm text-olive-400/80">{country.name_long}</div>}
        </div>
        <button
          className="text-xl leading-none text-ink-600 hover:text-brass-300"
          onClick={() => select(0)}
          title={t('country.close')}
        >
          ×
        </button>
      </div>

      <div className="mt-3 h-1.5 w-full" style={{ background: cssColor(politicalColor(country)) }} />

      <div className="mt-3">
        <Row label={t('country.continent')} value={tData(lang, 'continent', country.continent)} />
        <Row label={t('country.subregion')} value={tData(lang, 'subregion', country.subregion)} />
        <Row label={t('country.population')} value={formatCompact(country.pop_est, lang)} />
        <Row label={t('country.gdp')} value={formatUsdCompact(gdpUsd, lang)} />
        <Row label={t('country.perCapita')} value={formatUsd(perCapita, lang)} mono />
        <Row
          label={t('country.location')}
          value={`${country.label[1].toFixed(1)}°, ${country.label[0].toFixed(1)}°`}
          mono
        />
      </div>
      <div className="mt-2 font-mono text-[0.6rem] text-ink-600">{t('country.source')}</div>

      <div className="mt-4 flex gap-2">
        <button className="hud-btn flex-1 text-sm" onClick={() => focusCountry(selectedId)}>
          {t('country.focus')}
        </button>
        <button className="hud-btn flex-1 text-sm" disabled title={t('phase.locked', { n: 2 })}>
          {t('country.playAs')}
        </button>
      </div>
    </aside>
  );
}
