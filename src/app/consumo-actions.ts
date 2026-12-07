"use server";

/**
 * Consumo y costos del CRM (pedido el 07/12/2026). Sólo administradores.
 *
 * Cada marca ve lo suyo: su Supabase, y lo que esta instalación lee de Netlify
 * y n8n con sus propias variables. El permiso se mira dos veces: acá, antes de
 * leer nada de afuera, y en la base, donde cada tabla y cada función piden
 * `es_admin()`.
 */

import { getServerClient, getUser } from "@/lib/supabase/server";
import {
  GB,
  cicloDe,
  costoIa,
  diaDelLimite,
  estadoDe,
  proyeccion,
  type Estado,
} from "@/lib/consumo/calculos";
import { leerHerramientas } from "@/lib/consumo/medir";

export interface Herramienta {
  clave: string;
  nombre: string;
  plan: string | null;
  precioMensual: number;
  cicloDia: number;
  limites: Record<string, number>;
  siguientePlan: string | null;
  siguientePrecio: number | null;
  notas: string | null;
}

export interface Metrica {
  clave: string;
  nombre: string;
  unidad: string;
  valor: number | null;
  limite: number | null;
  proyectado: number | null;
  acumulable: boolean;
  estado: Estado;
  /** «2026-12-21», «ya» o null. */
  llegaAlLimite: string | null;
}

export interface Tarjeta {
  herramienta: Herramienta;
  ciclo: { desde: string; hasta: string; dias: number; pasados: number };
  metricas: Metrica[];
  estado: Estado;
  costoDelCiclo: number;
  costoProyectado: number;
  aviso: string | null;
}

export interface DiaIa {
  dia: string;
  llamadas: number;
  tokens: number;
  costo: number;
}

export interface FilaIa {
  nombre: string;
  llamadas: number;
  tokensEntrada: number;
  tokensSalida: number;
  costo: number;
  sinPrecio: boolean;
}

export interface Consumo {
  ok: boolean;
  error: string | null;
  hoy: string;
  tarjetas: Tarjeta[];
  ia: { porDia: DiaIa[]; porModelo: FilaIa[]; porFlujo: FilaIa[]; modelosSinPrecio: string[] };
  ejecucionesPorDia: { dia: string; total: number; errores: number }[];
  precios: { modelo: string; entrada: number; salida: number }[];
  faltan: string[];
  errores: string[];
  totalMensual: number;
  totalProyectado: number;
}

const NOMBRES: Record<string, { nombre: string; unidad: string; acumulable: boolean }> = {
  base_gb: { nombre: "Tamaño de la base", unidad: "GB", acumulable: false },
  archivos_gb: { nombre: "Archivos guardados", unidad: "GB", acumulable: false },
  usuarios_activos: { nombre: "Usuarios activos (30 días)", unidad: "usuarios", acumulable: false },
  transferencia_gb: { nombre: "Transferencia", unidad: "GB", acumulable: true },
  ancho_de_banda_gb: { nombre: "Ancho de banda", unidad: "GB", acumulable: true },
  minutos_build: { nombre: "Minutos de build", unidad: "min", acumulable: true },
  ejecuciones_mes: { nombre: "Ejecuciones del ciclo", unidad: "ejecuciones", acumulable: true },
  tokens_mes: { nombre: "Tokens del ciclo", unidad: "tokens", acumulable: true },
  presupuesto_usd: { nombre: "Gasto en IA", unidad: "USD", acumulable: true },
};

const hoyEnSalvador = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/El_Salvador" }).format(new Date());

const VACIO = (hoy: string, error: string): Consumo => ({
  ok: false,
  error,
  hoy,
  tarjetas: [],
  ia: { porDia: [], porModelo: [], porFlujo: [], modelosSinPrecio: [] },
  ejecucionesPorDia: [],
  precios: [],
  faltan: [],
  errores: [],
  totalMensual: 0,
  totalProyectado: 0,
});

async function soloAdmin() {
  const supabase = await getServerClient();
  const user = await getUser();
  if (!supabase || !user) return { supabase: null, error: "Sesión no válida. Volvé a iniciar sesión." } as const;
  const { data, error } = await supabase.rpc("es_admin");
  if (error) return { supabase: null, error: error.message } as const;
  if (data !== true) return { supabase: null, error: "Sólo los administradores ven el consumo." } as const;
  return { supabase, error: null, userId: user.id } as const;
}

function aHerramienta(f: Record<string, unknown>): Herramienta {
  const limites: Record<string, number> = {};
  for (const [k, v] of Object.entries((f.limites ?? {}) as Record<string, unknown>)) {
    const n = Number(v);
    if (Number.isFinite(n)) limites[k] = n;
  }
  return {
    clave: String(f.clave),
    nombre: String(f.nombre),
    plan: f.plan == null ? null : String(f.plan),
    precioMensual: Number(f.precio_mensual ?? 0),
    cicloDia: Number(f.ciclo_dia ?? 1),
    limites,
    siguientePlan: f.siguiente_plan == null ? null : String(f.siguiente_plan),
    siguientePrecio: f.siguiente_precio == null ? null : Number(f.siguiente_precio),
    notas: f.notas == null ? null : String(f.notas),
  };
}

function metrica(
  clave: string,
  valor: number | null,
  limite: number | null,
  ciclo: Tarjeta["ciclo"],
): Metrica {
  const d = NOMBRES[clave] ?? { nombre: clave, unidad: "", acumulable: false };
  const proyectado = valor == null ? null : proyeccion(valor, ciclo, d.acumulable);
  return {
    clave,
    nombre: d.nombre,
    unidad: d.unidad,
    valor,
    limite,
    proyectado,
    acumulable: d.acumulable,
    estado: proyectado == null ? "sin_limite" : estadoDe(proyectado, limite),
    llegaAlLimite: valor == null || !d.acumulable ? (valor != null && limite != null && valor >= limite ? "ya" : null) : diaDelLimite(valor, limite, ciclo),
  };
}

const PEOR: Estado[] = ["subir", "atencion", "ok", "sin_limite"];
const peor = (xs: Estado[]): Estado => PEOR.find((e) => xs.includes(e)) ?? "sin_limite";

export async function consumoDelCiclo(actualizar = true): Promise<Consumo> {
  const hoy = hoyEnSalvador();
  const a = await soloAdmin();
  if (!a.supabase) return VACIO(hoy, a.error);
  const supabase = a.supabase;

  const [{ data: hs, error: eh }, { data: ps }] = await Promise.all([
    supabase.from("consumo_herramientas").select("*").order("orden"),
    supabase.from("consumo_precios_ia").select("*").order("modelo"),
  ]);
  if (eh) {
    return VACIO(
      hoy,
      eh.code === "42P01" || eh.code === "PGRST205"
        ? "Falta correr la migración 20261212120000_consumo_y_costos.sql en Supabase."
        : eh.message,
    );
  }
  const herramientas = ((hs ?? []) as Record<string, unknown>[]).map(aHerramienta);
  const de = (k: string) => herramientas.find((h) => h.clave === k);
  const precios = new Map(
    ((ps ?? []) as Record<string, unknown>[]).map((p) => [
      String(p.modelo).toLowerCase(),
      { entrada: Number(p.entrada_por_millon), salida: Number(p.salida_por_millon) },
    ]),
  );

  const ciclos = new Map(herramientas.map((h) => [h.clave, cicloDe(hoy, h.cicloDia)]));
  const cicloN8n = ciclos.get("n8n") ?? cicloDe(hoy);

  // ------------------------------------------------------- medir y guardar
  const faltan: string[] = [];
  const errores: string[] = [];
  const limitesInformados: Record<string, Record<string, number>> = {};

  if (actualizar) {
    const filas: { dia: string; herramienta: string; metrica: string; valor: number }[] = [];

    const { data: sb, error: esb } = await supabase.rpc("consumo_supabase");
    if (esb) errores.push(`Supabase: ${esb.message}`);
    else if (sb) {
      const s = sb as Record<string, number>;
      filas.push(
        { dia: hoy, herramienta: "supabase", metrica: "base_gb", valor: Number(s.base_bytes) / GB },
        { dia: hoy, herramienta: "supabase", metrica: "archivos_gb", valor: Number(s.archivos_bytes) / GB },
        { dia: hoy, herramienta: "supabase", metrica: "usuarios_activos", valor: Number(s.usuarios_activos) },
      );
    }

    const fuera = await leerHerramientas(cicloN8n.desde);
    faltan.push(...fuera.faltan);
    errores.push(...fuera.errores);
    Object.assign(limitesInformados, fuera.limites);
    for (const m of fuera.medidas) filas.push({ dia: m.dia ?? hoy, herramienta: m.herramienta, metrica: m.metrica, valor: m.valor });

    if (filas.length) {
      const { error: eu } = await supabase
        .from("consumo_medidas")
        .upsert(filas.map((f) => ({ ...f, medido_en: new Date().toISOString() })), { onConflict: "dia,herramienta,metrica" });
      if (eu) errores.push(`No se pudo guardar la medida del día: ${eu.message}`);
    }
  }

  // ------------------------------------------------------------ leer medidas
  const desdeMedidas = [...ciclos.values()].map((c) => c.desde).sort()[0] ?? hoy;
  const { data: ms } = await supabase
    .from("consumo_medidas")
    .select("dia, herramienta, metrica, valor")
    .gte("dia", desdeMedidas)
    .order("dia");
  const medidas = (ms ?? []) as { dia: string; herramienta: string; metrica: string; valor: number }[];
  const ultima = (h: string, m: string): number | null => {
    let v: number | null = null;
    for (const x of medidas) if (x.herramienta === h && x.metrica === m) v = Number(x.valor);
    return v;
  };

  const ejecucionesPorDia = medidas
    .filter((x) => x.herramienta === "n8n" && x.metrica === "ejecuciones" && x.dia >= cicloN8n.desde)
    .map((x) => ({
      dia: x.dia,
      total: Number(x.valor),
      errores: Number(medidas.find((y) => y.herramienta === "n8n" && y.metrica === "ejecuciones_con_error" && y.dia === x.dia)?.valor ?? 0),
    }));

  // --------------------------------------------------------------------- IA
  const cicloIa = ciclos.get("ia") ?? cicloDe(hoy);
  const { data: ri, error: eri } = await supabase.rpc("consumo_ia_resumen", { p_desde: cicloIa.desde, p_hasta: hoy });
  if (eri) errores.push(`IA: ${eri.message}`);
  const resumen = ((ri ?? []) as Record<string, unknown>[]).map((r) => ({
    dia: String(r.dia),
    modelo: String(r.modelo),
    flujo: String(r.flujo),
    llamadas: Number(r.llamadas),
    entrada: Number(r.tokens_entrada),
    salida: Number(r.tokens_salida),
    costoDado: r.costo_usd == null ? null : Number(r.costo_usd),
    conCosto: Number(r.con_costo),
  }));
  const sinPrecio = new Set<string>();
  const costoDe = (r: (typeof resumen)[number]): number => {
    // Si n8n mandó el costo de todas las llamadas, manda ése.
    if (r.costoDado != null && r.conCosto === r.llamadas) return r.costoDado;
    const c = costoIa({ modelo: r.modelo, tokens_entrada: r.entrada, tokens_salida: r.salida, costo_usd: null }, precios);
    if (c == null) {
      sinPrecio.add(r.modelo);
      return r.costoDado ?? 0;
    }
    return c;
  };
  const agrupar = (clave: (r: (typeof resumen)[number]) => string): FilaIa[] => {
    const m = new Map<string, FilaIa>();
    for (const r of resumen) {
      const k = clave(r);
      const f = m.get(k) ?? { nombre: k, llamadas: 0, tokensEntrada: 0, tokensSalida: 0, costo: 0, sinPrecio: false };
      f.llamadas += r.llamadas;
      f.tokensEntrada += r.entrada;
      f.tokensSalida += r.salida;
      f.costo += costoDe(r);
      if (sinPrecio.has(r.modelo)) f.sinPrecio = true;
      m.set(k, f);
    }
    return [...m.values()].sort((x, y) => y.costo - x.costo || y.tokensEntrada - x.tokensEntrada);
  };
  const porModelo = agrupar((r) => r.modelo);
  const porFlujo = agrupar((r) => r.flujo);
  const porDiaMap = new Map<string, DiaIa>();
  for (const r of resumen) {
    const d = porDiaMap.get(r.dia) ?? { dia: r.dia, llamadas: 0, tokens: 0, costo: 0 };
    d.llamadas += r.llamadas;
    d.tokens += r.entrada + r.salida;
    d.costo += costoDe(r);
    porDiaMap.set(r.dia, d);
  }
  const porDia = [...porDiaMap.values()];
  const tokensCiclo = porDia.reduce((s, d) => s + d.tokens, 0);
  const costoIaCiclo = porDia.reduce((s, d) => s + d.costo, 0);

  // --------------------------------------------------------------- tarjetas
  const tarjetas: Tarjeta[] = [];
  for (const h of herramientas) {
    const ciclo = ciclos.get(h.clave)!;
    const lim = (k: string) => h.limites[k] ?? limitesInformados[h.clave]?.[k] ?? null;
    let metricas: Metrica[] = [];
    let costoDelCiclo = h.precioMensual;
    let costoProyectado = h.precioMensual;

    if (h.clave === "supabase") {
      metricas = ["base_gb", "archivos_gb", "usuarios_activos"].map((k) => metrica(k, ultima("supabase", k), lim(k), ciclo));
      const t = ultima("supabase", "transferencia_gb");
      if (t != null) metricas.push(metrica("transferencia_gb", t, lim("transferencia_gb"), ciclo));
    } else if (h.clave === "netlify") {
      metricas = ["ancho_de_banda_gb", "minutos_build"].map((k) => metrica(k, ultima("netlify", k), lim(k), ciclo));
    } else if (h.clave === "n8n") {
      const total = ejecucionesPorDia.reduce((s, d) => s + d.total, 0);
      metricas = [metrica("ejecuciones_mes", ejecucionesPorDia.length ? total : null, lim("ejecuciones_mes"), ciclo)];
    } else if (h.clave === "ia") {
      metricas = [
        metrica("tokens_mes", tokensCiclo, lim("tokens_mes"), ciclo),
        metrica("presupuesto_usd", costoIaCiclo, lim("presupuesto_usd"), ciclo),
      ];
      costoDelCiclo = h.precioMensual + costoIaCiclo;
      costoProyectado = h.precioMensual + proyeccion(costoIaCiclo, ciclo, true);
    } else {
      metricas = Object.keys(h.limites).map((k) => metrica(k, ultima(h.clave, k), lim(k), ciclo));
    }

    const estado = peor(metricas.map((m) => m.estado));
    const enRojo = metricas.filter((m) => m.estado === "subir");
    let aviso: string | null = null;
    if (enRojo.length) {
      const que = enRojo.map((m) => m.nombre.toLowerCase()).join(" y ");
      aviso = h.siguientePlan
        ? `Al ritmo actual ${que} llega al límite del plan. Conviene pasar a ${h.siguientePlan}${h.siguientePrecio != null ? ` (${h.siguientePrecio.toLocaleString("en-US", { style: "currency", currency: "USD" })}/mes)` : ""}.`
        : `Al ritmo actual ${que} llega al límite del plan. Conviene revisar el plan siguiente.`;
    } else if (estado === "atencion") {
      aviso = "Pasó el 70 % del límite: todavía alcanza, pero hay que mirarlo.";
    }

    tarjetas.push({ herramienta: h, ciclo, metricas, estado, costoDelCiclo, costoProyectado, aviso });
  }

  return {
    ok: true,
    error: null,
    hoy,
    tarjetas,
    ia: { porDia, porModelo, porFlujo, modelosSinPrecio: [...sinPrecio] },
    ejecucionesPorDia,
    precios: [...precios.entries()].map(([modelo, p]) => ({ modelo, entrada: p.entrada, salida: p.salida })),
    faltan,
    errores,
    totalMensual: tarjetas.reduce((s, t) => s + t.costoDelCiclo, 0),
    totalProyectado: tarjetas.reduce((s, t) => s + t.costoProyectado, 0),
  };
}

export async function guardarHerramienta(
  clave: string,
  datos: {
    plan: string | null;
    precioMensual: number;
    cicloDia: number;
    limites: Record<string, number>;
    siguientePlan: string | null;
    siguientePrecio: number | null;
    notas: string | null;
  },
): Promise<{ ok: boolean; error: string | null }> {
  const a = await soloAdmin();
  if (!a.supabase) return { ok: false, error: a.error };
  if (!Number.isFinite(datos.precioMensual) || datos.precioMensual < 0) return { ok: false, error: "El precio tiene que ser un número mayor o igual a cero." };
  const ciclo = Math.min(28, Math.max(1, Math.round(datos.cicloDia || 1)));
  const limites: Record<string, number> = {};
  for (const [k, v] of Object.entries(datos.limites)) if (Number.isFinite(v) && v > 0) limites[k] = v;
  const { error } = await a.supabase
    .from("consumo_herramientas")
    .update({
      plan: datos.plan?.trim() || null,
      precio_mensual: datos.precioMensual,
      ciclo_dia: ciclo,
      limites,
      siguiente_plan: datos.siguientePlan?.trim() || null,
      siguiente_precio: datos.siguientePrecio,
      notas: datos.notas?.trim() || null,
      actualizado_en: new Date().toISOString(),
      actualizado_por: a.userId,
    })
    .eq("clave", clave);
  return { ok: !error, error: error?.message ?? null };
}

export async function guardarPrecioIa(
  modelo: string,
  entrada: number,
  salida: number,
): Promise<{ ok: boolean; error: string | null }> {
  const a = await soloAdmin();
  if (!a.supabase) return { ok: false, error: a.error };
  const m = modelo.trim().toLowerCase();
  if (!m) return { ok: false, error: "Falta el nombre del modelo." };
  if (!(entrada >= 0) || !(salida >= 0)) return { ok: false, error: "Los precios tienen que ser números mayores o iguales a cero." };
  const { error } = await a.supabase
    .from("consumo_precios_ia")
    .upsert({ modelo: m, entrada_por_millon: entrada, salida_por_millon: salida, actualizado_en: new Date().toISOString() });
  return { ok: !error, error: error?.message ?? null };
}

export async function borrarPrecioIa(modelo: string): Promise<{ ok: boolean; error: string | null }> {
  const a = await soloAdmin();
  if (!a.supabase) return { ok: false, error: a.error };
  const { error } = await a.supabase.from("consumo_precios_ia").delete().eq("modelo", modelo);
  return { ok: !error, error: error?.message ?? null };
}
