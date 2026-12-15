import type { CSSProperties } from "react";

export const controlMetrics = {
  resizeHandleSize: 7,
  resizeHitArea: 14,
  connectionHandleSize: 6,
  connectionHandleOffset: 19,
  connectionHandleHitArea: 19,
  selectionBorderWidth: 1.5,
  controlBorderWidth: 1,
  rotationHandleSize: 16,
  rotationHitArea: 23,
  rotationHandleOffset: 45,
  endpointHandleSize: 8,
  controlPointSize: 6,
  edgeHandleHitArea: 20,
  connectionCaptureRadius: 28,
  connectionMagnetRadius: 12,
};

export function controlStyle(zoom: number): CSSProperties {
  return {
    "--resize-handle-size": `${controlMetrics.resizeHandleSize / zoom}px`,
    "--resize-hit-area": `${controlMetrics.resizeHitArea / zoom}px`,
    "--connection-handle-size": `${controlMetrics.connectionHandleSize / zoom}px`,
    "--connection-hit-area": `${controlMetrics.connectionHandleHitArea / zoom}px`,
    "--selection-border-width": `${controlMetrics.selectionBorderWidth / zoom}px`,
    "--control-border-width": `${controlMetrics.controlBorderWidth / zoom}px`,
    "--rotation-handle-size": `${controlMetrics.rotationHandleSize / zoom}px`,
    "--rotation-hit-area": `${controlMetrics.rotationHitArea / zoom}px`,
    "--rotation-handle-offset": `${controlMetrics.rotationHandleOffset / zoom}px`,
    "--endpoint-handle-size": `${controlMetrics.endpointHandleSize / zoom}px`,
    "--control-point-size": `${controlMetrics.controlPointSize / zoom}px`,
    "--edge-handle-hit-area": `${controlMetrics.edgeHandleHitArea / zoom}px`,
  } as CSSProperties;
}
