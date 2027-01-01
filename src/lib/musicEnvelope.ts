// Band levels come from the existing 16-band Media3 / Web Audio analyser (0..100).
// Keep this envelope outside React so display ticks never re-render the player.
export class MusicEnvelope {
  bass = 0;
  treble = 0;
  private low = 0;
  private high = 0;
  private age = 0;

  sample(bands?: number[]) {
    let bass = 0;
    let treble = 0;
    for (let i = 0; i < 16; i++) {
      const value = bands?.[i] ?? 0;
      const level = Number.isFinite(value) ? Math.max(0, Math.min(1, value / 100)) : 0;
      if (i < 5) bass += level * level;
      else treble += level * level;
    }
    this.low = Math.sqrt(bass / 5);
    this.high = Math.sqrt(treble / 11);
    this.age = 0;
  }

  advance(seconds: number) {
    this.age += seconds;
    if (this.age > 0.24) this.low = this.high = 0;
    const smooth = (previous: number, level: number) =>
      previous + (level - previous) * (1 - Math.exp(-seconds / (level > previous ? 0.085 : 0.36)));
    this.bass = smooth(this.bass, this.low);
    this.treble = smooth(this.treble, this.high);
  }
}
