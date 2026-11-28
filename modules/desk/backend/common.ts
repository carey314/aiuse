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

const BEIJING_OFFSET_MS = 8 * 3600_000;

/** The Beijing calendar day of an instant, YYYY-MM-DD. */
export function beijingDate(at: Date): string {
  return new Date(at.getTime() + BEIJING_OFFSET_MS).toISOString().slice(0, 10);
}

/** The instant of a Beijing wall-clock time ("HH:mm") on a Beijing day. */
export function beijingInstant(day: string, hhmm: string): Date {
  return new Date(`${day}T${hhmm}:00+08:00`);
}

export function shiftDay(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export const isDay = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);

/** Text kept to a length, whitespace collapsed; empty becomes null. */
export function clip(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/\s+/g, " ").trim();
  return text ? text.slice(0, max) : null;
}
