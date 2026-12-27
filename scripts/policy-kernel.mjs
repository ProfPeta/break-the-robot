/**
 * Writes src/sim/policyKernel.ts: the inner loop of the walking policy as a very small WebAssembly module (SIMD).
 *
 * It repeats what ONNX Runtime 1.31.1 does for this network, in the same order and with the same rounding, so its results are the
 * same to the last bit and recorded rounds stay valid (tests/policy.test.ts compares the two):
 *   - each output starts at its bias; the products of 256 inputs at a time are summed in order, then added to it;
 *   - Elu is `x >= 0 ? x : expf(x) - 1` with musl's expf (MIT, from ARM's optimized routines), worked out in double precision.
 *
 * Run: node scripts/policy-kernel.mjs
 */
import { writeFileSync } from 'node:fs';
import wabtInit from 'wabt';

const view = new DataView(new ArrayBuffer(8));
const bits = (x) => (view.setFloat64(0, x), view.getBigUint64(0));
// 2^(i/32) with i taken off the exponent, as musl's table has it
const table = Array.from({ length: 32 }, (_, i) => BigInt.asUintN(64, bits(2 ** (i / 32)) - (BigInt(i) << 47n)));
const bytes = table.map((v) => Array.from({ length: 8 }, (_, k) => `\\${((v >> BigInt(8 * k)) & 255n).toString(16).padStart(2, '0')}`).join('')).join('');

const wat = `(module
  (memory (export "memory") 1)
  (data (i32.const 0) "${bytes}")
  (func $expf (param $x f32) (result f32)
    (local $z f64) (local $kd f64) (local $r f64) (local $ki i64)
    (if (f32.lt (local.get $x) (f32.const -103.97207641601562)) (then (return (f32.const 0)))) ;; below the smallest float
    (local.set $z (f64.mul (f64.const ${1.4426950408889634 * 32}) (f64.promote_f32 (local.get $x))))
    (local.set $kd (f64.add (local.get $z) (f64.const 6755399441055744)))
    (local.set $ki (i64.reinterpret_f64 (local.get $kd)))
    (local.set $r (f64.sub (local.get $z) (f64.sub (local.get $kd) (f64.const 6755399441055744))))
    (f32.demote_f64 (f64.mul
      (f64.add
        (f64.mul (f64.add (f64.mul (f64.const ${0.05550361559341535 / 32 / 32 / 32}) (local.get $r)) (f64.const ${0.2402284522445722 / 32 / 32})) (f64.mul (local.get $r) (local.get $r)))
        (f64.add (f64.mul (f64.const ${0.6931471806916203 / 32}) (local.get $r)) (f64.const 1)))
      (f64.reinterpret_i64 (i64.add
        (i64.load (i32.shl (i32.wrap_i64 (i64.and (local.get $ki) (i64.const 31))) (i32.const 3)))
        (i64.shl (local.get $ki) (i64.const 47)))))))
  ;; one layer: y[0..n) = b + W x. W holds, for every 8 outputs, 8 weights per input. n is a multiple of 8.
  (func (export "layer") (param $x i32) (param $m i32) (param $w i32) (param $b i32) (param $y i32) (param $n i32)
    (local $p i32) (local $end i32) (local $stop i32) (local $last i32)
    (local $c0 v128) (local $c1 v128) (local $a0 v128) (local $a1 v128) (local $s v128)
    (local.set $last (i32.add (local.get $x) (i32.shl (local.get $m) (i32.const 2))))
    (local.set $end (i32.add (local.get $y) (i32.shl (local.get $n) (i32.const 2))))
    (loop $outputs
      (local.set $c0 (v128.load (local.get $b)))
      (local.set $c1 (v128.load offset=16 (local.get $b)))
      (local.set $p (local.get $x))
      (loop $blocks
        (local.set $stop (i32.add (local.get $p) (i32.const 1024)))
        (if (i32.gt_u (local.get $stop) (local.get $last)) (then (local.set $stop (local.get $last))))
        (local.set $a0 (v128.const f32x4 0 0 0 0))
        (local.set $a1 (v128.const f32x4 0 0 0 0))
        (loop $inputs
          (local.set $s (v128.load32_splat (local.get $p)))
          (local.set $a0 (f32x4.add (local.get $a0) (f32x4.mul (local.get $s) (v128.load (local.get $w)))))
          (local.set $a1 (f32x4.add (local.get $a1) (f32x4.mul (local.get $s) (v128.load offset=16 (local.get $w)))))
          (local.set $w (i32.add (local.get $w) (i32.const 32)))
          (br_if $inputs (i32.lt_u (local.tee $p (i32.add (local.get $p) (i32.const 4))) (local.get $stop))))
        (local.set $c0 (f32x4.add (local.get $c0) (local.get $a0)))
        (local.set $c1 (f32x4.add (local.get $c1) (local.get $a1)))
        (br_if $blocks (i32.lt_u (local.get $p) (local.get $last))))
      (v128.store (local.get $y) (local.get $c0))
      (v128.store offset=16 (local.get $y) (local.get $c1))
      (local.set $b (i32.add (local.get $b) (i32.const 32)))
      (br_if $outputs (i32.lt_u (local.tee $y (i32.add (local.get $y) (i32.const 32))) (local.get $end)))))
  (func (export "elu") (param $y i32) (param $n i32)
    (local $end i32) (local $v f32)
    (local.set $end (i32.add (local.get $y) (i32.shl (local.get $n) (i32.const 2))))
    (loop $each
      (local.set $v (f32.load (local.get $y)))
      (if (f32.lt (local.get $v) (f32.const 0))
        (then (f32.store (local.get $y) (f32.sub (call $expf (local.get $v)) (f32.const 1)))))
      (br_if $each (i32.lt_u (local.tee $y (i32.add (local.get $y) (i32.const 4))) (local.get $end))))))`;

const wabt = await wabtInit();
const mod = wabt.parseWat('policy.wat', wat, { simd: true });
mod.validate();
const { buffer } = mod.toBinary({});
writeFileSync(
  new URL('../src/sim/policyKernel.ts', import.meta.url),
  `/** Written by scripts/policy-kernel.mjs (${buffer.length} bytes of WebAssembly). Do not edit. */\nexport const POLICY_KERNEL =\n  '${Buffer.from(buffer).toString('base64')}';\n`,
);
console.log(`${buffer.length} bytes`);
