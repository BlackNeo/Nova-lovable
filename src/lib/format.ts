import { isValidPrice } from "./domain/price-guard";

export const usd = (value: number | null | undefined) =>
  value === null || value === undefined || Number.isNaN(value)
    ? "—"
    : new Intl.NumberFormat("fr-FR", {
        style: "currency",
        currency: "USD",
        maximumFractionDigits: 2,
      }).format(value);

export const pct = (value: number, digits = 1) => `${value.toFixed(digits)} %`;

export const price = (value: number) =>
  new Intl.NumberFormat("fr-FR", { maximumFractionDigits: value > 100 ? 2 : 4 }).format(value);

/**
 * Affichage d'un prix soumis au garde-fou de validité :
 * jamais de placeholder (0, 0.000001, NaN) à l'écran.
 */
export const priceOrNA = (value: number | null | undefined) =>
  isValidPrice(value) ? price(value) : "indisponible";

export const time = (iso: string | null) =>
  iso
    ? new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(
        new Date(iso),
      )
    : "—";

export const dateTime = (iso: string | null) =>
  iso
    ? new Intl.DateTimeFormat("fr-FR", { dateStyle: "short", timeStyle: "medium" }).format(new Date(iso))
    : "—";

export const relative = (iso: string | null) => {
  if (!iso) return "jamais";
  const diff = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (diff < 60) return `il y a ${diff}s`;
  if (diff < 3600) return `il y a ${Math.round(diff / 60)} min`;
  return `il y a ${Math.round(diff / 3600)} h`;
};