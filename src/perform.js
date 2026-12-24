// Play a piece with one key: every press is the next beat of the music, and
// its notes come out at the tempo you set and as hard as you press. The
// first piece is Bach's Prelude in C (BWV 846), whose broken chords turn a
// steady tap into the real thing.

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// Note names to MIDI numbers: "C4" → 60, "F#2" → 42, "Bb3" → 58.
const PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
export function midiOf(name) {
  const m = /^([A-G])([#b]?)(-?\d)$/.exec(name);
  if (!m) throw new Error(`Bad note name: ${name}`);
  return 12 * (Number(m[3]) + 1) + PC[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
}
const notes = (s) => s.split(' ').map(midiOf);

// Each bar of the Prelude is one five-note chord. The left hand holds the
// lowest two, the right hand breaks the top three twice: 1 2 3 4 5 3 4 5.
const PRELUDE_CHORDS = [
  'C4 E4 G4 C5 E5', 'C4 D4 A4 D5 F5', 'B3 D4 G4 D5 F5', 'C4 E4 G4 C5 E5',
  'C4 E4 A4 E5 A5', 'C4 D4 F#4 A4 D5', 'B3 D4 G4 D5 G5', 'B3 C4 E4 G4 C5',
  'A3 C4 E4 G4 C5', 'D3 A3 D4 F#4 C5', 'G3 B3 D4 G4 B4', 'G3 Bb3 E4 G4 C#5',
  'F3 A3 D4 A4 D5', 'F3 Ab3 D4 F4 B4', 'E3 G3 C4 G4 C5', 'E3 F3 A3 C4 F4',
  'D3 F3 A3 C4 F4', 'G2 D3 G3 B3 F4', 'C3 E3 G3 C4 E4', 'C3 G3 Bb3 C4 E4',
  'F2 F3 A3 C4 E4', 'F#2 C3 A3 C4 Eb4', 'Ab2 F3 B3 C4 D4', 'G2 F3 G3 B3 D4',
  'G2 E3 G3 C4 E4', 'G2 D3 G3 C4 F4', 'G2 D3 G3 B3 F4', 'G2 Eb3 A3 C4 F#4',
  'G2 E3 G3 C4 G4', 'G2 D3 G3 C4 F4', 'G2 D3 G3 B3 F4', 'C2 C3 G3 Bb3 E4',
].map(notes);

// The last three bars leave the pattern: a run down over a held C, a run
// back up over B, and the closing chord.
const CODA = [
  { held: 'C2 C3', run: 'F3 A3 C4 F4 C4 A3 C4 A3 F3 A3 F3 D3 F3 D3' },
  { held: 'C2 B2', run: 'G4 B4 D5 F5 D5 B4 D5 B4 G4 B4 D4 F4 E4 D4' },
];

/**
 * A beat is what one press plays: notes at sixteenth-note offsets (0–3,
 * fractions allowed for a rolled chord). `bar` counts from 1, and a beat
 * with `newBar` changes the pedal.
 */
function preludeBeats() {
  const beats = [];
  const bar = (number, sixteenths, chord) => {
    for (let b = 0; b < 4; b++) {
      beats.push({
        bar: number,
        beat: b + 1,
        newBar: b === 0,
        chord,
        notes: sixteenths.slice(b * 4, b * 4 + 4).flatMap((midis, i) => midis.map((midi) => ({ midi, at: i }))),
      });
    }
  };
  PRELUDE_CHORDS.forEach((c, i) => {
    const half = [[c[0]], [c[1]], [c[2]], [c[3]], [c[4]], [c[2]], [c[3]], [c[4]]];
    bar(i + 1, [...half, ...half], c);
  });
  CODA.forEach(({ held, run }, i) => {
    const h = notes(held);
    const r = notes(run);
    bar(PRELUDE_CHORDS.length + i + 1, [[h[0]], [h[1]], ...r.map((m) => [m])], [...h, ...r]);
  });
  // The final chord, rolled from the bottom.
  const last = notes('C2 C3 E4 G4 C5');
  beats.push({
    bar: PRELUDE_CHORDS.length + CODA.length + 1,
    beat: 1,
    newBar: true,
    final: true,
    chord: last,
    notes: last.map((midi, i) => ({ midi, at: i * 0.22 })),
  });
  return beats;
}

export const SOLO_PIECES = {
  prelude: {
    id: 'prelude',
    title: 'Prelude in C',
    composer: 'J. S. Bach',
    keyTonic: 0,
    keyMode: 'major',
    low: midiOf('C2'),
    high: midiOf('A5'),
    beats: preludeBeats(),
  },
};

/**
 * Turns presses into timed notes. Knows nothing about Web Audio or the page:
 * `tap(now, velocity)` returns what to play and when (in the same clock as
 * `now`, seconds).
 */
export class Performance {
  constructor(piece) {
    this.piece = piece;
    this.bars = piece.beats[piece.beats.length - 1].bar;
    this.reset();
  }

  reset() {
    this.index = 0;
    this.lastTap = -Infinity;
    this.beat = 0.55; // seconds a beat, until the player sets it
    this.busyUntil = 0;
  }

  get done() {
    return this.index >= this.piece.beats.length;
  }

  get next() {
    return this.piece.beats[this.index] ?? null;
  }

  /** The next beat's notes, timed from `now`. */
  tap(now, velocity = 0.68) {
    const beat = this.next;
    if (!beat) return null;
    const gap = now - this.lastTap;
    // Steady presses set the tempo; a pause keeps the one you had.
    if (gap > 0.16 && gap < 2.2) this.beat += (clamp(gap, 0.24, 1.5) - this.beat) * (this.index < 3 ? 0.7 : 0.45);
    this.lastTap = now;
    this.index++;

    // Start at once, unless the last beat's notes are still coming out.
    const start = Math.max(now, this.busyUntil);
    const step = beat.final ? 0.06 : this.beat / 4;
    const out = beat.notes.map(({ midi, at }) => {
      // A little shape: the left hand's two notes lean in, the run is lighter.
      const lean = beat.final ? 0.04 : beat.beat % 2 === 1 && at <= 1 ? 0.06 - 0.04 * at : -0.03;
      return {
        midi,
        time: start + at * step,
        velocity: clamp(velocity + lean, 0.1, 1),
        // Low notes of the pattern are held through the half bar.
        hold: beat.final ? 4 : Math.max(step * 1.6, 0.12),
      };
    });
    const lastAt = Math.max(...beat.notes.map((n) => n.at));
    this.busyUntil = start + lastAt * step + Math.min(step, 0.06);
    return { beat, start, notes: out, step };
  }
}
