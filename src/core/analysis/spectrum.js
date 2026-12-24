/**
 * The spectrum of a simulated output (the swing simulation's samples), on
 * the response graph behind the analytic curves: Hann-windowed, and scaled
 * so white quantization error -- variance 1/3, Schreier's levels 2 apart --
 * reads 0 dB, so a quantizer's shaped error lands on its |NTF| curve and the
 * input tone stands up as a peak. With a band, the simulated SNDR and ENOB.
 */

import { SILENT_DB, powerDb } from './frequency.js';

/** An FFT's twiddle factors for length n: e^{-j 2 pi k/n}, k to n/2. */
function twiddles(n) {
  const angle = (_, k) => ((-2 * Math.PI) / n) * k;
  return { cos: Float64Array.from({ length: n / 2 }, angle).map(Math.cos), sin: Float64Array.from({ length: n / 2 }, angle).map(Math.sin) };
}

/** An in-place radix-2 FFT of `re`/`im` (length a power of two), with its `twiddles`. */
function fft(re, im, { cos, sin }) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const stride = n / size;
    for (let start = 0; start < n; start += size) {
      for (let k = 0; k < size / 2; k++) {
        const wr = cos[k * stride];
        const wi = sin[k * stride];
        const a = start + k;
        const b = a + size / 2;
        const tr = re[b] * wr - im[b] * wi;
        const ti = re[b] * wi + im[b] * wr;
        re[b] = re[a] - tr; im[b] = im[a] - ti;
        re[a] += tr; im[a] += ti;
      }
    }
  }
}

/**
 * `samples` (length a power of two), Welch-averaged: Hann-windowed
 * segments of `segment` samples (a power of two, the whole record by
 * default) overlapping by half, their powers averaged, so the floor reads
 * steady. Returns `{ points: [{ f, db }] }` for f/fs from 1/segment to 1/2,
 * scaled so white noise of variance `variance` reads 0 dB, and the raw
 * (averaged) powers for `inBand`; `n` is the segment, `averages` how many.
 */
export function outputSpectrum(samples, { variance = 1 / 3, segment = samples.length, decimation = 1 } = {}) {
  const n = Math.min(segment, samples.length);
  if (n < 16 || (n & (n - 1))) return null;
  const window = Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));
  const w1 = window.reduce((sum, w) => sum + w, 0);
  const w2 = window.reduce((sum, w) => sum + w * w, 0);
  const power = new Array(n / 2 + 1).fill(0);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  const turns = twiddles(n);
  let averages = 0;
  for (let start = 0; start + n <= samples.length; start += n / 2) {
    for (let i = 0; i < n; i++) { re[i] = samples[start + i] * window[i]; im[i] = 0; }
    fft(re, im, turns);
    for (let k = 0; k <= n / 2; k++) power[k] += re[k] ** 2 + im[k] ** 2;
    averages += 1;
  }
  for (let k = 0; k <= n / 2; k++) power[k] /= averages;
  const scale = variance * w2;
  const points = [];
  // A downsampled output's bins in f/fs of the ticks: k / (n M).
  const q = Math.max(1, Math.round(decimation));
  for (let k = 1; k <= n / 2; k++) points.push({ f: k / (n * q), db: powerDb(power[k] / scale, SILENT_DB) });
  return { points, power, n, w1, w2, variance, averages, ...(q > 1 ? { decimation: q } : {}) };
}

/**
 * The f/fs a test sine runs at for a spectrum in segments of `segment`
 * samples: `frequency` moved to a whole and odd number of cycles a segment.
 * With an odd number each sample of a segment is at a phase of its own, so
 * a quantizer's error fills the bins. With an even one the error repeats
 * in the segment, and is only lines with nothing between them. `exact`
 * keeps the nearest whole number (a tone source at the same f/fs must stay
 * at the same bin), as does an f/fs of 1/2 or more. 0 is DC.
 */
export function sineOnBin(frequency, segment, { exact = false } = {}) {
  if (frequency === 0) return 0;
  const cycles = Math.max(1, Math.round(frequency * segment));
  if (exact || frequency >= 0.5 || cycles % 2) return cycles / segment;
  return (cycles > frequency * segment ? cycles - 1 : cycles + 1) / segment;
}

/** Where a sampled sine of `frequency` (f/fs, any) shows: its alias, 0 to 0.5. */
export function aliasedFrequency(frequency) {
  const r = frequency - Math.floor(frequency);
  return Math.min(r, 1 - r);
}

/** Whether a sine of `frequency` (f/fs) shows at DC or at half the sample rate:
 *  its samples are then one line, with no mirrored half. */
const oneSided = (frequency) => { const f = aliasedFrequency(frequency); return f === 0 || f === 0.5; };

/** The amplitude of a line of `frequency` (f/fs of its samples) from the `size` of
 *  its samples' sum against e^{-j 2 pi f k} over `count` of them. */
export const lineAmplitude = (size, count, frequency) => ((oneSided(frequency) ? 1 : 2) * size) / count;

/**
 * The spectrum in dBFS per bin: a full-scale sine (amplitude `fullScale`)
 * reads 0 dBFS in its bin -- the window's coherent gain taken out, so white
 * noise reads its power in the window's noise bandwidth (dBFS/NBW).
 */
export function dbfsSpectrum(spectrum, fullScale) {
  const reference = (fullScale * spectrum.w1 / 2) ** 2;
  const q = spectrum.decimation || 1;
  return spectrum.power.slice(1).map((p, i) => ({ f: (i + 1) / (spectrum.n * q), db: powerDb(p / reference, SILENT_DB) }));
}

/**
 * What a result predicts the spectrum shows, in the same dBFS: a
 * quantizer's error through its NTF is white noise of `variance` shaped by
 * |NTF|^2, per bin; an input's tone at `amplitude` dBFS through its STF sits
 * at amplitude + |STF| dB. Returns the dB offset to add to |H| in dB.
 */
export function dbfsOffset(spectrum, fullScale, { noise, amplitude }) {
  if (!noise) return amplitude;
  return powerDb((spectrum.variance * spectrum.w2) / ((fullScale * spectrum.w1 / 2) ** 2));
}

/**
 * The simulated SNDR in band: the tone's bins (the input frequency's alias, a Hann
 * window spreading it over three either side) against each other bin of
 * the band (a tone at DC or at half the sample rate, its power the line's square). `band`
 * `{ f0, bw }` as bandEdges reads it; returns `{ sndr, enob, noiseDb }`
 * (`noiseDb` the band's noise, the tone left out, in dBFS of a sine of
 * amplitude `fullScale`; `sndr` null with no tone), or null.
 */
export function inBand(spectrum, frequency, edges, { fullScale = 1 } = {}) {
  if (!spectrum || !edges.length) return null;
  const { power, n, w2 } = spectrum;
  // A downsampled output's bins: f/fs of the ticks times M is its own.
  const q = spectrum.decimation || 1;
  const [f1, f2] = edges.length === 2 ? edges : [0, edges[0]];
  const tone = Math.round(aliasedFrequency(frequency * q) * n);
  const edge = !tone || tone === n / 2;
  let signal = 0;
  let noise = 0;
  for (let k = Math.max(tone ? 1 : 0, Math.ceil(f1 * q * n)); k <= Math.min(n / 2, Math.floor(f2 * q * n)); k++) {
    // A tone at DC or at half the sample rate: its bins beside the line counted
    // twice, the mirrored half, so its power is the line's square as a sine's is
    // half its amplitude's.
    if (Math.abs(k - tone) <= 3) signal += edge && k !== tone ? 2 * power[k] : power[k];
    // DC and the window's spread of it are not noise.
    else if (k > 2) noise += power[k];
  }
  if (!(noise > 0)) return null;
  // The noise's power against a full-scale sine's (the one-sided bins of
  // white noise sum to n w2 sigma^2 / 2, of a sine n w2 A^2 / 4).
  const noiseDb = powerDb((4 * noise) / (n * w2 * fullScale ** 2));
  if (!(signal > 0)) return { sndr: null, enob: null, noiseDb };
  const sndr = powerDb(signal / (edge ? 2 * noise : noise));
  return { sndr, enob: (sndr - 1.76) / 6.02, noiseDb };
}

/**
 * A spectrum for a plot, on a log frequency axis or with `scale` 'linear' a
 * linear one: averaged into about `bins` bins a
 * plot can draw (the floor reads as its mean), the tone's own bins kept,
 * and so are a line's -- a bin 10 dB over its bin's median, with the
 * window's spread of it -- so a spur stays one narrow peak however many
 * samples the run has.
 */
export function plotSpectrum(spectrum, frequency, { bins = 600, scale = 'log' } = {}) {
  if (!spectrum) return [];
  const { points, n } = spectrum;
  const q = spectrum.decimation || 1;
  const tone = Math.round(aliasedFrequency(frequency * q) * n);
  const u = scale === 'linear' ? (f) => f : Math.log10;
  const low = u(points[0].f);
  const high = u(0.5 / q);
  const out = [];
  let bucket = [];
  let edge = low;
  const power = (p) => 10 ** (p.db / 10);
  const flush = () => {
    if (!bucket.length) return;
    const sorted = bucket.map(power).sort((x, y) => x - y);
    const median = sorted[Math.floor(sorted.length / 2)];
    // A line's bins (each over the median by 10 dB, and three either side) drawn as they are.
    const line = new Set();
    if (bucket.length > 3) {
      bucket.forEach((p, i) => {
        if (power(p) > 10 * median) for (let j = Math.max(0, i - 3); j <= Math.min(bucket.length - 1, i + 3); j++) line.add(j);
      });
    }
    const floor = bucket.filter((_, i) => !line.has(i));
    if (floor.length) out.push({ f: floor[Math.floor(floor.length / 2)].f, db: powerDb(floor.reduce((sum, p) => sum + power(p), 0) / floor.length) });
    for (const i of [...line].sort((x, y) => x - y)) out.push(bucket[i]);
    if (line.size) out.sort((x, y) => x.f - y.f);
    bucket = [];
  };
  for (const [index, point] of points.entries()) {
    const k = index + 1;
    if (Math.abs(k - tone) <= 3) { flush(); out.push(point); continue; }
    if (u(point.f) > edge) { flush(); edge += (high - low) / bins; }
    bucket.push(point);
  }
  flush();
  return out;
}
