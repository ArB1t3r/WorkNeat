import { useEffect, useRef, useState } from "react";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";

type Status =
  | { phase: "checking" | "current" | "restart" }
  | { phase: "available"; version: string; notes?: string }
  | { phase: "installing"; message: string }
  | { phase: "error"; message: string };

const DAY = 24 * 60 * 60 * 1000;

export function useUpdater(loaded: boolean) {
  const [status, setStatus] = useState<Status | null>(null);
  const pending = useRef<Update | null>(null);
  const busy = useRef(false);
  const manual = useRef(false);

  async function runCheck(interactive: boolean) {
    if (pending.current) return;
    if (interactive) {
      manual.current = true;
      setStatus({ phase: "checking" });
    }
    if (busy.current) return;
    busy.current = true;
    try {
      const update = await check({ timeout: 20000 });
      if (update) {
        pending.current = update;
        setStatus({ phase: "available", version: update.version, notes: update.body });
      } else if (manual.current) {
        setStatus({ phase: "current" });
      }
    } catch (error) {
      // An offline startup should never interrupt layout editing.
      if (manual.current) setStatus({ phase: "error", message: String(error) });
    } finally {
      busy.current = false;
      manual.current = false;
    }
  }

  useEffect(() => {
    if (!loaded || !("__TAURI_INTERNALS__" in window)) return;
    const start = window.setTimeout(() => void runCheck(false), 3000);
    const daily = window.setInterval(() => void runCheck(false), DAY);
    return () => {
      window.clearTimeout(start);
      window.clearInterval(daily);
    };
  }, [loaded]);

  function dismiss() {
    if (status?.phase === "installing") return;
    manual.current = false;
    void pending.current?.close().catch(console.warn);
    pending.current = null;
    setStatus(null);
  }

  async function install() {
    const update = pending.current;
    if (!update || busy.current) return;
    busy.current = true;
    setStatus({ phase: "installing", message: "Downloading…" });
    try {
      let total = 0,
        received = 0;
      await update.downloadAndInstall(
        (event) => {
          if (event.event === "Started") total = event.data.contentLength ?? 0;
          if (event.event === "Progress" && total) {
            received += event.data.chunkLength;
            const percent = Math.min(100, Math.floor((received / total) * 100));
            setStatus({ phase: "installing", message: `Downloading… ${percent}%` });
          }
          if (event.event === "Finished") {
            setStatus({ phase: "installing", message: "Verifying signature and installing…" });
          }
        },
        { timeout: 180000 },
      );
      setStatus({ phase: "installing", message: "Restarting WorkNeat…" });
      try {
        await relaunch();
      } catch {
        setStatus({ phase: "restart" });
      }
    } catch (error) {
      setStatus({ phase: "error", message: String(error) });
    } finally {
      void update.close().catch(console.warn);
      pending.current = null;
      busy.current = false;
    }
  }

  return { status, checkNow: () => void runCheck(true), dismiss, install };
}
