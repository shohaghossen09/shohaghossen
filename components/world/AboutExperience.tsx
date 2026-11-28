"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AboutWorld } from "./AboutWorld";

/**
 * The About page: SHOBOT's drivable 3D world. It hides the floating mascot (SHOBOT is driving the buggy here).
 * If the browser cannot run WebGL, a small friendly message with a retry button is shown instead.
 */
export function AboutExperience() {
  const [failure, setFailure] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  // the world seats SHOBOT in the buggy, so the floating mascot steps aside while it is on screen
  useEffect(() => {
    const w = window as Window & { __shobotSuspended?: boolean };
    w.__shobotSuspended = true;
    window.dispatchEvent(new CustomEvent("shobot:suspend", { detail: true }));
    return () => {
      w.__shobotSuspended = false;
      window.dispatchEvent(new CustomEvent("shobot:suspend", { detail: false }));
    };
  }, []);

  if (failure) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-4 bg-[#eaf6d9] px-6 text-center text-stone-900">
        <h1 className="text-2xl font-bold">The 3D world could not start</h1>
        <p className="max-w-md text-sm text-stone-600">
          This page needs WebGL, which your browser or device did not provide ({failure}). Try another browser, or turn on hardware acceleration.
        </p>
        <div className="flex gap-3">
          <button
            type="button"
            onClick={() => {
              setFailure(null);
              setAttempt((n) => n + 1);
            }}
            className="rounded-full bg-stone-950 px-5 py-2.5 text-xs font-bold tracking-wide text-white"
          >
            TRY AGAIN
          </button>
          <Link href="/" className="rounded-full border border-stone-300 bg-white px-5 py-2.5 text-xs font-bold tracking-wide text-stone-900">
            BACK HOME
          </Link>
        </div>
      </main>
    );
  }

  return <AboutWorld key={attempt} onFail={(reason) => setFailure(reason || "unknown error")} />;
}
