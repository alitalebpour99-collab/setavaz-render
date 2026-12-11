// The gate of a round-3 Short. The owner's round-3 rules as checks: almost no words and English only, «Coming soon»
// until the catalogue says a track is out, every object whole inside the frame, the picture visible and moving with
// the measured sound, its strongest moment on the music's, −14 LUFS, under 30 MB.
import { beatSync } from './sync.mjs';

export const SAFE = { left: 60, right: 900, top: 220, bottom: 1500 };
export const LIMITS = { minS: 20, maxS: 30, bytes: 30 * 1024 * 1024, words: 6, textShare: 0.4, textSize: 96, margin: 0.012, sync: 0.2, climax: 1.25 };
const OUT_WORDS = /\b(out now|available now|listen now|stream now|streaming now)\b/i;

const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);

/**
 * plan: makeR3Plan's. frames: [{ f, luma, rows, box }] (box on some frames). file: { bytes, lufs, tp } or null before
 * the file exists. never: words that are never written. Returns { ok, checks: [{ id, ok, detail }] }.
 */
export function verdict({ plan, frames, file = null, never = [] }) {
  const checks = [];
  const add = (id, ok, detail = '') => checks.push({ id, ok: Boolean(ok), detail });
  const fps = plan.fps;
  const rowsAll = frames.flatMap((x) => x.rows.map((r) => ({ ...r, f: x.f })));
  const seen = rowsAll.filter((r) => r.opacity > 0.05);

  add('length', plan.L >= LIMITS.minS && plan.L <= LIMITS.maxS, `${plan.L} s`);

  const texts = [...new Set(seen.map((r) => r.text))];
  const notEnglish = texts.filter((x) => !/^[\x20-\x7E]+$/.test(x));
  add('english', plan.lang === 'en' && notEnglish.length === 0, notEnglish.join(' | '));

  let most = 0;
  for (const x of frames) most = Math.max(most, x.rows.filter((r) => r.opacity > 0.05).reduce((n, r) => n + r.text.trim().split(/\s+/).length, 0));
  const share = frames.filter((x) => x.rows.some((r) => r.opacity > 0.05)).length / Math.max(1, frames.length);
  const big = Math.max(0, ...seen.map((r) => r.size));
  add('few-words', most <= LIMITS.words && share <= LIMITS.textShare && big <= LIMITS.textSize, `${most} words at once, words on ${(share * 100).toFixed(0)}% of the frames, largest ${big} px`);

  const title = plan.track.titleEn;
  const sig = seen.some((r) => r.role === 'signature' && r.text === title && r.opacity >= 0.9 && r.f / fps < 6);
  const last = frames[frames.length - 1];
  const endTitle = last.rows.filter((r) => r.role === 'end-title' && r.opacity >= 0.9).map((r) => r.text).join(' ');
  add('signature', sig && endTitle === title, `signature ${sig ? 'shown' : 'missing'}, end card «${endTitle}»`);

  const soon = last.rows.find((r) => r.role === 'end-soon');
  const saysOut = texts.some((x) => OUT_WORDS.test(x));
  add('soon', plan.out ? Boolean(soon) : soon?.text === 'Coming soon' && !saysOut, `«${soon?.text ?? ''}»${plan.out ? ' (the catalogue says it is out)' : ''}`);

  const bad = texts.filter((x) => never.some((w) => w && x.toLowerCase().includes(String(w).toLowerCase())));
  add('copy', bad.length === 0, bad.join(' | '));

  const outside = seen.filter((r) => r.x0 < SAFE.left || r.x1 > SAFE.right || r.y0 < SAFE.top || r.y1 > SAFE.bottom);
  add('safe', outside.length === 0, outside.slice(0, 2).map((r) => `«${r.text}» ${Math.round(r.x0)}-${Math.round(r.x1)} x ${Math.round(r.y0)}-${Math.round(r.y1)} at ${(r.f / fps).toFixed(1)} s`).join('; '));

  const boxes = frames.filter((x) => x.box);
  const m = LIMITS.margin;
  const cut = boxes.filter((x) => x.box.behind || x.box.x0 < m || x.box.y0 < m || x.box.x1 > 1 - m || x.box.y1 > 1 - m);
  add('in-frame', boxes.length > 0 && cut.length === 0, cut.length ? `${cut.length} of ${boxes.length} looks, first at ${(cut[0].f / fps).toFixed(2)} s: x ${cut[0].box.x0}-${cut[0].box.x1}, y ${cut[0].box.y0}-${cut[0].box.y1}` : `${boxes.length} looks`);

  const luma = frames.map((x) => x.luma);
  const sorted = [...luma].sort((a, b) => a - b);
  const p05 = sorted[Math.floor(sorted.length * 0.05)] ?? 0;
  add('visible', p05 >= 0.02 && mean(luma) >= 0.05 && mean(luma) <= 0.6, `darkest 5% ${p05.toFixed(3)}, mean ${mean(luma).toFixed(3)}`);

  if (plan.sound.source === 'measured' && frames.length >= plan.frames - 1) {
    const sync = beatSync(luma, plan.onsets, Math.min(luma.length, plan.frames));
    add('beat-sync', sync.r >= LIMITS.sync, `r ${sync.r.toFixed(2)} at ${sync.lag} frames`);
    const cue = plan.cues.dropT ?? plan.cues.closeT;
    const f = Math.round(cue * fps);
    const before = mean(luma.slice(Math.max(0, f - 18), Math.max(1, f - 3)));
    const after = Math.max(...luma.slice(f, f + 8));
    add('climax', after >= LIMITS.climax * before, `at ${cue} s the picture goes from ${before.toFixed(3)} to ${after.toFixed(3)}`);
  }

  if (file) {
    add('size', file.bytes < LIMITS.bytes, `${(file.bytes / 1048576).toFixed(1)} MB`);
    // the picture comes silent from this repo: the loudness is checked by the app once the sound is under it
    if (file.lufs !== undefined) add('loudness', Number.isFinite(file.lufs) && Math.abs(file.lufs + 14) <= 1 && file.tp <= -1, `${file.lufs} LUFS, ${file.tp} dBTP`);
  }
  return { ok: checks.every((c) => c.ok), checks };
}

/** The checks that need the drawn picture (its light): everything else is judged on the posed, undrawn walk. */
export const DRAWN = new Set(['visible', 'beat-sync', 'climax']);

/**
 * Check before you make (2026-12-11): the words, the safe zone, the framing, the length and the copy rules are
 * judged on a walk that poses the world and lays out the words without drawing it (seconds, not the slow 3D
 * picture). A Short that cannot pass is refused here, before any frame is drawn or encoded.
 */
export function preflight({ plan, frames, never = [] }) {
  const v = verdict({ plan, frames, never });
  const checks = v.checks.filter((c) => !DRAWN.has(c.id));
  return { ok: checks.every((c) => c.ok), checks };
}

export const reason = (v) => v.checks.filter((c) => !c.ok).map((c) => `${c.id}: ${c.detail}`).join(' / ');
