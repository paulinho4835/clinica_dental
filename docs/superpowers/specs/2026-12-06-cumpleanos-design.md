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
- WhatsApp no se envía automáticamente. Se pueden seleccionar pacientes uno
  por uno o todos los pendientes con teléfono válido; el usuario abre cada chat,
  confirma el envío en WhatsApp y luego registra el estado en Dentia.
- Cumpleaños no solicita ni registra permisos individuales dentro del módulo.
  Los registros de permisos capturados antes del cambio se conservan como
  historial, pero dejan de usarse para filtrar contactos.
- El texto abierto en WhatsApp incluye la identificación de Dentia y una forma
  de rechazar futuras promociones, según el artículo 57 del
  [D.S. 1793](https://www.lexivox.org/norms/BO-RE-DSN1793.html).
- La lista conserva el progreso de enviado y descuento canjeado por paciente y
  periodo.

## Consulta y consumo

`patients.birth_month` es una columna generada desde `dob`, con índice por
`(clinic_id, birth_month)`. El conteo y la lista mensual filtran en Postgres, de
modo que la página descarga solo los cumpleaños del mes seleccionado y no
recorre toda la tabla de pacientes en Vercel. El tráfico restante depende del
número de cumpleaños del mes, sus teléfonos y el progreso de esa lista. No se
hacen lecturas periódicas ni se escriben logs de envío a Vercel.

## Datos y acceso

- `campaigns`: reutiliza el registro por clínica y añade mes/año para identificar
  una lista mensual única.
- `campaign_redemptions`: almacena el canje del descuento, ligado a un envío.
- `birthday_campaign_settings`: guarda el mensaje reutilizable por clínica.
- `birthday_whatsapp_consents`: conserva registros históricos previos; la
  Data API ya no permite leerlos ni modificarlos y el módulo no los consulta.
- RLS aísla clínica, rol y pertenencia del paciente. La política de envíos exige
  clínica correcta y, en cumpleaños, mes correcto y teléfono registrado.
- `clinics.features.cumpleanos` es opt-in y solo Superadmin puede modificarlo.

## Rutas

- `/cumpleanos`: selector de mes/año, conteos, editor del mensaje global
  y acceso a la lista mensual.
- `/cumpleanos/[id]`: detalle mensual con selección individual o total,
  WhatsApp manual, envío y canje.
- `/campanas/cumpleanos`: redirección de compatibilidad a `/cumpleanos`.
- `/campanas/[id]`: detalle de campañas generales.
- `/campanas`: sigue siendo el módulo independiente de campañas generales.

## Fuera de alcance

- Envíos masivos automáticos, plantillas oficiales de WhatsApp Business,
  programación, descuentos contables automáticos o aplicación de descuentos en
  caja.
- La plantilla global no cambia el texto de una lista mensual existente.
