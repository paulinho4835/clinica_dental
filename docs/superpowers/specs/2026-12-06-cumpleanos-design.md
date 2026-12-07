# Módulo Cumpleaños — Diseño

Fecha: 2026-12-06

## Objetivo

Permitir al administrador preparar una lista mensual de pacientes que cumplen
años, redactar un mensaje reutilizable para la clínica y abrir los chats de
WhatsApp de forma manual, uno por uno. El módulo se habilita desde Superadmin
con un add-on independiente llamado **Cumpleaños**.

## Decisiones de producto

- Cumpleaños no depende del flag `campanas`; Campañas de WhatsApp conserva su
  nombre, menú y acceso existentes.
- El mensaje reutilizable vive por clínica. Cada lista mensual guarda una copia
  del mensaje para que cambios posteriores no alteren contactos ya preparados.
- WhatsApp no se envía automáticamente. El usuario abre el chat, confirma el
  envío en WhatsApp y luego registra el estado en Dentia.
- Un contacto solo se habilita si tiene teléfono válido y autorización expresa
  registrada para promociones por WhatsApp. Admin o recepción puede registrar
  o retirar ese permiso; el envío también lo vuelve a verificar en servidor y
  en RLS.
- La lista conserva el progreso de enviado y descuento canjeado por paciente y
  periodo.

## Consulta y consumo

`patients.birth_month` es una columna generada desde `dob`, con índice por
`(clinic_id, birth_month)`. El conteo y la lista mensual filtran en Postgres, de
modo que la página descarga solo los cumpleaños del mes seleccionado y no
recorre toda la tabla de pacientes en Vercel. El tráfico restante depende del
número de cumpleaños del mes, sus teléfonos, sus permisos y el progreso de esa
lista. No se hacen lecturas periódicas ni se escriben logs de envío a Vercel.

## Datos y acceso

- `campaigns`: reutiliza el registro por clínica y añade mes/año para identificar
  una lista mensual única.
- `campaign_redemptions`: almacena el canje del descuento, ligado a un envío.
- `birthday_campaign_settings`: guarda el mensaje reutilizable por clínica.
- `birthday_whatsapp_consents`: mantiene el estado y las marcas de tiempo de
  autorización/revocación por paciente.
- RLS aísla clínica, rol y pertenencia del paciente. La política de envíos exige
  clínica correcta, mes correcto y autorización vigente en cumpleaños.
- `clinics.features.cumpleanos` es opt-in y solo Superadmin puede modificarlo.

## Rutas

- `/cumpleanos`: selector de mes/año, conteos, editor del mensaje global
  y acceso a la lista mensual.
- `/cumpleanos/[id]`: detalle mensual con permiso, WhatsApp, envío y canje.
- `/campanas/cumpleanos`: redirección de compatibilidad a `/cumpleanos`.
- `/campanas/[id]`: detalle de campañas generales.
- `/campanas`: sigue siendo el módulo independiente de campañas generales.

## Fuera de alcance

- Envíos masivos automáticos, plantillas oficiales de WhatsApp Business,
  programación, descuentos contables automáticos o aplicación de descuentos en
  caja.
- La plantilla global no cambia el texto de una lista mensual existente.
