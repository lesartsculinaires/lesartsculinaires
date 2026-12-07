"use client";

import { useCallback, useEffect, useState } from "react";

import {
  borrarPrecioIa,
  consumoDelCiclo,
  guardarHerramienta,
  guardarPrecioIa,
  type Consumo,
  type FilaIa,
  type Herramienta,
  type Metrica,
  type Tarjeta,
} from "@/app/consumo-actions";
import { dinero, numero, type Estado } from "@/lib/consumo/calculos";
import { T } from "@/lib/theme";

/**
 * Consumo y costos del CRM (pedido el 07/12/2026). Sólo administradores.
 *
 * Qué se gasta en Netlify, Supabase, n8n y la IA en el ciclo de facturación,
 * cuánto se proyecta al cierre y cuándo conviene subir de plan. Los planes, los
 * precios y los límites se editan acá mismo, en «Planes y precios».
 */

const ROJO = "#B42318";
const T_ROJO = "#FEF3F2";
const AMBAR = "#B54708";
const T_AMBAR = "#FFFAEB";
const VERDE = "#067647";
const T_VERDE = "#ECFDF3";

const COLOR: Record<Estado, { fg: string; bg: string; texto: string }> = {
  ok: { fg: VERDE, bg: T_VERDE, texto: "Bien" },
  atencion: { fg: AMBAR, bg: T_AMBAR, texto: "Atención" },
  subir: { fg: ROJO, bg: T_ROJO, texto: "Subir de plan" },
  sin_limite: { fg: "var(--crm-muted)", bg: "var(--crm-paper)", texto: "Sin límite cargado" },
};

/** Las métricas que se pueden ponerle de límite a cada herramienta. */
const LIMITES_DE: Record<string, { clave: string; nombre: string }[]> = {
  supabase: [
    { clave: "base_gb", nombre: "Base (GB)" },
    { clave: "archivos_gb", nombre: "Archivos (GB)" },
    { clave: "usuarios_activos", nombre: "Usuarios activos" },
    { clave: "transferencia_gb", nombre: "Transferencia (GB)" },
  ],
  netlify: [
    { clave: "ancho_de_banda_gb", nombre: "Ancho de banda (GB)" },
    { clave: "minutos_build", nombre: "Minutos de build" },
  ],
  n8n: [{ clave: "ejecuciones_mes", nombre: "Ejecuciones por ciclo" }],
  ia: [
    { clave: "presupuesto_usd", nombre: "Presupuesto (USD)" },
    { clave: "tokens_mes", nombre: "Tokens por ciclo" },
  ],
};

const boton = (accent: string, lleno = false): React.CSSProperties => ({
  padding: "6px 12px",
  borderRadius: 7,
  border: `1px solid ${lleno ? accent : T.border}`,
  background: lleno ? accent : T.surface,
  color: lleno ? "#fff" : T.ink,
  fontSize: 12.5,
  fontWeight: 600,
  cursor: "pointer",
});

const campo: React.CSSProperties = {
  padding: "5px 8px",
  border: `1px solid ${T.border}`,
  borderRadius: 6,
  fontSize: 12.5,
  background: T.surface,
  color: T.ink,
  width: "100%",
  boxSizing: "border-box",
};

const th: React.CSSProperties = { textAlign: "left", padding: "7px 10px", fontSize: 11.5, color: T.muted, background: T.paper, fontWeight: 600 };
const td: React.CSSProperties = { padding: "7px 10px", fontSize: 12.5, borderTop: `1px solid ${T.border}` };

function cantidad(m: Pick<Metrica, "unidad">, v: number | null): string {
  if (v == null) return "—";
  if (m.unidad === "USD") return dinero(v);
  if (m.unidad === "GB") return `${numero(v, v < 10 ? 2 : 1)} GB`;
  return `${numero(v)} ${m.unidad}`;
}

const fecha = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

function Pastilla({ estado }: { estado: Estado }) {
  const c = COLOR[estado];
  return (
    <span data-estado={estado} style={{ fontSize: 11, fontWeight: 700, color: c.fg, background: c.bg, padding: "2px 8px", borderRadius: 99, whiteSpace: "nowrap" }}>
      {c.texto}
    </span>
  );
}

function Barra({ m }: { m: Metrica }) {
  if (m.limite == null || m.valor == null) return null;
  const ahora = Math.min(1, m.valor / m.limite);
  const final = Math.min(1, (m.proyectado ?? m.valor) / m.limite);
  const c = COLOR[m.estado];
  return (
    <div style={{ position: "relative", height: 8, borderRadius: 99, background: T.paper, overflow: "hidden", marginTop: 4 }}>
      {m.acumulable && final > ahora && (
        <div style={{ position: "absolute", inset: 0, width: `${final * 100}%`, background: c.fg, opacity: 0.22 }} />
      )}
      <div style={{ position: "absolute", inset: 0, width: `${Math.max(ahora * 100, 1)}%`, background: c.fg }} />
    </div>
  );
}

function FilaMetrica({ m }: { m: Metrica }) {
  const pct = m.limite && m.valor != null ? Math.round((m.valor / m.limite) * 100) : null;
  return (
    <div data-metrica={m.clave} style={{ padding: "8px 0", borderTop: `1px solid ${T.border}` }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 12.5 }}>
        <span style={{ color: T.muted }}>{m.nombre}</span>
        <strong>
          {cantidad(m, m.valor)}
          {m.limite != null && <span style={{ color: T.muted, fontWeight: 400 }}> de {cantidad(m, m.limite)}{pct != null ? ` · ${pct} %` : ""}</span>}
        </strong>
      </div>
      <Barra m={m} />
      {m.acumulable && m.proyectado != null && m.valor != null && (
        <div style={{ fontSize: 11.5, color: T.muted, marginTop: 4 }}>
          Al cierre del ciclo: {cantidad(m, m.proyectado)}
          {m.llegaAlLimite === "ya" && <span style={{ color: ROJO, fontWeight: 600 }}> · ya pasó el límite</span>}
          {m.llegaAlLimite && m.llegaAlLimite !== "ya" && <span style={{ color: ROJO, fontWeight: 600 }}> · llega al límite el {fecha(m.llegaAlLimite)}</span>}
        </div>
      )}
      {!m.acumulable && m.llegaAlLimite === "ya" && <div style={{ fontSize: 11.5, color: ROJO, fontWeight: 600, marginTop: 4 }}>Ya pasó el límite del plan</div>}
    </div>
  );
}

function TarjetaHerramienta({ t }: { t: Tarjeta }) {
  const h = t.herramienta;
  return (
    <div data-tarjeta={h.clave} style={{ border: `1px solid ${T.border}`, borderRadius: 10, padding: 14, background: T.surface, display: "flex", flexDirection: "column" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
        <div>
          <div style={{ fontSize: 15, fontWeight: 700 }}>{h.nombre}</div>
          <div style={{ fontSize: 12, color: T.muted }}>
            {h.plan ? `Plan ${h.plan}` : "Plan sin cargar"} · {dinero(h.precioMensual)}/mes
          </div>
        </div>
        <Pastilla estado={t.estado} />
      </div>
      <div style={{ fontSize: 11.5, color: T.faint, margin: "6px 0 2px" }}>
        Ciclo del {fecha(t.ciclo.desde)} al {fecha(t.ciclo.hasta)} · día {t.ciclo.pasados} de {t.ciclo.dias}
      </div>
      <div style={{ flex: 1 }}>
        {t.metricas.map((m) => <FilaMetrica key={m.clave} m={m} />)}
        {t.metricas.length === 0 && <p style={{ fontSize: 12, color: T.muted }}>Sin métricas todavía.</p>}
      </div>
      {t.aviso && (
        <p data-aviso style={{ margin: "10px 0 0", padding: 8, borderRadius: 7, fontSize: 12, lineHeight: 1.45, color: COLOR[t.estado].fg, background: COLOR[t.estado].bg }}>
          {t.aviso}
        </p>
      )}
      {h.clave === "ia" && (
        <div style={{ fontSize: 12, marginTop: 8 }}>
          Costo del ciclo: <strong>{dinero(t.costoDelCiclo)}</strong> · al cierre: <strong>{dinero(t.costoProyectado)}</strong>
        </div>
      )}
      {h.notas && <p style={{ margin: "8px 0 0", fontSize: 11.5, color: T.faint, lineHeight: 1.45 }}>{h.notas}</p>}
    </div>
  );
}

function Columnas({ datos, valor, etiqueta, color }: { datos: { dia: string }[]; valor: (d: never) => number; etiqueta: (d: never) => string; color: string }) {
  const max = Math.max(1, ...datos.map((d) => valor(d as never)));
  return (
    <div style={{ display: "flex", alignItems: "flex-end", gap: 3, height: 110, padding: "6px 0", overflowX: "auto" }}>
      {datos.map((d) => {
        const v = valor(d as never);
        return (
          <div key={d.dia} title={`${fecha(d.dia)}: ${etiqueta(d as never)}`} style={{ display: "flex", flexDirection: "column", alignItems: "center", minWidth: 18, maxWidth: 34, flex: 1 }}>
            <div style={{ width: "70%", height: `${Math.max(2, (v / max) * 86)}px`, background: color, borderRadius: "3px 3px 0 0" }} />
            <span style={{ fontSize: 9.5, color: T.faint, marginTop: 3 }}>{d.dia.slice(8, 10)}</span>
          </div>
        );
      })}
    </div>
  );
}

function TablaIa({ filas, titulo, data }: { filas: FilaIa[]; titulo: string; data: string }) {
  return (
    <table data-tabla-ia={data} style={{ width: "100%", borderCollapse: "collapse", background: T.surface }}>
      <thead>
        <tr>
          <th style={th}>{titulo}</th>
          <th style={{ ...th, textAlign: "right" }}>Llamadas</th>
          <th style={{ ...th, textAlign: "right" }}>Tokens de entrada</th>
          <th style={{ ...th, textAlign: "right" }}>Tokens de salida</th>
          <th style={{ ...th, textAlign: "right" }}>Costo</th>
        </tr>
      </thead>
      <tbody>
        {filas.map((f) => (
          <tr key={f.nombre}>
            <td style={td}>{f.nombre}</td>
            <td style={{ ...td, textAlign: "right" }}>{numero(f.llamadas)}</td>
            <td style={{ ...td, textAlign: "right" }}>{numero(f.tokensEntrada)}</td>
            <td style={{ ...td, textAlign: "right" }}>{numero(f.tokensSalida)}</td>
            <td style={{ ...td, textAlign: "right" }}>{f.sinPrecio ? <span style={{ color: AMBAR }}>sin precio</span> : dinero(f.costo)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function EditarHerramienta({ h, accent, onGuardado }: { h: Herramienta; accent: string; onGuardado: () => void }) {
  const [plan, setPlan] = useState(h.plan ?? "");
  const [precio, setPrecio] = useState(String(h.precioMensual));
  const [ciclo, setCiclo] = useState(String(h.cicloDia));
  const [limites, setLimites] = useState<Record<string, string>>(
    Object.fromEntries((LIMITES_DE[h.clave] ?? []).map((l) => [l.clave, h.limites[l.clave] != null ? String(h.limites[l.clave]) : ""])),
  );
  const [sigPlan, setSigPlan] = useState(h.siguientePlan ?? "");
  const [sigPrecio, setSigPrecio] = useState(h.siguientePrecio != null ? String(h.siguientePrecio) : "");
  const [notas, setNotas] = useState(h.notas ?? "");
  const [estado, setEstado] = useState<string | null>(null);

  const guardar = async () => {
    setEstado("Guardando…");
    const r = await guardarHerramienta(h.clave, {
      plan: plan || null,
      precioMensual: Number(precio || 0),
      cicloDia: Number(ciclo || 1),
      limites: Object.fromEntries(Object.entries(limites).filter(([, v]) => v.trim() !== "").map(([k, v]) => [k, Number(v)])),
      siguientePlan: sigPlan || null,
      siguientePrecio: sigPrecio.trim() === "" ? null : Number(sigPrecio),
      notas: notas || null,
    });
    setEstado(r.ok ? "Guardado" : r.error);
    if (r.ok) onGuardado();
  };

  const etiqueta = (t: string, el: React.ReactNode) => (
    <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11.5, color: T.muted }}>
      {t}
      {el}
    </label>
  );

  return (
    <div data-editar={h.clave} style={{ border: `1px solid ${T.border}`, borderRadius: 10, padding: 12, background: T.surface }}>
      <div style={{ fontWeight: 700, marginBottom: 8 }}>{h.nombre}</div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))", gap: 8 }}>
        {etiqueta("Plan", <input style={campo} value={plan} onChange={(e) => setPlan(e.target.value)} />)}
        {etiqueta("Precio mensual (USD)", <input style={campo} inputMode="decimal" value={precio} onChange={(e) => setPrecio(e.target.value)} />)}
        {etiqueta("Día en que empieza el ciclo", <input style={campo} inputMode="numeric" value={ciclo} onChange={(e) => setCiclo(e.target.value)} />)}
        {(LIMITES_DE[h.clave] ?? []).map((l) =>
          <div key={l.clave}>{etiqueta(`Límite: ${l.nombre}`, <input style={campo} inputMode="decimal" value={limites[l.clave] ?? ""} onChange={(e) => setLimites((x) => ({ ...x, [l.clave]: e.target.value }))} />)}</div>,
        )}
        {etiqueta("Plan siguiente", <input style={campo} value={sigPlan} onChange={(e) => setSigPlan(e.target.value)} />)}
        {etiqueta("Precio del siguiente (USD)", <input style={campo} inputMode="decimal" value={sigPrecio} onChange={(e) => setSigPrecio(e.target.value)} />)}
      </div>
      <div style={{ marginTop: 8 }}>{etiqueta("Notas", <input style={campo} value={notas} onChange={(e) => setNotas(e.target.value)} />)}</div>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 10 }}>
        <button type="button" data-guardar-herramienta={h.clave} onClick={() => void guardar()} style={boton(accent, true)}>Guardar</button>
        {estado && <span style={{ fontSize: 12, color: estado === "Guardado" ? VERDE : estado === "Guardando…" ? T.muted : ROJO }}>{estado}</span>}
      </div>
    </div>
  );
}

function PreciosIa({ precios, accent, onCambio }: { precios: Consumo["precios"]; accent: string; onCambio: () => void }) {
  const [modelo, setModelo] = useState("");
  const [entrada, setEntrada] = useState("");
  const [salida, setSalida] = useState("");
  const [error, setError] = useState<string | null>(null);
  const agregar = async () => {
    const r = await guardarPrecioIa(modelo, Number(entrada), Number(salida));
    if (!r.ok) return setError(r.error);
    setError(null);
    setModelo("");
    setEntrada("");
    setSalida("");
    onCambio();
  };
  return (
    <div data-precios-ia style={{ border: `1px solid ${T.border}`, borderRadius: 10, padding: 12, background: T.surface }}>
      <div style={{ fontWeight: 700, marginBottom: 4 }}>Precio de cada modelo de IA</div>
      <p style={{ margin: "0 0 8px", fontSize: 11.5, color: T.muted }}>En dólares por millón de tokens. Un modelo con fecha («gpt-4o-mini-2024-07-18») usa el precio de su nombre base.</p>
      <table style={{ width: "100%", borderCollapse: "collapse" }}>
        <thead>
          <tr><th style={th}>Modelo</th><th style={{ ...th, textAlign: "right" }}>Entrada</th><th style={{ ...th, textAlign: "right" }}>Salida</th><th style={th} /></tr>
        </thead>
        <tbody>
          {precios.map((p) => (
            <tr key={p.modelo}>
              <td style={td}>{p.modelo}</td>
              <td style={{ ...td, textAlign: "right" }}>{dinero(p.entrada)}</td>
              <td style={{ ...td, textAlign: "right" }}>{dinero(p.salida)}</td>
              <td style={{ ...td, textAlign: "right" }}>
                <button type="button" onClick={() => void borrarPrecioIa(p.modelo).then(onCambio)} style={{ ...boton(accent), padding: "2px 8px", fontSize: 11.5 }}>Quitar</button>
              </td>
            </tr>
          ))}
          <tr>
            <td style={td}><input style={campo} placeholder="modelo" value={modelo} onChange={(e) => setModelo(e.target.value)} /></td>
            <td style={td}><input style={campo} placeholder="0.15" inputMode="decimal" value={entrada} onChange={(e) => setEntrada(e.target.value)} /></td>
            <td style={td}><input style={campo} placeholder="0.60" inputMode="decimal" value={salida} onChange={(e) => setSalida(e.target.value)} /></td>
            <td style={{ ...td, textAlign: "right" }}><button type="button" data-agregar-precio onClick={() => void agregar()} style={boton(accent, true)}>Agregar</button></td>
          </tr>
        </tbody>
      </table>
      {error && <p style={{ margin: "6px 0 0", fontSize: 12, color: ROJO }}>{error}</p>}
    </div>
  );
}

export function ConsumoCostos({ accent }: { accent: string }) {
  const [datos, setDatos] = useState<Consumo | null>(null);
  const [cargando, setCargando] = useState(true);
  const [editar, setEditar] = useState(false);

  const cargar = useCallback(async (actualizar: boolean) => {
    setCargando(true);
    try {
      setDatos(await consumoDelCiclo(actualizar));
    } catch {
      setDatos(null);
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => {
    void cargar(true);
  }, [cargar]);

  const ia = datos?.tarjetas.find((t) => t.herramienta.clave === "ia");
  const origen = typeof window !== "undefined" ? window.location.origin : "";

  return (
    <div data-consumo style={{ maxWidth: 1180 }}>
      <p style={{ margin: "0 0 14px", fontSize: 13, lineHeight: 1.6, color: T.muted, maxWidth: 860 }}>
        Cuánto se está gastando en las herramientas del CRM en el ciclo de facturación de cada una, a cuánto se llega al
        cierre si se sigue al mismo ritmo y cuándo conviene subir de plan. Sólo lo ven los administradores.
      </p>

      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 14 }}>
        <button type="button" data-actualizar-consumo onClick={() => void cargar(true)} disabled={cargando} style={boton(accent, true)}>
          {cargando ? "Midiendo…" : "Actualizar"}
        </button>
        <button type="button" data-planes onClick={() => setEditar((x) => !x)} style={boton(accent)}>
          {editar ? "Cerrar planes y precios" : "Planes y precios"}
        </button>
      </div>

      {datos && !datos.ok && <p style={{ padding: 12, fontSize: 13, color: ROJO, background: T_ROJO, borderRadius: 8 }}>{datos.error}</p>}
      {!datos && !cargando && <p style={{ padding: 12, fontSize: 13, color: ROJO, background: T_ROJO, borderRadius: 8 }}>No se pudo leer el consumo. Probá «Actualizar».</p>}

      {datos?.ok && (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: 12, marginBottom: 14 }}>
            <div data-total-mensual style={{ border: `1px solid ${T.border}`, borderRadius: 10, padding: 14, background: T.surface }}>
              <div style={{ fontSize: 12, color: T.muted }}>Gasto del ciclo hasta hoy</div>
              <div style={{ fontSize: 24, fontWeight: 700 }}>{dinero(datos.totalMensual)}</div>
              <div style={{ fontSize: 11.5, color: T.faint }}>Planes fijos más lo usado en IA</div>
            </div>
            <div data-total-proyectado style={{ border: `1px solid ${T.border}`, borderRadius: 10, padding: 14, background: T.surface }}>
              <div style={{ fontSize: 12, color: T.muted }}>Proyección al cierre del ciclo</div>
              <div style={{ fontSize: 24, fontWeight: 700 }}>{dinero(datos.totalProyectado)}</div>
              <div style={{ fontSize: 11.5, color: T.faint }}>Al ritmo de los días que van</div>
            </div>
            <div style={{ border: `1px solid ${T.border}`, borderRadius: 10, padding: 14, background: T.surface }}>
              <div style={{ fontSize: 12, color: T.muted }}>Herramientas por revisar</div>
              <div style={{ fontSize: 24, fontWeight: 700 }}>{datos.tarjetas.filter((t) => t.estado === "subir" || t.estado === "atencion").length}</div>
              <div style={{ fontSize: 11.5, color: T.faint }}>Con más del 70 % del límite proyectado</div>
            </div>
          </div>

          {datos.faltan.length > 0 && (
            <div data-faltan style={{ padding: 12, fontSize: 12.5, lineHeight: 1.55, color: AMBAR, background: T_AMBAR, borderRadius: 8, marginBottom: 12 }}>
              <strong>Para medir todo falta configurar en Netlify (variables secretas del sitio):</strong>
              <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
                {datos.faltan.map((f) => <li key={f}>{f}</li>)}
              </ul>
            </div>
          )}
          {datos.errores.map((e) => (
            <p key={e} data-error-consumo style={{ padding: 10, fontSize: 12.5, color: ROJO, background: T_ROJO, borderRadius: 8, margin: "0 0 10px" }}>{e}</p>
          ))}

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))", gap: 12, marginBottom: 18 }}>
            {datos.tarjetas.map((t) => <TarjetaHerramienta key={t.herramienta.clave} t={t} />)}
          </div>

          {editar && (
            <div data-panel-planes style={{ display: "grid", gap: 12, marginBottom: 18 }}>
              {datos.tarjetas.map((t) => (
                <EditarHerramienta key={t.herramienta.clave} h={t.herramienta} accent={accent} onGuardado={() => void cargar(false)} />
              ))}
              <PreciosIa precios={datos.precios} accent={accent} onCambio={() => void cargar(false)} />
            </div>
          )}

          <h3 style={{ fontSize: 15, margin: "6px 0 8px" }}>Inteligencia artificial</h3>
          {ia && (
            <p style={{ fontSize: 12, color: T.muted, margin: "0 0 8px" }}>
              Ciclo del {fecha(ia.ciclo.desde)} al {fecha(ia.ciclo.hasta)} · {numero(datos.ia.porDia.reduce((s, d) => s + d.llamadas, 0))} llamadas
            </p>
          )}
          {datos.ia.modelosSinPrecio.length > 0 && (
            <p data-sin-precio style={{ padding: 10, fontSize: 12.5, color: AMBAR, background: T_AMBAR, borderRadius: 8, margin: "0 0 10px" }}>
              Sin precio cargado: {datos.ia.modelosSinPrecio.join(", ")}. Agregalo en «Planes y precios» para que el costo cuente.
            </p>
          )}
          {datos.ia.porDia.length === 0 ? (
            <div data-ia-vacia style={{ padding: 12, fontSize: 12.5, lineHeight: 1.6, color: T.muted, background: T.paper, borderRadius: 8, marginBottom: 18 }}>
              Todavía no llegó ningún reporte de tokens. En cada workflow de n8n, después del nodo de la IA, agregá un nodo
              HTTP Request:
              <pre style={{ margin: "8px 0 0", padding: 10, background: T.surface, borderRadius: 6, fontSize: 11.5, overflowX: "auto", color: T.ink }}>
{`POST ${origen}/api/v1/consumo-ia
Authorization: Bearer <llave de CRM_API_KEYS>
Content-Type: application/json

{ "flujo": "Agente IA", "model": "{{ $json.model }}", "usage": {{ JSON.stringify($json.usage) }} }`}
              </pre>
            </div>
          ) : (
            <>
              <div style={{ border: `1px solid ${T.border}`, borderRadius: 10, padding: 12, background: T.surface, marginBottom: 12 }}>
                <div style={{ fontSize: 12, color: T.muted }}>Tokens por día</div>
                <Columnas
                  datos={datos.ia.porDia}
                  valor={(d: { tokens: number }) => d.tokens}
                  etiqueta={(d: { tokens: number; costo: number }) => `${numero(d.tokens)} tokens · ${dinero(d.costo)}`}
                  color={accent}
                />
              </div>
              <div style={{ display: "grid", gap: 12, marginBottom: 18 }}>
                <div style={{ border: `1px solid ${T.border}`, borderRadius: 10, overflowX: "auto" }}>
                  <TablaIa filas={datos.ia.porModelo} titulo="Modelo" data="modelo" />
                </div>
                <div style={{ border: `1px solid ${T.border}`, borderRadius: 10, overflowX: "auto" }}>
                  <TablaIa filas={datos.ia.porFlujo} titulo="Flujo de n8n" data="flujo" />
                </div>
              </div>
            </>
          )}

          <h3 style={{ fontSize: 15, margin: "6px 0 8px" }}>Ejecuciones de n8n</h3>
          {datos.ejecucionesPorDia.length === 0 ? (
            <p style={{ fontSize: 12.5, color: T.muted }}>Sin datos de n8n todavía.</p>
          ) : (
            <div data-n8n-dias style={{ border: `1px solid ${T.border}`, borderRadius: 10, padding: 12, background: T.surface }}>
              <div style={{ fontSize: 12, color: T.muted }}>
                Ejecuciones por día · {numero(datos.ejecucionesPorDia.reduce((s, d) => s + d.errores, 0))} con error en el ciclo
              </div>
              <Columnas
                datos={datos.ejecucionesPorDia}
                valor={(d: { total: number }) => d.total}
                etiqueta={(d: { total: number; errores: number }) => `${numero(d.total)} ejecuciones · ${numero(d.errores)} con error`}
                color={accent}
              />
            </div>
          )}
          <p style={{ fontSize: 11.5, color: T.faint, marginTop: 14 }}>Medido el {fecha(datos.hoy)}. Los montos son en dólares.</p>
        </>
      )}
    </div>
  );
}
