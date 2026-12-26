export default function App() {
  return (
    <main className="relative flex h-full w-full flex-col items-center justify-center overflow-hidden bg-[#050507] text-[#f5f5f7]">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 -top-24 h-72 bg-[radial-gradient(ellipse_at_top,rgba(122,162,255,0.22),transparent_65%)]"
      />

      <header className="absolute left-6 top-5 flex items-center gap-2 text-sm font-semibold tracking-[0.28em]">
        <span>VINYL</span>
        <span className="h-1.5 w-1.5 rounded-full bg-white/80" aria-hidden="true" />
      </header>

      <section className="relative z-10 flex flex-col items-center gap-2 px-6 text-center">
        <p className="text-xs uppercase tracking-[0.24em] text-white/45">
          Landscape 3D Vinyl Stage
        </p>
        <h1 className="text-2xl font-medium tracking-tight text-white/90">
          VinylStage
        </h1>
      </section>
    </main>
  );
}
