/**
 * Money is stored as integer piasters (1 EGP = 100 piasters).
 * Quantities are stored as integer "milli-units" (1.5 kg = 1500) so that
 * fractional quantities never introduce floating point drift.
 */

export const toPiasters = (egp: number): number => Math.round(egp * 100);
export const fromPiasters = (piasters: number): number => piasters / 100;

export const toMilli = (qty: number): number => Math.round(qty * 1000);
export const fromMilli = (milli: number): number => milli / 1000;

/** Line total for a unit price (piasters) and a quantity in milli-units. */
export const lineTotal = (unitPrice: number, quantityMilli: number): number =>
  Math.round((unitPrice * quantityMilli) / 1000);

export const formatEgp = (piasters: number): string =>
  `${(piasters / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} جنيه`;
