/** Minimal WAV writer (32-bit float, any channel count) for the trailer's audio stems. */
import { writeFileSync } from 'node:fs';

export function writeWav(path, channels, sampleRate) {
  const n = channels[0].length;
  const nch = channels.length;
  const data = Buffer.alloc(n * nch * 4);
  for (let i = 0; i < n; i++) for (let c = 0; c < nch; c++) data.writeFloatLE(channels[c][i], (i * nch + c) * 4);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(3, 20); // IEEE float
  h.writeUInt16LE(nch, 22);
  h.writeUInt32LE(sampleRate, 24);
  h.writeUInt32LE(sampleRate * nch * 4, 28);
  h.writeUInt16LE(nch * 4, 32);
  h.writeUInt16LE(32, 34);
  h.write('data', 36);
  h.writeUInt32LE(data.length, 40);
  writeFileSync(path, Buffer.concat([h, data]));
}
