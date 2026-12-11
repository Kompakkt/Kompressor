import { Worker } from 'node:worker_threads';
import { dirname, relative } from 'node:path';

const DEFAULT_WASM_PATH = '/app/wasm/obj2gltf_rs.wasm';

type WorkerResult = { ok: true; glb: ArrayBuffer } | { ok: false; error: string };

// Override for local runs; the Docker image uses the default path.
export function convertObjToGlb(path: string): Promise<Uint8Array> {
  const wasmPath = process.env.OBJ2GLTF_WASM_PATH ?? DEFAULT_WASM_PATH;
  const modelDir = dirname(path);
  const objName = relative(modelDir, path).replaceAll('\\', '/');

  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./worker.ts', import.meta.url));
    let settled = false;

    const finish = (error?: Error, glb?: Uint8Array) => {
      if (settled) return;
      settled = true;
      worker.terminate().catch(() => {});
      if (error) reject(error);
      else resolve(glb as Uint8Array);
    };

    worker.once('message', (message: WorkerResult) => {
      if (message.ok) finish(undefined, new Uint8Array(message.glb));
      else finish(new Error(message.error));
    });
    worker.once('error', error =>
      finish(error instanceof Error ? error : new Error(String(error))),
    );
    worker.once('exit', code => {
      if (!settled) finish(new Error(`obj2gltf-rs worker exited with code ${code}`));
    });

    worker.postMessage({ wasmPath, modelDir, objName });
  });
}
