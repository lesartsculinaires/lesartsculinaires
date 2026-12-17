"use client";

import { useEffect, useState, type CSSProperties } from "react";

import { IconoDeCanal } from "@/components/IconoDeCanal";
import { refrescarNombresMeta } from "@/app/meta-nombres-actions";
import { cuentasDeLaBandeja } from "@/app/conexiones-actions";
import { CANALES, CAPACIDADES, COMO_SE_DICE, canalDe, type Canal } from "@/lib/canales";
import { T, tinte } from "@/lib/theme";
import { useT } from "@/lib/i18n/idioma";

/** La clave de la sección «Académico» entre las de los canales. */
export const CLAVE_ACADEMICO = "academico";

/**
 * La fila para cambiar de red social, arriba de los hilos.
 *
 * ============================================================================
 * POR QUÉ SE VEN LOS QUE TODAVÍA NO ANDAN
 * ============================================================================
 *
 * Podrían mostrarse sólo los conectados y aparecer los demás el día que se
 * enchufen. Se hizo al revés, y a propósito:
 *
 *   PORQUE ES LA PREGUNTA QUE SE HACE      «¿Se puede contestar el Instagram
 *                                          desde acá?» tiene que tener una
 *                                          respuesta en la pantalla, no en una
 *                                          conversación. Y la respuesta —qué
 *                                          falta y quién lo tiene que hacer—
 *                                          está a un clic.
 *
 *   PORQUE NO SON TODOS IGUALES            Instagram y Messenger se conectan en
 *                                          el mismo panel de Meta donde ya está
 *                                          WhatsApp. TikTok no: hay que ser un
 *                                          socio aprobado por ellos. Verlos
 *                                          juntos con esa diferencia escrita
 *                                          evita planificar sobre algo que no
 *                                          depende de nosotros.
 *
 * Lo que NO se hace es dejarlos apagados sin explicación. Una pestaña que no
 * responde y no dice por qué es peor que no tenerla.
 *
 * ============================================================================
 * Y POR QUÉ LA FILA APARECE IGUAL CON UN SOLO CANAL
 * ============================================================================
 *
 * Hoy todas las conversaciones son de WhatsApp, así que filtrar no sirve para
 * nada todavía. La fila está para lo otro: para que se vea el lugar que ya
 * tienen los demás, que es justamente lo que la escuela pidió dejar preparado.
 */
export function CanalesDeLaBandeja({
  /** Cuántos hilos hay por canal, para poder decirlo en la sección. */
  cuantos,
  /**
   * Cuántos están sin leer por canal.
   *
   * --------------------------------------------------------------------------
   * QUÉ CUENTA COMO «SIN LEER»
   * --------------------------------------------------------------------------
   *
   * Dos cosas, sumadas: los mensajes que entraron y nadie abrió —el contador
   * que sube solo con cada mensaje del cliente— y los hilos que una asesora
   * marcó a mano como no leídos para volver después.
   *
   * Se suman porque para quien atiende son lo mismo: «esto me falta ver».
   * Separarlas obligaría a explicar la diferencia en la pantalla para no ganar
   * ninguna decisión distinta.
   */
  sinLeer,
  abiertos,
  conectados,
  accent,
  onAlternar,
  academico = null,
}: {
  cuantos: Record<string, number>;
  sinLeer: Record<string, number>;
  /** Qué secciones están desplegadas. Vacío = se ve todo junto. */
  abiertos: ReadonlySet<string>;
  /**
   * Cuáles tienen sus credenciales puestas en el servidor.
   *
   * ==========================================================================
   * SON TRES ESTADOS, NO DOS
   * ==========================================================================
   *
   * Hasta ahora había «anda» y «no anda». Con Instagram apareció el del medio,
   * y es el que más confunde si no se dice:
   *
   *   NO ESTÁ HECHO      El CRM no sabe hablar ese canal. Messenger, TikTok.
   *                      Falta programarlo.
   *
   *   HECHO, SIN ENCHUFAR  El código está —webhook, envío, base— pero los
   *                      tokens todavía no se cargaron en el servidor. La
   *                      pestaña se enciende con el despliegue; los tokens los
   *                      pone una persona después.
   *
   *   ANDANDO            Las dos cosas.
   *
   * Sin el estado del medio, entre desplegar y cargar los tokens la pestaña
   * queda encendida y filtrando a una lista vacía, sin decir qué falta. Y lo
   * que falta —dos variables en Netlify— no se adivina mirando una lista
   * vacía.
   */
  conectados: Record<string, boolean>;
  accent: string;
  /** Despliega o repliega una sección. `null` = la de «Todos». */
  onAlternar: (clave: string | null) => void;
  /**
   * La sección «Académico»: los chats de las fichas marcadas como académicas
   * (28/10/2026). Null cuando no hay ninguna, y entonces no aparece.
   */
  academico?: { total: number; sinLeer: number } | null;
}) {
  /** Cuál se está mirando en la ficha de abajo. Null = ninguna abierta. */
  const t = useT();
  const [mirando, setMirando] = useState<string | null>(null);

  /*
   * La cuenta de la marca en cada red, junto a su nombre: «Instagram
   * @usuario», «Messenger Página» (17/12/2026). Pedido para los videos de la
   * revisión de Meta, y sirve igual a diario: en el CRM de las dos marcas
   * queda claro de qué cuenta son los chats. Se pide una vez al abrir la
   * bandeja; si no llega, la fila se ve como antes.
   */
  const [cuentas, setCuentas] = useState<Record<string, string | null>>({});
  const conInstagram = conectados.instagram !== false;
  const conMessenger = conectados.messenger !== false;
  useEffect(() => {
    if (!conInstagram && !conMessenger) return;
    let vigente = true;
    cuentasDeLaBandeja()
      .then((c) => {
        if (vigente) setCuentas(c);
      })
      .catch(() => {});
    return () => {
      vigente = false;
    };
  }, [conInstagram, conMessenger]);

  const total = Object.values(cuantos).reduce((a, b) => a + b, 0);
  const sinLeerTotal = Object.values(sinLeer).reduce((a, b) => a + b, 0);

  return (
    <div style={{ borderBottom: `1px solid ${T.border}` }}>
      {/*
        Una lista vertical, no una fila de pestañas.

        ========================================================================
        POR QUÉ CAMBIÓ
        ========================================================================

        Como fila de pestañas, los canales competían por el ancho con el
        buscador y el filtro de asesora, los contadores no entraban, y sobre
        todo no se leía como lo que son: las cuatro puertas por donde entra un
        cliente. En vertical cada una tiene lugar para su logotipo, su nombre y
        sus dos números, y la que está abierta se ve abierta.

        «Todos» va primero y es lo que se abre al entrar: la bandeja mezclada es
        como trabaja la escuela hoy —318 de 363 hilos son de WhatsApp— y separar
        por canal desde el arranque le cambiaría el día a las asesoras para
        resolver un problema que todavía no tienen.
      */}
      <div role="list" style={{ padding: "4px 0" }}>
        <Seccion
          nombre="Todos"
          clave={null}
          total={total}
          sinLeer={sinLeerTotal}
          abierta={abiertos.size === 0}
          accent={accent}
          onAlternar={() => onAlternar(null)}
        />

        {CANALES.map((c) => {
          // Sabe hablarlo, pero todavía no tiene con qué. Ver `conectados`.
          const faltaElToken = c.disponible && conectados[c.clave] === false;
          const usable = c.disponible && !faltaElToken;

          return (
            <Seccion
              key={c.clave}
              nombre={c.nombre}
              clave={c.clave}
              cuenta={usable ? (cuentas[c.clave] ?? null) : null}
              total={cuantos[c.clave] ?? 0}
              sinLeer={sinLeer[c.clave] ?? 0}
              abierta={abiertos.has(c.clave)}
              usable={usable}
              /*
                «Pronto» y «falta la llave» son dos esperas distintas, y quien
                las resuelve es distinto: «pronto» es trabajo de programación y
                no depende de la escuela; la llave es una variable en Netlify
                que la escuela sí puede cargar hoy. Decir lo mismo en los dos
                casos haría que nadie cargue nada, esperando algo que ya está
                listo.
              */
              nota={!c.disponible ? "pronto" : faltaElToken ? "falta la llave" : null}
              accent={accent}
              onAlternar={() => {
                // Un canal que no anda no despliega nada: lo que hace es
                // explicar qué le falta. Abrirlo mostraría una lista vacía, y
                // una lista vacía no dice por qué está vacía.
                if (usable) onAlternar(c.clave);
                setMirando(mirando === c.clave ? null : c.clave);
              }}
            />
          );
        })}

        {/*
          No es un canal: es el área académica, la de Sussy. Va acá porque es
          donde la escuela la pidió —«un filtro en los canales»— y porque se usa
          igual: se toca y la lista muestra sólo eso; se vuelve a tocar y vuelve
          a «Todos». Lo que la define es a quién está asignado el chat.
        */}
        {academico && (
          <Seccion
            nombre={t("🎓 Académico")}
            clave={CLAVE_ACADEMICO}
            total={academico.total}
            sinLeer={academico.sinLeer}
            abierta={abiertos.has(CLAVE_ACADEMICO)}
            accent={accent}
            onAlternar={() => onAlternar(CLAVE_ACADEMICO)}
          />
        )}
      </div>

      {mirando && (
        <Ficha
          canal={canalDe(mirando)}
          faltaElToken={conectados[mirando] === false && canalDe(mirando).disponible}
          onCerrar={() => setMirando(null)}
        />
      )}
    </div>
  );
}

/**
 * Una fila de la lista: el logotipo, el nombre y los dos números.
 *
 * ============================================================================
 * POR QUÉ SON DOS NÚMEROS Y NO UNO
 * ============================================================================
 *
 * «12/318» contesta dos preguntas distintas de un vistazo: cuánto hay pendiente
 * ahora —que es lo que decide a qué se sienta la asesora— y qué tan cargado
 * está ese canal en general, que es lo que la escuela mira para decidir dónde
 * pautar. Un solo número obligaría a elegir cuál de las dos se muestra.
 *
 * El de sin leer va primero y resaltado porque es el que se mira todo el día.
 * Cuando es cero desaparece en vez de mostrar «0/318»: un cero permanente en
 * cuatro filas es ruido que compite con el que sí importa.
 */
function Seccion({
  nombre,
  clave,
  total,
  sinLeer,
  abierta,
  usable = true,
  nota = null,
  cuenta = null,
  accent,
  onAlternar,
}: {
  nombre: string;
  /** La cuenta de la marca en esa red: «@usuario» o el nombre de la Página. */
  cuenta?: string | null;
  /** Null es la de «Todos». */
  clave: string | null;
  total: number;
  sinLeer: number;
  abierta: boolean;
  /** False en los que no se pueden usar todavía: no despliegan, explican. */
  usable?: boolean;
  /** «pronto» o «falta la llave». Null cuando el canal anda. */
  nota?: string | null;
  accent: string;
  onAlternar: () => void;
}) {
  const t = useT();
  return (
    <button
      type="button"
      role="listitem"
      onClick={onAlternar}
      data-canal-seccion={clave ?? "todos"}
      data-abierta={abierta ? "si" : "no"}
      title={
        nota === "falta la llave"
          ? `${t(nombre)}: ${t("listo en el CRM, falta cargar las credenciales")}`
          : nota === "pronto"
            ? `${t(nombre)}: ${t("todavía no está conectado")}`
            : abierta
              ? `${t("Replegar")} ${t(nombre)}`
              : `${t("Ver")} ${t(nombre)}`
      }
      style={{
        display: "flex",
        alignItems: "center",
        gap: 9,
        width: "100%",
        padding: "7px 12px",
        textAlign: "left",
        fontSize: 12.5,
        fontWeight: abierta ? 700 : 500,
        color: usable ? T.ink : T.faint,
        background: abierta ? tinte(accent, 7) : "transparent",
        // La línea de color a la izquierda es lo que hace que la sección
        // abierta se vea abierta sin tener que leer nada.
        borderLeft: `3px solid ${abierta ? accent : "transparent"}`,
        opacity: usable ? 1 : 0.75,
      }}
    >
      <span
        aria-hidden
        style={{
          width: 13,
          fontSize: 10,
          color: T.faint,
          transition: "none",
        }}
      >
        {abierta ? "▾" : "▸"}
      </span>

      {clave ? (
        <IconoDeCanal canal={clave} tamano={15} mono={!usable} />
      ) : (
        <span aria-hidden style={{ width: 15 }} />
      )}

      <span
        style={{
          flex: 1,
          minWidth: 0,
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
      >
        {t(nombre)}
        {cuenta && (
          <span
            data-cuenta-canal={clave ?? undefined}
            title={cuenta}
            style={{ marginLeft: 6, fontSize: 11.5, fontWeight: 500, color: T.muted }}
          >
            {cuenta}
          </span>
        )}
      </span>

      {nota && (
        <span
          style={{
            fontSize: 9.5,
            fontWeight: 600,
            color: nota === "falta la llave" ? "#8A7020" : T.faint,
          }}
        >
          {t(nota)}
        </span>
      )}

      {usable && total > 0 && (
        /*
         * El cero se muestra. Antes se escondía, y era peor.
         *
         * ----------------------------------------------------------------------
         * POR QUÉ CAMBIÓ
         * ----------------------------------------------------------------------
         *
         * La idea era que cuatro filas diciendo «0/…» fueran ruido compitiendo
         * con el número que sí importa, así que sin pendientes se mostraba sólo
         * el total. La escuela preguntó, mirando la pantalla:
         *
         *   «¿por qué sólo Instagram no aparece así como los demás?»
         *
         * Instagram decía «10» —diez hilos, ninguno pendiente— al lado de
         * WhatsApp diciendo «1/324». Y un «10» suelto se lee como diez
         * pendientes, que es exactamente lo contrario de lo que significa.
         *
         * Un número que se puede leer al revés es peor que un cero de más. Ahora
         * las cuatro filas tienen la misma forma y la posición de cada número
         * siempre quiere decir lo mismo; el cero va apagado para que no compita
         * con los que sí tienen algo esperando.
         */
        <span style={{ fontSize: 11, color: T.muted, fontVariantNumeric: "tabular-nums" }}>
          <strong
            style={{
              color: sinLeer > 0 ? accent : T.faint,
              fontWeight: sinLeer > 0 ? 700 : 400,
            }}
          >
            {sinLeer}
          </strong>
          <span style={{ color: T.faint }}>/</span>
          {total}
        </span>
      )}
    </button>
  );
}

/**
 * Qué se puede hacer en este canal, y qué le falta.
 *
 * Es la pantalla que contesta «¿por qué no puedo contestar el Instagram?» sin
 * que nadie tenga que preguntar. Y para el que ya anda sirve igual: dice
 * cuánto dura su ventana, que es el dato que más se olvida.
 */
function Ficha({
  canal,
  faltaElToken,
  onCerrar,
}: {
  canal: Canal;
  /** Está programado pero sin credenciales en el servidor. */
  faltaElToken: boolean;
  onCerrar: () => void;
}) {
  const t = useT();
  return (
    <div
      style={{
        padding: "10px 13px 12px",
        margin: "0 10px 10px",
        borderRadius: 9,
        background: T.paper,
        border: `1px solid ${T.border}`,
        borderLeft: `3px solid ${canal.color}`,
      }}
    >
      <div style={{ display: "flex", alignItems: "baseline", gap: 7 }}>
        <span style={{ fontSize: 13, fontWeight: 700, color: T.ink }}>{canal.nombre}</span>
        <span
          style={{
            fontSize: 11,
            color: faltaElToken ? "#8A7020" : canal.disponible ? "#2F6B4F" : T.faint,
          }}
        >
          {faltaElToken
            ? t("listo en el CRM, falta la llave")
            : canal.disponible
              ? t("conectado")
              : t("todavía no conectado")}
        </span>
        <span style={{ flex: 1 }} />
        <button
          type="button"
          onClick={onCerrar}
          aria-label={t("Cerrar")}
          style={{ fontSize: 14, color: T.faint, lineHeight: 1, padding: "0 3px" }}
        >
          ×
        </button>
      </div>

      {/*
        Qué falta, con el nombre exacto de lo que hay que cargar.

        Las variables se nombran acá y no se explican en un manual aparte
        porque es donde se hace la pregunta. No son secretas —son NOMBRES, no
        valores— y sin ellas el mensaje sería «falta configurar algo», que no
        le sirve a nadie.
      */}
      {faltaElToken && (
        <p style={{ margin: "7px 0 0", fontSize: 11.5, lineHeight: 1.55, color: "#6B5200" }}>
          {t("El CRM ya sabe recibir y contestar por acá: están el webhook, el envío y la base. Lo que falta es cargar las credenciales en el servidor —en Netlify,")}
          {" "}
          <strong>{VARIABLES[canal.clave] ?? t("las variables del canal")}</strong>{t("— y apuntar el webhook de Meta a")} <strong>{t("/api/")}{canal.clave}{t("/webhook")}</strong>.
        </p>
      )}

      {!faltaElToken && canal.falta && (
        <p style={{ margin: "7px 0 0", fontSize: 11.5, lineHeight: 1.55, color: "#6B5200" }}>
          {canal.falta}
        </p>
      )}

      <p style={{ margin: "8px 0 0", fontSize: 11.5, lineHeight: 1.55, color: T.muted }}>
        {canal.laVentana}
      </p>

      <ul
        style={{
          margin: "9px 0 0",
          padding: 0,
          listStyle: "none",
          display: "grid",
          gap: 2,
          fontSize: 11.5,
        }}
      >
        {CAPACIDADES.map((cap) => {
          const v = canal.puede[cap.clave];
          return (
            <li key={cap.clave} style={{ display: "flex", gap: 7 }}>
              <span
                aria-hidden
                style={{
                  width: 12,
                  flexShrink: 0,
                  color: v === "si" ? "#2F6B4F" : v === "no" ? "#9E2F29" : "#8A7020",
                }}
              >
                {v === "si" ? "✓" : v === "no" ? "×" : "?"}
              </span>
              <span style={{ color: T.muted }}>
                {cap.nombre}
                {v !== "si" && (
                  <span style={{ color: T.faint }}> — {COMO_SE_DICE[v]}</span>
                )}
              </span>
            </li>
          );
        })}
      </ul>

      {/*
        Las llamadas de Messenger: por qué no están y qué hay que pedir.

        ========================================================================
        POR QUÉ ESTO SE ESCRIBE EN LA PANTALLA
        ========================================================================

        Porque la pregunta ya se hizo —«poné el botón de llamar en Messenger»—
        y la respuesta no se puede deducir de nada visible: la API existe, el
        CRM sabría usarla, y aun así no se puede. Sin este cartel, la próxima
        persona que se lo pregunte vuelve a averiguarlo desde cero, o peor,
        alguien pone el botón y las asesoras descubren el límite con un cliente
        del otro lado esperando.

        Se nombra el error exacto de Meta a propósito: es lo que hay que
        mencionar al pedir la habilitación, y es lo que permite comprobar de un
        vistazo si ya la dieron.
      */}
      {canal.clave === "messenger" && canal.puede.llamadas === "pendiente" && (
        <div
          style={{
            margin: "9px 0 0",
            padding: "8px 10px",
            borderRadius: 7,
            background: "#FBF7EA",
            border: "1px solid #E8DCB8",
          }}
        >
          <p style={{ margin: 0, fontSize: 11.5, lineHeight: 1.55, color: "#6B5200" }}>
            <strong>{t("Llamadas:")}</strong> {t("Messenger sí tiene API de llamadas, y no es sólo el botón de llamar —tampoco se pueden")} <em>{t("atender")}</em> {t("las entrantes—. Las cinco acciones devuelven:")}
          </p>
          <p
            style={{
              margin: "5px 0 0",
              fontSize: 11,
              fontFamily: "ui-monospace, monospace",
              color: "#8A7020",
              wordBreak: "break-word",
            }}
          >
            {t("(#-1, 2018389) Page is not allowlisted to access this feature")}
          </p>
          <p style={{ margin: "6px 0 0", fontSize: 11.5, lineHeight: 1.55, color: "#6B5200" }}>
            {t("Hay que pedirle a Meta que habilite la página para llamadas de Messenger. Mientras tanto, las llamadas de Messenger se contestan desde la aplicación de Messenger o desde Meta Business Suite, no acá.")}
          </p>
        </div>
      )}

      {(canal.clave === "instagram" || canal.clave === "messenger") && (
        <NombresDeMeta canal={canal.nombre} />
      )}
    </div>
  );
}

/**
 * «¿Por qué los hilos salen con un número en vez del nombre?»
 *
 * ============================================================================
 * POR QUÉ ESTO ESTÁ ACÁ Y NO EN UNA PANTALLA DE AJUSTES
 * ============================================================================
 *
 * Porque es acá donde se hace la pregunta. Quien la hace está mirando la lista
 * de hilos con diecisiete dígitos por título, y este cuadro es justo el que
 * explica qué puede y qué no puede hacer este canal. Mandarlo a buscar la
 * respuesta a otro lado sería mandarlo a buscar.
 *
 * El botón hace dos cosas de una: arregla los que se puedan arreglar, y cuando
 * no se puede DICE POR QUÉ, con lo que contestó Meta traducido. Esa segunda
 * mitad es la que importa más: sin ella, «sigue saliendo el número» es
 * indistinguible de «el CRM está roto», y no son lo mismo.
 *
 * ============================================================================
 * POR QUÉ NO SE HACE SOLO
 * ============================================================================
 *
 * Se hace solo, de a poco: cada vez que esa persona vuelve a escribir, el
 * servidor le vuelve a preguntar el nombre a Meta mientras falte. Lo que este
 * botón agrega es no tener que esperar a que escriban —que puede ser nunca— y
 * poder comprobar en el momento si Meta ya está dejando.
 */
function NombresDeMeta({ canal }: { canal: string }) {
  const t = useT();
  const [andando, setAndando] = useState(false);
  const [dicho, setDicho] = useState<string | null>(null);

  const pedir = async () => {
    setAndando(true);
    setDicho(null);
    try {
      const r = await refrescarNombresMeta();

      if (!r.ok) {
        setDicho(r.error ?? "No se pudo consultar.");
      } else if (r.revisados === 0) {
        setDicho("Todos los hilos ya tienen nombre.");
      } else if (r.resueltos > 0) {
        setDicho(
          `Se resolvieron ${r.resueltos} de ${r.revisados}.` +
            (r.motivo ? ` Los demás, no: ${r.motivo}` : ""),
        );
      } else {
        // Ninguno se pudo: el motivo ES la respuesta. Si Meta contestó bien y
        // esa gente sencillamente no tiene nombre visible, no hay motivo que
        // mostrar y hay que decir eso, no inventar una falla.
        setDicho(
          r.motivo ??
            `Meta no devolvió nombre para ninguno de los ${r.revisados} hilos revisados.`,
        );
      }
    } catch (e) {
      setDicho(e instanceof Error ? e.message : "No se pudo consultar.");
    } finally {
      setAndando(false);
    }
  };

  return (
    <div style={{ marginTop: 10, borderTop: `1px solid ${T.border}`, paddingTop: 9 }}>
      <button
        type="button"
        onClick={pedir}
        disabled={andando}
        data-refrescar-nombres={canal}
        style={{
          fontSize: 11.5,
          fontWeight: 600,
          color: andando ? T.faint : T.ink,
          textDecoration: "underline",
          cursor: andando ? "default" : "pointer",
        }}
      >
        {andando ? t("Preguntándole a Meta…") : t("Buscar los nombres que faltan")}
      </button>

      <p style={{ margin: "5px 0 0", fontSize: 11, lineHeight: 1.5, color: T.faint }}>
        {dicho ??
          `${canal} no manda el nombre junto al mensaje: hay que pedirlo aparte, y ` +
            "mientras Meta no lo permita el hilo entra con el identificador por título."}
      </p>
    </div>
  );
}

const pestana = (puesta: boolean, accent: string): CSSProperties => ({
  display: "inline-flex",
  alignItems: "center",
  gap: 5,
  whiteSpace: "nowrap",
  height: 24,
  boxSizing: "border-box",
  padding: "0 9px",
  fontSize: 11.5,
  fontWeight: 600,
  borderRadius: 20,
  background: puesta ? accent : "transparent",
  color: puesta ? "#fff" : T.muted,
  border: `1px solid ${puesta ? "transparent" : T.border}`,
  cursor: "pointer",
});

const numerito = (puesta: boolean): CSSProperties => ({
  minWidth: 15,
  padding: "0 4px",
  borderRadius: 8,
  fontSize: 10,
  fontWeight: 700,
  lineHeight: "14px",
  textAlign: "center",
  background: puesta ? "rgba(255,255,255,0.25)" : T.paper,
  color: puesta ? "#fff" : T.muted,
});

/**
 * Cómo se llaman las credenciales de cada canal en el servidor.
 *
 * Los NOMBRES, nunca los valores: los valores son secretos y viven sólo en
 * Netlify. Un nombre no abre nada y es lo único que hace accionable el aviso de
 * «falta la llave» —sin él habría que ir a buscar a otro lado qué cargar—.
 */
const VARIABLES: Partial<Record<string, string>> = {
  whatsapp: "WHATSAPP_TOKEN y WHATSAPP_PHONE_NUMBER_ID",
  instagram: "INSTAGRAM_TOKEN y INSTAGRAM_ACCOUNT_ID",
};
