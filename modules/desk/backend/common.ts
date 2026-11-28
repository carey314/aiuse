// Shared pieces of the desk module: its error type, Beijing calendar helpers and the batch slots.
import { INTAKE_WINDOWS } from "@aihot/site";

export class DeskError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export type Slot = keyof typeof INTAKE_WINDOWS;
export const SLOTS = Object.keys(INTAKE_WINDOWS) as Slot[];

/** The Beijing calendar day of an instant, YYYY-MM-DD. */
export { beijingDate } from "@aihot/contracts/time";
/** The instant of a Beijing wall-clock time ("HH:mm") on a Beijing day. */
export { beijingAt as beijingInstant, addDays as shiftDay } from "@aihot/contracts/time";

export const isDay = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);

/** Text kept to a length, whitespace collapsed; empty becomes null. */
export function clip(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/\s+/g, " ").trim();
  return text ? text.slice(0, max) : null;
}
