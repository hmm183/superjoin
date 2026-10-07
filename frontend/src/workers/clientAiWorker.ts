import { pipeline, env } from '@huggingface/transformers';

env.allowLocalModels = false;
env.useBrowserCache = true;

type TextPipeline = Awaited<ReturnType<typeof pipeline<'image-to-text'>>>;
type FeaturePipeline = Awaited<ReturnType<typeof pipeline<'feature-extraction'>>>;

let ocrPipe: TextPipeline | null = null;
let embedPipe: FeaturePipeline | null = null;
let activeDevice: 'webgpu' | 'wasm' = 'wasm';

async function detectDevice(): Promise<'webgpu' | 'wasm'> {
  try {
    const nav = self.navigator as Navigator & { gpu?: { requestAdapter: () => Promise<unknown | null> } };
    if (nav?.gpu) {
      const adapter = await nav.gpu.requestAdapter();
      if (adapter) return 'webgpu';
    }
  } catch {
    // Fallback to multi-threaded WASM
  }
  return 'wasm';
}

function postStatus(phase: string, detail: string, progress?: number) {
  self.postMessage({ type: 'status', phase, detail, progress, device: activeDevice });
}

function makeProgressHandler(phase: string, fallbackName: string) {
  return (evt: { status: string; progress?: number; file?: string }) => {
    if ('progress' in evt && typeof evt.progress === 'number') {
      postStatus(phase, evt.file || fallbackName, Math.round(evt.progress));
    }
  };
}

async function getOcrPipeline(): Promise<TextPipeline> {
  if (ocrPipe) return ocrPipe;
  activeDevice = await detectDevice();
  postStatus('downloading-ocr', `Loading TrOCR (${activeDevice.toUpperCase()}) into browser cache`, 5);

  ocrPipe = await pipeline('image-to-text', 'Xenova/trocr-small-printed', {
    device: activeDevice,
    progress_callback: makeProgressHandler('downloading-ocr', 'Xenova/trocr-small-printed') as never,
  });
  postStatus('ready', `OCR model cached (${activeDevice.toUpperCase()})`, 100);
  return ocrPipe;
}

async function getEmbedPipeline(): Promise<FeaturePipeline> {
  if (embedPipe) return embedPipe;
  activeDevice = await detectDevice();
  postStatus('downloading-embedder', `Loading MiniLM embedder (${activeDevice.toUpperCase()})`, 5);

  embedPipe = await pipeline('feature-extraction', 'Xenova/all-MiniLM-L6-v2', {
    device: activeDevice,
    progress_callback: makeProgressHandler('downloading-embedder', 'Xenova/all-MiniLM-L6-v2') as never,
  });
  postStatus('ready', `Embedder cached (${activeDevice.toUpperCase()})`, 100);
  return embedPipe;
}

self.onmessage = async (event: MessageEvent) => {
  const { id, action, payload } = event.data;

  try {
    if (action === 'probe') {
      activeDevice = await detectDevice();
      self.postMessage({
        id,
        ok: true,
        result: {
          device: activeDevice,
          ocrLoaded: Boolean(ocrPipe),
          embedLoaded: Boolean(embedPipe),
        },
      });
      return;
    }

    if (action === 'warmupOcr') {
      await getOcrPipeline();
      self.postMessage({ id, ok: true, result: { device: activeDevice } });
      return;
    }

    if (action === 'warmupEmbed') {
      await getEmbedPipeline();
      self.postMessage({ id, ok: true, result: { device: activeDevice } });
      return;
    }

    if (action === 'ocrBands') {
      const start = performance.now();
      const pipe = await getOcrPipeline();
      const { bands, pageWidth } = payload as {
        bands: { dataUrl: string; y1: number; y2: number }[];
        pageWidth: number;
      };

      const blocks: Array<{
        x1: number;
        y1: number;
        x2: number;
        y2: number;
        text: string;
        block_id: number;
        source: 'client_onnx_ocr';
        confidence: number;
        type: 'metric_cell' | 'text_block';
      }> = [];
      const texts: string[] = [];

      for (let i = 0; i < bands.length; i++) {
        const band = bands[i];
        postStatus('running-ocr', `Scanning region ${i + 1}/${bands.length} on ${activeDevice.toUpperCase()}`);
        const out = await pipe(band.dataUrl);
        const generated = Array.isArray(out)
          ? String((out[0] as { generated_text?: string })?.generated_text || '').trim()
          : '';
        if (generated && generated.length > 1) {
          texts.push(generated);
          blocks.push({
            x1: 24,
            y1: band.y1,
            x2: Math.max(48, pageWidth - 24),
            y2: band.y2,
            text: generated,
            block_id: i,
            source: 'client_onnx_ocr',
            confidence: 0.91,
            type: /\d/.test(generated) && generated.length < 32 ? 'metric_cell' : 'text_block',
          });
        }
      }

      self.postMessage({
        id,
        ok: true,
        result: {
          ocrText: texts.join(' '),
          blocks,
          device: activeDevice,
          elapsedMs: Math.round(performance.now() - start),
        },
      });
      return;
    }

    if (action === 'embed') {
      const pipe = await getEmbedPipeline();
      const { text } = payload as { text: string };
      const tensor = await pipe(text.slice(0, 1200), { pooling: 'mean', normalize: true });
      const data = Array.from(tensor.data as Float32Array);
      self.postMessage({ id, ok: true, result: { embedding: data, device: activeDevice } });
      return;
    }

    throw new Error(`Unknown worker action: ${String(action)}`);
  } catch (err) {
    self.postMessage({
      id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
};
