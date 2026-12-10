// Generates the three notification sounds (simple synthesised tones, no third-party audio).
// node scripts/make-sounds.js  → src/renderer/sounds/*.wav
const fs = require('fs');
const path = require('path');

const RATE = 44100;

function wav(samples) {
  const data = Buffer.alloc(samples.length * 2);
  samples.forEach((s, i) => data.writeInt16LE(Math.max(-1, Math.min(1, s)) * 32767 | 0, i * 2));
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8);
  h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(RATE, 24); h.writeUInt32LE(RATE * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

// notes: [frequency Hz, start s, length s]
function tone(notes, total, volume = 0.35) {
  const out = new Float32Array(Math.round(total * RATE));
  for (const [f, start, len] of notes) {
    const s0 = Math.round(start * RATE), n = Math.round(len * RATE);
    for (let i = 0; i < n && s0 + i < out.length; i++) {
      const t = i / RATE;
      const env = Math.min(1, t / 0.005) * Math.exp(-t * 6 / len); // quick attack, smooth decay
      out[s0 + i] += volume * env * (Math.sin(2 * Math.PI * f * t) + 0.25 * Math.sin(4 * Math.PI * f * t));
    }
  }
  return Array.from(out);
}

const dir = path.join(__dirname, '..', 'src', 'renderer', 'sounds');
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'chime.wav'), wav(tone([[784, 0, 0.45], [1047, 0.12, 0.6]], 0.8)));
fs.writeFileSync(path.join(dir, 'ping.wav'), wav(tone([[1319, 0, 0.35]], 0.4, 0.3)));
fs.writeFileSync(path.join(dir, 'pop.wav'), wav(tone([[523, 0, 0.12], [659, 0.07, 0.15]], 0.25, 0.4)));
console.log('sounds written to', dir);
