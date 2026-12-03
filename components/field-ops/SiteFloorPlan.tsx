"use client";

import type { DeviceVerification, WorkOrder } from "@/lib/domain/types";

type Props = {
  workOrder: WorkOrder;
  devices: DeviceVerification[];
  selectedDeviceId?: string | null;
  flaggedDeviceIds?: readonly string[];
  onSelectDevice?: (deviceId: string) => void;
};

export default function SiteFloorPlan({
  workOrder,
  devices,
  selectedDeviceId = null,
  flaggedDeviceIds = [],
  onSelectDevice,
}: Props) {
  const flaggedSet = new Set(flaggedDeviceIds);
  const { floorPlan } = workOrder;

  return (
    <div className="site-sketch" aria-label={`Coverage layout for ${workOrder.siteName}`}>
      <div className="sketch-topline">
        <span>{floorPlan.floorLabel}</span>
        <span>NOT TO SCALE · INTERACTIVE</span>
      </div>
      <svg
        viewBox="0 0 340 186"
        role="img"
        aria-label={`${workOrder.siteName} coverage and device locations`}
      >
        <path className="plan-boundary" d={floorPlan.outlinePath} />
        <path className="plan-wall" d={floorPlan.interiorWallsPath} />
        {devices
          .filter((device) => device.category === "camera" && typeof device.fovAngle === "number")
          .map((device) => {
            const rad = ((device.fovAngle ?? 0) * Math.PI) / 180;
            const len = 46;
            const x1 = device.planX + Math.cos(rad - 0.35) * len;
            const y1 = device.planY + Math.sin(rad - 0.35) * len;
            const x2 = device.planX + Math.cos(rad + 0.35) * len;
            const y2 = device.planY + Math.sin(rad + 0.35) * len;
            return (
              <path
                key={`fov-${device.id}`}
                className={
                  device.verified
                    ? "plan-coverage is-verified"
                    : flaggedSet.has(device.id)
                      ? "plan-coverage is-flagged"
                      : "plan-coverage"
                }
                d={`M ${device.planX} ${device.planY} L ${x1.toFixed(1)} ${y1.toFixed(1)} M ${device.planX} ${device.planY} L ${x2.toFixed(1)} ${y2.toFixed(1)}`}
              />
            );
          })}
        {floorPlan.zones.map((zone) => (
          <text key={zone.label} className="plan-zone" x={zone.x} y={zone.y}>
            {zone.label}
          </text>
        ))}
        {devices.map((device) => {
          const isSelected = selectedDeviceId === device.id;
          const isFlagged = flaggedSet.has(device.id);
          const shortCode = device.code.replace("CAM-", "C").replace("NVR-", "N");
          const stateClass = isFlagged
            ? "is-flagged"
            : device.verified
              ? "is-verified"
              : "is-pending";
          return (
            <g
              key={device.id}
              className={`camera-point ${stateClass}${isSelected ? " is-selected" : ""}${onSelectDevice ? " is-clickable" : ""}`}
              transform={`translate(${device.planX} ${device.planY})`}
              role={onSelectDevice ? "button" : undefined}
              tabIndex={onSelectDevice ? 0 : undefined}
              aria-label={`${device.code}: ${device.name}${device.verified ? ", verified" : ", unverified"}${isFlagged ? ", flagged for correction" : ""}`}
              onClick={onSelectDevice ? () => onSelectDevice(device.id) : undefined}
              onKeyDown={
                onSelectDevice
                  ? (event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        onSelectDevice(device.id);
                      }
                    }
                  : undefined
              }
            >
              {isSelected && <circle className="camera-halo" r="15" />}
              <circle r="11" />
              <text y="3" textAnchor="middle">
                {shortCode}
              </text>
            </g>
          );
        })}
      </svg>
      <div className="sketch-legend">
        <span>
          <i className="leg-verified" /> VERIFIED
        </span>
        <span>
          <i className="leg-pending" /> PENDING
        </span>
        {flaggedDeviceIds.length > 0 && (
          <span>
            <i className="leg-flagged" /> FLAGGED
          </span>
        )}
        <span>
          <b /> FOV CONE
        </span>
      </div>
    </div>
  );
}
