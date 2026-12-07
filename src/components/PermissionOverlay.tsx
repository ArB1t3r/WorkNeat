import { useEffect, useState, type MouseEvent } from "react";
import { startDrag } from "@crabnebula/tauri-plugin-drag";
import { ArrowDown, X } from "lucide-react";
import {
  getAccessibilityDragPayload,
  setPermissionOverlay,
} from "../lib/tauri";
import type { AccessibilityDragPayload } from "../types/layout";

/**
 * Floating, always-on-top overlay that hovers over System Settings → Accessibility.
 * The user drags the WorkNeat icon straight into the list to grant permission — a
 * native OS file drag (via the drag plugin) that a plain webview cannot produce.
 */
export function PermissionOverlay() {
  const [payload, setPayload] = useState<AccessibilityDragPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    getAccessibilityDragPayload()
      .then(setPayload)
      .catch((cause) => setError(dragErrorMessage(cause)));
  }, []);

  async function handleIconDragStart(event: MouseEvent<HTMLButtonElement>) {
    event.preventDefault();
    if (!payload) return;

    setDragging(true);
    try {
      await startDrag(
        { item: [payload.bundlePath], icon: payload.iconPath },
        () => setDragging(false),
      );
    } catch (cause) {
      setError(dragErrorMessage(cause));
      setDragging(false);
    }
  }

  return (
    <div className="permission-overlay">
      <header className="permission-overlay__bar">
        <span className="permission-overlay__eyebrow">
          <span className="permission-overlay__dot" />
          {OVERLAY_TEXT.eyebrow}
        </span>
        <button
          type="button"
          className="permission-overlay__close"
          aria-label="Dismiss"
          onClick={() => void setPermissionOverlay(false)}
        >
          <X size={15} />
        </button>
      </header>

      <div className="permission-overlay__body">
        <button
          type="button"
          className="permission-overlay__grip"
          data-dragging={dragging}
          disabled={!payload}
          onMouseDown={handleIconDragStart}
          onDragStart={(event) => event.preventDefault()}
        >
          <img src="/app-icon.png" alt="WorkNeat" draggable={false} />
        </button>

        <div className="permission-overlay__text">
          <strong>{error ?? OVERLAY_TEXT.title}</strong>
          <span>{error ? OVERLAY_TEXT.errorHint : OVERLAY_TEXT.subtitle}</span>
        </div>

        {!error && (
          <ArrowDown
            size={22}
            className="permission-overlay__arrow"
            strokeWidth={2.5}
          />
        )}
      </div>
    </div>
  );
}

/** Extracts a readable message from an unknown rejection value. */
function dragErrorMessage(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;
  return "Drag-to-grant is unavailable.";
}

const OVERLAY_TEXT = {
  eyebrow: "ACCESSIBILITY",
  title: "Drag WorkNeat to the list",
  subtitle: "to allow Accessibility",
  errorHint: "Open WorkNeat and use Add Current App instead.",
} as const;
