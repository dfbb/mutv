import {MutvEngine} from './Engine.ts';
import type {EngineConfig, EngineMeta} from './types.ts';
import {mountPreviewApp, type PreviewMeta} from '../preview/previewApp.ts';

type BootstrapConfig = EngineConfig & {
  previewMode?: boolean;
  previewMeta?: PreviewMeta;
};

declare global {
  interface Window {
    __mutvReady?: Promise<EngineMeta>;
    __mutv?: {
      renderAt(frameIndex: number): void;
      renderFrameRGBA(frameIndex: number): Uint8Array;
      renderFrameBase64(frameIndex: number): string;
      getMeta(): EngineMeta | null;
      updateConfig(patch: Partial<EngineConfig>): Promise<EngineMeta>;
      dispose(): void;
    };
  }
}

function uint8ToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

async function bootstrap(): Promise<EngineMeta> {
  const res = await fetch('/__mutv/config.json', {cache: 'no-store'});
  if (!res.ok) {
    throw new Error(`Failed to fetch engine config: HTTP ${res.status}`);
  }
  const config = (await res.json()) as BootstrapConfig;

  const canvas = document.getElementById('mutv-canvas') as HTMLCanvasElement | null;
  if (!canvas) {
    throw new Error('Missing #mutv-canvas element.');
  }
  canvas.width = config.width;
  canvas.height = config.height;

  const params = new URLSearchParams(window.location.search);
  const softwareWebGL = params.get('softwareWebGL') === '1';

  const engine = new MutvEngine({canvas, config, softwareWebGL});
  const meta = await engine.init();

  window.__mutv = {
    renderAt: (frameIndex: number) => engine.renderAt(frameIndex),
    renderFrameRGBA: (frameIndex: number) => engine.renderFrameRGBA(frameIndex),
    renderFrameBase64: (frameIndex: number) => uint8ToBase64(engine.renderFrameRGBA(frameIndex)),
    getMeta: () => engine.getMeta(),
    updateConfig: (patch: Partial<EngineConfig>) => engine.updateConfig(patch),
    dispose: () => engine.dispose(),
  };

  if (params.get('preview') === '1' || config.previewMode) {
    mountPreviewApp({
      engine,
      canvas,
      config,
      previewMeta: config.previewMeta ?? {audioPath: ''},
    });
  }

  return meta;
}

window.__mutvReady = bootstrap();
