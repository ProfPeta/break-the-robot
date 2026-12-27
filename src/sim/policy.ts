/**
 * The walking policy: a small network (98 numbers in, 29 out) read straight from policy.onnx and worked out here, without a
 * general runtime. That saves a phone 3.8 MB of download and the compiling of 15 MB of WebAssembly. The results are those of
 * ONNX Runtime 1.31.1 to the last bit (tests/policy.test.ts), because rounds recorded with it have to replay exactly.
 */
import { POLICY_KERNEL } from './policyKernel';

interface Kernel {
  memory: WebAssembly.Memory;
  layer(x: number, inputs: number, w: number, b: number, y: number, outputs: number): void;
  elu(y: number, n: number): void;
}
interface Layer {
  inputs: number;
  /** Rounded up to a multiple of 8, as the kernel needs it. */
  outputs: number;
  w: number;
  b: number;
  y: number;
}

/** The float tensors of an ONNX file by name: just enough of protobuf for this one. */
function tensors(d: Uint8Array): Map<string, Float32Array> {
  const out = new Map<string, Float32Array>();
  const varint = (p: number): [number, number] => {
    let v = 0;
    for (let k = 1; ; k *= 128) {
      const b = d[p++]!;
      v += (b & 127) * k;
      if (b < 128) return [v, p];
    }
  };
  /** Calls `f` with every length-delimited field of a message. */
  const each = (from: number, to: number, f: (field: number, a: number, b: number) => void) => {
    for (let p = from; p < to; ) {
      let key: number;
      let n: number;
      [key, p] = varint(p);
      const wire = key & 7;
      if (wire === 0) [, p] = varint(p);
      else if (wire === 5) p += 4;
      else if (wire === 1) p += 8;
      else if (wire === 2) {
        [n, p] = varint(p);
        f(key >> 3, p, p + n);
        p += n;
      } else throw new Error('policy file: unknown field');
    }
  };
  each(0, d.length, (model, a, b) => {
    if (model !== 7) return; // the graph
    each(a, b, (graph, a2, b2) => {
      if (graph !== 5) return; // an initializer
      let name = '';
      let raw: Uint8Array | null = null;
      each(a2, b2, (t, a3, b3) => {
        if (t === 8) name = String.fromCharCode(...d.subarray(a3, b3));
        if (t === 9) raw = d.slice(a3, b3);
      });
      if (raw) out.set(name, new Float32Array((raw as Uint8Array<ArrayBuffer>).buffer));
    });
  });
  return out;
}

export class Policy {
  private readonly heap: Float32Array;
  private readonly input: number;

  private constructor(
    private readonly kernel: Kernel,
    private readonly mean: Float32Array,
    private readonly std: Float32Array,
    private readonly layers: Layer[],
    x: number,
    private readonly outputs: number,
  ) {
    this.heap = new Float32Array(kernel.memory.buffer);
    this.input = x;
  }

  static async create(onnx: Uint8Array): Promise<Policy> {
    const t = tensors(onnx);
    const need = (name: string): Float32Array => {
      const v = t.get(name);
      if (!v) throw new Error(`policy file: ${name} is missing`);
      return v;
    };
    const std = [...t].find(([name]) => name.startsWith('onnx::Div'))?.[1];
    if (!std) throw new Error('policy file: the scale of the inputs is missing');
    const bytes = Uint8Array.from(atob(POLICY_KERNEL), (c) => c.charCodeAt(0));
    const { instance } = await WebAssembly.instantiate(bytes);
    const kernel = instance.exports as unknown as Kernel;
    const mean = need('obs_normalizer._mean');

    let at = 256; // the kernel's own table comes first
    const take = (floats: number) => {
      const p = at;
      at += 4 * Math.ceil(floats / 4) * 4;
      return p;
    };
    const x = take(mean.length);
    const plan: { layer: Layer; w: Float32Array; b: Float32Array }[] = [];
    let inputs = mean.length;
    for (const i of [0, 2, 4, 6]) {
      const w = need(`mlp.${i}.weight`);
      const b = need(`mlp.${i}.bias`);
      if (w.length !== inputs * b.length) throw new Error('policy file: unexpected shape');
      const outputs = Math.ceil(b.length / 8) * 8;
      plan.push({ layer: { inputs, outputs, w: take(outputs * inputs), b: take(outputs), y: take(outputs) }, w, b });
      inputs = b.length;
    }
    kernel.memory.grow(Math.ceil(at / 65536) - 1);
    const heap = new Float32Array(kernel.memory.buffer);
    for (const { layer: l, w, b } of plan) {
      heap.set(b, l.b / 4);
      for (let j = 0; j < b.length; j++) {
        const block = l.w / 4 + (j - (j % 8)) * l.inputs + (j % 8);
        for (let k = 0; k < l.inputs; k++) heap[block + 8 * k] = w[j * l.inputs + k]!;
      }
    }
    return new Policy(kernel, mean, std, plan.map((p) => p.layer), x, inputs);
  }

  /** The action for an observation. The array is reused by the next call. */
  run(obs: Float32Array): Float32Array {
    const { heap, kernel, mean, std } = this;
    let x = this.input;
    for (let i = 0; i < mean.length; i++) heap[x / 4 + i] = Math.fround(obs[i]! - mean[i]!) / std[i]!;
    this.layers.forEach((l, i) => {
      kernel.layer(x, l.inputs, l.w, l.b, l.y, l.outputs);
      if (i < this.layers.length - 1) kernel.elu(l.y, l.outputs);
      x = l.y;
    });
    return heap.subarray(x / 4, x / 4 + this.outputs);
  }
}
