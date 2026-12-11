import { parentPort } from 'node:worker_threads';
import { readdir } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { encodeBundle, loadConverter, type ConvertOptions } from './loader';

interface Request {
  wasmPath: string;
  modelDir: string;
  objName: string;
  options?: ConvertOptions;
}

const MODEL_FILE = /\.(obj|mtl|png|jpe?g|gif|bmp|webp|tga|ktx2)$/i;

async function collectFiles(
  directory: string,
  root: string,
  files: Map<string, Uint8Array>,
): Promise<void> {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'out') continue;
      await collectFiles(path, root, files);
    } else if (entry.isFile() && MODEL_FILE.test(entry.name)) {
      const key = relative(root, path).replaceAll('\\', '/');
      files.set(key, await Bun.file(path).bytes());
    }
  }
}

parentPort?.on('message', async (request: Request) => {
  try {
    const converter = await loadConverter(request.wasmPath);
    const files = new Map<string, Uint8Array>();
    await collectFiles(request.modelDir, request.modelDir, files);
    const bundle = encodeBundle(request.objName, files, request.options);
    const glb = converter.convert(bundle).slice();
    const buffer = glb.buffer as ArrayBuffer;
    parentPort?.postMessage({ ok: true, glb: buffer }, [buffer]);
  } catch (error) {
    parentPort?.postMessage({ ok: false, error: String(error) });
  }
});
