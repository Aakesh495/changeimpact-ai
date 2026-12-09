export function Footer() {
  return (
    <footer className="border-t border-slate-800/80 bg-[#060913]">
      <div className="mx-auto flex max-w-7xl flex-col gap-2 px-4 py-6 text-xs text-slate-300 sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8">
        <p>
          <span className="font-semibold text-slate-100">ChangeImpact AI</span> — Predict. Protect.
          Prevent.
        </p>
        <p>Zero uploaded code execution · Server-side secret isolation · Ephemeral in-memory reports</p>
      </div>
    </footer>
  );
}
