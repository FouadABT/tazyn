import { useEffect, useState } from "react";

export type MotionMode = "system" | "smooth" | "stepped";
const storageKey = "tazyn.vehicleMotion";
const query = "(prefers-reduced-motion: reduce)";

function readMode(): MotionMode {
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved === "smooth" || saved === "stepped") return saved;
  } catch {
    // Storage can be unavailable in a private browser.
  }
  return "system";
}

/** Vehicle playback is independent of camera easing, beacon animation and simulation speed. */
export function useVehicleMotion() {
  const [mode, setMode] = useState(readMode);
  const [systemReduced, setSystemReduced] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const preference = window.matchMedia(query);
    const changed = () => setSystemReduced(preference.matches);
    const saved = (event: StorageEvent) => {
      if (event.key === storageKey || event.key === null) setMode(readMode());
    };
    changed();
    preference.addEventListener("change", changed);
    window.addEventListener("storage", saved);
    return () => {
      preference.removeEventListener("change", changed);
      window.removeEventListener("storage", saved);
    };
  }, []);
  const choose = (value: MotionMode) => {
    setMode(value);
    try {
      if (value === "system") localStorage.removeItem(storageKey);
      else localStorage.setItem(storageKey, value);
    } catch {
      // The selection still works for the mounted map.
    }
  };
  return { mode, choose, systemReduced, reduced: mode === "system" ? systemReduced : mode === "stepped" };
}
