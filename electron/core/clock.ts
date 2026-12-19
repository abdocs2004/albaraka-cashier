/** Injectable clock so time-dependent logic (sessions, invoice dates) is testable. */
export interface Clock {
  now(): Date;
}
export const systemClock: Clock = { now: () => new Date() };

const pad = (n: number) => String(n).padStart(2, '0');

/** Local shop date: YYYY-MM-DD */
export const localDate = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** Local shop datetime: YYYY-MM-DD HH:MM:SS (the shop's wall-clock time; reports group by this). */
export const localDateTime = (d: Date): string =>
  `${localDate(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;

/** Adds whole days to a YYYY-MM-DD string (noon-anchored to stay clear of DST edges). */
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return localDate(new Date(y, m - 1, d + days, 12));
}
export const dayOfWeek = (date: string): number => {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(y, m - 1, d, 12).getDay();
};
