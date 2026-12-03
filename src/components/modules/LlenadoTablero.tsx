"use client";

import { Fragment, useCallback, useEffect, useMemo, useState } from "react";

import {
  detalleDelDia,
  llenadoDelMes,
  type CambioTablero,
  type DetalleDelDia,
  type LlenadoDelMes,
} from "@/app/llenado-actions";
import {
  avisosDelDia,
  diaCorto,
  diaDe,
  diaLargo,
  diasDelMes,
  diasEntre,
  esDe,
  esFinDeSemana,
  horaDe,
  hoyEnSalvador,
  mesLargo,
  nombreDelCampo,
  otrasPersonas,
  tramosDe,
  ultimoGuardado,
  valorLegible,
} from "@/lib/tablero/llenado";
import { mesDe } from "@/lib/tablero/semanas";
import { T } from "@/lib/theme";

/**
 * Llenado del Tablero Comercial, día por día (pedido el 02/12/2026).
 *
 * Sólo administradores. Por mes: cada día dice si las personas encargadas
 * llenaron algo, cuántos datos, de qué hora a qué hora y en qué hojas, en las
 * dos marcas. Al abrir un día se ve cada guardado, lo que sigue sin llenar, los
 * avisos y los indicadores del mes al corte de ese día. Hay PDF del día y del
 * mes.
 */

const VERDE = "#1F7A4D";
const ROJO = "#9E2F29";
const T_VERDE = "#EAF5EE";
const T_ROJO = "#FBEDEC";

const MES_DE = (mes: string, delta: number): string => {
  const [a, m] = mes.split("-").map(Number);
  const d = new Date(Date.UTC(a, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
};

const boton = (accent: string, lleno = false): React.CSSProperties => ({
  height: 32,
  padding: "0 13px",
  fontSize: 12.5,
  fontWeight: 600,
  borderRadius: 7,
  border: `1px solid ${accent}`,
  background: lleno ? accent : T.surface,
  color: lleno ? "#fff" : accent,
  cursor: "pointer",
  whiteSpace: "nowrap",
});

const th: React.CSSProperties = {
  textAlign: "left",
  padding: "8px 10px",
  fontSize: 11,
  fontWeight: 700,
  color: T.muted,
  background: T.paper,
  borderBottom: `1px solid ${T.border}`,
  whiteSpace: "nowrap",
};

const td: React.CSSProperties = {
  padding: "8px 10px",
  fontSize: 12.5,
  borderBottom: `1px solid ${T.border}`,
  verticalAlign: "top",
};

export function LlenadoTablero({ accent }: { accent: string }) {
  const hoy = useMemo(() => hoyEnSalvador(), []);
  const [mes, setMes] = useState(() => mesDe(hoy));
  const [datos, setDatos] = useState<LlenadoDelMes | null>(null);
  const [cargando, setCargando] = useState(false);
  const [abierto, setAbierto] = useState<string | null>(null);
  const [detalles, setDetalles] = useState<Record<string, DetalleDelDia>>({});
  const [haciendoPdf, setHaciendoPdf] = useState<string | null>(null);

  const cargar = useCallback(async (m: string) => {
    setCargando(true);
    setAbierto(null);
    try {
      setDatos(await llenadoDelMes(m));
    } catch (e) {
      setDatos({ ok: false, error: e instanceof Error ? e.message : String(e), mes: m, marcas: [], cambios: [], encargados: [] });
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => {
    void cargar(mes);
  }, [mes, cargar]);

  const abrir = async (dia: string) => {
    setAbierto((a) => (a === dia ? null : dia));
    if (!detalles[dia]) {
      const d = await detalleDelDia(dia).catch(() => null);
      if (d) setDetalles((x) => ({ ...x, [dia]: d }));
    }
  };

  const tope = mes.slice(0, 7) === hoy.slice(0, 7) ? hoy : undefined;
  const dias = useMemo(() => (mes > mesDe(hoy) ? [] : diasDelMes(mes, tope).reverse()), [mes, hoy, tope]);
  const marcas = datos?.marcas.filter((m) => !m.error).map((m) => m.nombre) ?? [];
  const encargados = datos?.encargados ?? [];
  const todos = datos?.cambios ?? [];
  const delMes = todos.filter((c) => diaDe(c.en).slice(0, 7) === mes.slice(0, 7));
  const porDia = useMemo(() => {
    const m = new Map<string, CambioTablero[]>();
    for (const c of todos) {
      const d = diaDe(c.en);
      const l = m.get(d) ?? [];
      l.push(c);
      m.set(d, l);
    }
    return m;
  }, [todos]);

  const corte = () => {
    const ahora = new Date().toISOString();
    return `Datos al ${diaCorto(diaDe(ahora)).toLowerCase()}, ${horaDe(ahora)}`;
  };

  const pdfDia = async (dia: string) => {
    if (!datos) return;
    setHaciendoPdf(dia);
    try {
      const detalle = detalles[dia] ?? (await detalleDelDia(dia).catch(() => null));
      const { pdfDelDia } = await import("@/lib/tablero/llenadoPdf");
      await pdfDelDia({
        dia, cambios: porDia.get(dia) ?? [], todos, encargados, marcas: datos.marcas.filter((m) => !m.error),
        detalle: detalle?.ok ? detalle.marcas : null, corte: corte(),
      });
    } finally {
      setHaciendoPdf(null);
    }
  };

  const pdfMes = async () => {
    if (!datos) return;
    setHaciendoPdf("mes");
    try {
      const { pdfDelMes } = await import("@/lib/tablero/llenadoPdf");
      await pdfDelMes({ mes, hasta: tope ?? dias[0] ?? mes, todos, encargados, marcas: datos.marcas.filter((m) => !m.error), corte: corte() });
    } finally {
      setHaciendoPdf(null);
    }
  };

  const desdeHistorial = datos?.marcas.map((m) => m.historialDesde).filter((x): x is string => !!x).sort()[0];

  return (
    <div data-llenado style={{ maxWidth: 1180 }}>
      <p style={{ margin: "0 0 14px", fontSize: 13, lineHeight: 1.6, color: T.muted, maxWidth: 820 }}>
        Qué llenaron en el Tablero Comercial las personas encargadas, día por día y en las dos marcas: cuántos datos,
        a qué hora y en qué hojas. Abre un día para ver cada guardado, lo que sigue sin llenar y los indicadores del mes
        a ese día. Sólo lo ven los administradores.
      </p>

      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 14 }}>
        <button type="button" aria-label="Mes anterior" onClick={() => setMes((m) => MES_DE(m, -1))} style={boton(accent)}>‹</button>
        <strong data-mes-llenado style={{ fontSize: 16, minWidth: 190, textAlign: "center" }}>{mesLargo(mes).charAt(0).toUpperCase() + mesLargo(mes).slice(1)}</strong>
        <button type="button" aria-label="Mes siguiente" onClick={() => setMes((m) => MES_DE(m, 1))} disabled={mes >= mesDe(hoy)} style={{ ...boton(accent), opacity: mes >= mesDe(hoy) ? 0.4 : 1 }}>›</button>
        <span style={{ flex: 1 }} />
        <button type="button" data-pdf-mes onClick={() => void pdfMes()} disabled={!datos?.ok || haciendoPdf != null} style={boton(accent, true)}>
          {haciendoPdf === "mes" ? "Armando PDF…" : "Descargar PDF del mes"}
        </button>
      </div>

      {cargando && <p style={{ fontSize: 13, color: T.muted }}>Leyendo el Tablero…</p>}
      {datos && !datos.ok && (
        <p style={{ padding: 12, fontSize: 13, color: ROJO, background: T_ROJO, borderRadius: 8 }}>{datos.error}</p>
      )}
      {datos?.marcas.filter((m) => m.error).map((m) => (
        <p key={m.nombre} data-error-marca style={{ padding: 10, fontSize: 12.5, color: ROJO, background: T_ROJO, borderRadius: 8, margin: "0 0 10px" }}>
          {m.nombre}: {m.error}
        </p>
      ))}

      {datos?.ok && !cargando && (
        <>
          {desdeHistorial && (
            <p style={{ margin: "0 0 14px", fontSize: 11.5, color: T.faint, lineHeight: 1.5 }}>
              Cada guardado se registra desde el {diaLargo(diaDe(desdeHistorial))}. Los días anteriores están
              reconstruidos (marcados con ◌): muestran el último guardado de cada dato, no todos.
            </p>
          )}

          {/* Resumen del mes por persona y marca */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 12, marginBottom: 18 }}>
            {encargados.map((e) => (
              <div key={e.correo} data-encargado-resumen={e.correo} style={{ border: `1px solid ${T.border}`, borderRadius: 10, padding: 14, background: T.surface }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: T.faint, letterSpacing: 0.5, textTransform: "uppercase" }}>{e.area}</div>
                <div style={{ fontSize: 15, fontWeight: 700, margin: "2px 0 10px" }}>{e.nombre}</div>
                {marcas.map((marca) => {
                  const suyos = delMes.filter((c) => esDe(c, e) && c.marca === marca);
                  const conDatos = new Set(suyos.map((c) => diaDe(c.en))).size;
                  const ultimo = ultimoGuardado(todos, e, marca, tope ?? dias[0] ?? hoy);
                  const sinEntrar = ultimo ? diasEntre(diaDe(ultimo), tope ?? hoy) : null;
                  return (
                    <div key={marca} style={{ fontSize: 12.5, lineHeight: 1.6, borderTop: `1px solid ${T.border}`, paddingTop: 6, marginTop: 6 }}>
                      <strong>{marca}</strong>: {conDatos} {conDatos === 1 ? "día" : "días"} con llenado de {dias.length} · {suyos.length} datos
                      <div style={{ color: sinEntrar != null && sinEntrar >= 7 ? ROJO : T.muted, fontSize: 12 }}>
                        {ultimo
                          ? `Último guardado: ${diaCorto(diaDe(ultimo)).toLowerCase()} a las ${horaDe(ultimo)}${sinEntrar ? ` · hace ${sinEntrar} ${sinEntrar === 1 ? "día" : "días"}` : " · hoy"}`
                          : "Sin guardados registrados"}
                      </div>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>

          {/* Día por día */}
          <div style={{ border: `1px solid ${T.border}`, borderRadius: 10, overflowX: "auto", background: T.surface }}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead>
                <tr>
                  <th style={th}>Día</th>
                  {encargados.map((e) => <th key={e.correo} style={th}>{e.nombre} <span style={{ fontWeight: 500 }}>({e.area})</span></th>)}
                  <th style={th}>Otras personas</th>
                  <th style={th} />
                </tr>
              </thead>
              <tbody>
                {dias.map((dia) => {
                  const deEse = porDia.get(dia) ?? [];
                  const finde = esFinDeSemana(dia);
                  const abiertoAca = abierto === dia;
                  const detalle = detalles[dia];
                  return (
                    <Fragment key={dia}>
                      <tr data-dia={dia} onClick={() => void abrir(dia)} style={{ cursor: "pointer", background: abiertoAca ? T.paper : finde ? "transparent" : undefined }}>
                        <td style={{ ...td, fontWeight: 600, whiteSpace: "nowrap", color: finde ? T.faint : T.ink }}>{diaCorto(dia)}</td>
                        {encargados.map((e) => {
                          const tramos = tramosDe(deEse.filter((c) => esDe(c, e)));
                          return (
                            <td key={e.correo} style={td} data-celda={`${dia}|${e.correo}`}>
                              {tramos.length === 0 ? (
                                <span style={{ fontSize: 11.5, fontWeight: 700, color: finde ? T.faint : ROJO }}>{finde ? "—" : "Nada"}</span>
                              ) : (
                                tramos.map((t) => (
                                  <span key={t.marca} title={t.hojas.join(", ")} style={{ display: "inline-block", margin: "0 6px 4px 0", padding: "2px 8px", borderRadius: 999, fontSize: 11.5, fontWeight: 600, color: VERDE, background: T_VERDE }}>
                                    {t.reconstruido ? "◌ " : ""}{t.marca}: {t.datos} · {t.desde}{t.desde !== t.hasta ? `–${t.hasta}` : ""}
                                  </span>
                                ))
                              )}
                            </td>
                          );
                        })}
                        <td style={{ ...td, fontSize: 12, color: T.muted }}>{otrasPersonas(deEse, encargados).join(", ") || ""}</td>
                        <td style={{ ...td, textAlign: "right", color: T.faint }}>{abiertoAca ? "▾" : "▸"}</td>
                      </tr>
                      {abiertoAca && (
                        <tr>
                          <td colSpan={encargados.length + 3} style={{ ...td, background: T.paper, padding: 14 }} data-detalle-dia={dia}>
                            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10 }}>
                              <strong style={{ fontSize: 14 }}>{diaLargo(dia)}</strong>
                              <span style={{ flex: 1 }} />
                              <button type="button" data-pdf-dia={dia} onClick={(ev) => { ev.stopPropagation(); void pdfDia(dia); }} disabled={haciendoPdf != null} style={boton(accent, true)}>
                                {haciendoPdf === dia ? "Armando PDF…" : "Descargar PDF del día"}
                              </button>
                            </div>

                            {deEse.length === 0 ? (
                              <p style={{ margin: "0 0 12px", fontSize: 12.5, color: ROJO, fontWeight: 600 }}>Nadie guardó nada en el Tablero este día.</p>
                            ) : (
                              <table style={{ width: "100%", borderCollapse: "collapse", marginBottom: 14, background: T.surface }}>
                                <thead>
                                  <tr>{["Hora", "Persona", "Marca", "Hoja", "Dato", "Valor", "Antes"].map((h) => <th key={h} style={th}>{h}</th>)}</tr>
                                </thead>
                                <tbody>
                                  {deEse.map((c, i) => (
                                    <tr key={i} data-guardado>
                                      <td style={{ ...td, whiteSpace: "nowrap" }}>{c.reconstruido ? "◌ " : ""}{horaDe(c.en)}</td>
                                      <td style={td}>{c.persona}</td>
                                      <td style={td}>{c.marca}</td>
                                      <td style={td}>{c.hoja}</td>
                                      <td style={td}>{nombreDelCampo(c)}{c.contexto ? <span style={{ color: T.faint }}> · {c.contexto}</span> : null}</td>
                                      <td style={{ ...td, fontWeight: 600 }}>{c.accion === "borro" ? "Borrado" : valorLegible(c, c.valor)}</td>
                                      <td style={{ ...td, color: T.faint }}>{c.anterior == null ? "—" : valorLegible(c, c.anterior)}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            )}

                            {(() => {
                              const avisos = avisosDelDia(deEse, todos, encargados, marcas, dia);
                              return avisos.length ? (
                                <div data-avisos style={{ marginBottom: 14 }}>
                                  {avisos.map((a, i) => (
                                    <p key={i} style={{ margin: "0 0 6px", padding: "8px 10px", fontSize: 12.5, color: ROJO, background: T_ROJO, borderLeft: `3px solid ${ROJO}`, borderRadius: 4 }}>{a}</p>
                                  ))}
                                </div>
                              ) : null;
                            })()}

                            {!detalle && <p style={{ fontSize: 12, color: T.muted }}>Leyendo lo que sigue sin llenar y los indicadores…</p>}
                            {detalle && !detalle.ok && <p style={{ fontSize: 12, color: ROJO }}>{detalle.error}</p>}
                            {detalle?.ok && (
                              <div style={{ display: "grid", gridTemplateColumns: `repeat(${Math.max(detalle.marcas.length, 1)}, minmax(0, 1fr))`, gap: 12 }}>
                                {detalle.marcas.map((m) => (
                                  <div key={m.nombre} data-detalle-marca={m.nombre} style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: 8, padding: 10 }}>
                                    <strong style={{ fontSize: 13 }}>{m.nombre}</strong>
                                    {m.error && <p style={{ fontSize: 12, color: ROJO }}>{m.error}</p>}
                                    {m.pendientes.length > 0 && (
                                      <>
                                        <div style={{ fontSize: 11, fontWeight: 700, color: T.faint, margin: "8px 0 4px" }}>LO QUE SIGUE SIN LLENAR</div>
                                        {m.pendientes.map((p) => (
                                          <div key={p.hoja} style={{ display: "flex", gap: 8, fontSize: 12, lineHeight: 1.5 }}>
                                            <span style={{ flex: 1 }}>{p.hoja} <span style={{ color: T.faint }}>· {p.detalle}</span></span>
                                            <strong style={{ color: p.estado === "Llenado" ? VERDE : p.estado === "Sin llenar" ? ROJO : T.muted, whiteSpace: "nowrap" }}>{p.estado}</strong>
                                          </div>
                                        ))}
                                      </>
                                    )}
                                    {m.indicadores.length > 0 && (
                                      <>
                                        <div style={{ fontSize: 11, fontWeight: 700, color: T.faint, margin: "10px 0 4px" }}>INDICADORES DEL MES A ESTE DÍA</div>
                                        <table style={{ width: "100%", borderCollapse: "collapse" }}>
                                          <tbody>
                                            {m.indicadores.map((k) => (
                                              <tr key={k.nombre}>
                                                <td style={{ ...td, padding: "4px 6px", fontSize: 11.5 }}>{k.nombre}</td>
                                                <td style={{ ...td, padding: "4px 6px", fontSize: 11.5, textAlign: "right", fontWeight: 600 }}>{formato(k.formato, k.real)}</td>
                                                <td style={{ ...td, padding: "4px 6px", fontSize: 11.5, textAlign: "right", color: T.faint }}>{k.meta == null ? "" : `meta ${formato(k.formato, k.meta)}`}</td>
                                                <td style={{ ...td, padding: "4px 6px", fontSize: 11, fontWeight: 700, color: k.estado === "Cumple" ? VERDE : k.estado === "No cumple" ? ROJO : T.muted, whiteSpace: "nowrap" }}>{k.estado ?? (k.meta != null ? "Sin dato" : "Sin meta")}</td>
                                              </tr>
                                            ))}
                                          </tbody>
                                        </table>
                                      </>
                                    )}
                                  </div>
                                ))}
                              </div>
                            )}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

function formato(f: string, n: number | null): string {
  if (n == null) return "—";
  if (f === "dinero") return `$${n.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
  if (f === "porcentaje") return `${(n * 100).toLocaleString("en-US", { maximumFractionDigits: 1 })} %`;
  if (f === "decimal") return n.toLocaleString("en-US", { maximumFractionDigits: 2 });
  return n.toLocaleString("en-US", { maximumFractionDigits: 0 });
}
