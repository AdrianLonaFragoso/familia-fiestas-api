const security = [{ AdminKey: [] }, { RaffleOrganizer: [] }];
const id = {
  name: "id",
  in: "path",
  required: true,
  schema: { type: "string", format: "uuid" },
};
const eventId = { ...id, name: "eventId" };
const revision = {
  type: "object",
  additionalProperties: false,
  required: ["revision"],
  properties: { revision: { type: "integer", minimum: 0 } },
};
const participant = {
  type: "object",
  additionalProperties: false,
  required: ["full_name", "email"],
  properties: {
    id: { type: "string", format: "uuid" },
    full_name: { type: "string", maxLength: 120 },
    email: { type: "string", format: "email", maxLength: 160 },
    gift_suggestions: { type: "string", maxLength: 500 },
  },
};
const manual = {
  type: "object",
  additionalProperties: false,
  required: ["name", "participants"],
  properties: {
    name: { type: "string", maxLength: 120 },
    event_date: { type: "string", format: "date", nullable: true },
    rules: { type: "string", nullable: true, maxLength: 4000 },
    participants: {
      type: "array",
      minItems: 2,
      maxItems: 50,
      items: participant,
    },
  },
};
const test = {
  type: "object",
  additionalProperties: false,
  required: ["request_id", "full_name", "email", "recipient_name"],
  properties: {
    request_id: { type: "string", format: "uuid" },
    full_name: { type: "string", maxLength: 120 },
    email: { type: "string", format: "email" },
    recipient_name: { type: "string", maxLength: 120 },
    gift_suggestions: { type: "string", maxLength: 500 },
    name: { type: "string", default: "Mi intercambio" },
    event_date: { type: "string", format: "date", nullable: true },
    rules: { type: "string", nullable: true, maxLength: 4000 },
  },
};
const body = (schema: Record<string, unknown>) => ({
  required: true,
  content: { "application/json": { schema } },
});
function operation(
  summary: string,
  description: string,
  extra: Record<string, unknown> = {},
) {
  return {
    tags: ["Sorteos públicos"],
    summary,
    description,
    security,
    responses: {
      "200": { description: "Respuesta JSON privada, Cache-Control: no-store" },
      "401": { description: "Verifica tu correo o ingresa como superusuario" },
      "403": { description: "Solo superusuario" },
      "404": { description: "Sorteo no disponible para este organizador" },
      "409": {
        description:
          "Revisión/carga/idempotencia incompatible o sorteo bloqueado",
      },
      "422": { description: "Datos inválidos" },
      "429": { description: "Límite diario o de solicitudes de acceso" },
    },
    ...extra,
  };
}
export const rafflePaths = {
  "/raffles/config": {
    get: operation(
      "Configuración y cuota de esta conexión",
      "Sin autenticación. Máximo 50 participantes manuales. Público: daily_limit=3, remaining y reset_label; superusuario: límites null. Cambio de día a medianoche America/Mexico_City. Iniciar el envío completo o enviar una prueba cuenta como una operación; confirmar y generar tarjetas no consume cuota; repetir la petición o continuar el lote no añade consumo. Sin IP en respuesta.",
      { security: [] },
    ),
  },
  "/raffles/access/request": {
    post: operation(
      "Solicitar código para organizar sorteos",
      "Nombre/correo normalizados; envía código de seis cifras, válido 10 minutos y máximo cinco intentos. Guarda únicamente hash. Límite separado de las tres operaciones: seis solicitudes de código/recuperación por IP y por correo al día, una por minuto/IP. No crea cuentas de invitados ni envía resultados.",
      {
        security: [],
        requestBody: body({
          type: "object",
          additionalProperties: false,
          required: ["name", "email"],
          properties: {
            name: { type: "string", maxLength: 120 },
            email: { type: "string", format: "email" },
          },
        }),
        responses: {
          "201": { description: "challenge_id y expires_at" },
          "422": { description: "Datos/correo no disponibles" },
          "429": { description: "Demasiadas solicitudes" },
        },
      },
    ),
  },
  "/raffles/access/verify": {
    post: operation(
      "Verificar código y abrir sesión privada",
      "Devuelve token de 64 hex, expires_at y organizer {name,email}; token guardado como SHA-256 y válido 30 días. Código de un solo uso; intentos fallidos se guardan aunque se rechace la petición.",
      {
        security: [],
        requestBody: body({
          type: "object",
          additionalProperties: false,
          required: ["challenge_id", "code"],
          properties: {
            challenge_id: { type: "string", format: "uuid" },
            code: { type: "string", pattern: "^[0-9]{6}$" },
          },
        }),
      },
    ),
  },
  "/raffles/access/recover": {
    post: operation(
      "Recuperar acceso por correo",
      "Respuesta genérica sin revelar si existe el organizador. Si existe, envía enlace privado de una hora y un uso; token en fragmento del frontend, nunca en URL de API ni en correos a participantes. Comparte los límites propios de solicitudes de acceso.",
      {
        security: [],
        requestBody: body({
          type: "object",
          additionalProperties: false,
          required: ["email"],
          properties: { email: { type: "string", format: "email" } },
        }),
      },
    ),
  },
  "/raffles/access/redeem": {
    post: operation(
      "Consumir enlace privado de recuperación",
      "Cuerpo {token:64 hex}. Devuelve nueva sesión de 30 días; un enlace consumido o vencido se rechaza. El frontend elimina el fragmento al abrirlo.",
      {
        security: [],
        requestBody: body({
          type: "object",
          additionalProperties: false,
          required: ["token"],
          properties: { token: { type: "string", pattern: "^[a-f0-9]{64}$" } },
        }),
      },
    ),
  },
  "/raffles/session": {
    get: operation(
      "Consultar mi acceso a Sorteos",
      "Devuelve role organizer/superuser, name y email solo del organizador. Authorization Bearer no concede permisos de administración, eventos o perfiles de invitados.",
    ),
  },
  "/raffles/import": {
    post: operation(
      "Validar nombres/correos pegados",
      "CSV con comillas escapadas o columnas separadas por tabuladores/punto y coma; encabezado Nombre,correo,regalos opcional, 50 filas máximo. Devuelve participants e issues {line,message}. Si hay errores no devuelve una lista parcial ni guarda datos. Regalos opcionales.",
      {
        security: [],
        requestBody: body({
          type: "object",
          additionalProperties: false,
          required: ["text"],
          properties: { text: { type: "string", maxLength: 100000 } },
        }),
      },
    ),
  },
  "/raffles/events/{eventId}": {
    get: operation(
      "Participantes y elegibilidad de un evento",
      "Solo superusuario; conserva las reglas del intercambio por evento, no expone directorio al público.",
      { security: [{ AdminKey: [] }], parameters: [eventId] },
    ),
  },
  "/raffles/events/{eventId}/draw": {
    post: operation(
      "Sortear un evento seleccionado",
      "Solo superusuario. Contrato de revisiones del sorteo existente. No consume la cuota pública ni envía al generar.",
      {
        security: [{ AdminKey: [] }],
        parameters: [eventId],
        requestBody: body(revision),
        responses: {
          "201": { description: "Borrador del evento" },
          "409": { description: "Revisión/bloqueo incompatible" },
          "422": { description: "Elegibilidad pendiente" },
        },
      },
    ),
  },
  "/raffles/draws": {
    get: operation(
      "Mis sorteos manuales",
      "Organizador: solo los propios. Superusuario: manuales creados bajo su acceso. Máximo 50 recientes; id,name,revision,locked_at,updated_at,participants. Sin directorio público ni invitados de eventos.",
    ),
    post: operation(
      "Crear y sortear un intercambio sin evento",
      "Requiere correo verificado o superusuario. 2–50 nombres y correos válidos únicos; regalos opcionales. Guarda participantes independientes, sin crear Guest/EventGuest ni perfiles. Devuelve mode=manual, event_id=null, manual_participants y revisión; name es el título obligatorio del intercambio; no consume envíos hasta iniciar el correo.",
      {
        requestBody: body(manual),
        responses: {
          "201": { description: "Borrador manual con vista previa" },
          "401": { description: "Verifica el correo" },
          "422": { description: "Lista inválida" },
        },
      },
    ),
  },
  "/raffles/draws/{id}": {
    get: operation(
      "Revisión privada de un sorteo",
      "Solo propietario de un manual o superusuario; organizadores no acceden a eventos ni a sorteos ajenos (404). Vista con conteos, preview escapado, manual_participants, locked_at (confirmación), mail_started_at (inicio separado del correo) y state draft/confirmed/sending/completed. Si cambia el origen, stale=true; can_refresh y refresh_issues distinguen datos actualizables sin sortear de cambios en participantes o datos inválidos. Los manuales no incluyen enlaces a perfil ni claves del organizador en el correo.",
      { parameters: [id] },
    ),
    patch: operation(
      "Editar lista y reemplazar borrador",
      "Solo manual propio aún sin confirmar. Cuerpo {revision,data}; guarda y vuelve a sortear, incrementa revisión. No envía correos ni consume cuota.",
      {
        parameters: [id],
        requestBody: body({
          type: "object",
          additionalProperties: false,
          required: ["revision", "data"],
          properties: {
            revision: { type: "integer", minimum: 1 },
            data: manual,
          },
        }),
      },
    ),
  },
  "/raffles/draws/{id}/reroll": {
    post: operation(
      "Repetir sorteo sin cambiar la lista",
      "Solo antes de confirmar, revisión obligatoria. Nadie se asigna a sí mismo, todos dan y reciben una vez.",
      { parameters: [id], requestBody: body(revision) },
    ),
  },
  "/raffles/draws/{id}/refresh": {
    post: operation(
      "Actualizar datos del borrador conservando emparejamientos",
      "Revisión obligatoria y acceso propietario/root. En eventos solo superusuario. Relee los datos actuales y exige la misma lista completa de participantes válidos. Actualiza nombres, correos, regalos del destinatario y datos/bases del evento; conserva IDs de asignación, giver/recipient, posición y estados. Actualización atómica, sin aleatoriedad, correo ni cuota. Incrementa revisión para volver a revisar/confirmar; si no hay cambios devuelve la misma revisión. 409 si cambió la lista, hay datos inválidos, revisión obsoleta o resultado ya confirmado. Manual sin cambios: no-op. No modifica invitados ni asistencias.",
      { parameters: [id], requestBody: body(revision) },
    ),
  },
  "/raffles/draws/{id}/confirm": {
    post: operation(
      "Confirmar y bloquear el resultado sin enviar",
      "Solo propietario manual o superusuario. Revalida revisión, participantes y huella; fija locked_at, publica la asignación propia en perfiles de eventos y bloquea cambios de participantes. Idempotente para la revisión confirmada. No requiere SMTP ni consume cuota. state=confirmed y mail_started_at=null hasta iniciar correos. Permite usar únicamente tarjetas de WhatsApp.",
      { parameters: [id], requestBody: body(revision) },
    ),
  },
  "/raffles/draws/{id}/cards/{assignmentId}": {
    get: operation(
      "Datos privados de una tarjeta y mensaje para WhatsApp",
      "Solo propietario manual o superusuario, resultado confirmado y asignación perteneciente al sorteo. Devuelve draw_id, assignment_id, revision, mode, event_slug, title, date_label, giver_name, recipient_name, gift_suggestions, message y filename PNG. Nombres y regalos provienen de la instantánea confirmada. No incluye correos, claves ni enlaces de acceso. El mensaje conserva URLs y normaliza www a HTTPS. El navegador genera la imagen localmente: logo/colores del evento o solo título sin logo en manuales; copiar imagen, descargar PNG y copiar mensaje no envían correo ni consumen cuota.",
      { parameters: [id, { ...id, name: "assignmentId" }] },
    ),
  },
  "/raffles/draws/{id}/start": {
    post: operation(
      "Iniciar el lote de correos del resultado confirmado",
      "Requiere SMTP y revisión vigente. Fija mail_started_at y reserva una de tres operaciones por IP/día de forma atómica en PostgreSQL; superusuario exento. Continuar el lote no consume otra operación. La interfaz confirma por separado; por compatibilidad, clientes anteriores que llaman start en un borrador lo confirman primero. No envía SMTP por sí solo.",
      { parameters: [id], requestBody: body(revision) },
    ),
  },
  "/raffles/draws/{id}/send-next": {
    post: operation(
      "Enviar siguiente pendiente del lote confirmado",
      "Propietario manual o superusuario. Requiere iniciar el lote con start (409 si solo está confirmado). Una petición por correo y avance persistido, sin tareas automáticas. No repite sent ni uncertain; continuación sin cuota adicional. Los resultados por evento se publican en su perfil; los manuales pueden compartirse por correo o tarjetas privadas.",
      { parameters: [id] },
    ),
  },
  "/raffles/draws/{id}/mail/{assignmentId}": {
    post: operation(
      "Resolver/reintentar con la misma asignación",
      "Superusuario puede resolver failed/uncertain y marcar sent tras comprobar Gmail. Organizador solo reintenta failed: consume otra operación con request_id obligatorio e idempotente; uncertain requiere administrador. Nunca vuelve a sortear tras publicar.",
      {
        parameters: [id, { ...id, name: "assignmentId" }],
        requestBody: body({
          type: "object",
          additionalProperties: false,
          required: ["action"],
          properties: {
            action: { type: "string", enum: ["retry", "mark-sent"] },
            request_id: { type: "string", format: "uuid" },
          },
        }),
      },
    ),
  },
  "/raffles/draws/{id}/mail/{assignmentId}/history": {
    get: operation(
      "Historial privado de intentos de correo",
      "Solo propietario manual o superusuario y resultado confirmado. Devuelve giver_name, delivery_email, profile_email (solo evento/root), can_update_profile, can_resend, needs_verification, status y entries. Cada entrada incluye id, attempt, kind/kind_label, email, status/status_label, created_at/created_at_label en Ciudad de México, completed_at, last_error sanitizado, profile_updated y previous_checked. Reclamos sending mayores de tres minutos pasan a uncertain sin enviar. No expone claves ni asignaciones ajenas. Del sistema anterior solo se importa el último estado conocido por asignación, marcado legacy.",
      { parameters: [id, { ...id, name: "assignmentId" }] },
    ),
  },
  "/raffles/draws/{id}/mail/{assignmentId}/resend": {
    post: operation(
      "Reenviar la misma asignación a un correo corregido",
      "Solo después de un primer intento, resultado confirmado, propietario manual o superusuario. Cuerpo estricto con request_id UUID único, email válido, update_profile=false y checked_previous_delivery=false por defecto. Conserva asignación, regalos y correo original de la instantánea; delivery_email separado se usa en futuros intentos. Cada intento tiene Message-ID nuevo e historial. Misma request_id/carga retorna el intento anterior sin volver a enviar ni cobrar; carga distinta 409. Envío en curso 409. Un incierto requiere superusuario y comprobación explícita en Gmail; público no puede repetirlo. Actualizar perfil es opcional solo evento/root y rechaza correo de otro invitado antes de enviar/cobrar. Público: cada reenvío nuevo consume una de tres operaciones diarias; root exento. Devuelve la entrada del historial; sent significa aceptado por Gmail. Sin tareas automáticas.",
      {
        parameters: [id, { ...id, name: "assignmentId" }],
        requestBody: body({
          type: "object",
          additionalProperties: false,
          required: ["request_id", "email"],
          properties: {
            request_id: { type: "string", format: "uuid" },
            email: { type: "string", format: "email", maxLength: 160 },
            update_profile: { type: "boolean", default: false },
            checked_previous_delivery: { type: "boolean", default: false },
          },
        }),
      },
    ),
  },
  "/raffles/mail-tests/preview": {
    post: operation(
      "Simular plantilla de correo sin enviar",
      "Disponible al público. Datos propios: nombre/correo del receptor, persona asignada simulada y regalos; mismo HTML, logo y enlaces. Marca PRUEBA en asunto y cuerpo; sin perfiles ni asignaciones reales.",
      { security: [], requestBody: body(test) },
    ),
  },
  "/raffles/mail-tests": {
    post: operation(
      "Enviar una prueba manual",
      "Organizador verificado o superusuario. Consume una operación pública por intento nuevo; misma request_id/carga devuelve el resultado anterior sin duplicar envío ni consumo. Estado sending/sent/failed/uncertain, last_error sanitizado y preview. Sin sorteo ni cambios en invitados; sent significa aceptado por Gmail.",
      { requestBody: body(test) },
    ),
  },
};
