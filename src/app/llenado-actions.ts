"use server";

/**
 * El llenado del Tablero Comercial, día por día (pedido el 02/12/2026).
 *
 * Sólo para administradores. Lee el historial de guardados del Tablero
 * (`tablero_historial`, migración 20261211120000) de esta marca con la sesión
 * —la base exige ser administrador— y, si está configurada, el de la otra
 * marca con la llave del sitio (`tablero_llenado_del_sitio`), que sólo abre
 * eso. A la otra marca se va DESPUÉS de que la base de esta confirmó que quien
 * pide es administrador: la llave no sabe de personas.
 *
 * Además arma, para un día, lo que sigue sin llenar y los indicadores del mes
 * al corte de ese día, con el mismo cálculo que la hoja «Tablero».
 */

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { cargarTablero, type DatosTablero } from "@/app/tablero-actions";
import { env, marcaDelPedido } from "@/lib/marca/servidor";
import { MARCAS } from "@/lib/marcas";
import { getServerClient } from "@/lib/supabase/server";
import { armar } from "@/lib/tablero/armar";
import { kpisDelMes, semanaCargadaMk, type Estado } from "@/lib/tablero/calculos";
import { CAMPOS_VENTAS, METAS_DEL_MES } from "@/lib/tablero/campos";
import { cargarConLlave } from "@/lib/tablero/conLlave";
import { lunesDe, mesAnterior, mesDe, semanasDelMes, sumarDias } from "@/lib/tablero/semanas";

export interface CambioTablero {
  marca: string;
  /** ISO con zona. */
  en: string;
  persona: string;
  correo: string | null;
  hoja: string;
  campo: string;
  contexto: string | null;
  valor: string | null;
  anterior: string | null;
  accion: "creo" | "edito" | "borro";
  /** Sale de la reconstrucción inicial: es el último guardado de ese dato, no todos. */
  reconstruido: boolean;
}

export interface Encargado {
  correo: string;
  area: "Marketing" | "Ventas";
  nombre: string;
}

export interface MarcaLeida {
  nombre: string;
  error: string | null;
  /** Desde cuándo hay historial completo (antes es reconstruido). */
  historialDesde: string | null;
}

export interface LlenadoDelMes {
  ok: boolean;
  error: string | null;
  mes: string;
  marcas: MarcaLeida[];
  /** Del mes pedido y de los 60 días anteriores (para «días sin entrar»). */
  cambios: CambioTablero[];
  encargados: Encargado[];
}

/** La otra marca: dirección, llave pública y llave del sitio, si están. */
function otraMarca(): { nombre: string; cliente: SupabaseClient; llave: string } | null {
  const url = env("TABLERO_OTRA_MARCA_URL") ?? "";
  const anon = env("TABLERO_OTRA_MARCA_ANON") ?? "";
  const llave = env("TABLERO_OTRA_MARCA_LLAVE") ?? "";
  const nombre = env("TABLERO_OTRA_MARCA_NOMBRE") ?? "La otra marca";
  if (!url || !anon || !llave) return null;
  const cliente = createClient(url, anon, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  return { nombre, cliente, llave };
}

type Fila = Record<string, unknown>;
const txt = (v: unknown): string | null => (v == null || v === "" ? null : String(v));

function leer(marca: string, data: unknown) {
  const d = (data ?? {}) as { cambios?: Fila[]; encargados?: Fila[]; historial_desde?: string | null };
  const cambios: CambioTablero[] = (d.cambios ?? []).map((c) => ({
    marca,
    en: String(c.en),
    persona: String(c.persona ?? "Sin registro"),
    correo: txt(c.correo),
    hoja: String(c.hoja ?? ""),
    campo: String(c.campo ?? ""),
    contexto: txt(c.contexto),
    valor: txt(c.valor),
    anterior: txt(c.anterior),
    accion: (c.accion === "creo" || c.accion === "borro" ? c.accion : "edito") as CambioTablero["accion"],
    reconstruido: c.reconstruido === true,
  }));
  const encargados: Encargado[] = (d.encargados ?? []).map((e) => ({
    correo: String(e.correo).toLowerCase(),
    area: e.area === "Ventas" ? "Ventas" : "Marketing",
    nombre: String(e.nombre ?? e.correo),
  }));
  return { cambios, encargados, historialDesde: d.historial_desde ?? null };
}

const finDeMes = (mes: string): string => {
  const [a, m] = mes.split("-").map(Number);
  const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate();
  return `${mes.slice(0, 7)}-${String(ultimo).padStart(2, "0")}`;
};

const NO_ADMIN = "Este módulo es sólo para administradores.";

export async function llenadoDelMes(mes: string): Promise<LlenadoDelMes> {
  const vacio: LlenadoDelMes = { ok: false, error: null, mes, marcas: [], cambios: [], encargados: [] };
  if (!/^\d{4}-\d{2}-01$/.test(mes)) return { ...vacio, error: "Mes no válido." };

  const supabase = await getServerClient();
  if (!supabase) return { ...vacio, error: "Sesión no válida. Vuelve a iniciar sesión." };

  const desde = sumarDias(mes, -60);
  const hasta = finDeMes(mes);
  const propia = MARCAS[marcaDelPedido()].nombre;

  const { data, error } = await supabase.rpc("tablero_llenado", { p_desde: desde, p_hasta: hasta });
  if (error) {
    if (error.code === "42501") return { ...vacio, error: NO_ADMIN };
    if (error.code === "PGRST202" || /does not exist|Could not find/i.test(error.message)) {
      return { ...vacio, error: "Falta correr la migración 20261211120000_tablero_historial.sql en esta base." };
    }
    return { ...vacio, error: error.message };
  }

  const aca = leer(propia, data);
  const marcas: MarcaLeida[] = [{ nombre: propia, error: null, historialDesde: aca.historialDesde }];
  let cambios = aca.cambios;

  // La otra marca, sólo después de que esta base dijo que es administrador.
  const otra = otraMarca();
  if (otra) {
    try {
      const r = await otra.cliente.rpc("tablero_llenado_del_sitio", {
        p_llave: otra.llave, p_desde: desde, p_hasta: hasta,
      });
      if (r.error) {
        marcas.push({
          nombre: otra.nombre,
          historialDesde: null,
          error: r.error.code === "42501"
            ? "La otra marca no aceptó la llave del sitio."
            : r.error.code === "PGRST202"
              ? "Falta correr la migración del historial en la otra marca."
              : r.error.message,
        });
      } else {
        const alla = leer(otra.nombre, r.data);
        marcas.push({ nombre: otra.nombre, error: null, historialDesde: alla.historialDesde });
        cambios = [...cambios, ...alla.cambios];
      }
    } catch (e) {
      marcas.push({ nombre: otra.nombre, historialDesde: null, error: e instanceof Error ? e.message : String(e) });
    }
  }

  cambios.sort((a, b) => a.en.localeCompare(b.en));
  return { ok: true, error: null, mes, marcas, cambios, encargados: aca.encargados };
}

// ------------------------------------------------------------ un día al detalle

export interface Pendiente {
  hoja: string;
  estado: "Llenado" | "Sin llenar" | "Pendiente";
  detalle: string;
}

export interface IndicadorDelDia {
  nombre: string;
  responsable: "ventas" | "mk" | "compartido";
  formato: "numero" | "dinero" | "decimal" | "porcentaje";
  real: number | null;
  meta: number | null;
  estado: Estado | null;
  anterior: number | null;
}

export interface MarcaDelDia {
  nombre: string;
  error: string | null;
  pendientes: Pendiente[];
  indicadores: IndicadorDelDia[];
}

export interface DetalleDelDia {
  ok: boolean;
  error: string | null;
  dia: string;
  marcas: MarcaDelDia[];
}

/** Lo que sigue sin llenar en una marca, mirado al cierre de `dia`. */
function pendientesDe(datos: DatosTablero, mes: string, dia: string): Pendiente[] {
  const a = armar(datos, mes, dia);
  // La última semana terminada antes del día: es la que ya se tendría que haber cargado.
  const lunesPasado = sumarDias(lunesDe(dia), -7);
  const semana = a.semanas.get(lunesPasado);
  const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
  const lista: Pendiente[] = [];

  const mk = semana ? semanaCargadaMk(semana) : false;
  lista.push({ hoja: `Marketing de la semana del ${ddmm(lunesPasado)}`, estado: mk ? "Llenado" : "Sin llenar", detalle: "Pauta, alcance, seguidores y publicaciones" });

  const ventas = semana ? CAMPOS_VENTAS.some((c) => c.origen === "manual" && typeof semana.manual[c.clave] === "number") : false;
  lista.push({ hoja: `Ventas semanal · parte manual (semana del ${ddmm(lunesPasado)})`, estado: ventas ? "Llenado" : "Sin llenar", detalle: "Corporativo, montos y descuentos" });

  const actividad = datos.actividad.some((r) => r.lunes === lunesPasado);
  lista.push({ hoja: `Actividad de ventas (semana del ${ddmm(lunesPasado)})`, estado: actividad ? "Llenado" : "Sin llenar", detalle: "Llamadas, salidas, eventos por persona" });

  const metasDelMes = Object.keys(a.metas.delMes[mes] ?? {}).length;
  lista.push({
    hoja: "Metas del mes",
    estado: metasDelMes >= METAS_DEL_MES.length ? "Llenado" : "Sin llenar",
    detalle: `${metasDelMes} de ${METAS_DEL_MES.length} cargadas`,
  });

  lista.push({ hoja: "Grupos en venta", estado: datos.grupos.length > 0 ? "Llenado" : "Sin llenar", detalle: `${datos.grupos.length} grupos cargados` });

  const semanas = new Set(semanasDelMes(mes));
  const acciones = datos.acciones.filter((x) => (x.fecha ? mesDe(x.fecha) === mes : false) || semanas.has(lunesDe(x.fecha ?? "1900-01-01"))).length;
  lista.push({ hoja: "Acciones de Ventas y Marketing", estado: acciones > 0 ? "Llenado" : "Sin llenar", detalle: `${acciones} del mes` });

  const anterior = mesAnterior(mes);
  lista.push({
    hoja: "Ventas por persona (cierre del mes anterior)",
    estado: datos.ventasPersona.length > 0 ? "Llenado" : dia.slice(8, 10) <= "05" ? "Pendiente" : "Sin llenar",
    detalle: `Mes ${anterior.slice(5, 7)}/${anterior.slice(0, 4)}`,
  });

  return lista;
}

function indicadoresDe(datos: DatosTablero, mes: string, dia: string): IndicadorDelDia[] {
  const a = armar(datos, mes, dia);
  const r = a.resumenes.get(mes);
  if (!r) return [];
  return kpisDelMes(r, a.metas, a.resumenes.get(mesAnterior(mes))).map((k) => ({
    nombre: k.kpi.nombre,
    responsable: k.kpi.responsable,
    formato: k.kpi.formato,
    real: k.real,
    meta: k.meta,
    estado: k.estado,
    anterior: k.anterior,
  }));
}

export async function detalleDelDia(dia: string): Promise<DetalleDelDia> {
  const vacio: DetalleDelDia = { ok: false, error: null, dia, marcas: [] };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) return { ...vacio, error: "Día no válido." };

  // La puerta: lo mismo que el módulo. Si no es administrador, nada.
  const supabase = await getServerClient();
  if (!supabase) return { ...vacio, error: "Sesión no válida. Vuelve a iniciar sesión." };
  const puerta = await supabase.rpc("tablero_llenado", { p_desde: dia, p_hasta: dia });
  if (puerta.error) return { ...vacio, error: puerta.error.code === "42501" ? NO_ADMIN : puerta.error.message };

  const mes = mesDe(dia);
  const propia = MARCAS[marcaDelPedido()].nombre;
  const marcas: MarcaDelDia[] = [];

  const datos = await cargarTablero(mes);
  marcas.push(
    datos.error || datos.faltaMigracion
      ? { nombre: propia, error: datos.error ?? "Falta instalar el Tablero en esta base.", pendientes: [], indicadores: [] }
      : { nombre: propia, error: null, pendientes: pendientesDe(datos, mes, dia), indicadores: indicadoresDe(datos, mes, dia) },
  );

  const otra = otraMarca();
  if (otra) {
    const d2 = await cargarConLlave({ cliente: otra.cliente, llave: otra.llave }, mes);
    marcas.push(
      d2.error || d2.faltaMigracion
        ? { nombre: otra.nombre, error: d2.error ?? "Falta instalar el Tablero en la otra marca.", pendientes: [], indicadores: [] }
        : { nombre: otra.nombre, error: null, pendientes: pendientesDe(d2, mes, dia), indicadores: indicadoresDe(d2, mes, dia) },
    );
  }

  return { ok: true, error: null, dia, marcas };
}
