"""
Documento en PDF: qué es el CRM, por qué se construyó, cómo se hizo y para qué
se tuvo que crear la app de Meta.

Se arma con reportlab y las fuentes DejaVu del sistema (las de fábrica no
tienen todas las tildes). Mismo estilo que `armar-guia-whatsapp.py`.

    python3 scripts/armar-contexto-crm.py

Las cifras de la sección «El CRM en números» se tomaron de las dos bases de
producción el 14/12/2026. Si se rearma más adelante, hay que actualizarlas.
"""

from reportlab.lib import colors
from reportlab.lib.enums import TA_LEFT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import (
    BaseDocTemplate, Frame, KeepTogether, PageBreak, PageTemplate,
    Paragraph, Spacer, Table, TableStyle,
)

RUTA = "/home/user/lesartsculinaires/docs/Contexto-CRM-y-app-de-Meta.pdf"

FUENTES = "/usr/share/fonts/truetype/dejavu"
pdfmetrics.registerFont(TTFont("Dej", f"{FUENTES}/DejaVuSans.ttf"))
pdfmetrics.registerFont(TTFont("Dej-B", f"{FUENTES}/DejaVuSans-Bold.ttf"))
pdfmetrics.registerFont(TTFont("Mono", f"{FUENTES}/DejaVuSansMono.ttf"))
pdfmetrics.registerFontFamily("Dej", normal="Dej", bold="Dej-B")

AZUL = colors.HexColor("#031B4F")
AMBAR = colors.HexColor("#7A5A12")
FONDO_AMBAR = colors.HexColor("#F6EEDC")
VERDE = colors.HexColor("#2F6B4F")
FONDO_VERDE = colors.HexColor("#E8F2EC")
ROJO = colors.HexColor("#B85042")
GRIS = colors.HexColor("#5B6B8C")
LINEA = colors.HexColor("#DCE1EC")
PAPEL = colors.HexColor("#F4F6FA")
TINTA = colors.HexColor("#1F2A44")

base = getSampleStyleSheet()
E = {
    "titulo": ParagraphStyle("titulo", parent=base["Title"], fontName="Dej-B",
                             fontSize=26, leading=32, textColor=AZUL,
                             alignment=TA_LEFT, spaceAfter=8),
    "bajada": ParagraphStyle("bajada", fontName="Dej", fontSize=12, leading=18,
                             textColor=GRIS, spaceAfter=18),
    "h1": ParagraphStyle("h1", fontName="Dej-B", fontSize=15, leading=20,
                         textColor=AZUL, spaceBefore=6, spaceAfter=8, keepWithNext=1),
    "h2": ParagraphStyle("h2", fontName="Dej-B", fontSize=11.5, leading=15,
                         textColor=AZUL, spaceBefore=10, spaceAfter=5, keepWithNext=1),
    "p": ParagraphStyle("p", fontName="Dej", fontSize=10, leading=15.5,
                        textColor=TINTA, spaceAfter=7),
    "li": ParagraphStyle("li", fontName="Dej", fontSize=10, leading=15,
                         textColor=TINTA, leftIndent=13, bulletIndent=3,
                         spaceAfter=4),
    "cel": ParagraphStyle("cel", fontName="Dej", fontSize=8.8, leading=12.8,
                          textColor=TINTA),
    "cel_b": ParagraphStyle("cel_b", fontName="Dej-B", fontSize=8.8,
                            leading=12.8, textColor=AZUL),
    "cel_m": ParagraphStyle("cel_m", fontName="Mono", fontSize=8.2,
                            leading=12, textColor=AZUL),
    "caja_t": ParagraphStyle("caja_t", fontName="Dej-B", fontSize=9.8,
                             leading=14.5, textColor=AMBAR),
    "caja": ParagraphStyle("caja", fontName="Dej", fontSize=9.5, leading=14.5,
                           textColor=AMBAR),
    "ok_t": ParagraphStyle("ok_t", fontName="Dej-B", fontSize=9.8,
                           leading=14.5, textColor=VERDE),
    "ok": ParagraphStyle("ok", fontName="Dej", fontSize=9.5, leading=14.5,
                         textColor=VERDE),
    "dato": ParagraphStyle("dato", fontName="Dej", fontSize=9.5, leading=14,
                           textColor=GRIS),
    "p_kw": ParagraphStyle("p_kw", fontName="Dej", fontSize=10, leading=15.5,
                           textColor=TINTA, spaceAfter=7, keepWithNext=1),
    "dato_kw": ParagraphStyle("dato_kw", fontName="Dej", fontSize=9.5,
                              leading=14, textColor=GRIS, keepWithNext=1),
    "pie": ParagraphStyle("pie", fontName="Dej", fontSize=8, leading=11,
                          textColor=GRIS),
}

ANCHO = 166 * mm


def p(txt, estilo="p"):
    return Paragraph(txt, E[estilo])


def vinetas(items):
    return [Paragraph(t, E["li"], bulletText="•") for t in items]


def caja(titulo, cuerpo, tono="ambar"):
    fondo, et, ec, borde = ((FONDO_AMBAR, "caja_t", "caja", AMBAR) if tono == "ambar"
                            else (FONDO_VERDE, "ok_t", "ok", VERDE))
    dentro = [Paragraph(titulo, E[et]), Spacer(1, 3)]
    for parrafo in (cuerpo if isinstance(cuerpo, list) else [cuerpo]):
        dentro.append(Paragraph(parrafo, E[ec]))
    t = Table([[dentro]], colWidths=[ANCHO])
    t.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), fondo),
        ("LEFTPADDING", (0, 0), (-1, -1), 11),
        ("RIGHTPADDING", (0, 0), (-1, -1), 11),
        ("TOPPADDING", (0, 0), (-1, -1), 9),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 9),
        ("LINEBEFORE", (0, 0), (0, -1), 3, borde),
    ]))
    return KeepTogether([t, Spacer(1, 10)])


def tabla(filas, anchos, juntar=True):
    """`filas`: la primera es la cabecera; cada celda es texto o Paragraph."""
    datos = []
    for i, fila in enumerate(filas):
        datos.append([c if not isinstance(c, str)
                      else p(c, "cel_b" if i == 0 else "cel") for c in fila])
    t = Table(datos, colWidths=[a * mm for a in anchos], repeatRows=1)
    t.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 7),
        ("RIGHTPADDING", (0, 0), (-1, -1), 7),
        ("TOPPADDING", (0, 0), (-1, -1), 5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
        ("BACKGROUND", (0, 0), (-1, 0), PAPEL),
        ("LINEBELOW", (0, 0), (-1, -1), 0.5, LINEA),
        ("BOX", (0, 0), (-1, -1), 0.5, LINEA),
    ]))
    t.spaceAfter = 10
    return t


def seccion(n, titulo):
    if not n:
        return p(titulo, "h1")
    return p(f'<font color="#7A5A12">{n}</font>&nbsp;&nbsp;{titulo}', "h1")


def pie(canvas, doc):
    canvas.saveState()
    canvas.setFont("Dej", 8)
    canvas.setFillColor(GRIS)
    canvas.drawString(22 * mm, 12 * mm,
                      "CRM Les Arts Culinaires · Haute Couture — contexto y app de Meta")
    canvas.drawRightString(188 * mm, 12 * mm, f"Página {doc.page}")
    canvas.setStrokeColor(LINEA)
    canvas.setLineWidth(0.5)
    canvas.line(22 * mm, 16 * mm, 188 * mm, 16 * mm)
    canvas.restoreState()


def portada(canvas, doc):
    canvas.saveState()
    canvas.setFillColor(AZUL)
    canvas.rect(0, A4[1] - 14 * mm, A4[0], 14 * mm, fill=1, stroke=0)
    canvas.setFillColor(AMBAR)
    canvas.rect(0, A4[1] - 15.5 * mm, A4[0], 1.5 * mm, fill=1, stroke=0)
    canvas.restoreState()
    pie(canvas, doc)


h = []

# =========================================================================
# Portada
# =========================================================================
h.append(Spacer(1, 38 * mm))
h.append(p("CRM", "bajada"))
h.append(p("El CRM de Les Arts Culinaires<br/>y Haute Couture", "titulo"))
h.append(p("Qué es, por qué se construyó, cómo se hizo y para qué se tuvo que "
           "crear la app de Meta", "bajada"))
h.append(Spacer(1, 10 * mm))
h.append(tabla([
    ["Documento", "Contexto y estado del proyecto"],
    ["Fecha", "14 de diciembre de 2026"],
    ["Marcas", "Les Arts Culinaires (LAC) y Haute Couture (HC)"],
    ["Sitios", "crm-les-arts.netlify.app · crm-haute-couture.netlify.app · crm-peñagroup"],
    ["Para quién", "Dirección y equipo que necesita entender el proyecto completo, "
                   "sin conocimientos técnicos"],
], [38, 128]))
h.append(Spacer(1, 12 * mm))
h.append(p("<b>Cómo leerlo.</b> La sección 1 resume todo en una página. Las "
           "secciones 2 a 6 cuentan el CRM: de dónde salió, qué hace y cómo "
           "está hecho. Las secciones 7 y 8 explican la app de Meta y la "
           "revisión que se está preparando. La 9 dice en qué punto está todo "
           "hoy, y al final hay cifras y un glosario.", "dato"))
h.append(PageBreak())

# =========================================================================
# 1. Resumen
# =========================================================================
h.append(seccion("1", "El proyecto en una página"))
h.append(p("<b>El CRM</b> es el sistema donde el equipo comercial de cada marca "
           "trabaja todos los días. Ahí entra cada mensaje que escribe un "
           "interesado por WhatsApp, Messenger o Instagram. El mensaje se "
           "convierte en un lead (una oportunidad de venta) y se le asigna a "
           "una asesora o al agente de IA. Ese lead se sigue hasta la "
           "inscripción, y dirección ve los resultados sin armar reportes a "
           "mano."))
h.append(p("<b>Por qué se construyó:</b> antes los leads vivían en un Excel y "
           "los chats estaban repartidos en los teléfonos y en las apps de cada "
           "red. No se sabía quién había contestado qué, los leads se repetían "
           "o se perdían y las cifras se armaban a mano."))
h.append(p("<b>La app de Meta</b> es la puerta oficial que Meta (dueña de "
           "Facebook, Messenger, Instagram y WhatsApp) exige para que un "
           "sistema externo reciba y conteste mensajes de Messenger e "
           "Instagram. Sin ella, esos chats solo se pueden atender desde las "
           "apps de Meta, fuera del CRM, y se vuelve al problema del inicio. "
           "Cada marca tiene su propia app."))
h.append(p("<b>Por qué hay que grabar videos:</b> mientras la app no esté "
           "aprobada, Meta la deja funcionar a medias. Algunos datos los "
           "bloquea, y en algunos casos solo entrega mensajes de cuentas de "
           "prueba. Para el acceso completo Meta pide una <b>revisión de la "
           "app</b>: un video por cada permiso que muestre cómo lo usa el "
           "CRM. Son 7 permisos por app, en dos apps.", ))
h.append(caja("En qué punto está, al 14 de diciembre de 2026", [
    "• El CRM está en uso diario en las dos marcas: más de 6,900 clientes, "
    "7,000 leads y 33,000 mensajes guardados.",
    "• WhatsApp y Messenger funcionan en las dos marcas. Instagram funciona en "
    "HC; en LAC Meta todavía no entrega los mensajes.",
    "• Lo que toca al CRM para grabar ya está listo: la pantalla Canales, el "
    "CRM en inglés, el usuario de prueba y la sección «Solicitudes».",
    "• Falta configurar algunas cosas dentro de Meta (sección 9) y después "
    "grabar los 14 videos con los guiones ya escritos.",
], tono="verde"))
h.append(PageBreak())

# =========================================================================
# 2. Punto de partida
# =========================================================================
h.append(seccion("2", "El punto de partida: por qué hacía falta un CRM"))
h.append(p("En julio de 2026 la venta de LAC se llevaba así:"))
h += vinetas([
    "<b>Los leads en un Excel.</b> Al pasarlo a la base de datos había 580 "
    "filas, que se convirtieron en 554 clientes después de quitar los "
    "repetidos. Se rescataron 91 notas que estaban escondidas en columnas "
    "numéricas. Cada fila conserva su código CRM-#### para poder rastrearla.",
    "<b>Los chats, cada uno en su app.</b> WhatsApp en los teléfonos y "
    "Messenger e Instagram en las apps de Meta. Nadie veía todo junto. No "
    "quedaba registro de quién atendió a quién, y un mismo interesado podía "
    "terminar con dos asesoras o con ninguna.",
    "<b>Sin reparto ni seguimiento.</b> Asignar un lead, agendar la próxima "
    "llamada o saber que un lead se enfrió dependía de la memoria de cada "
    "persona.",
    "<b>Los números, a mano.</b> El Tablero Comercial se llenaba en una hoja "
    "de cálculo, con el riesgo de errores y el tiempo que eso cuesta cada "
    "semana.",
])
h.append(p("El objetivo fue juntar todo en un solo lugar:", "p"))
h += vinetas([
    "Una sola bandeja (el Inbox) para todos los canales, donde cada chat "
    "tiene una dueña.",
    "Una ficha por cliente con todo su historial: lo que escribió por cada "
    "canal, las notas, los cursos y los pagos.",
    "Un recorrido claro del lead, de nuevo a inscrito, con recordatorios.",
    "Cifras que se calculan solas, iguales a las que daba el Excel.",
])
h.append(caja("Una decisión temprana: hablar con Meta directamente",
              "El 17 de agosto se conectó WhatsApp al CRM a través de "
              "Chatwoot, una herramienta intermedia. Al día siguiente el CRM "
              "ya hablaba directamente con Meta y Chatwoot se retiró. Así hay "
              "una pieza menos que pueda fallar y que haya que pagar, y los "
              "mensajes llegan directo a la base. Esa decisión es la razón de "
              "fondo de la app de Meta: si el CRM habla con Meta sin "
              "intermediarios, necesita su propia app registrada."))

# =========================================================================
# 3. Qué hace el CRM
# =========================================================================
h.append(seccion("3", "Qué hace el CRM"))
h.append(p("El CRM está organizado en módulos, que aparecen en el menú lateral. "
           "Cada rol ve solo los módulos que tiene permitidos. Los roles base "
           "son Administrador, Gerente de ventas, Jefe de ventas, Ventas, "
           "Asesores, Asesor secundario y Revisor."))
h.append(p("Mensajes", "h2"))
h.append(tabla([
    ["Módulo", "Para qué sirve"],
    ["Inbox", "La bandeja única: WhatsApp, Messenger, Instagram y Académico. "
              "Se contesta, se etiqueta, se asigna y se archiva. Tiene "
              "pestañas para Pendientes, Sin asignar, Solicitudes y Monitoreo "
              "del agente. También acepta llamadas de WhatsApp."],
    ["Envíos", "Envíos masivos por WhatsApp a una selección de clientes, con "
               "conteo de quién recibió y quién contestó."],
    ["Plantillas", "Las plantillas de WhatsApp aprobadas por Meta, "
                   "sincronizadas desde Meta. Se pueden mandar con imagen o PDF."],
    ["Canales", "Donde se conecta la página de Facebook y la cuenta de "
                "Instagram de la marca («Conectar con Facebook»)."],
], [32, 134]))
h.append(p("Ventas", "h2"))
h.append(tabla([
    ["Módulo", "Para qué sirve"],
    ["Pipeline", "Los leads por etapa, de prospecto a inscrito. Cada asesora "
                 "ve los suyos."],
    ["Clientes", "La lista completa, con su ficha: historial entre canales, "
                 "cursos realizados, autorizaciones y otros leads del mismo "
                 "contacto."],
    ["Bases", "Subir listas de contactos (ferias, campañas) y limpiar "
              "repetidos antes de que entren."],
    ["Fríos", "Leads que dejaron de responder, para retomarlos."],
    ["Calendario y Recordatorios", "La agenda de seguimiento. Avisa diez "
                                   "minutos antes de una llamada agendada."],
    ["Formularios", "Formularios de registro (por ejemplo, de feria) que "
                    "crean el lead solo."],
    ["Autorizaciones", "Pedidos que necesitan el visto bueno de dirección "
                       "general."],
    ["Programas", "El catálogo de cursos y diplomados."],
], [32, 134]))
h.append(p("Dirección", "h2"))
h.append(tabla([
    ["Módulo", "Para qué sirve"],
    ["Dashboard", "Resultados del período, proyección de la meta y métricas "
                  "del agente."],
    ["Tablero Comercial", "El tablero que antes se llenaba en Excel, "
                          "calculado solo y comprobado contra la hoja "
                          "original. En crm-peñagroup se ven las dos marcas "
                          "juntas."],
    ["Llenado del Tablero", "El historial del tablero día por día y por mes, "
                            "con exportación a PDF."],
    ["Equipos, Usuarios y Roles", "Quién trabaja, en qué equipo y con qué "
                                  "permisos. Al sacar a alguien de ventas, sus "
                                  "leads se reasignan."],
    ["Consumo y costos", "Cuánto se gasta en mensajes e inteligencia "
                         "artificial."],
    ["Notificaciones y Manual", "Avisos de lo que hizo el equipo y el manual "
                                "de uso del CRM."],
], [40, 126]))
h.append(p("Agente de IA", "h2"))
h.append(tabla([
    ["Módulo", "Para qué sirve"],
    ["Entrenamiento Mathieu", "Se elige un lead y se le enseña al agente "
                              "cómo contestar."],
    ["Conocimientos de Mathieu", "Lo que sabe el agente: lo pendiente de "
                                 "aprobar, lo que aprendió cada día y todos "
                                 "sus conocimientos."],
    ["Monitoreo Agente", "Los chats que está llevando el agente, para "
                         "revisarlos."],
], [40, 126]))
h.append(p("Además: el CRM se puede usar en <b>español o en inglés</b> (botón "
           "ES / EN). Permite unificar dos leads que son la misma persona sin "
           "perder su historial, y guarda notas de voz, fotos, documentos y "
           "reacciones de los chats."))

# =========================================================================
# 4. Dos marcas
# =========================================================================
h.append(seccion("4", "Dos marcas, cada una con lo suyo"))
h.append(p("LAC y HC usan el mismo CRM, pero cada marca tiene <b>su propio "
           "sitio y su propia base de datos</b>. Los clientes, los chats y "
           "las conexiones con Meta de una marca no se mezclan con los de la "
           "otra, y un problema en una no detiene a la otra."))
h.append(tabla([
    ["Sitio", "Qué es"],
    ["crm-les-arts.netlify.app", "El CRM de Les Arts Culinaires."],
    ["crm-haute-couture.netlify.app", "El CRM de Haute Couture. Se armó en "
                                      "octubre a partir del mismo código."],
    ["crm-peñagroup", "Donde trabaja el equipo a diario. Muestra los chats sin "
                      "leer de cada marca junto a su logo y el Tablero "
                      "conjunto, cada marca con sus colores."],
], [52, 114]))
h.append(p("Por eso también hay <b>dos apps de Meta</b>, una por marca: cada "
           "marca tiene su página de Facebook, su cuenta de Instagram y su "
           "portafolio comercial en Meta, y Meta revisa cada app por separado."))

# =========================================================================
# 5. Cómo está construido
# =========================================================================
h.append(seccion("5", "Cómo está construido"))
h.append(p("Para quien necesite el detalle técnico. Las piezas son pocas y "
           "conocidas:", "p_kw"))
h.append(tabla([
    ["Pieza", "Qué hace"],
    ["Aplicación web (Next.js)", "Las pantallas del CRM y la lógica del "
                                 "servidor. Se abre desde cualquier navegador "
                                 "y no hay que instalar nada."],
    ["Netlify", "Donde está publicado cada sitio. Cada cambio aprobado se "
                "publica desde la rama principal del código."],
    ["Supabase (base de datos)", "Guarda todo. Tiene seguridad por fila: "
                                 "cada persona solo puede leer o escribir lo "
                                 "que su rol permite, aunque intente saltarse "
                                 "la pantalla."],
    ["Webhooks de Meta", "Tres entradas: WhatsApp, Messenger e Instagram. "
                         "Meta firma cada mensaje y el CRM comprueba la firma "
                         "antes de guardarlo. Si Meta reintenta un envío, el "
                         "mensaje no se duplica. Después se abre o se "
                         "continúa el lead y se asigna."],
    ["API del CRM", "Una entrada con llave para automatizaciones (n8n) y para "
                    "el agente: crear leads, agendar seguimientos y consultar "
                    "catálogos."],
    ["n8n", "La herramienta de automatizaciones. Recibe una copia de los "
            "mensajes de WhatsApp para el bot de carnets y conecta al agente "
            "de IA."],
], [44, 122]))
h.append(p("Cómo se trabaja", "h2"))
h += vinetas([
    "<b>Banco de pruebas.</b> Antes de publicar, cada cambio se prueba en una "
    "copia local de la base con el CRM abierto en un navegador automático, "
    "que hace clic como lo haría una persona.",
    "<b>Nada llega a producción sin aprobación.</b> Los cambios se hacen en "
    "una rama de trabajo. Solo con el visto bueno explícito se aplican a la "
    "base, se publican y se pasan a la rama principal.",
    "<b>Historial completo.</b> Desde el 22 de julio de 2026 el código de LAC "
    "lleva 477 cambios registrados, cada uno con su explicación.",
])

# =========================================================================
# 6. Cronología
# =========================================================================
h.append(seccion("6", "Cronología"))
h.append(tabla([
    ["Mes", "Lo principal"],
    ["Julio 2026", "Base de datos y carga del Excel. Primera versión del CRM "
                   "con inicio de sesión, Pipeline, clientes y agenda. Módulo "
                   "Usuarios y Roles."],
    ["Agosto", "WhatsApp entra al CRM, primero por Chatwoot y desde el día "
               "siguiente directo con Meta. Fotos y documentos en la bandeja. "
               "Plantillas sincronizadas desde Meta. Reparto automático de "
               "los leads de WhatsApp. Autorizaciones, notificaciones, "
               "permisos por módulo, unificar duplicados y envíos masivos."],
    ["Septiembre", "Llamadas de WhatsApp desde el CRM. Instagram en la "
                   "bandeja (recibir, contestar, etiquetar, repartir). "
                   "Messenger conectado. La ficha muestra la conversación "
                   "entera, cruzando canales. Bandeja por secciones de canal. "
                   "Aviso antes de llamadas agendadas."],
    ["Octubre", "Lo que Meta pide a una app: desautorizar una cuenta y "
                "borrar datos a pedido. Mejoras de velocidad. CRM en español "
                "e inglés. Sección Académico. Arranca el CRM de HC."],
    ["Noviembre", "Tablero Comercial calculado y comprobado contra el Excel. "
                  "Tablero conjunto de las dos marcas y sitio crm-peñagroup. "
                  "Messenger contesta desde la página que recibió el mensaje. "
                  "Reasignación de leads, proyección de la meta y primeros "
                  "pasos del agente Mathieu."],
    ["Diciembre", "Pantalla Canales visible de nuevo para grabar los videos. "
                  "Mathieu con ficha de vendedor propia, reparto y métricas. "
                  "Conocimientos de Mathieu. Inbox más liviano. Arreglo de "
                  "la ventana de llamadas. Sección «Solicitudes» para "
                  "Instagram y Messenger."],
], [26, 140]))

# =========================================================================
# 7. La app de Meta
# =========================================================================
h.append(PageBreak())
h.append(seccion("7", "La app de Meta: qué es y por qué se tuvo que hacer"))
h.append(p("Qué es", "h2"))
h.append(p("Es un registro en Meta for Developers (developers.facebook.com) "
           "que identifica al CRM ante Meta. Pertenece al portafolio "
           "comercial de la marca y tiene:"))
h += vinetas([
    "un <b>identificador público</b> (App ID) y un <b>secreto</b> que solo "
    "conoce el servidor del CRM;",
    "las <b>direcciones de webhook</b> a las que Meta manda cada mensaje "
    "nuevo;",
    "la lista de <b>permisos</b> que el CRM necesita;",
    "la configuración de <b>«Facebook Login for Business»</b>, que es la "
    "ventana donde un administrador de la marca autoriza al CRM a usar su "
    "página y su Instagram.",
])
h.append(p("Por qué es obligatoria", "h2"))
h.append(p("Meta no permite leer ni contestar mensajes de Messenger o "
           "Instagram desde fuera de sus propias apps si no es a través de "
           "una app registrada y autorizada. No hay otro camino. Sin la app:"))
h += vinetas([
    "los chats de Messenger e Instagram se atienden desde Business Suite o "
    "desde la app de Instagram, en cada teléfono;",
    "esos leads no se reparten ni quedan registrados, y no cuentan en el "
    "Tablero ni en el Dashboard;",
    "el agente Mathieu no puede atenderlos;",
    "se vuelve al problema que el CRM vino a resolver.",
])
h.append(p("WhatsApp funciona con la plataforma de WhatsApp Business de Meta, "
           "que ya está conectada y en uso. La revisión que se "
           "prepara ahora es para <b>Messenger e Instagram</b>."))
h.append(p("Por qué una app por marca", "h2"))
h += vinetas([
    "Cada marca tiene su propia página, su propia cuenta de Instagram y su "
    "propio portafolio comercial. La app tiene que pertenecer al mismo "
    "portafolio que los activos que usa.",
    "Los permisos y las llaves de una marca no dan acceso a la otra.",
    "Si Meta pausa o rechaza una app, la otra marca sigue funcionando.",
])
h.append(p("Por qué hay que pasar la revisión de Meta", "h2"))
h.append(p("Una app nueva tiene <b>acceso estándar</b>. Con él, Meta deja "
           "probar, pero con límites: en varios casos solo entrega mensajes "
           "de personas con un rol en la app (administradores o testers) y "
           "bloquea algunos datos. Hoy eso se ve así:"))
h += vinetas([
    "En LAC, los chats de Messenger llegan sin el nombre de la persona. Se "
    "ven como «Contacto de Messenger» seguido de un número.",
    "En LAC, Meta no entrega los mensajes de Instagram al CRM.",
])
h.append(p("Para el <b>acceso avanzado</b>, que es el que funciona con "
           "cualquier cliente y de forma estable, Meta exige la revisión de "
           "la app. Por cada permiso pide:"))
h += vinetas([
    "un texto en inglés que explique para qué se usa;",
    "un video de pantalla que muestre ese uso de punta a punta, en la app "
    "real, con subtítulos en inglés;",
    "un usuario de prueba para que el revisor de Meta entre al CRM.",
])
h.append(p("A nivel de app también se necesita una política de privacidad "
           "publicada, la entrada para pedidos de borrado de datos y el "
           "negocio verificado en el portafolio comercial."))

# =========================================================================
# 8. Permisos
# =========================================================================
h.append(seccion("8", "Los permisos que se piden y para qué"))
h.append(p("Son los mismos 7 en las dos apps. Cada uno lleva su video.", "p_kw"))
h.append(tabla([
    ["Permiso", "Para qué lo usa el CRM", "Sin él"],
    [p("pages_show_list", "cel_m"),
     "Mostrar las páginas de Facebook de quien conecta, para elegir la de la "
     "marca.",
     "No se puede conectar la página desde el CRM."],
    [p("business_management", "cel_m"),
     "Llegar a la página y al Instagram que son del portafolio comercial de "
     "la marca.",
     "Los activos del portafolio pueden no aparecer al conectar."],
    [p("pages_manage_metadata", "cel_m"),
     "Suscribir la página a la app, para que Meta avise de cada mensaje "
     "nuevo.",
     "Los mensajes no llegan al CRM."],
    [p("pages_messaging", "cel_m"),
     "Recibir y contestar los chats de Messenger desde el Inbox.",
     "No hay Messenger en el CRM."],
    [p("instagram_basic", "cel_m"),
     "Leer el identificador y el @usuario de la cuenta de Instagram de la "
     "marca.",
     "El CRM no sabe qué cuenta está conectada."],
    [p("instagram_manage_messages", "cel_m"),
     "Recibir y contestar los mensajes directos de Instagram.",
     "No hay Instagram en el CRM."],
    [p("Business Asset User Profile Access", "cel_m"),
     "Leer el nombre de quien escribe, para saber con quién se habla y crear "
     "el lead con su nombre.",
     "Los chats llegan sin nombre."],
], [46, 72, 48]))
h.append(p("Lo que el CRM ya tiene para cumplir con Meta", "h2"))
h += vinetas([
    "<b>Conexión segura.</b> El inicio de sesión con Facebook pasa por el "
    "servidor, así que la llave de la página nunca queda en el navegador.",
    "<b>Firma comprobada.</b> Cada mensaje que llega se verifica con el "
    "secreto de la app. Lo que no viene de Meta se descarta.",
    "<b>Desautorizar.</b> Si alguien quita la app, el CRM deja de usar su "
    "llave sin borrar el historial.",
    "<b>Borrado de datos.</b> Si una persona pide a Meta que borren sus "
    "datos, el CRM registra el pedido, contesta con un código y tiene una "
    "página donde se consulta el estado.",
    "<b>Solo se contesta a quien escribe primero</b>, dentro del plazo que "
    "Meta permite. El CRM ya está preparado para extender ese plazo a 7 días "
    "si más adelante Meta aprueba «Human Agent», que se pide aparte.",
    "<b>Solicitudes.</b> Como en las apps de Meta, el primer mensaje de "
    "alguien nuevo que no viene de un anuncio queda en «Solicitudes» hasta "
    "que se acepta o se contesta. Los chats de anuncio entran directo a la "
    "bandeja.",
    "<b>CRM en inglés y usuario de prueba</b> (test@lesarts.com) para el "
    "revisor. La contraseña se entrega solo en el campo de credenciales de "
    "Meta.",
])
h.append(p("Documentos que acompañan la revisión", "h2"))
h += vinetas([
    "<b>Guía de videos para la revisión de Meta — LAC y HC:</b> qué grabar, "
    "cómo y los textos en inglés para el formulario. "
    "claude.ai/artifact/DpMfx3aUzFZhe4QMfdmhUz",
    "<b>Guiones de grabación para Meta — Messenger e Instagram:</b> toma por "
    "toma, con el subtítulo de cada una. "
    "claude.ai/artifact/NWzKF9Rmwsi7Gn44Ej6CNk",
])

# =========================================================================
# 9. Estado y pendientes
# =========================================================================
h.append(seccion("9", "En qué punto está todo (14/12/2026)"))
h.append(tabla([
    ["Tema", "LAC", "HC", "Quién"],
    ["Pantalla Canales visible para grabar", "Listo", "Listo", "CRM"],
    ["CRM en inglés y usuario de prueba", "Listo", "Listo", "CRM"],
    ["Sección «Solicitudes» en el Inbox", "Listo", "Listo", "CRM"],
    ["App ID y configuración de inicio de sesión cargados en el sitio",
     "Listo", "Falta: se necesitan los dos datos de la app de HC",
     "Quien administra la app de HC; después se cargan en el sitio"],
    ["Mensajes de Instagram llegando al CRM",
     "Falta: suscribir «messages» en los webhooks de Instagram y dar rol de "
     "Instagram Tester a la cuenta de prueba",
     "Listo", "Quien administra la app de LAC"],
    ["business_management en la configuración de inicio de sesión",
     "Revisar", "Revisar", "Quien administra cada app"],
    ["Rol de Tester para las cuentas que hacen de cliente en los videos",
     "Revisar", "Revisar", "Quien administra cada app"],
    ["Política de privacidad, verificación del negocio",
     "Confirmar", "Confirmar", "Quien administra cada portafolio"],
    ["Grabar los 7 videos y enviar la revisión", "Pendiente", "Pendiente",
     "Equipo, con los guiones"],
], [52, 40, 38, 36]))
h.append(p("Después de la aprobación", "h2"))
h += vinetas([
    "Pasar cada app a modo Live.",
    "Probar con una cuenta que no tenga ningún rol en la app que los mensajes "
    "entran y salen por Messenger y por Instagram.",
    "Confirmar que los chats nuevos de Messenger en LAC ya llegan con el "
    "nombre de la persona.",
])
h.append(p("Otros temas abiertos, que no bloquean la revisión", "h2"))
h += vinetas([
    "<b>Llamadas de WhatsApp:</b> el CRM ya muestra la ventana para "
    "contestar. Que Meta entregue las llamadas depende de la configuración "
    "del número dentro de Meta: llamadas activadas y el evento «calls» en el "
    "webhook.",
    "<b>Pipeline más liviano:</b> el Inbox ya se aligeró, de 5.8 MB a 3.1 MB "
    "por carga. El Pipeline todavía carga 5.3 MB y se puede aligerar igual.",
    "<b>Mathieu en HC:</b> la estructura del agente ya está en la base de HC, "
    "pero hoy el agente solo trabaja en LAC.",
])

# =========================================================================
# 10. Cifras
# =========================================================================
h.append(seccion("10", "El CRM en números"))
h.append(p("Tomado de las dos bases de producción el 14 de diciembre de "
           "2026.", "dato_kw"))
h.append(tabla([
    ["", "LAC", "HC"],
    ["Clientes", "5,124", "1,801"],
    ["Leads (oportunidades)", "5,277", "1,797"],
    ["Chats de WhatsApp", "3,950", "1,008"],
    ["Chats de Messenger", "232", "20"],
    ["Chats de Instagram", "1", "231"],
    ["Mensajes guardados", "26,939", "6,922"],
    ["Fichas de vendedor", "8 (incluye la de Mathieu)", "5"],
    ["Usuarios del CRM", "10", "10"],
    ["Programas en el catálogo", "22", "11"],
    ["Mathieu: leads en su ficha / chats que atiende", "34 / 46", "—"],
], [76, 50, 40]))
h.append(p("El único chat de Instagram en LAC, frente a 231 en HC, es la señal "
           "más clara de lo que falta configurar en la app de LAC."))

# =========================================================================
# Glosario
# =========================================================================
h.append(seccion("", "Glosario"))
h.append(tabla([
    ["Término", "Qué quiere decir"],
    ["Lead", "Una oportunidad de venta: alguien que mostró interés en un "
             "programa."],
    ["Pipeline", "Las etapas por las que pasa un lead, de prospecto a "
                 "inscrito."],
    ["Webhook", "La dirección del CRM a la que Meta manda cada mensaje nuevo, "
                "al momento."],
    ["Token o llave", "El permiso que Meta le da al CRM para actuar en nombre "
                      "de la página. Se guarda solo en el servidor."],
    ["App de Meta", "El registro del CRM en Meta for Developers, con sus "
                    "permisos y webhooks. Hay una por marca."],
    ["Revisión de la app", "El proceso en el que Meta revisa los videos y "
                           "textos antes de dar el acceso avanzado."],
    ["Acceso estándar / avanzado", "El estándar sirve para probar, con "
                                   "límites. El avanzado funciona con "
                                   "cualquier cliente."],
    ["Tester", "Una cuenta con rol en la app. Con acceso estándar, Meta a "
               "veces solo entrega mensajes de estas cuentas."],
    ["Portafolio comercial", "La cuenta de empresa en Meta que es dueña de la "
                             "página, el Instagram y la app de cada marca."],
    ["Solicitudes", "Los primeros mensajes de gente nueva que no viene de un "
                    "anuncio. Se aceptan o se contestan para pasarlos a la "
                    "bandeja."],
    ["Mathieu", "El agente de IA que atiende chats como una asesora más, con "
                "su propia ficha."],
], [44, 122]))

doc = BaseDocTemplate(RUTA, pagesize=A4,
                      leftMargin=22 * mm, rightMargin=22 * mm,
                      topMargin=20 * mm, bottomMargin=22 * mm,
                      title="El CRM de Les Arts Culinaires y Haute Couture — "
                            "contexto y app de Meta",
                      author="CRM Les Arts Culinaires")
marco = Frame(doc.leftMargin, doc.bottomMargin, doc.width, doc.height, id="cuerpo")
doc.addPageTemplates([
    PageTemplate(id="portada", frames=[marco], onPage=portada),
    PageTemplate(id="normal", frames=[marco], onPage=pie),
])
from reportlab.platypus import NextPageTemplate  # noqa: E402
h.insert(1, NextPageTemplate("normal"))


def pegar_titulos(flujo):
    """
    Un título (o la frase que presenta una tabla) viaja junto con lo que le
    sigue: solo al pie de una página no sirve de nada. Las tablas caben en una
    página, así que el bloque entero se mueve a la siguiente si no entra.
    """
    salida, pendientes = [], []
    for f in flujo:
        pegajoso = isinstance(f, Paragraph) and getattr(f.style, "keepWithNext", 0)
        if pegajoso:
            pendientes.append(f)
            continue
        if pendientes:
            salida.append(KeepTogether(pendientes + [f]))
            pendientes = []
        else:
            salida.append(f)
    return salida + pendientes


h = pegar_titulos(h)
doc.build(h)
print(f"listo: {RUTA}")
