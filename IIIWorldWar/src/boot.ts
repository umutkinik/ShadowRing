// Açılış sırası: ayarlar → harita (Rust) → dokular. Paralel yüklenebilenler paralel yüklenir.

import { getAppInfo, loadCountries, loadIdRaster, loadSettings } from './ipc/bridge';
import { loadHeightField, loadTexture } from './engine/assets';
import { loadFlagAtlas } from './engine/UnitLayer';
import type { EngineAssets } from './engine/Engine';
import { useGame } from './store/gameStore';
import { initSim } from './sim/controller';

let bootPromise: Promise<EngineAssets> | null = null;

/** Tek seferlik (StrictMode çift çağrısına dayanıklı) açılış. */
export function boot(): Promise<EngineAssets> {
  bootPromise ??= run();
  return bootPromise;
}

async function run(): Promise<EngineAssets> {
  const g = useGame.getState();
  try {
    g.setStage('settings');
    const [appInfo, settings] = await Promise.all([getAppInfo(), loadSettings()]);
    useGame.setState({ appInfo, settings });

    g.setStage('map');
    const texturesP = Promise.all([
      loadHeightField('/textures/heightmap.png'),
      loadTexture('/textures/normalmap.webp'),
      loadFlagAtlas().catch((e) => (console.warn('bayrak atlası yüklenemedi', e), null)),
    ]);
    const [countries, raster] = await Promise.all([loadCountries(), loadIdRaster()]);
    useGame.setState({ countries });
    // Simülasyon arka ucu: masaüstünde Rust iş parçacığı, tarayıcıda Rust→WASM.
    await initSim(countries, raster);

    g.setStage('textures');
    const [heights, normalTex, flags] = await texturesP;
    if (flags) useGame.setState({ flagAtlas: { cols: flags.cols, rows: flags.rows, flags: flags.flags } });

    g.setStage('gpu');
    return { raster, countries, heights, normalTex, flags };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    useGame.getState().fail(msg);
    throw e;
  }
}
