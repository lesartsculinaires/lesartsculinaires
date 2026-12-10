/**
 * El trabajo comercial del agente IA: lo que recibió, lo que pasó a una
 * asesora, su Pipeline y sus cierres (10/12/2026).
 *
 * Lo que devuelven `agente_resumen_comercial` y `agente_cierres`, leído a tipos.
 * Ver `20261215120000_agente_ficha_y_reparto.sql`.
 */

export type TipoDeCierre = "solo_agente" | "agente_asesor";

export interface CierreDelAgente {
  oportunidadId: number;
  codigo: string | null;
  cliente: string | null;
  programa: string | null;
  fechaCierre: string;
  monto: number;
  vendedor: string | null;
  tipo: TipoDeCierre;
}

export interface ResumenComercialAgente {
  nombre: string;
  /** Leads nuevos que pasaron a su ficha en el periodo. */
  asignados: number;
  /** Leads suyos que pasaron a una asesora en el periodo. */
  traspasados: number;
  /** Sus leads abiertos hoy, por etapa. */
  pipeline: { etapa: string; n: number }[];
  soloAgente: { n: number; monto: number };
  agenteAsesor: { n: number; monto: number };
  /** Todas las ventas cerradas del periodo, para comparar. */
  total: { n: number; monto: number };
}

type Fila = Record<string, unknown>;
const n = (v: unknown) => (v == null ? 0 : Number(v) || 0);
const par = (v: unknown) => {
  const x = (v ?? {}) as Fila;
  return { n: n(x.n), monto: n(x.monto) };
};

export function leerResumenComercial(d: unknown): ResumenComercialAgente | null {
  if (!d || typeof d !== "object") return null;
  const x = d as Fila;
  return {
    nombre: String(x.nombre ?? "Agente IA"),
    asignados: n(x.asignados),
    traspasados: n(x.traspasados),
    pipeline: (Array.isArray(x.pipeline) ? (x.pipeline as Fila[]) : []).map((p) => ({
      etapa: String(p.etapa ?? "Sin etapa"),
      n: n(p.n),
    })),
    soloAgente: par(x.solo_agente),
    agenteAsesor: par(x.agente_asesor),
    total: par(x.total_cierres),
  };
}

export function leerCierres(d: unknown): CierreDelAgente[] {
  if (!Array.isArray(d)) return [];
  return (d as Fila[]).map((c) => ({
    oportunidadId: n(c.oportunidad_id),
    codigo: c.codigo == null ? null : String(c.codigo),
    cliente: c.cliente == null ? null : String(c.cliente),
    programa: c.programa == null ? null : String(c.programa),
    fechaCierre: String(c.fecha_cierre ?? "").slice(0, 10),
    monto: n(c.monto),
    vendedor: c.vendedor == null ? null : String(c.vendedor),
    tipo: c.tipo === "solo_agente" ? "solo_agente" : "agente_asesor",
  }));
}

/** Último día del mes de `mes` (YYYY-MM-01). */
export function finDeMes(mes: string): string {
  const [a, m] = mes.split("-").map(Number);
  return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
}
