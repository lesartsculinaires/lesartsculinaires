/**
 * Las cuentas del módulo «Consumo y costos», sin tocar la red ni la base.
 *
 * Viven aparte para que la pantalla y las pruebas digan exactamente lo mismo:
 * cuánto va del ciclo, a cuánto se llega al final si se sigue así, y en qué
 * punto conviene avisar que hay que subir de plan.
 */

export type Estado = "ok" | "atencion" | "subir" | "sin_limite";

/** Desde qué porcentaje del límite se pide atención, y desde cuál se avisa que hay que subir. */
export const UMBRAL_ATENCION = 0.7;
export const UMBRAL_SUBIR = 0.9;

/** «2026-12-07» → el ciclo de facturación que lo contiene, empezando el día `cicloDia`. */
export function cicloDe(hoy: string, cicloDia = 1): { desde: string; hasta: string; dias: number; pasados: number } {
  const [a, m, d] = hoy.split("-").map(Number);
  let inicio = new Date(Date.UTC(a, m - 1, cicloDia));
  if (d < cicloDia) inicio = new Date(Date.UTC(a, m - 2, cicloDia));
  const fin = new Date(Date.UTC(inicio.getUTCFullYear(), inicio.getUTCMonth() + 1, cicloDia));
  const dias = Math.round((fin.getTime() - inicio.getTime()) / 86_400_000);
  const hoyUtc = Date.UTC(a, m - 1, d);
  const pasados = Math.min(dias, Math.max(1, Math.round((hoyUtc - inicio.getTime()) / 86_400_000) + 1));
  const iso = (x: Date) => x.toISOString().slice(0, 10);
  return { desde: iso(inicio), hasta: iso(new Date(fin.getTime() - 86_400_000)), dias, pasados };
}

/**
 * A cuánto se llega al final del ciclo si se sigue al mismo ritmo.
 *
 * Sólo tiene sentido para lo que se ACUMULA en el ciclo (ancho de banda,
 * ejecuciones, tokens). Lo que es un tamaño —la base, los archivos— no vuelve
 * a cero cada mes: para eso se pasa `acumulable=false` y se devuelve lo que hay.
 */
export function proyeccion(valor: number, ciclo: { dias: number; pasados: number }, acumulable: boolean): number {
  if (!acumulable) return valor;
  if (ciclo.pasados <= 0) return valor;
  return (valor / ciclo.pasados) * ciclo.dias;
}

export function estadoDe(proyectado: number, limite: number | null | undefined): Estado {
  if (limite == null || !(limite > 0)) return "sin_limite";
  const r = proyectado / limite;
  if (r >= UMBRAL_SUBIR) return "subir";
  if (r >= UMBRAL_ATENCION) return "atencion";
  return "ok";
}

/** El día del ciclo en que, a este ritmo, se llega al límite. `null` si no se llega. */
export function diaDelLimite(
  valor: number,
  limite: number | null | undefined,
  ciclo: { desde: string; dias: number; pasados: number },
): string | null {
  if (limite == null || !(limite > 0) || valor <= 0) return null;
  const porDia = valor / ciclo.pasados;
  const faltan = Math.ceil((limite - valor) / porDia);
  if (valor >= limite) return "ya";
  const dia = ciclo.pasados + faltan;
  if (dia > ciclo.dias) return null;
  const d = new Date(`${ciclo.desde}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dia - 1);
  return d.toISOString().slice(0, 10);
}

/** Costo de una llamada a la IA: lo que mandó n8n o, si no, el precio del modelo. */
export function costoIa(
  fila: { modelo: string; tokens_entrada: number; tokens_salida: number; costo_usd: number | null },
  precios: ReadonlyMap<string, { entrada: number; salida: number }>,
): number | null {
  if (fila.costo_usd != null) return fila.costo_usd;
  const p = precios.get(fila.modelo.toLowerCase()) ?? precioPorPrefijo(fila.modelo, precios);
  if (!p) return null;
  return (fila.tokens_entrada / 1_000_000) * p.entrada + (fila.tokens_salida / 1_000_000) * p.salida;
}

/** «gpt-4o-mini-2024-07-18» usa el precio de «gpt-4o-mini». Gana el prefijo más largo. */
function precioPorPrefijo(
  modelo: string,
  precios: ReadonlyMap<string, { entrada: number; salida: number }>,
): { entrada: number; salida: number } | null {
  const m = modelo.toLowerCase();
  let mejor: string | null = null;
  for (const k of precios.keys()) if (m.startsWith(k) && (!mejor || k.length > mejor.length)) mejor = k;
  return mejor ? precios.get(mejor)! : null;
}

export const GB = 1024 ** 3;

export function numero(n: number, decimales = 0): string {
  return n.toLocaleString("en-US", { maximumFractionDigits: decimales, minimumFractionDigits: 0 });
}

export function dinero(n: number): string {
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
