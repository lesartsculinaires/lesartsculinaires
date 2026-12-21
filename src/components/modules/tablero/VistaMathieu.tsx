/**
 * El panel de Mathieu, el agente IA: cuántos mensajes contestó, en cuántos
 * chats, cuántas alertas dejó al equipo, y los cambios de respuesta que se le
 * hicieron para entrenarlo (27/11/2026).
 *
 * Sólo dibuja: los datos llegan armados (`MetricasMathieu`). El mismo archivo
 * vive en el CRM (Dashboard) y en el sitio de Dirección: si se cambia uno, se
 * cambia el otro.
 */
import type { ReactNode } from "react";

import { mensajesPorChat, type MetricasMathieu } from "@/lib/agente/metricas";

const VERDE = "#1F8A52";
const MORADO = "#5B3FC4";
const MORADO_FONDO = "#EEEBFB";
const AZUL = "#0B2257";
const TINTA = "var(--crm-ink, #141826)";
const SUAVE = "var(--crm-muted, #5B6478)";
const TENUE = "var(--crm-faint, #8A93A6)";
const BORDE = "var(--crm-border, #DADFE8)";
const PISTA = "var(--crm-paper, #EEF1F6)";
const SUPERFICIE = "var(--crm-surface, #FFFFFF)";

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const CORTOS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const nombreDeMes = (mes: string) => `${MESES[Number(mes.slice(5, 7)) - 1]} ${mes.slice(0, 4)}`;
const diaCorto = (iso: string) => `${Number(iso.slice(8, 10))} ${CORTOS[Number(iso.slice(5, 7)) - 1]}`;
const cifra = (n: number) => n.toLocaleString("en-US");
const plural = (n: number, uno: string, varios: string) => `${cifra(n)} ${n === 1 ? uno : varios}`;
/** La semana cortada al mes, como en la proyección: «1 nov», «2 nov – 8 nov». */
const tramo = (lunes: string, mes: string) => {
  const sumar = (iso: string, d: number) => new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10) + d)).toISOString().slice(0, 10);
  const fin = sumar(new Date(Date.UTC(+mes.slice(0, 4), +mes.slice(5, 7), 1)).toISOString().slice(0, 10), -1);
  const a = lunes < mes ? mes : lunes;
  const b = sumar(lunes, 6) > fin ? fin : sumar(lunes, 6);
  return a === b ? diaCorto(a) : `${diaCorto(a)} – ${diaCorto(b)}`;
};
const detalle = (msj: number, chats: number, cambios: number) =>
  `${plural(msj, "msj", "msj")} · ${plural(chats, "chat", "chats")}${cambios ? ` · ${plural(cambios, "cambio", "cambios")}` : ""}`;
const cuando = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ""
    : d.toLocaleString("es-SV", { timeZone: "America/El_Salvador", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
};

function Dato({ titulo, valor, nota, dato }: { titulo: string; valor: string; nota?: string; dato: string }) {
  return (
    <div data-dato-mathieu={dato} style={{ padding: "12px 14px", borderRadius: 10, background: PISTA, display: "flex", flexDirection: "column", gap: 3 }}>
      <span style={{ fontSize: 11.5, color: SUAVE }}>{titulo}</span>
      <span style={{ fontSize: 24, fontWeight: 700, color: TINTA, lineHeight: 1.1 }}>{valor}</span>
      {nota && <span style={{ fontSize: 11, color: TENUE }}>{nota}</span>}
    </div>
  );
}

function Fila({ etiqueta, parte, texto, color }: { etiqueta: string; parte: number; texto: string; color: string }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(90px, 130px) 1fr minmax(120px, auto)", gap: 10, alignItems: "center" }}>
      <span style={{ fontSize: 12, color: SUAVE }}>{etiqueta}</span>
      <div style={{ height: 10, borderRadius: 5, background: PISTA, overflow: "hidden" }}>
        <div style={{ height: "100%", width: `${Math.max(0, Math.min(1, parte)) * 100}%`, background: color, borderRadius: 5 }} />
      </div>
      <span style={{ fontSize: 12, color: TINTA, textAlign: "right" }}>{texto}</span>
    </div>
  );
}

function Subtitulo({ children }: { children: ReactNode }) {
  return <h4 style={{ margin: "18px 0 8px", fontSize: 13, fontWeight: 700, color: TINTA }}>{children}</h4>;
}

export function VistaMathieu({
  m,
  cabecera,
  agente = "Mathieu, el agente IA",
  entrenamiento = "Entrenamiento Mathieu",
  marca = "LAC",
}: {
  m: MetricasMathieu;
  cabecera?: ReactNode;
  /** Cómo se nombra al agente en el título (Miranda en HC, 17/12/2026). */
  agente?: string;
  /** Cómo se llama su chat de entrenamiento en el Inbox. */
  entrenamiento?: string;
  /** Las siglas de la marca, para «los chats de LAC». */
  marca?: string;
}) {
  const maxSemana = Math.max(1, ...m.semanas.map((s) => s.mensajes));
  const maxMes = Math.max(1, ...m.meses.map((x) => x.mensajes));
  const porChat = mensajesPorChat(m);

  return (
    <section data-mathieu style={{ background: SUPERFICIE, border: `1px solid ${BORDE}`, borderRadius: 12, padding: 18 }}>
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: TINTA }}>🤖 {agente} · {nombreDeMes(m.mes)}</h3>
          <p style={{ margin: "2px 0 0", fontSize: 12, color: SUAVE }}>Lo que contestó en los chats de {marca} y lo que se le enseñó para mejorar sus respuestas.</p>
        </div>
        {cabecera}
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 10, marginTop: 14 }}>
        <Dato dato="mensajes" titulo="Mensajes que contestó" valor={cifra(m.mensajes)} />
        <Dato dato="chats" titulo="Chats que atendió" valor={cifra(m.chats)} nota={m.chats ? `${porChat} ${porChat === 1 ? "mensaje" : "mensajes"} por chat` : undefined} />
        <Dato dato="alertas" titulo="Alertas al equipo" valor={cifra(m.alertas)} nota="«el cliente necesita atención»" />
        <Dato dato="cambios" titulo="Cambios de respuesta" valor={cifra(m.cambios)} nota={`${plural(m.cambiosActivos, "activo", "activos")} en total`} />
      </div>

      <Subtitulo>Por semana</Subtitulo>
      <div data-mathieu-semanas style={{ display: "flex", flexDirection: "column", gap: 7 }}>
        {m.semanas.map((s) => (
          <Fila
            key={s.lunes}
            etiqueta={tramo(s.lunes, m.mes)}
            parte={s.mensajes / maxSemana}
            color={VERDE}
            texto={detalle(s.mensajes, s.chats, s.cambios)}
          />
        ))}
      </div>

      <Subtitulo>Últimos seis meses</Subtitulo>
      <div data-mathieu-meses style={{ display: "flex", flexDirection: "column", gap: 7 }}>
        {m.meses.map((x) => (
          <Fila
            key={x.mes}
            etiqueta={nombreDeMes(x.mes)}
            parte={x.mensajes / maxMes}
            color={AZUL}
            texto={detalle(x.mensajes, x.chats, x.cambios)}
          />
        ))}
      </div>

      <Subtitulo>Cambios de respuesta para entrenarlo</Subtitulo>
      {m.ultimos.length === 0 ? (
        <p style={{ margin: 0, fontSize: 12.5, color: SUAVE }}>
          Todavía no hay cambios. Se hacen en el Inbox, en «{entrenamiento}».
        </p>
      ) : (
        /*
         * COMPRIMIDO (21/12/2026). Cada cambio ocupa dos renglones —el título y
         * «antes → ahora» cortados en una línea— y se abre con un clic para
         * leerlo entero. Se ven los primeros cinco; el resto, en «Ver los N
         * anteriores». Antes cada cambio mostraba las dos respuestas completas
         * y la sección obligaba a bajar y bajar.
         *
         * Con <details> y no con estado de React: este archivo también se dibuja
         * en el sitio de Dirección, donde puede no haber JavaScript del CRM.
         */
        <div data-mathieu-cambios style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <style>{`
            [data-mathieu-cambios] details[data-cambio] > summary { list-style: none; cursor: pointer; }
            [data-mathieu-cambios] details[data-cambio] > summary::-webkit-details-marker { display: none; }
            [data-mathieu-cambios] details[data-cambio][open] .vista-previa { display: none; }
            [data-mathieu-cambios] details[data-cambio] .flecha { transition: transform 120ms ease; display: inline-block; }
            [data-mathieu-cambios] details[data-cambio][open] .flecha { transform: rotate(90deg); }
            [data-mathieu-cambios] details[data-cambio]:hover { border-color: ${MORADO}; }
          `}</style>
          {m.ultimos.slice(0, VISIBLES).map((c, i) => (
            <Cambio key={`${c.en}-${i}`} c={c} />
          ))}
          {m.ultimos.length > VISIBLES && (
            <details data-mathieu-mas style={{ marginTop: 2 }}>
              <summary style={{ cursor: "pointer", fontSize: 12, fontWeight: 600, color: MORADO, padding: "4px 2px" }}>
                Ver {m.ultimos.length - VISIBLES === 1 ? "el cambio anterior" : `los ${cifra(m.ultimos.length - VISIBLES)} cambios anteriores`}
              </summary>
              <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 6 }}>
                {m.ultimos.slice(VISIBLES).map((c, i) => (
                  <Cambio key={`${c.en}-mas-${i}`} c={c} />
                ))}
              </div>
            </details>
          )}
        </div>
      )}
    </section>
  );
}

/** Cuántos cambios se ven sin abrir «Ver los anteriores». */
const VISIBLES = 5;

const UNA_LINEA = { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 } as const;

/** Un cambio de respuesta: cerrado, dos renglones; abierto, las dos respuestas enteras. */
function Cambio({ c }: { c: MetricasMathieu["ultimos"][number] }) {
  return (
    <details data-cambio style={{ border: `1px solid ${BORDE}`, borderRadius: 9, padding: "8px 11px" }}>
      <summary style={{ display: "flex", flexDirection: "column", gap: 3 }}>
        <span style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12.5, color: TINTA, minWidth: 0 }}>
          <span className="flecha" aria-hidden style={{ color: TENUE, fontSize: 10 }}>▶</span>
          <b style={UNA_LINEA}>{c.situacion}</b>
          <span style={{ color: SUAVE, whiteSpace: "nowrap" }}>· {c.quien ?? "Equipo"} · {cuando(c.en)}</span>
          {c.estado === "desactivado" && (
            <span style={{ fontSize: 10.5, fontWeight: 600, padding: "1px 7px", borderRadius: 9, background: "#EEF0F4", color: "#5B6478", whiteSpace: "nowrap" }}>Desactivado</span>
          )}
        </span>
        <span className="vista-previa" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, paddingLeft: 16, fontSize: 11.5, minWidth: 0 }}>
          <span style={{ ...UNA_LINEA, color: SUAVE }}>
            <b style={{ color: AZUL, fontWeight: 600 }}>Antes:</b> {c.textoAgente}
          </span>
          <span style={{ ...UNA_LINEA, color: TINTA }}>
            <b style={{ color: MORADO, fontWeight: 600 }}>Ahora:</b> {c.respuestaDeseada}
          </span>
        </span>
      </summary>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 8, marginTop: 8 }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
          <span style={{ fontSize: 10.5, fontWeight: 600, color: SUAVE, letterSpacing: "0.04em" }}>ANTES CONTESTABA</span>
          <span style={{ padding: "7px 10px", borderRadius: 8, background: AZUL, color: "#fff", fontSize: 12, lineHeight: 1.45, whiteSpace: "pre-wrap" }}>{c.textoAgente}</span>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
          <span style={{ fontSize: 10.5, fontWeight: 600, color: MORADO, letterSpacing: "0.04em" }}>AHORA DEBE CONTESTAR</span>
          <span style={{ padding: "7px 10px", borderRadius: 8, background: MORADO_FONDO, color: TINTA, fontSize: 12, lineHeight: 1.45, whiteSpace: "pre-wrap" }}>{c.respuestaDeseada}</span>
        </div>
      </div>
    </details>
  );
}
