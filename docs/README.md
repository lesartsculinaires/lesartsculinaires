# Documentos

## Conectar-WhatsApp-n8n-IA.pdf

Guía paso a paso para conectar WhatsApp API, n8n y el agente de IA al CRM.

No se edita a mano: sale de `scripts/armar-guia-whatsapp.py`, y se rearma con

    python3 scripts/armar-guia-whatsapp.py

Está escrita contra lo que el CRM tiene construido —el webhook, la API para
automatizaciones y el módulo de Plantillas—, así que si alguno de los tres
cambia, hay que actualizar el script y volver a generarla. Un PDF suelto que
nadie sabe de dónde salió envejece sin que se note.

## Contexto-CRM-y-app-de-Meta.pdf

Qué es el CRM, por qué se construyó, cómo se hizo, para qué se tuvo que crear
la app de Meta y en qué punto está la revisión. Para dirección, sin
conocimientos técnicos.

Sale de `scripts/armar-contexto-crm.py`:

    python3 scripts/armar-contexto-crm.py

Las cifras de «El CRM en números» se tomaron de producción el 14/12/2026; si
se rearma más adelante, hay que actualizarlas en el script.
