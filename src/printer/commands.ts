import { PrinterSession, resultOf, type RpcOptions } from "./session";

/** Fields seen in `mixed_status` replies upstream. The printer can send more. */
export interface PrinterStatus {
  category?: string;
  sub_category?: string;
  error?: unknown;
  battery?: number;
  time_left?: number;
  [key: string]: unknown;
}

export interface DeviceInfo {
  fw_ver?: string;
  hw_ver?: string;
  sku?: string;
  [key: string]: unknown;
}

export interface BatteryState {
  level: number;
  charging: boolean;
}

const CHARGING_BIT = 0x10;

/**
 * Decodes the `battery` field. It is not a percentage, contrary to mizink:
 * firmware 1.1.4_0086 sends 3 on battery and 19 with the charger, and Xiaomi Home shows 100 %.
 */
export function decodeBattery(raw: unknown): BatteryState | undefined {
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 0) return undefined;
  return { level: raw & (CHARGING_BIT - 1), charging: (raw & CHARGING_BIT) !== 0 };
}

export async function readStatus(session: PrinterSession, options?: RpcOptions): Promise<PrinterStatus> {
  const result = resultOf(await session.rpc("mixed_status", [], options), "mixed_status");
  return isRecord(result) ? result : {};
}

export async function readDeviceInfo(session: PrinterSession): Promise<DeviceInfo> {
  const result = resultOf(await session.rpc("get_prop", ["device_info"]), "get_prop");
  const first = Array.isArray(result) ? result[0] : undefined;
  return isRecord(first) ? first : {};
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
