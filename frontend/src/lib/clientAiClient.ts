export interface ClientAiStatus {
  phase: string;
  detail: string;
  progress?: number;
  device: 'webgpu' | 'wasm';
}

export interface ClientOcrResult {
  ocrText: string;
  blocks: Array<{
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    text: string;
    block_id: number;
    source: 'client_onnx_ocr';
    confidence: number;
    type: 'metric_cell' | 'text_block';
  }>;
  device: 'webgpu' | 'wasm';
  elapsedMs: number;
}

class ClientAiBridge {
  private worker: Worker | null = null;
  private seq = 0;
  private pending = new Map<number, { resolve: (val: unknown) => void; reject: (err: Error) => void }>();
  private listeners = new Set<(status: ClientAiStatus) => void>();

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    this.worker = new Worker(new URL('../workers/clientAiWorker.ts', import.meta.url), {
      type: 'module',
    });
    this.worker.onmessage = (e: MessageEvent) => {
      const msg = e.data;
      if (msg.type === 'status') {
        const status: ClientAiStatus = {
          phase: msg.phase,
          detail: msg.detail,
          progress: msg.progress,
          device: msg.device || 'wasm',
        };
        this.listeners.forEach((cb) => cb(status));
        return;
      }
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      this.pending.delete(msg.id);
      if (msg.ok) {
        entry.resolve(msg.result);
      } else {
        entry.reject(new Error(msg.error || 'Worker call failed'));
      }
    };
    return this.worker;
  }

  subscribe(listener: (status: ClientAiStatus) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private call<T>(action: string, payload: unknown = {}): Promise<T> {
    const worker = this.ensureWorker();
    const id = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve: resolve as (val: unknown) => void,
        reject,
      });
      worker.postMessage({ id, action, payload });
    });
  }

  probe() {
    return this.call<{ device: 'webgpu' | 'wasm'; ocrLoaded: boolean; embedLoaded: boolean }>('probe');
  }

  warmupOcr() {
    return this.call<{ device: 'webgpu' | 'wasm' }>('warmupOcr');
  }

  warmupEmbed() {
    return this.call<{ device: 'webgpu' | 'wasm' }>('warmupEmbed');
  }

  ocrBands(bands: { dataUrl: string; y1: number; y2: number }[], pageWidth: number) {
    return this.call<ClientOcrResult>('ocrBands', { bands, pageWidth });
  }

  async embedText(text: string): Promise<number[] | null> {
    try {
      const res = await this.call<{ embedding: number[] }>('embed', { text });
      return res.embedding;
    } catch {
      return null;
    }
  }
}

export const clientAi = new ClientAiBridge();
