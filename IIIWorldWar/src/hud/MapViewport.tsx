import { useEffect, useRef } from 'react';
import { boot } from '../boot';
import { Engine } from '../engine/Engine';
import { useGame } from '../store/gameStore';

/** Three.js tuvali + etiket katmanı. Motor yaşam döngüsü React'ten bağımsız yönetilir. */
export function MapViewport() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const labelRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let engine: Engine | null = null;
    let cancelled = false;
    boot()
      .then((assets) => {
        if (cancelled || !canvasRef.current || !labelRef.current) return;
        try {
          engine = new Engine(canvasRef.current, labelRef.current, assets, useGame.getState().settings);
          // İlk kareyi bekleyip yükleme ekranını kapat.
          requestAnimationFrame(() => useGame.getState().setStage('ready'));
        } catch (e) {
          useGame.getState().fail(e instanceof Error ? e.message : String(e));
        }
      })
      .catch(() => undefined); // hata zaten store'a yazıldı
    return () => {
      cancelled = true;
      engine?.dispose();
    };
  }, []);

  return (
    <div className="absolute inset-0">
      <canvas ref={canvasRef} className="absolute inset-0 block touch-none outline-none" tabIndex={0} />
      <canvas ref={labelRef} className="pointer-events-none absolute inset-0 block" />
      {/* Kenar vinyeti */}
      <div className="pointer-events-none absolute inset-0 shadow-[inset_0_0_160px_rgba(0,0,0,0.75)]" />
    </div>
  );
}
