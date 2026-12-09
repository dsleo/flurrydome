// Runs both models off the main thread. WebGPU first, WASM (CPU) fallback.
import { AutoModel, AutoProcessor, pipeline, RawImage, env } from '@huggingface/transformers';

env.allowLocalModels = false;

// Pinned model revisions are recorded in THIRD_PARTY.md.
const CUT_ID = 'onnx-community/ormbg-ONNX';
const CUT_REV = '034e2d884afbab897e10e78fc5bb566b29533fd6';
const DEPTH_ID = 'onnx-community/depth-anything-v2-small';
const DEPTH_REV = '4472b7362082ad9968fee890ca0f1e5aca36b93d';

const ctx = self as unknown as {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  onmessage: ((e: MessageEvent<any>) => void) | null;
};

let cutModel: any = null;
let cutProcessor: any = null;
let depthPipe: any = null;
let device: 'webgpu' | 'wasm' = 'wasm';
let small = false;
let cutSize = 1024; // set by the load message: 512 on phones

function progressFor(label: string) {
  return (p: any) => {
    if (p.status === 'progress') ctx.postMessage({ type: 'progress', label, pct: Math.round(p.progress ?? 0) });
  };
}

async function loadCut(d: 'webgpu' | 'wasm'): Promise<void> {
  // fp16 for WebGPU, 8-bit quantized for CPU (matches the sizes in the brief).
  const dtype = d === 'webgpu' ? 'fp16' : 'q8';
  cutModel = await AutoModel.from_pretrained(CUT_ID, {
    device: d,
    dtype,
    revision: CUT_REV,
    progress_callback: progressFor('cutout'),
  });
  cutProcessor = await AutoProcessor.from_pretrained(CUT_ID, { revision: CUT_REV });
  // The cutout model runs at 1024 px by default. Phones run out of memory at that size, so they use 512.
  cutProcessor.size = { height: cutSize, width: cutSize };
}

async function loadDepth(d: 'webgpu' | 'wasm'): Promise<void> {
  depthPipe = await pipeline('depth-estimation', DEPTH_ID, {
    device: d,
    dtype: d === 'webgpu' ? 'fp16' : 'q8',
    revision: DEPTH_REV,
    progress_callback: progressFor('depth'),
  });
}

async function loadAll(d: 'webgpu' | 'wasm'): Promise<void> {
  await loadCut(d);
  // ponytail: on phones the two models never sit in memory together (that crashes the tab);
  // depth is loaded per photo in run(). Cost: a few seconds of session setup per photo.
  if (!small) await loadDepth(d);
  device = d;
}

// If the WebGPU load fails part-way, the models it did load stay in memory. Free them before the
// CPU load, otherwise both sets sit in memory at once, which is what crashes phones.
async function unloadAll(): Promise<void> {
  for (const m of [cutModel, depthPipe]) await m?.dispose?.();
  cutModel = null;
  cutProcessor = null;
  depthPipe = null;
}

async function load(forceCPU: boolean): Promise<void> {
  const hasGPU = 'gpu' in navigator;
  if (hasGPU && !forceCPU) {
    try {
      await loadAll('webgpu');
      return;
    } catch (err) {
      console.warn('WebGPU load failed, falling back to CPU', err);
      await unloadAll();
    }
  }
  await loadAll('wasm');
}

async function run(blob: Blob) {
  const img = await RawImage.fromBlob(blob);
  const W = img.width;
  const H = img.height;

  const { pixel_values } = await cutProcessor(img);
  // The output name differs between exports, so take the first tensor returned.
  const out: any = await cutModel({ pixel_values });
  const alpha = (Object.values(out)[0] as any)[0]; // [1, H, W] -> [H, W] style alpha
  const scaled = alpha.mul(255).to('uint8');
  const maskImg = await RawImage.fromTensor(scaled).resize(W, H);
  const mc = maskImg.channels;
  const mask = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) mask[i] = maskImg.data[i * mc];
  // Free the model tensors now. They sit in GPU or WASM memory, and nothing else reads them.
  // Without this, each photo adds to memory until the phone's browser tab crashes.
  for (const t of [pixel_values, ...Object.values(out), alpha, scaled]) (t as any)?.dispose?.();

  if (small) {
    await cutModel.dispose?.();
    cutModel = null;
    await loadDepth(device);
  }
  const d = await depthPipe(img);
  const depthImg = await (d.depth as RawImage).resize(W, H);
  const dc = depthImg.channels;
  const depth = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) depth[i] = depthImg.data[i * dc];
  if (small) {
    await depthPipe.dispose?.();
    depthPipe = null;
    await loadCut(device); // ready for the next photo
  }

  return { W, H, mask, depth, device };
}

ctx.onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.type === 'load') {
      small = Boolean(m.small);
      cutSize = small ? 512 : 1024;
      await load(Boolean(m.forceCPU));
      ctx.postMessage({ type: 'ready', device });
    } else if (m.type === 'run') {
      const r = await run(m.blob);
      ctx.postMessage({ type: 'result', ...r }, [r.mask.buffer, r.depth.buffer]);
    }
  } catch (err) {
    ctx.postMessage({ type: 'error', message: String(err) });
  }
};
