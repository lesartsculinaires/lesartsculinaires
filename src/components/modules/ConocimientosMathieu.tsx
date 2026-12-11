"use client";

/**
 * «Conocimientos de Mathieu»: lo que sabe el agente, visible y corregible desde
 * el CRM, sin pedírselo a nadie (11/12/2026, LAC).
 *
 * Tres pestañas:
 *
 *   Pendientes de aprobación   Lo que el aprendizaje diario (7:43 am) encontró
 *                              y no se anima a usar solo —promociones,
 *                              descuentos, datos que no coinciden—, con la
 *                              razón. Se edita el texto y se aprueba o rechaza.
 *                              Lo aprobado Mathieu lo ofrece tal cual, aunque
 *                              sus reglas generales digan que no ofrezca
 *                              promociones.
 *   Aprendido cada día         Lo que aprende de las asesoras, por fecha.
 *   Todos los conocimientos    Buscar, editar, activar o desactivar cualquier
 *                              tema y crear temas nuevos.
 *
 * Lo ven los administradores y los entrenadores del agente —los mismos de
 * «Entrenamiento Mathieu»—; la base lo decide. Se abre desde la fila fija del
 * Inbox, igual que el entrenamiento.
 */
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";

import {
  guardarConocimiento,
  listarConocimientos,
  listarPendientes,
  resolverPendiente,
} from "@/app/conocimientos-actions";
import { leerDiario, type Conocimiento, type Pendiente } from "@/lib/agente/conocimientos";
import { enSalvador } from "@/lib/format";
import { useT } from "@/lib/i18n/idioma";
import { T } from "@/lib/theme";
import { MORADO } from "@/components/modules/EntrenamientoMathieu";

type Pestana = "pendientes" | "diario" | "todos";

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
/** «jueves 11 de diciembre de 2026». */
const fechaLarga = (iso: string) => {
  const [a, m, d] = iso.split("-").map(Number);
  const dia = new Date(Date.UTC(a, m - 1, d)).getUTCDay();
  return `${DIAS[dia]} ${d} de ${MESES[m - 1]} de ${a}`;
};
const mayuscula = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const cuando = (iso: string) =>
  iso ? enSalvador(new Date(iso), { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "";
/** Para buscar sin que importen acentos ni mayúsculas. */
const plano = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

const ESTADO: Record<Pendiente["estado"], { texto: string; fondo: string; color: string }> = {
  pendiente: { texto: "Pendiente", fondo: "#FFF4DB", color: "#7A4B00" },
  aprobado: { texto: "Aprobado · Mathieu ya lo usa", fondo: "#E8F6EE", color: "#14532D" },
  rechazado: { texto: "Rechazado", fondo: "#EEF0F4", color: "#5B6478" },
};

export function ConocimientosMathieu({ onVolver, onCambio }: { onVolver: () => void; onCambio: () => void }) {
  const t = useT();
  const [pestana, setPestana] = useState<Pestana>("pendientes");
  const [temas, setTemas] = useState<Conocimiento[] | null>(null);
  const [pendientes, setPendientes] = useState<Pendiente[] | null>(null);
  const [verRevisados, setVerRevisados] = useState(false);
  const [aviso, setAviso] = useState<{ ok: boolean; texto: string } | null>(null);
  /** El tema abierto para editar en «Todos»; "nuevo" para uno que no existe. */
  const [abierto, setAbierto] = useState<number | "nuevo" | null>(null);

  const cargar = useCallback(async () => {
    const [k, p] = await Promise.all([listarConocimientos(), listarPendientes(verRevisados ? null : "pendiente")]);
    if (k.error || p.error) setAviso({ ok: false, texto: k.error ?? p.error ?? "" });
    setTemas(k.temas);
    setPendientes(p.pendientes);
  }, [verRevisados]);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  const diario = useMemo(() => temas?.find((k) => k.diario) ?? null, [temas]);
  const porAprobar = (pendientes ?? []).filter((p) => p.estado === "pendiente").length;

  const pastilla = (activa: boolean): CSSProperties => ({
    height: 30,
    padding: "0 12px",
    borderRadius: 15,
    fontSize: 12.5,
    fontWeight: activa ? 600 : 400,
    border: activa ? "none" : `1px solid ${T.border}`,
    background: activa ? MORADO.fuerte : T.surface,
    color: activa ? "#fff" : T.ink,
    cursor: "pointer",
  });

  const listo = (texto: string) => {
    setAviso({ ok: true, texto });
    onCambio();
    void cargar();
  };

  return (
    <div data-conocimientos style={{ display: "flex", flexDirection: "column", gap: 12, minHeight: 480 }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, justifyContent: "space-between", alignItems: "center" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
          <button type="button" onClick={onVolver} data-volver-inbox style={{ ...pastilla(false), display: "flex", alignItems: "center", gap: 6 }}>
            ← {t("Volver al Inbox")}
          </button>
          <div style={{ minWidth: 0 }}>
            <p style={{ margin: 0, fontSize: 15, fontWeight: 700, color: T.ink }}>📚 {t("Conocimientos de Mathieu")}</p>
            <p style={{ margin: 0, fontSize: 11.5, color: T.muted }}>
              {t("Lo que Mathieu sabe y usa con los clientes. Lo que se aprueba o se guarda aquí lo usa desde su próximo mensaje.")}
            </p>
          </div>
        </div>
        <div role="tablist" style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <button type="button" role="tab" aria-selected={pestana === "pendientes"} data-pestana-con="pendientes" onClick={() => setPestana("pendientes")} style={pastilla(pestana === "pendientes")}>
            {t("Pendientes de aprobación")}
            {porAprobar > 0 && ` · ${porAprobar}`}
          </button>
          <button type="button" role="tab" aria-selected={pestana === "diario"} data-pestana-con="diario" onClick={() => setPestana("diario")} style={pastilla(pestana === "diario")}>
            {t("Aprendido cada día")}
          </button>
          <button type="button" role="tab" aria-selected={pestana === "todos"} data-pestana-con="todos" onClick={() => setPestana("todos")} style={pastilla(pestana === "todos")}>
            {t("Todos los conocimientos")}
            {temas && ` · ${temas.length}`}
          </button>
        </div>
      </div>

      {aviso && (
        <p
          role={aviso.ok ? "status" : "alert"}
          data-aviso-con={aviso.ok ? "ok" : "error"}
          style={{ margin: 0, padding: "8px 12px", borderRadius: 8, fontSize: 12.5, background: aviso.ok ? "#E8F6EE" : "#FAE8E6", color: aviso.ok ? "#14532D" : "#9E2F29" }}
        >
          {aviso.texto}
        </p>
      )}

      {(temas == null || pendientes == null) && <p style={{ margin: 0, fontSize: 13, color: T.muted }}>{t("Cargando…")}</p>}

      {pestana === "pendientes" && pendientes && (
        <section data-seccion-con="pendientes" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12.5, color: T.muted }}>
            <input type="checkbox" checked={verRevisados} onChange={(e) => setVerRevisados(e.target.checked)} data-ver-revisados />
            {t("Mostrar también los ya aprobados y rechazados")}
          </label>
          {pendientes.length === 0 ? (
            <p data-sin-pendientes style={{ margin: 0, padding: 16, borderRadius: 10, background: T.surface, border: `1px solid ${T.border}`, fontSize: 13, color: T.muted }}>
              {t("No hay nada esperando aprobación. El aprendizaje diario de las 7:43 am deja aquí lo que necesite tu visto bueno.")}
            </p>
          ) : (
            pendientes.map((p) => <TarjetaPendiente key={p.id} p={p} onListo={listo} onError={(e) => setAviso({ ok: false, texto: e })} />)
          )}
        </section>
      )}

      {pestana === "diario" && temas && (
        <Diario
          tema={diario}
          onEditar={() => {
            if (!diario) return;
            setAbierto(diario.id);
            setPestana("todos");
          }}
        />
      )}

      {pestana === "todos" && temas && (
        <Todos
          temas={temas}
          abierto={abierto}
          setAbierto={setAbierto}
          onListo={listo}
          onError={(e) => setAviso({ ok: false, texto: e })}
        />
      )}
    </div>
  );
}

const caja: CSSProperties = {
  background: T.surface,
  border: `1px solid ${T.border}`,
  borderRadius: 10,
  padding: 14,
  display: "flex",
  flexDirection: "column",
  gap: 8,
};
const area: CSSProperties = {
  width: "100%",
  boxSizing: "border-box",
  padding: "8px 10px",
  border: `1px solid ${T.border}`,
  borderRadius: 8,
  fontSize: 13,
  lineHeight: 1.5,
  fontFamily: "inherit",
  color: T.ink,
  background: T.surface,
  resize: "vertical",
};
const boton = (fondo: string, color = "#fff", borde?: string): CSSProperties => ({
  height: 32,
  padding: "0 14px",
  borderRadius: 8,
  fontSize: 12.5,
  fontWeight: 600,
  border: borde ? `1px solid ${borde}` : "none",
  background: fondo,
  color,
  cursor: "pointer",
});

function TarjetaPendiente({ p, onListo, onError }: { p: Pendiente; onListo: (t: string) => void; onError: (e: string) => void }) {
  const t = useT();
  const [texto, setTexto] = useState(p.contenido);
  const [guardando, setGuardando] = useState<null | "aprobar" | "rechazar">(null);
  const est = ESTADO[p.estado];
  const abierto = p.estado === "pendiente";

  const resolver = async (aprobar: boolean) => {
    if (!texto.trim()) return onError(t("El texto no puede quedar vacío."));
    if (!aprobar && !window.confirm(t("¿Rechazar esta propuesta? Mathieu no la va a usar."))) return;
    setGuardando(aprobar ? "aprobar" : "rechazar");
    const r = await resolverPendiente(p.id, aprobar, texto);
    setGuardando(null);
    if (!r.ok) return onError(r.error ?? t("No se pudo guardar."));
    onListo(aprobar ? t("Aprobado: Mathieu lo ofrece desde su próximo mensaje.") : t("Rechazado: Mathieu no lo va a usar."));
  };

  return (
    <article data-pendiente={p.id} data-estado={p.estado} style={caja}>
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: 8, alignItems: "center" }}>
        <span style={{ fontSize: 14, fontWeight: 700, color: T.ink }}>{p.tema}</span>
        <span style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 11.5, color: T.muted }}>
          {fechaLarga(p.fecha)}
          <span style={{ fontSize: 11, fontWeight: 600, padding: "2px 8px", borderRadius: 9, background: est.fondo, color: est.color }}>{t(est.texto)}</span>
        </span>
      </div>
      {p.razon && (
        <div data-razon style={{ padding: "8px 10px", borderRadius: 8, background: "#FFF4DB", color: "#5C3A00", fontSize: 12.5, lineHeight: 1.45 }}>
          <b>{t("Por qué necesita aprobación")}:</b> {p.razon}
        </div>
      )}
      {abierto ? (
        <>
          <span style={{ fontSize: 11.5, color: T.muted }}>{t("Lo que Mathieu va a usar (puedes corregirlo antes de aprobar):")}</span>
          <textarea value={texto} onChange={(e) => setTexto(e.target.value)} rows={Math.min(10, Math.max(3, texto.split("\n").length + 1))} style={area} data-texto-pendiente />
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button type="button" data-aprobar onClick={() => void resolver(true)} disabled={guardando != null} style={boton("#1F8A52")}>
              {guardando === "aprobar" ? t("Aprobando…") : t("Aprobar")}
            </button>
            <button type="button" data-rechazar onClick={() => void resolver(false)} disabled={guardando != null} style={boton(T.surface, "#9E2F29", "#E3B7B2")}>
              {guardando === "rechazar" ? t("Rechazando…") : t("Rechazar")}
            </button>
          </div>
        </>
      ) : (
        <p style={{ margin: 0, fontSize: 13, color: T.ink, whiteSpace: "pre-wrap", lineHeight: 1.5 }}>
          {p.contenido}
          {p.revisadoEn && <span style={{ display: "block", marginTop: 4, fontSize: 11, color: T.muted }}>{t("Revisado")} {cuando(p.revisadoEn)}</span>}
        </p>
      )}
    </article>
  );
}

function Diario({ tema, onEditar }: { tema: Conocimiento | null; onEditar: () => void }) {
  const t = useT();
  const { presentacion, dias } = useMemo(() => leerDiario(tema?.contenido ?? ""), [tema]);

  if (!tema) {
    return (
      <p style={{ margin: 0, padding: 16, borderRadius: 10, background: T.surface, border: `1px solid ${T.border}`, fontSize: 13, color: T.muted }}>
        {t("Todavía no hay aprendizaje diario.")}
      </p>
    );
  }

  return (
    <section data-seccion-con="diario" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: 8, alignItems: "center" }}>
        <p style={{ margin: 0, fontSize: 12, color: T.muted, maxWidth: 760 }}>
          {presentacion || t("Lo que Mathieu aprende cada día de los chats que atienden las asesoras.")}
          {!tema.activo && <b style={{ color: "#9E2F29" }}> {t("(Desactivado: Mathieu no lo está usando.)")}</b>}
        </p>
        <button type="button" data-editar-diario onClick={onEditar} style={boton(T.surface, MORADO.texto, MORADO.borde)}>
          ✏️ {t("Editar este texto")}
        </button>
      </div>
      {dias.length === 0 && <p style={{ margin: 0, fontSize: 13, color: T.muted }}>{t("Todavía no aprendió nada por fecha.")}</p>}
      {dias.map((d) => (
        <article key={d.fecha} data-dia={d.fecha} style={caja}>
          <span style={{ fontSize: 13.5, fontWeight: 700, color: T.ink }}>{mayuscula(fechaLarga(d.fecha))}</span>
          <ul style={{ margin: 0, paddingLeft: 18, display: "flex", flexDirection: "column", gap: 6 }}>
            {d.puntos.map((p, i) => (
              <li key={i} data-punto={p.aprobado ? "aprobado" : "aprendido"} style={{ fontSize: 13, lineHeight: 1.5, color: T.ink, whiteSpace: "pre-wrap" }}>
                {p.aprobado && (
                  <span style={{ fontSize: 10.5, fontWeight: 700, padding: "1px 7px", borderRadius: 8, background: "#E8F6EE", color: "#14532D", marginRight: 6 }}>
                    {t("Aprobado")}
                  </span>
                )}
                {p.texto}
              </li>
            ))}
          </ul>
        </article>
      ))}
    </section>
  );
}

function Todos({
  temas,
  abierto,
  setAbierto,
  onListo,
  onError,
}: {
  temas: Conocimiento[];
  abierto: number | "nuevo" | null;
  setAbierto: (v: number | "nuevo" | null) => void;
  onListo: (t: string) => void;
  onError: (e: string) => void;
}) {
  const t = useT();
  const [buscar, setBuscar] = useState("");
  const [conApagados, setConApagados] = useState(false);

  const lista = useMemo(() => {
    const q = plano(buscar.trim());
    return temas.filter(
      (k) => (conApagados || k.activo || k.id === abierto) && (!q || plano(k.tema).includes(q) || plano(k.contenido).includes(q)),
    );
  }, [temas, buscar, conApagados, abierto]);
  const apagados = temas.filter((k) => !k.activo).length;

  const cambiarActivo = async (k: Conocimiento) => {
    const r = await guardarConocimiento(k.id, k.tema, k.contenido, !k.activo);
    if (r.error) return onError(r.error);
    onListo(k.activo ? t("Desactivado: Mathieu deja de usarlo.") : t("Activado: Mathieu lo usa desde su próximo mensaje."));
  };

  return (
    <section data-seccion-con="todos" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
        <input
          type="search"
          value={buscar}
          onChange={(e) => setBuscar(e.target.value)}
          placeholder={t("Buscar un tema o una palabra…")}
          data-buscar-con
          style={{ ...area, width: "min(420px, 100%)", resize: undefined, height: 34 }}
        />
        <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12.5, color: T.muted }}>
          <input type="checkbox" checked={conApagados} onChange={(e) => setConApagados(e.target.checked)} data-con-apagados />
          {t("Mostrar desactivados")} ({apagados})
        </label>
        <button type="button" data-nuevo-tema onClick={() => setAbierto("nuevo")} style={{ ...boton(MORADO.fuerte), marginLeft: "auto" }}>
          + {t("Nuevo tema")}
        </button>
      </div>

      {abierto === "nuevo" && (
        <Editor
          k={null}
          onCerrar={() => setAbierto(null)}
          onListo={(texto) => {
            setAbierto(null);
            onListo(texto);
          }}
          onError={onError}
        />
      )}

      {lista.length === 0 && <p style={{ margin: 0, fontSize: 13, color: T.muted }}>{t("Ningún tema coincide con la búsqueda.")}</p>}

      {lista.map((k) =>
        abierto === k.id ? (
          <Editor
            key={k.id}
            k={k}
            onCerrar={() => setAbierto(null)}
            onListo={(texto) => {
              setAbierto(null);
              onListo(texto);
            }}
            onError={onError}
          />
        ) : (
          <article key={k.id} data-tema={k.id} data-activo={k.activo} style={{ ...caja, opacity: k.activo ? 1 : 0.6 }}>
            <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: 8, alignItems: "center" }}>
              <span style={{ fontSize: 13.5, fontWeight: 700, color: T.ink }}>
                {k.tema}
                {k.diario && <span style={{ marginLeft: 8, fontSize: 10.5, fontWeight: 600, padding: "1px 7px", borderRadius: 8, background: MORADO.fondo, color: MORADO.texto }}>{t("aprendizaje diario")}</span>}
              </span>
              <span style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <span style={{ fontSize: 11, color: T.muted }}>{cuando(k.actualizadoEn)}</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={k.activo}
                  data-activar={k.id}
                  onClick={() => void cambiarActivo(k)}
                  title={k.activo ? t("Mathieu lo usa. Clic para desactivar.") : t("Mathieu no lo usa. Clic para activar.")}
                  style={boton(k.activo ? "#E8F6EE" : "#EEF0F4", k.activo ? "#14532D" : "#5B6478")}
                >
                  {k.activo ? t("Activo") : t("Desactivado")}
                </button>
                <button type="button" data-editar={k.id} onClick={() => setAbierto(k.id)} style={boton(T.surface, MORADO.texto, MORADO.borde)}>
                  {t("Editar")}
                </button>
              </span>
            </div>
            <p style={{ margin: 0, fontSize: 12.5, color: T.muted, whiteSpace: "pre-wrap", lineHeight: 1.45, maxHeight: 64, overflow: "hidden" }}>
              {k.contenido}
            </p>
          </article>
        ),
      )}
    </section>
  );
}

function Editor({
  k,
  onCerrar,
  onListo,
  onError,
}: {
  k: Conocimiento | null;
  onCerrar: () => void;
  onListo: (t: string) => void;
  onError: (e: string) => void;
}) {
  const t = useT();
  const [tema, setTema] = useState(k?.tema ?? "");
  const [contenido, setContenido] = useState(k?.contenido ?? "");
  const [activo, setActivo] = useState(k?.activo ?? true);
  const [guardando, setGuardando] = useState(false);
  const cambio = !k || tema !== k.tema || contenido !== k.contenido || activo !== k.activo;

  const guardar = async () => {
    if (!tema.trim() || !contenido.trim()) return onError(t("El tema y el contenido son obligatorios."));
    setGuardando(true);
    const r = await guardarConocimiento(k?.id ?? null, tema, contenido, activo);
    setGuardando(false);
    if (r.error) return onError(r.error);
    onListo(k ? t("Guardado: Mathieu lo usa desde su próximo mensaje.") : t("Tema creado: Mathieu lo usa desde su próximo mensaje."));
  };

  return (
    <article data-editor={k?.id ?? "nuevo"} style={{ ...caja, borderColor: MORADO.borde, boxShadow: `inset 4px 0 0 ${MORADO.fuerte}` }}>
      <span style={{ fontSize: 12, fontWeight: 700, color: MORADO.texto }}>{k ? t("Editar tema") : t("Nuevo tema")}</span>
      <input value={tema} onChange={(e) => setTema(e.target.value)} placeholder={t("Nombre del tema")} data-editor-tema style={{ ...area, resize: undefined, height: 34, fontWeight: 600 }} />
      <textarea
        value={contenido}
        onChange={(e) => setContenido(e.target.value)}
        placeholder={t("Lo que Mathieu tiene que saber sobre este tema…")}
        rows={Math.min(24, Math.max(6, contenido.split("\n").length + 1))}
        data-editor-contenido
        style={area}
      />
      <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12.5, color: T.ink }}>
        <input type="checkbox" checked={activo} onChange={(e) => setActivo(e.target.checked)} data-editor-activo />
        {t("Activo (Mathieu lo usa con los clientes)")}
      </label>
      <div style={{ display: "flex", gap: 8 }}>
        <button type="button" data-guardar-tema onClick={() => void guardar()} disabled={guardando || !cambio} style={{ ...boton(MORADO.fuerte), opacity: guardando || !cambio ? 0.6 : 1 }}>
          {guardando ? t("Guardando…") : t("Guardar")}
        </button>
        <button type="button" data-cancelar-tema onClick={onCerrar} disabled={guardando} style={boton(T.surface, T.ink, T.border)}>
          {t("Cancelar")}
        </button>
      </div>
    </article>
  );
}
