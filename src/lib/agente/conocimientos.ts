/**
 * Los conocimientos de Mathieu, leídos a tipos (11/12/2026, LAC).
 *
 * Ver `20261218120000_conocimientos_de_mathieu.sql`. Lo que se aprende cada día
 * vive en un solo tema, «Aprendido de las asesoras (diario)», escrito así:
 *
 *     Texto de presentación (cómo usar lo que sigue)…
 *
 *     [11/12/2026 · aprobado]
 *     - Bono de $100: …
 *
 *     [11/12/2026]
 *     - Datos para dejar lista una inscripción: …
 *     - Cursos cortos: …
 *
 * `leerDiario` lo separa por día para la pestaña «Aprendido cada día».
 */

export const TEMA_DIARIO = "Aprendido de las asesoras (diario)";

export interface Conocimiento {
  id: number;
  tema: string;
  contenido: string;
  activo: boolean;
  orden: number;
  actualizadoEn: string;
  /** Es el tema del aprendizaje diario. */
  diario: boolean;
}

export type EstadoPendiente = "pendiente" | "aprobado" | "rechazado";

export interface Pendiente {
  id: number;
  /** YYYY-MM-DD */
  fecha: string;
  tema: string;
  contenido: string;
  /** Por qué necesita aprobación. */
  razon: string | null;
  estado: EstadoPendiente;
  revisadoEn: string | null;
}

export interface PuntoAprendido {
  texto: string;
  /** Vino de un pendiente que aprobó Gerencia. */
  aprobado: boolean;
}

export interface DiaAprendido {
  /** YYYY-MM-DD */
  fecha: string;
  puntos: PuntoAprendido[];
}

const CABECERA = /^\s*\[(\d{1,2})\/(\d{1,2})\/(\d{4})(\s*·\s*aprobado)?\s*\]\s*$/i;

/** El texto del tema diario, separado en presentación y días (el más nuevo primero). */
export function leerDiario(texto: string): { presentacion: string; dias: DiaAprendido[] } {
  const presentacion: string[] = [];
  const porDia = new Map<string, PuntoAprendido[]>();
  let dia: string | null = null;
  let aprobado = false;

  for (const linea of (texto ?? "").split(/\r?\n/)) {
    const c = linea.match(CABECERA);
    if (c) {
      dia = `${c[3]}-${c[2].padStart(2, "0")}-${c[1].padStart(2, "0")}`;
      aprobado = Boolean(c[4]);
      if (!porDia.has(dia)) porDia.set(dia, []);
      continue;
    }
    if (dia == null) {
      presentacion.push(linea);
      continue;
    }
    const limpia = linea.trim();
    if (!limpia) continue;
    const puntos = porDia.get(dia)!;
    if (/^[-•*]\s+/.test(limpia) || puntos.length === 0) {
      puntos.push({ texto: limpia.replace(/^[-•*]\s+/, ""), aprobado });
    } else {
      // Una línea que sigue al punto anterior (el texto se partió en dos).
      puntos[puntos.length - 1].texto += `\n${limpia}`;
    }
  }

  const dias = [...porDia.entries()]
    .filter(([, puntos]) => puntos.length > 0)
    .sort(([a], [b]) => (a < b ? 1 : a > b ? -1 : 0))
    .map(([fecha, puntos]) => ({ fecha, puntos }));

  return { presentacion: presentacion.join("\n").trim(), dias };
}

type Fila = Record<string, unknown>;

export function leerConocimientos(d: unknown): Conocimiento[] {
  if (!Array.isArray(d)) return [];
  return (d as Fila[]).map((k) => ({
    id: Number(k.id),
    tema: String(k.tema ?? ""),
    contenido: String(k.contenido ?? ""),
    activo: k.activo !== false,
    orden: Number(k.orden ?? 100),
    actualizadoEn: String(k.actualizado_en ?? ""),
    diario: k.aprendido_diario === true || k.tema === TEMA_DIARIO,
  }));
}

export function leerPendientes(d: unknown): Pendiente[] {
  if (!Array.isArray(d)) return [];
  return (d as Fila[]).map((p) => ({
    id: Number(p.id),
    fecha: String(p.fecha ?? "").slice(0, 10),
    tema: String(p.tema ?? ""),
    contenido: String(p.contenido ?? ""),
    razon: p.razon == null ? null : String(p.razon),
    estado: p.estado === "aprobado" || p.estado === "rechazado" ? p.estado : "pendiente",
    revisadoEn: p.revisado_en == null ? null : String(p.revisado_en),
  }));
}
