export type Axis = 'X' | 'Y' | 'Z';

export interface ConvertOptions {
  checkTransparency?: boolean;
  doubleSidedMaterial?: boolean;
  secure?: boolean;
  packOcclusion?: boolean;
  metallicRoughness?: boolean;
  specularGlossiness?: boolean;
  unlit?: boolean;
  triangleWindingOrderSanitization?: boolean;
  inputUpAxis?: Axis;
  outputUpAxis?: Axis;
  overrides?: {
    metallicRoughnessOcclusion?: string;
    specularGlossiness?: string;
    occlusion?: string;
    normal?: string;
    baseColor?: string;
    emissive?: string;
    alpha?: string;
  };
}

const FLAG_BINARY = 1 << 0;
const FLAG_CHECK_TRANSPARENCY = 1 << 1;
const FLAG_DOUBLE_SIDED = 1 << 2;
const FLAG_SECURE = 1 << 3;
const FLAG_PACK_OCCLUSION = 1 << 4;
const FLAG_METALLIC_ROUGHNESS = 1 << 5;
const FLAG_SPECULAR_GLOSSINESS = 1 << 6;
const FLAG_UNLIT = 1 << 7;
const FLAG_WINDING_SANITIZATION = 1 << 8;

// Keep in sync with ABI_VERSION in src/wasm.rs.
const ABI_VERSION = 1;

const encoder = new TextEncoder();

function u32(value: number): Uint8Array {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setUint32(0, value, true);
  return bytes;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const length = parts.reduce((total, part) => total + part.length, 0);
  const out = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function axisByte(axis: Axis | undefined): number {
  switch (axis ?? 'Y') {
    case 'X':
      return 0;
    case 'Y':
      return 1;
    case 'Z':
      return 2;
  }
}

export function encodeBundle(
  objPath: string,
  files: Map<string, Uint8Array>,
  options: ConvertOptions = {},
): Uint8Array {
  let flags = FLAG_BINARY;
  if (options.checkTransparency) flags |= FLAG_CHECK_TRANSPARENCY;
  if (options.doubleSidedMaterial) flags |= FLAG_DOUBLE_SIDED;
  if (options.secure) flags |= FLAG_SECURE;
  if (options.packOcclusion) flags |= FLAG_PACK_OCCLUSION;
  if (options.metallicRoughness) flags |= FLAG_METALLIC_ROUGHNESS;
  if (options.specularGlossiness) flags |= FLAG_SPECULAR_GLOSSINESS;
  if (options.unlit) flags |= FLAG_UNLIT;
  if (options.triangleWindingOrderSanitization) flags |= FLAG_WINDING_SANITIZATION;

  const parts: Uint8Array[] = [encoder.encode('O2GB'), u32(1)];
  const obj = encoder.encode(objPath);
  parts.push(u32(obj.length), obj);
  parts.push(u32(files.size));
  for (const [path, data] of files) {
    const encodedPath = encoder.encode(path);
    parts.push(u32(encodedPath.length), encodedPath, u32(data.length), data);
  }
  parts.push(u32(flags));
  parts.push(new Uint8Array([axisByte(options.inputUpAxis), axisByte(options.outputUpAxis)]));
  const overrides = [
    options.overrides?.metallicRoughnessOcclusion,
    options.overrides?.specularGlossiness,
    options.overrides?.occlusion,
    options.overrides?.normal,
    options.overrides?.baseColor,
    options.overrides?.emissive,
    options.overrides?.alpha,
  ];
  for (const override of overrides) {
    if (override) {
      const encoded = encoder.encode(override);
      parts.push(u32(encoded.length), encoded);
    } else {
      parts.push(u32(0));
    }
  }
  return concat(parts);
}

interface WasmExports {
  memory: WebAssembly.Memory;
  o2g_abi_version(): number;
  o2g_alloc(length: number): number;
  o2g_free(pointer: number, length: number): void;
  o2g_convert(pointer: number, length: number): number;
  o2g_result_len(): number;
  o2g_result_free(pointer: number, length: number): void;
}

export async function loadConverter(wasmPath: string) {
  const bytes = await Bun.file(wasmPath).arrayBuffer();
  const { instance } = await WebAssembly.instantiate(bytes, {});
  const exports = instance.exports as unknown as WasmExports;
  const abiVersion = exports.o2g_abi_version();
  if (abiVersion !== ABI_VERSION) {
    throw new Error(`obj2gltf WASM ABI mismatch: expected ${ABI_VERSION}, got ${abiVersion}`);
  }

  function convert(bundle: Uint8Array): Uint8Array {
    const inputPointer = exports.o2g_alloc(bundle.length);
    if (!inputPointer) throw new Error('WASM allocation failed');
    new Uint8Array(exports.memory.buffer, inputPointer, bundle.length).set(bundle);

    const resultPointer = exports.o2g_convert(inputPointer, bundle.length);
    const resultLength = exports.o2g_result_len();
    const result = new Uint8Array(exports.memory.buffer, resultPointer, resultLength).slice();
    exports.o2g_result_free(resultPointer, resultLength);
    exports.o2g_free(inputPointer, bundle.length);

    if (result[0] !== 0) {
      const message = new TextDecoder().decode(result.subarray(5));
      throw new Error(`obj2gltf WASM error: ${message}`);
    }
    const length = new DataView(result.buffer, result.byteOffset).getUint32(1, true);
    return result.subarray(5, 5 + length);
  }

  return { convert, exports };
}
