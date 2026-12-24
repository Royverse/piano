import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SOLO_PIECES, Performance, midiOf } from '../src/perform.js';
import { analyze, makeKey } from '../src/theory.js';

const piece = SOLO_PIECES.prelude;

test('note names become MIDI numbers', () => {
  assert.equal(midiOf('C4'), 60);
  assert.equal(midiOf('F#2'), 42);
  assert.equal(midiOf('Bb3'), 58);
  assert.equal(midiOf('C2'), 36);
});

test('the Prelude has 35 bars of sixteen notes, then a closing chord', () => {
  const bars = new Map();
  for (const beat of piece.beats) {
    if (!bars.has(beat.bar)) bars.set(beat.bar, []);
    bars.get(beat.bar).push(beat);
  }
  assert.equal(bars.size, 35);
  for (let n = 1; n <= 34; n++) {
    const beats = bars.get(n);
    assert.equal(beats.length, 4, `bar ${n}`);
    assert.equal(beats.flatMap((b) => b.notes).length, 16, `bar ${n}`);
    assert.ok(beats[0].newBar && !beats[1].newBar);
  }
  assert.ok(bars.get(35)[0].final);
  for (const beat of piece.beats) {
    for (const { midi } of beat.notes) assert.ok(midi >= piece.low && midi <= piece.high, `bar ${beat.bar}: ${midi}`);
  }
});

test('the first bars break the right chords', () => {
  const key = makeKey(0, 'major');
  const first = piece.beats[0].notes.map((n) => n.midi);
  assert.deepEqual(first, [60, 64, 67, 72]);
  assert.equal(analyze(piece.beats[0].chord, key).symbol.root, 'C');
  const second = analyze(piece.beats[4].chord, key);
  assert.equal(second.kind, 'chord');
  assert.equal(second.symbol.root, 'D');
});

test('steady presses set the tempo, and notes never overlap the last beat', () => {
  const p = new Performance(piece);
  let t = 10;
  let last = null;
  for (let i = 0; i < 8; i++) {
    const out = p.tap(t, 0.7);
    if (last) assert.ok(out.start >= last.notes[last.notes.length - 1].time);
    last = out;
    t += 0.4;
  }
  assert.ok(Math.abs(p.beat - 0.4) < 0.02, `beat ${p.beat}`);
  // A long pause keeps the tempo.
  p.tap(t + 5, 0.7);
  assert.ok(Math.abs(p.beat - 0.4) < 0.02);
});

test('the performance ends after the last beat', () => {
  const p = new Performance(piece);
  let t = 0;
  while (!p.done) p.tap((t += 0.5), 0.6);
  assert.equal(p.tap(t + 1), null);
  assert.equal(p.index, piece.beats.length);
});
