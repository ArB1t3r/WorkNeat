import { edgeTile } from "../lib/snap";
import { MousePointer2 } from "lucide-react";
import {
  useState,
  useRef,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type {
  AppRule,
  DisplayDescriptor,
  RelativeFrame,
  WindowPlacement,
  WorkspaceProfile,
} from "../types/layout";

interface DisplayCanvasProps {
  profile: WorkspaceProfile;
  displays: DisplayDescriptor[];
  connectedDisplayIds: Set<string>;
  selectedPlacementId: string | null;
  activeDisplayId: string;
  snapToGrid: boolean;
  gridColumns: number;
  gridRows: number;
  onSelectPlacement: (placementId: string) => void;
  onActivateDisplay: (displayId: string) => void;
  onUpdatePlacement: (placementId: string, frame: RelativeFrame, displayId: string) => void;
}

interface DisplayBounds {
  minX: number;
  minY: number;
  width: number;
  height: number;
}

function getDisplayBounds(displays: DisplayDescriptor[]): DisplayBounds {
  const minX = Math.min(...displays.map((display) => display.frame.x));
  const minY = Math.min(...displays.map((display) => display.frame.y));
  const maxX = Math.max(...displays.map((display) => display.frame.x + display.frame.width));
  const maxY = Math.max(...displays.map((display) => display.frame.y + display.frame.height));
  const width = maxX - minX;
  const height = maxY - minY;

  return { minX, minY, width, height };
}

function clampFrame(frame: RelativeFrame): RelativeFrame {
  const width = Math.min(Math.max(frame.width, 0.12), 1);
  const height = Math.min(Math.max(frame.height, 0.12), 1);
  return {
    width,
    height,
    x: Math.min(Math.max(frame.x, 0), 1 - width),
    y: Math.min(Math.max(frame.y, 0), 1 - height),
  };
}

function snapToLine(value: number, divisions: number): number {
  return Math.round(value * divisions) / divisions;
}

function snapPosition(value: number, size: number, divisions: number): number {
  const max = Math.max(0, 1 - size);
  const snapped = snapToLine(value, divisions);
  if (snapped <= max) return Math.max(0, snapped);

  return Math.floor(max * divisions) / divisions;
}

function snapFrame(
  frame: RelativeFrame,
  mode: "move" | "resize",
  columns: number,
  rows: number,
): RelativeFrame {
  if (mode === "move") {
    return clampFrame({
      ...frame,
      x: snapPosition(frame.x, frame.width, columns),
      y: snapPosition(frame.y, frame.height, rows),
    });
  }

  return clampFrame({
    ...frame,
    width: snapToLine(frame.x + frame.width, columns) - frame.x,
    height: snapToLine(frame.y + frame.height, rows) - frame.y,
  });
}

function findRule(profile: WorkspaceProfile, placement: WindowPlacement): AppRule {
  return profile.appRules.find((rule) => rule.id === placement.appRuleId) ?? profile.appRules[0];
}

export function DisplayCanvas({
  profile,
  displays,
  connectedDisplayIds,
  selectedPlacementId,
  activeDisplayId,
  snapToGrid,
  gridColumns,
  gridRows,
  onSelectPlacement,
  onActivateDisplay,
  onUpdatePlacement,
}: DisplayCanvasProps) {
  const cancelDrag = useRef<(() => void) | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [preview, setPreview] = useState<{
    id: string;
    displayId: string;
    frame: RelativeFrame;
    label?: string;
  } | null>(null);
  const placements = profile.appRules.flatMap((rule) => rule.placements);

  if (displays.length === 0) {
    return (
      <main className="canvas-shell">
        <div className="grid h-full place-items-center px-6 text-center text-sm text-muted">
          No displays to arrange. Connect a monitor or create a new layout to capture the current
          setup.
        </div>
      </main>
    );
  }

  const bounds = getDisplayBounds(displays);

  function updateByPointer(
    event: ReactPointerEvent,
    placement: WindowPlacement,
    display: DisplayDescriptor,
    mode: "move" | "resize",
  ) {
    if (!event.isPrimary || event.button !== 0 || !stage.current) return;
    event.preventDefault();
    const surface = stage.current;
    surface.setPointerCapture(event.pointerId);
    const startX = event.clientX,
      startY = event.clientY;
    const start = placement.relativeFrame;
    const screens = Array.from(surface.querySelectorAll(".display-frame")).map(
      (element, index) => ({
        id: displays[index].identity.id,
        rect: element.getBoundingClientRect(),
      }),
    );
    const origin = screens.find((screen) => screen.id === display.identity.id)!;
    const grabX = (startX - origin.rect.left) / origin.rect.width - start.x;
    const grabY = (startY - origin.rect.top) / origin.rect.height - start.y;

    function position(pointer: PointerEvent) {
      const { clientX: x, clientY: y } = pointer;
      if (Math.hypot(x - startX, y - startY) < 3) return null;
      const target =
        mode === "resize"
          ? origin
          : (screens.find(
              ({ rect }) => x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom,
            ) ??
            screens.reduce((closest, screen) => {
              const distance = ({ rect }: typeof screen) =>
                Math.hypot(
                  Math.max(rect.left - x, 0, x - rect.right),
                  Math.max(rect.top - y, 0, y - rect.bottom),
                );
              return distance(screen) < distance(closest) ? screen : closest;
            }, origin));
      const { width, height, left, top } = target.rect;
      const tile =
        mode === "move" && !pointer.altKey ? edgeTile(x - left, y - top, width, height) : null;
      const raw =
        mode === "move"
          ? { ...start, x: (x - left) / width - grabX, y: (y - top) / height - grabY }
          : {
              ...start,
              width: start.width + (x - startX) / width,
              height: start.height + (y - startY) / height,
            };
      const frame =
        tile?.frame ??
        (snapToGrid && !pointer.altKey
          ? snapFrame(raw, mode, gridColumns, gridRows)
          : clampFrame(raw));
      return { id: placement.id, displayId: target.id, frame, label: tile?.label };
    }

    // Keep the preview local. A drag commits one edit and one shortcut refresh.
    surface.onpointermove = (pointer) => {
      if (pointer.pointerId === event.pointerId) setPreview(position(pointer));
    };
    function cancel() {
      cancelDrag.current = null;
      surface.onpointermove = surface.onpointerup = surface.onlostpointercapture = null;
      if (surface.hasPointerCapture(event.pointerId))
        surface.releasePointerCapture(event.pointerId);
      setPreview(null);
    }
    cancelDrag.current = cancel;
    surface.onlostpointercapture = cancel;
    surface.onpointerup = (pointer) => {
      if (pointer.pointerId !== event.pointerId) return;
      const result = position(pointer);
      cancel();
      if (result) onUpdatePlacement(result.id, result.frame, result.displayId);
    };
    surface.focus({ preventScroll: true });
  }

  return (
    <main className="canvas-shell">
      <div className="canvas-toolbar">
        <MousePointer2 size={14} className="shrink-0" />
        <span>{preview?.label ?? "Drag to an edge or corner to snap. Hold ⌥ to move freely."}</span>
      </div>
      <div className="canvas-viewport">
        <div
          ref={stage}
          className="display-stage"
          tabIndex={-1}
          onKeyDown={(event) => {
            if (event.key === "Escape") cancelDrag.current?.();
          }}
          style={{
            width: `min(100%, ${(100 * bounds.width) / bounds.height}cqh)`,
            aspectRatio: bounds.width / bounds.height,
          }}
        >
          {displays.map((display) => {
            const left = `${(100 * (display.frame.x - bounds.minX)) / bounds.width}%`;
            const top = `${(100 * (display.frame.y - bounds.minY)) / bounds.height}%`;
            const width = `${(100 * display.frame.width) / bounds.width}%`;
            const height = `${(100 * display.frame.height) / bounds.height}%`;
            const displayPlacements = placements.filter(
              (placement) => placement.displayId === display.identity.id,
            );
            const isActive = activeDisplayId === display.identity.id;
            const isDragging = preview?.displayId === display.identity.id;
            const isOffline = !connectedDisplayIds.has(display.identity.id);

            const hasScreenAbove = displays.some(
              (other) =>
                other.frame.y < display.frame.y &&
                other.frame.x < display.frame.x + display.frame.width &&
                other.frame.x + other.frame.width > display.frame.x,
            );

            return (
              <div
                key={display.identity.id}
                className="display-unit"
                style={{ left, top, width, height }}
              >
                <div className="display-label" style={{ top: hasScreenAbove ? 4 : -24 }}>
                  <strong>{display.identity.name}</strong>
                  {isOffline && <span>Offline</span>}
                </div>
                <section
                  className={`display-frame ${isActive ? "active" : ""} ${
                    isDragging ? "dragging" : ""
                  } ${isOffline ? "offline" : ""}`}
                  aria-label={`Activate ${display.identity.name}`}
                  onPointerDown={() => onActivateDisplay(display.identity.id)}
                  onKeyDown={(event: ReactKeyboardEvent<HTMLElement>) => {
                    if (event.key !== "Enter" && event.key !== " ") return;

                    event.preventDefault();
                    onActivateDisplay(display.identity.id);
                  }}
                  role="group"
                  style={{ top: hasScreenAbove ? 26 : 0 }}
                  tabIndex={0}
                >
                  {isDragging && snapToGrid && !preview.label ? (
                    <div
                      className="display-grid"
                      style={{
                        backgroundSize: `calc(100% / ${gridColumns}) calc(100% / ${gridRows})`,
                      }}
                    />
                  ) : null}
                  {displayPlacements.map((placement) => {
                    const rule = findRule(profile, placement);
                    const ruleIndex = Math.max(
                      profile.appRules.findIndex((item) => item.id === rule.id),
                      0,
                    );
                    const frame = placement.relativeFrame;
                    const selected = selectedPlacementId === placement.id;

                    return (
                      <div
                        key={placement.id}
                        className={`window-block ${selected ? "selected" : ""}`}
                        style={{
                          left: `${frame.x * 100}%`,
                          top: `${frame.y * 100}%`,
                          width: `${frame.width * 100}%`,
                          height: `${frame.height * 100}%`,
                          zIndex: selected
                            ? profile.appRules.length + 2
                            : profile.appRules.length - ruleIndex + 1,
                          opacity: preview?.id === placement.id ? 0.3 : 1,
                        }}
                        onPointerDown={(event) => {
                          onSelectPlacement(placement.id);
                          updateByPointer(event, placement, display, "move");
                        }}
                      >
                        <div className="window-chrome">
                          <span />
                          <span />
                          <span />
                        </div>
                        <div className="window-content">
                          <strong>{rule.appName}</strong>
                          <span>Window {placement.orderIndex + 1}</span>
                        </div>
                        <button
                          aria-label="Resize window"
                          className="resize-handle"
                          onPointerDown={(event) => {
                            event.stopPropagation();
                            onSelectPlacement(placement.id);
                            updateByPointer(event, placement, display, "resize");
                          }}
                        />
                      </div>
                    );
                  })}
                  {isDragging && (
                    <div
                      className="snap-preview"
                      style={{
                        left: `${preview.frame.x * 100}%`,
                        top: `${preview.frame.y * 100}%`,
                        width: `${preview.frame.width * 100}%`,
                        height: `${preview.frame.height * 100}%`,
                        zIndex: profile.appRules.length + 3,
                      }}
                    />
                  )}
                </section>
              </div>
            );
          })}
        </div>
      </div>
    </main>
  );
}
