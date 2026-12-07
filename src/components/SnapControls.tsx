import { Button, Tooltip } from "@heroui/react";
import { center, halves, maximize, quarters, thirds } from "../lib/snap";
import type { RelativeFrame } from "../types/layout";

interface SnapControlsProps {
  frame: RelativeFrame;
  portrait: boolean;
  onChange: (frame: RelativeFrame) => void;
}

export function SnapControls({ frame, portrait, onChange }: SnapControlsProps) {
  const groups = [
    { name: "Halves", tiles: halves },
    { name: "Quarters", tiles: quarters },
    { name: "Thirds", tiles: thirds(portrait) },
  ];
  const centered = center(frame);
  return (
    <div className="flex flex-col gap-3">
      {groups.map(({ name, tiles }) => (
        <div key={name} role="group" aria-label={name}>
          <div className="mb-1.5 text-xs font-medium text-muted">{name}</div>
          <div className="flex gap-1.5">
            {tiles.map(({ label, frame: target }) => {
              const matches = (Object.keys(target) as (keyof RelativeFrame)[]).every(
                (key) => Math.abs(frame[key] - target[key]) < 0.001,
              );
              return (
                <Tooltip key={label} delay={250}>
                  <Button
                    isIconOnly
                    className="min-w-0 flex-1"
                    variant={matches ? "primary" : "secondary"}
                    aria-label={label}
                    aria-pressed={matches}
                    onPress={() => onChange(target)}
                  >
                    <svg aria-hidden="true" width="26" height="20" viewBox="0 0 26 20">
                      <rect
                        x="1"
                        y="1"
                        width="24"
                        height="18"
                        rx="3"
                        fill="none"
                        stroke="currentColor"
                        opacity=".55"
                      />
                      <rect
                        x={3 + target.x * 20}
                        y={3 + target.y * 14}
                        width={target.width * 20}
                        height={target.height * 14}
                        rx="1.3"
                        fill="currentColor"
                      />
                    </svg>
                  </Button>
                  <Tooltip.Content>{label}</Tooltip.Content>
                </Tooltip>
              );
            })}
          </div>
        </div>
      ))}
      <div className="flex gap-2">
        {[maximize, centered].map(({ label, frame: target }) => (
          <Button
            key={label}
            className="flex-1"
            variant="secondary"
            onPress={() => onChange(target)}
          >
            {label}
          </Button>
        ))}
      </div>
    </div>
  );
}
