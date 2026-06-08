#!/usr/bin/env bash
set -euo pipefail

# Adds a simple video-only page at /final without touching your existing player.
# It expects the video to exist at:
#   public/export_vid1_final/export_vid1_overlay_final.mp4

ROOT="${1:-.}"
cd "$ROOT"

mkdir -p app/final
cat > app/final/page.tsx <<'TSX'
export default function FinalExportVideoPage() {
  return (
    <main className="flex min-h-screen flex-col bg-black text-zinc-100">
      <header className="flex h-12 items-center justify-between border-b border-white/10 bg-[#050b11] px-4">
        <div className="flex items-center gap-3">
          <div className="flex h-7 w-7 items-center justify-center rounded border border-cyan-300/25 bg-cyan-300/10 text-xs font-semibold text-cyan-100">
            CV
          </div>
          <div>
            <div className="text-sm font-semibold">export_vid1 final overlay video</div>
            <div className="text-[10px] uppercase tracking-[0.16em] text-zinc-500">
              rendered offline · full labels · no canvas overlay
            </div>
          </div>
        </div>
      </header>

      <section className="flex flex-1 items-center justify-center bg-black p-3">
        <video
          src="/export_vid1_final/export_vid1_overlay_final.mp4"
          controls
          playsInline
          preload="auto"
          className="max-h-[calc(100vh-72px)] w-full max-w-[1920px] rounded border border-white/10 bg-black shadow-2xl"
        />
      </section>
    </main>
  );
}
TSX

echo "Installed app/final/page.tsx"
echo "Run: pnpm dev"
echo "Open: http://localhost:3000/final"
