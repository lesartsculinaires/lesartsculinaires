/**
 * Cómo se lee el historial del Tablero: nombres legibles, días, personas y
 * avisos. Lo usan la pantalla «Llenado del Tablero» y su PDF, así que los dos
 * dicen exactamente lo mismo.
 */

import type { CambioTablero, Encargado } from "@/app/llenado-actions";
import {
  CAMPOS_ACTIVIDAD,
  CAMPOS_MK,
  CAMPOS_VENTAS,
  CAMPOS_VENTAS_PERSONA,
  METAS_DEL_MES,
  METAS_FIJAS,
  type Formato,
} from "@/lib/tablero/campos";

const ZONA = "America/El_Salvador";

/** «2026-11-30» del instante, en hora de El Salvador. */
export const diaDe = (iso: string): string =>
  new Intl.DateTimeFormat("en-CA", { timeZone: ZONA }).format(new Date(iso));

/** «8:34 a. m.» */
export const horaDe = (iso: string): string =>
  new Intl.DateTimeFormat("es-SV", { timeZone: ZONA, hour: "numeric", minute: "2-digit", hour12: true })
    .format(new Date(iso))
    .replace(/\s?a\.?\s?m\.?/i, " a. m.")
    .replace(/\s?p\.?\s?m\.?/i, " p. m.");

export const hoyEnSalvador = (): string => diaDe(new Date().toISOString());

const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/** «Lunes 30/11» */
export function diaCorto(dia: string): string {
  const d = new Date(`${dia}T12:00:00Z`);
  const nombre = DIAS[d.getUTCDay()];
  return `${nombre.charAt(0).toUpperCase()}${nombre.slice(1)} ${dia.slice(8, 10)}/${dia.slice(5, 7)}`;
}

/** «lunes 30 de noviembre de 2026» */
export function diaLargo(dia: string): string {
  const d = new Date(`${dia}T12:00:00Z`);
  return `${DIAS[d.getUTCDay()]} ${Number(dia.slice(8, 10))} de ${MESES[Number(dia.slice(5, 7)) - 1]} de ${dia.slice(0, 4)}`;
}

/** «noviembre de 2026» */
export const mesLargo = (mes: string): string => `${MESES[Number(mes.slice(5, 7)) - 1]} de ${mes.slice(0, 4)}`;

export const esFinDeSemana = (dia: string): boolean => {
  const n = new Date(`${dia}T12:00:00Z`).getUTCDay();
  return n === 0 || n === 6;
};

/** Los días del mes, del 1 hasta `tope` (incluido) o el último. */
export function diasDelMes(mes: string, tope?: string): string[] {
  const [a, m] = mes.split("-").map(Number);
  const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate();
  const salida: string[] = [];
  for (let d = 1; d <= ultimo; d++) {
    const dia = `${mes.slice(0, 7)}-${String(d).padStart(2, "0")}`;
    if (tope && dia > tope) break;
    salida.push(dia);
  }
  return salida;
}

// ------------------------------------------------------------ nombres legibles

const PORCAMPO = new Map<string, { nombre: string; formato: Formato }>();
for (const c of [...CAMPOS_MK, ...CAMPOS_VENTAS]) PORCAMPO.set(`semanal|${c.clave}`, c);
for (const c of CAMPOS_ACTIVIDAD) PORCAMPO.set(`Actividad|${c.clave}`, c);
for (const c of CAMPOS_VENTAS_PERSONA) PORCAMPO.set(`Ventas por persona|${c.clave}`, c);
for (const c of [...METAS_DEL_MES, ...METAS_FIJAS]) PORCAMPO.set(`Metas|${c.clave}`, { nombre: c.nombre, formato: c.formato });

function definicion(c: Pick<CambioTablero, "hoja" | "campo">) {
  const clave = c.hoja.endsWith("semanal") ? `semanal|${c.campo}` : `${c.hoja}|${c.campo}`;
  return PORCAMPO.get(clave) ?? null;
}

/** «Pauta Meta (FB/IG) $» en vez de «mk.pauta_meta». */
export const nombreDelCampo = (c: Pick<CambioTablero, "hoja" | "campo">): string =>
  definicion(c)?.nombre ?? c.campo;

/** El valor como se lee: «$269.67», «23,709», «12 %». */
export function valorLegible(c: Pick<CambioTablero, "hoja" | "campo">, v: string | null): string {
  if (v == null || v === "") return "—";
  const n = Number(v);
  const f = definicion(c)?.formato;
  if (!Number.isFinite(n) || !f) return v;
  if (f === "dinero") return `$${n.toLocaleString("en-US", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;
  if (f === "porcentaje") return `${(n > 1 ? n : n * 100).toLocaleString("en-US", { maximumFractionDigits: 1 })} %`;
  if (f === "decimal") return n.toLocaleString("en-US", { maximumFractionDigits: 2 });
  return n.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

// ------------------------------------------------------------ resúmenes

export interface Tramo {
  marca: string;
  datos: number;
  desde: string;
  hasta: string;
  hojas: string[];
  reconstruido: boolean;
}

/** Lo que una persona guardó un día, por marca: cuántos datos, de qué hora a qué hora, qué hojas. */
export function tramosDe(cambios: readonly CambioTablero[]): Tramo[] {
  const porMarca = new Map<string, CambioTablero[]>();
  for (const c of cambios) {
    const l = porMarca.get(c.marca) ?? [];
    l.push(c);
    porMarca.set(c.marca, l);
  }
  return [...porMarca.entries()].map(([marca, l]) => ({
    marca,
    datos: l.length,
    desde: horaDe(l[0].en),
    hasta: horaDe(l[l.length - 1].en),
    hojas: [...new Set(l.map((x) => x.hoja))],
    reconstruido: l.every((x) => x.reconstruido),
  }));
}

/** ¿Es de esta persona? Por correo, que es igual en las dos marcas. */
export const esDe = (c: CambioTablero, e: Encargado): boolean => (c.correo ?? "").toLowerCase() === e.correo;

/** Personas que guardaron algo y no están entre las encargadas. */
export function otrasPersonas(cambios: readonly CambioTablero[], encargados: readonly Encargado[]): string[] {
  const suyos = new Set(encargados.map((e) => e.correo));
  return [...new Set(cambios.filter((c) => !suyos.has((c.correo ?? "").toLowerCase())).map((c) => c.persona))];
}

/** El último guardado de la persona hasta el fin de `dia`, por marca. */
export function ultimoGuardado(cambios: readonly CambioTablero[], e: Encargado, marca: string, dia: string): string | null {
  let ultimo: string | null = null;
  for (const c of cambios) if (c.marca === marca && esDe(c, e) && diaDe(c.en) <= dia) ultimo = c.en;
  return ultimo;
}

export const diasEntre = (desde: string, hasta: string): number =>
  Math.round((Date.parse(`${hasta}T12:00:00Z`) - Date.parse(`${desde}T12:00:00Z`)) / 86_400_000);

/** Avisos del día: quién no entró hace mucho y metas que cambiaron fuerte. */
export function avisosDelDia(
  cambiosDelDia: readonly CambioTablero[],
  todos: readonly CambioTablero[],
  encargados: readonly Encargado[],
  marcas: readonly string[],
  dia: string,
): string[] {
  const avisos: string[] = [];
  for (const e of encargados) {
    const hoy = cambiosDelDia.filter((c) => esDe(c, e));
    if (hoy.length > 0) continue;
    const ultimos = marcas
      .map((m) => ultimoGuardado(todos, e, m, dia))
      .filter((x): x is string => x != null)
      .sort();
    const ultimo = ultimos[ultimos.length - 1];
    if (!ultimo) avisos.push(`${e.nombre} (${e.area}) no tiene ningún guardado registrado en el Tablero.`);
    else {
      const n = diasEntre(diaDe(ultimo), dia);
      if (n >= 7) avisos.push(`${e.nombre} (${e.area}) lleva ${n} días sin llenar el Tablero: lo último fue el ${diaCorto(diaDe(ultimo)).toLowerCase()} a las ${horaDe(ultimo)}.`);
    }
  }
  for (const c of cambiosDelDia) {
    if (c.hoja !== "Metas" || c.anterior == null || c.valor == null) continue;
    const a = Number(c.anterior);
    const b = Number(c.valor);
    if (!Number.isFinite(a) || !Number.isFinite(b) || a === 0) continue;
    const r = b / a;
    if (r >= 1.5 || r <= 0.67) {
      avisos.push(`${c.persona} cambió «${nombreDelCampo(c)}» en ${c.marca} de ${valorLegible(c, c.anterior)} a ${valorLegible(c, c.valor)}: un cambio grande, conviene confirmarlo.`);
    }
  }
  return avisos;
}
