# Familia Fiestas API

API REST de la **Cena de Navidad 2026** y la **Cena de Año Nuevo 2027**. Concentra toda la lógica de negocio y el acceso a datos del proyecto; el frontend [`familia-fiestas-2026`](../familia-fiestas-2026) solo consume estos endpoints.

## Stack

- **Node.js 22+** + **Express 5** + **TypeScript**
- **Prisma 7** con el driver `@prisma/adapter-pg` sobre PostgreSQL (Neon)
- **Zod** para validación de entrada
- **Pino** para logs y **Helmet** / **CORS** / `express-rate-limit` para seguridad
- **Vitest + Supertest** para pruebas
- **Swagger UI** en `/api/docs` y OpenAPI en `/api/openapi.json`
- **pnpm** como gestor de paquetes

## Puesta en marcha

Requisitos: Node.js 22+ y pnpm 11+ (`corepack enable`).

```sh
pnpm install
cp .env.example .env        # pega DATABASE_URL, DIRECT_URL y ADMIN_API_KEY

pnpm db:push                # crea/actualiza las tablas en Neon
pnpm db:seed                # carga familias, invitados y celebraciones de ejemplo

pnpm dev                    # http://localhost:3000
```

`pnpm dev` usa `tsx watch`. Para ejecutar sin recarga: `pnpm start`.

> `pnpm db:push` es para desarrollo. Cuando existan migraciones versionadas usa `pnpm db:migrate` (local) y `pnpm db:deploy` (producción).

## Variables de entorno

| Variable | Uso |
| --- | --- |
| `NODE_ENV` | `development`, `production` o `test`. |
| `PORT` | Puerto HTTP. Por defecto `3000`. |
| `DATABASE_URL` | Cadena de Neon con `-pooler` en el host. La usa la API en runtime. |
| `DIRECT_URL` | Cadena directa, sin pooler. La usa Prisma CLI para migraciones. |
| `ADMIN_API_KEY` | Clave que deben enviar los organizadores en `X-Admin-Key`. |
| `CORS_ORIGINS` | Orígenes adicionales permitidos, separados por coma. Por defecto `http://localhost:8080`. El frontend principal `https://familia-fiestas-2026.vercel.app` está permitido explícitamente. |
| `LOG_LEVEL` | Nivel de Pino (`info`, `debug`, `silent`…). Opcional. |
| `RATE_LIMIT_WINDOW_MS` | Ventana del rate limit en ms. Opcional, por defecto `60000`. |
| `RATE_LIMIT_MAX` | Peticiones por ventana. Opcional, por defecto `60`. |

`.env` **no** se versiona. Solo `.env.example` va en el repo.

## Endpoints

Base: `http://localhost:3000/api/v1`.

### Públicos

| Método | Ruta | Descripción |
| --- | --- | --- |
| `GET` | `/health` | Estado del servicio. |
| `GET` | `/home` | Datos agregados del inicio: eventos con contadores, avisos, próxima celebración y avisos destacados. |
| `GET` | `/events` | Celebraciones con contadores de asistencia y `is_next`. |
| `GET` | `/events/:slug` | Bundle completo: evento, asistencias, anfitriones, menú, responsabilidades, actividades y avisos. |
| `GET` | `/events/:slug/calendar.ics` | Archivo iCalendar de la celebración. |
| `GET` | `/events/:slug/calendar/google` | URL de Google Calendar. |
| `GET` | `/announcements` | Avisos activos ordenados. Filtros: `event_id`, `priority`, `limit`. |
| `GET` | `/families` | Familias con número de integrantes. |
| `GET` | `/participants` | Directorio privado de organizadores: nombre, avatar, familia, etiqueta y estado por evento. |

El directorio **no** expone notas privadas, datos dietéticos ni tokens de invitación.

### Inscripciones públicas

| Método | Ruta | Body |
| --- | --- | --- |
| `POST` | `/registrations` | `{ "event_id": "...", "full_name": "...", "email": "...", "avatar": "avatar-1", "participates_in_exchange": false, "gift_suggestions": null }` |

Busca o crea el invitado por correo y registra su asistencia confirmada (`confirmed`) en una transacción. La inscripción es la confirmación: guarda `registered_at` y `responded_at` con el mismo instante, incluso al reutilizar una asistencia creada previamente por administración; no requiere confirmar después. Un correo puede inscribirse una vez por celebración; el duplicado responde `409`. Límite: 10 solicitudes por 10 minutos por IP.

Para niños, enviar `is_child: true` permite omitir `email` o enviarlo `null`/vacío; para adultos sigue siendo obligatorio. Sin correo, la API busca por nombre completo (sin distinguir mayúsculas) entre perfiles sin correo y serializa esas inscripciones con un bloqueo transaccional. Los perfiles nuevos se etiquetan `Niño/a`; se reutilizan perfiles con etiqueta `Niño`, `Niña` o `Niño/a`. Si hay homónimos o el único perfil existente no está identificado como niño, responde `409` y deriva la inscripción al panel para no unir personas incorrectas. Un niño puede inscribirse en varios eventos; el reintento en el mismo evento responde `409` sin modificar avatar ni regalos. No requiere migración: `Guest.email` ya admite `null`.

`avatar` es opcional y pertenece al invitado, no al evento: admite `avatar-1` … `avatar-25` o `null` (sin avatar). Se acepta también en `POST/PATCH /admin/guests`. Al reutilizar un invitado, omitirlo conserva el anterior; enviarlo actualiza su avatar para todas sus celebraciones y `null` lo quita. Un ID ajeno a la galería responde `422`. El avatar viaja como ID en las respuestas de invitados, participantes e inscripciones; las imágenes las sirve el frontend.

### Invitaciones personales

El token viaja en el body, nunca en la URL.

| Método | Ruta | Body |
| --- | --- | --- |
| `POST` | `/invitations/resolve` | `{ "token": "<64 hex>" }` |
| `PATCH` | `/invitations/rsvp` | `{ "token": "...", "event_id": "...", "status": "pending \| confirmed \| declined" }` |
| `POST` | `/invitations/calendar.ics` | `{ "token": "...", "event_id": "..." }` |

Las respuestas de invitación se envían con `Cache-Control: no-store`.

### Administración

Todas requieren el header `X-Admin-Key`.

```sh
curl -H "X-Admin-Key: $ADMIN_API_KEY" http://localhost:3000/api/v1/admin/stats
```

| Recurso | Rutas |
| --- | --- |
| Eventos | `GET/POST /admin/events`, `PATCH/DELETE /admin/events/:id` |
| Sedes | `GET/POST /admin/venues`, `PATCH/DELETE /admin/venues/:id` |
| Familias | `GET/POST /admin/families`, `PATCH/DELETE /admin/families/:id` |
| Invitados | `GET/POST /admin/guests`, `GET/PATCH/DELETE /admin/guests/:id` — `email` único opcional, `avatar` de la galería y `event_ids` para inscribir en celebraciones |
| Notas privadas | `PUT /admin/guests/:id/private` |
| Asistencias | `GET /admin/event-guests`, `PATCH /admin/event-guests/:id` |
| Inscripciones | `GET /admin/registrations` (filtros `event_id`, `search`) |
| Anfitriones | `GET/POST /admin/events/:eventId/hosts`, `PATCH/DELETE /admin/hosts/:id` |
| Menú | `GET/POST /admin/events/:eventId/menu-items`, `PATCH/DELETE /admin/menu-items/:id` |
| Responsabilidades | `GET/POST /admin/events/:eventId/responsibilities`, `PATCH/DELETE /admin/responsibilities/:id` |
| Actividades | `GET/POST /admin/events/:eventId/activities`, `PATCH/DELETE /admin/activities/:id` |
| Avisos | `GET/POST /admin/announcements`, `PATCH/DELETE /admin/announcements/:id` |
| Tokens | `GET/POST /admin/invitation-tokens`, `POST /admin/invitation-tokens/:id/revoke` |
| Métricas | `GET /admin/stats` |

La especificación completa, con esquemas y ejemplos, está en **`http://localhost:3000/api/docs`**.

## Formato de respuesta

- Todas las claves viajan en `snake_case`, listas para el frontend.
- `Decimal` se serializa como `number` y las fechas como ISO strings.
- El backend entrega cálculos ya resueltos: contadores de asistencia, etiquetas legibles, fechas y horas formateadas en español, enlaces de Google Maps/Waze, URLs de calendario e ICS.
- Los errores tienen forma uniforme:

```json
{
  "error": {
    "code": "not_found",
    "message": "Celebración no encontrada.",
    "details": null
  }
}
```

Códigos usados: `validation_error` (422), `unauthorized` (401), `forbidden` (403), `not_found` (404), `rate_limited` (429), `internal_error` (500).

## Estructura

```text
src/
  app.ts               # Express, CORS, seguridad, Swagger y montaje de rutas
  server.ts            # arranque y cierre graceful
  config/              # lectura y validación de variables de entorno
  db/                  # cliente Prisma con adapter-pg
  docs/                # documento OpenAPI
  lib/                 # errores HTTP, fechas, ICS, logger
  middleware/          # auth, validación, errores, rate limit
  routes/              # públicos, invitaciones y administración
  schemas/             # esquemas Zod
  serializers/         # snake_case, etiquetas y cálculos de presentación
  services/            # lógica de negocio y consultas Prisma
prisma/
  schema.prisma        # dueño único del esquema
  seed.ts              # datos iniciales
tests/                 # Vitest + Supertest
```

## Scripts

| Script | Qué hace |
| --- | --- |
| `pnpm dev` | Servidor con recarga (`tsx watch`). |
| `pnpm start` | Servidor sin recarga. |
| `pnpm build` | Genera el cliente Prisma y comprueba tipos (`tsc --noEmit`), incluso con caché de dependencias. |
| `pnpm test` | Vitest. |
| `pnpm test:watch` | Vitest en modo watch. |
| `pnpm db:generate` | Genera el cliente Prisma. |
| `pnpm db:push` | Sincroniza el esquema con la base. |
| `pnpm db:migrate` | Crea migraciones en desarrollo. |
| `pnpm db:deploy` | Aplica migraciones en producción. |
| `pnpm db:seed` | Carga datos iniciales. |
| `pnpm db:studio` | Abre Prisma Studio. |

## Pruebas

```sh
pnpm test
```

Las pruebas cubren estado del servicio, OpenAPI, autenticación de administración, validación y resolución de invitaciones, serializadores y generación de ICS. No necesitan conexión a Neon: los servicios se mockean donde hace falta.

## Despliegue

1. Configura las variables de entorno del proveedor.
2. Ejecuta `pnpm db:deploy` contra la base de producción.
3. Arranca con `pnpm start` detrás de un proxy que termine TLS.
4. Ajusta `CORS_ORIGINS` al dominio real del frontend.

`/api/docs` queda público. Si no quieres exponerlo en producción, monta `swaggerUi` condicionado por `NODE_ENV`.

## Configuración de eventos

Los eventos aceptan `gift_exchange_enabled` (boolean; `false` al crear). Este campo controla la disponibilidad del intercambio del evento; el registro familiar público añade la restricción de adultos y Navidad el 24 de diciembre. Desactivarlo conserva las participaciones y regalos existentes; un sorteo publicado impide desactivarlo o alterar sus participantes.

`PUT /api/v1/admin/events/:id/guests` con `{ "guest_ids": ["<uuid>"] }` reemplaza la lista de un evento en una transacción. Confirma a los asistentes seleccionados, conserva los datos de intercambio y el instante de quienes ya estaban confirmados, y no modifica otras celebraciones. Los retirados pierden la asistencia/inscripción y datos de intercambio de ese evento; el perfil del invitado se conserva. Requiere `X-Admin-Key`.

Para bases existentes sin historial de migraciones, aplicar una vez (se puede reejecutar) `pnpm exec prisma db execute --file prisma/patches/20261117_event_exchange.sql` y ejecutar `pnpm db:generate`. El parche añade la columna e inicializa Navidad con intercambio habilitado sin ejecutar el seed. En bases nuevas, `db:push` crea el campo y el seed inicializa Navidad al crearla.

`GET /api/v1/admin/options` entrega las categorías/prioridades de avisos y estados RSVP con sus etiquetas, para que los formularios no dupliquen las reglas de la API.

### Registro general y confirmación de fechas

`POST /api/v1/registrations/batch` recibe `{ event_ids: ["<uuid>", "<uuid>"], full_name, email?, is_child?, avatar?, participates_in_exchange?, gift_suggestions? }` y devuelve `{ registrations: [...] }`. Exige al menos una fecha, sin IDs duplicados (máximo 20). Guarda todas las asistencias como `confirmed` en una única transacción; si una fecha ya estaba inscrita o no existe, revierte todo el envío. Un duplicado incluye `details.event_name` para que el usuario pueda desmarcar esa fecha y confirmar otra. Las fechas no seleccionadas no cambian. Conserva el endpoint individual para clientes anteriores.

El intercambio público es exclusivamente para adultos que asistan a Navidad el 24 de diciembre y con intercambio habilitado en ese evento. En un envío con ambas fechas, la participación y regalos solo se guardan en Navidad. Se valida tanto `is_child` como la etiqueta infantil del perfil existente; no se recategorizan ni modifican registros anteriores. `registration_exchange_enabled` en los eventos es la disponibilidad derivada que usa el formulario. No hay migración de base de datos.

### Liberación y contenido de eventos

Los eventos nuevos nacen sin liberar (`is_released: false`). Administración lista todos; público lista solo liberados. `/home.upcoming_events` menciona los no liberados hasta terminar su fecha en America/Mexico_City, sin enlaces ni registro. Desliberar conserva invitados e inscripciones; páginas y calendarios públicos responden 404. Contenido editable: `dress_code`, `contributions`, `exchange_rules`, `additional_activities` y `registration_deadline` (informativa, sin cierre automático). Aplicar el parche aditivo `prisma/patches/20261122_event_release.sql` del backend antes de desplegar.

## Niveles de acceso (2026-11-23)

- **Público:** homepage con fecha, horarios, lugar y anfitriones; registro y avisos publicados. Sin contadores, directorio, familias, próximos eventos ni páginas completas. Las bases del intercambio son información del registro.
- **Anfitrión:** clave propia, varios eventos asignables y varias cuentas por evento. Gestiona datos, sede, anfitriones visibles, invitados/asistencias, inscripciones, actividades y avisos de esos eventos. No crea, borra ni libera eventos, ni cambia su slug. No administra cuentas de anfitrión ni avisos globales ni invitaciones con tokens. Sí gestiona accesos de invitados de sus eventos.
- **Superusuario:** `ADMIN_API_KEY` actual, con acceso total y sección «Usuarios y accesos». No es necesario cambiar la clave ni crear una cuenta inicial en DB.

### Flujo de cuentas y claves

Entrar a `/admin` con la clave actual → Usuarios y accesos → Crear anfitrión → nombre, correo opcional y casillas de eventos → guardar y copiar la clave mostrada una sola vez. La entrega al anfitrión es manual. Se puede editar, reasignar, desactivar/reactivar, reemplazar claves (revoca todas las previas) o revocar una clave concreta. Desactivar no borra información; reactivar permite usar claves no revocadas. Se guarda SHA-256 de una clave aleatoria de 256 bits; GET nunca entrega clave completa ni digest. No hay contraseñas ni JWT.

### Alcance y perfiles compartidos

Express comprueba identidad y asignaciones en cada petición, IDs anidados y cuerpos de escritura. Las listas, métricas y estados se limitan a eventos asignados. Un anfitrión puede crear perfiles nuevos vinculados a sus eventos y editar perfiles/familias/sedes exclusivos de su alcance; los compartidos con eventos ajenos requieren superusuario para modificar sus datos globales. Retirar una persona desde la lista de invitados del evento no elimina su perfil. El borrado global de invitados, familias o sedes es exclusivo del superusuario. Las notas privadas de perfiles compartidos y todos los tokens se ocultan a anfitriones.

Las familias/sedes creadas por un anfitrión se identifican con `created_by_account_id` para ser visibles antes de vincular invitados/eventos. El texto público de «Anfitriones» y las cuentas de acceso son relaciones distintas: mostrar un nombre nunca otorga permisos.

### API y despliegue

Aplicar primero `prisma/patches/20261123_access_levels.sql` del backend; el parche es aditivo e idempotente. No ejecutar el seed global. Tablas nuevas: access_accounts, access_keys y account_events. Cero cambios a claves actuales, invitados o confirmaciones.

`GET /admin/me` devuelve id, name, role, event_ids y guest_id para invitados. Solo superusuario crea/edita anfitriones y asignaciones. GET /admin/accounts lista todas las cuentas para superusuario y solo accesos de invitados propios para anfitriones; activar/desactivar, rotar o revocar estos accesos respeta el mismo alcance. Cuentas y claves usan respuestas snake_case.

/home y /events devuelven una proyección pública o autorizada según X-Admin-Key; no se deben tratar todos sus campos como públicos. Bundle, calendario, directorio y familias requieren clave. /families e invitaciones con token quedan solo para superusuario; anfitriones usan /admin/families. Accesos privados usan Cache-Control: no-store. El frontend limpia consultas al salir/cambiar de cuenta y consulta nuevamente la identidad al volver a la pestaña. La UI adapta menús y controles; la autorización efectiva pertenece a Express.

Desplegar ambas capas coordinadamente por el cambio del contrato público. La migración ya se aplicó en Neon el 2026-11-23, en un solo intento HTTPS sin error. Las nuevas cuentas se crean desde el panel después del despliegue. La verificación de permisos utiliza fixtures en memoria; no crea cuentas de prueba en Neon.


## Perfil de invitados (2026-11-25)

`/profile/:guestId` pide la clave personal recibida por correo o WhatsApp. El enlace solo contiene el UUID del invitado; la clave se pega aparte y se envía en `X-Admin-Key`. La sesión dura hasta cerrar la pestaña. El rol `guest` permite editar únicamente el propio nombre, correo, avatar, familia existente y respuestas a eventos invitados. No accede al panel, a otros perfiles, a directorios ni a páginas completas de eventos. También muestra fecha, hora, sede y anfitriones de sus invitaciones. Adultos conservan correo obligatorio; niños pueden omitirlo. No permite crear familias ni editar etiquetas/roles.

En `/admin` → **Usuarios y accesos** → **Accesos e invitaciones de invitados**, superusuario y anfitriones pueden buscar personas existentes y marcar su invitación al evento seleccionado. Invitar confirma la asistencia; retirar elimina la asistencia/inscripción e intercambio de ese evento, conservando el perfil, la cuenta y otros eventos. Los anfitriones solo modifican sus eventos y generan/gestionan accesos de personas invitadas a ellos. La búsqueda entrega únicamente nombre, avatar, familia y vínculo a eventos en alcance. El formulario público de registro no cambia.

**Generar acceso y compartir** muestra la clave una sola vez en un modal con enlace e instrucciones. **Copiar correo para Gmail** copia HTML y texto alternativo; abre un mensaje nuevo en Gmail, deja desactivado «Modo de texto sin formato» y pega normalmente en el cuerpo. Plantilla de tablas con estilos inline y fuentes del sistema; incluye el logo PNG de Eventos LOVE desde `https://familia-fiestas-2026.vercel.app/social/eventos-love-v1.png`, con tamaño adaptable y texto alternativo para correo. El asunto sugerido se copia aparte. **Copiar mensaje** y **Compartir por WhatsApp** (`wa.me`) permiten entrega manual. No hay envío automático ni servicio de correo. Para compartir otra vez hay que generar una nueva clave: invalida las anteriores y reactiva el acceso. Desactivar o revocar no borra el perfil.

API Express (requiere clave; respuestas privadas `no-store`):

| Método | Ruta | Contrato |
| --- | --- | --- |
| GET/PATCH | `/api/v1/profile/:guestId` | Perfil propio; patch `full_name`, `email`, `avatar`, `family_id` existente o null. |
| PATCH | `/api/v1/profile/:guestId/events/:eventId` | `status`, `participates_in_exchange`, `gift_suggestions`; solo invitaciones existentes. |
| GET | `/api/v1/admin/accounts/directory?search=` | Hasta 50 personas; proyección mínima y permisos en alcance. |
| POST | `/api/v1/admin/accounts/guest-access` | `{ guest_id, replace?: false }`; `exists:true` si ya existe, o clave nueva una vez. |
| PUT | `/api/v1/admin/accounts/guest-invitations` | `{ guest_id, event_id, invited }`, idempotente. |

El intercambio mantiene las reglas de adultos confirmados en Navidad con intercambio habilitado; al participar se exigen regalos. Pasar a pendiente/declinado desactiva participación y conserva sugerencias. La clave de invitado no concede permisos de organización, aunque use el mismo header.

Antes de desplegar el backend, aplicar el parche aditivo `prisma/patches/20261125_guest_profiles.sql` y regenerar Prisma. Añade `AccessAccount.role` (host por defecto) y `guest_id` único, enlazado con `Guest`; las claves siguen guardándose únicamente como hashes SHA-256. No modifica cuentas/claves previas ni el registro público. Aplicado a Neon el 2026-11-25 en el primer intento, sin incidencias. Desplegar ambas capas para habilitar la nueva página y el panel.


## Filtros de invitados y Hombre/Mujer (2026-11-27)

En `/admin` → **Invitados**, los filtros de nombre/correo, familia y evento se combinan. El selector de estado se retiró de la tabla; el parámetro API status se conserva para compatibilidad. Para ver invitados de una celebración, selecciona ese evento. Sin evento, el estado busca en cualquiera de los eventos autorizados; evento y estado siempre deben coincidir en la misma asistencia. Los filtros se resuelven en Express (`GET /api/v1/admin/guests?event_id=<uuid>&status=confirmed`); también se admiten `pending` y `declined`. Los anfitriones solo consultan sus eventos, incluidos los no liberados.

El formulario administrativo de alta/edición incorpora **Hombre / Mujer**: `gender` admite `male`, `female` o null (**Sin especificar**). Omitir el campo al editar conserva su valor; null lo limpia. Los registros actuales permanecen sin especificar; no se deduce del nombre. Se devuelve `gender` y `gender_label` solo en la respuesta administrativa del invitado. `/admin/options` añade `guest_genders`. Editan superusuario y anfitriones con los permisos actuales sobre perfiles; los perfiles compartidos conservan la restricción de superusuario. Público, registro y perfil personal no editan ni reciben este campo.

El esquema requiere el parche aditivo e idempotente del backend `prisma/patches/20261127_guest_gender.sql` y regenerar Prisma. Agrega columna nullable con restricción de valores; no ejecuta seed ni cambia asistencias. Aplicado en Neon el 2026-11-27 en el primer intento, sin incidencias.


### Asistencia por casillas (2026-11-27)

La tabla de `/admin` → **Invitados** muestra **Celebraciones** como etiquetas, sin selectores de estado ni filtro de asistencia. Conserva búsqueda, familia, evento, datos personales e intercambio. La asistencia se gestiona desde **Editar invitado**: al guardar las casillas seleccionadas quedan en `confirmed`; desmarcar elimina la relación RSVP/inscripción/intercambio solo de ese evento. La persona y las demás celebraciones permanecen.

Express aplica el mismo criterio en alta/edición de invitados (`event_ids`), selección de invitados de un evento y casilla de invitación en **Usuarios y accesos**. Las asistencias nuevas y las pendientes/declinadas seleccionadas se confirman con `responded_at`; una ya confirmada conserva ese instante, regalos y demás datos. Omitir `event_ids` al editar no cambia las asistencias. `registered_at` mantiene su significado de inscripción pública. El registro público ya confirmaba y no cambia; tampoco se cambia el perfil personal ni se retiran estados de la API. No requiere migración ni actualiza masivamente registros existentes: aplica al guardar una selección administrativa.


## Sorteo y correo del intercambio

En `/sorteos` → **Desde un evento**, solo el superusuario organiza, consulta las asignaciones completas y envía resultados por evento. Se revisan adultos que optaron por Navidad, confirmados, con correos válidos únicos y regalos. Ningún participante inválido se excluye silenciosamente: hay que corregir todos antes de sortear. Cada persona da y recibe una vez, nunca a sí misma; no hay restricciones por familia, pareja o género.

1. **Sortear** toma la lista completa del intercambio, sin casillas para excluir personas, y guarda un borrador aleatorio; **Volver a sortear** lo reemplaza antes de confirmar.
2. La página separada `/sorteos/:drawId/revision` muestra destinatarios, regalos con enlaces seguros y vista previa de cada correo. Si solo cambiaron regalos/nombres/correos o datos del evento, **Actualizar datos** conserva exactamente los emparejamientos y pide revisar la nueva versión antes de confirmar. Si cambió la lista de participantes o hay datos inválidos, explica el motivo sin modificar el borrador; una lista distinta requiere volver a sortear.
3. **Confirmar resultado** vuelve a validar revisión/datos, publica la asignación propia en perfiles de eventos y bloquea asignaciones y participantes. Desde este paso no se pueden incorporar, retirar ni cambiar asistencia/participación de los miembros ni borrar el evento. No envía correo, no necesita SMTP y no consume cuota; también permite entregar solo por WhatsApp.
4. Cada fila ofrece **Generar tarjeta**: diseño vertical con nombre de quien regala, destinatario destacado y regalos. En eventos incluye logo, colores y fecha; en manuales solo título, sin logo. Permite **Copiar imagen**, **Descargar PNG** y **Copiar mensaje** con URLs. La imagen se genera localmente y el mensaje conserva enlaces pulsables; primero pegar la imagen y después copiar el texto. La descarga sirve cuando el navegador no permite copiar imágenes. No se envía WhatsApp automáticamente.
5. **Enviar correos a todos** es una acción independiente con su propia confirmación. Requiere SMTP e inicia/reserva la cuota pública una sola vez; no cambia el resultado ya confirmado.
6. El navegador solicita un correo por petición y espera a Gmail. No hay cron ni envíos al cargar una página. Si cierras la revisión, reábrela y pulsa **Continuar / comprobar correos**. Los enviados no se repiten. Se conserva el avance en PostgreSQL.
7. Un fallo confirmado permite reintento con la misma asignación. Una interrupción incierta requiere comprobar **Enviados** en Gmail: marcar como enviado si aparece o reintentar si no aparece. Un reclamo interrumpido pasa a revisión incierta a los tres minutos al comprobar el lote. La aceptación SMTP no garantiza entrega en la bandeja del destinatario.

Cada correo usa una plantilla HTML con tablas y estilos inline compatible con Gmail, logo absoluto de producción, versión de texto, nombre asignado, regalos enlazados y bases. No contiene claves ni resultados de otros remitentes. El perfil solo entrega la asignación propia publicada. Nombres/correos/regalos y bases se guardan como instantánea; editar datos personales o sugerencias después no cambia lo sorteado ni el correo.

En el backend configura `SMTP_USER` (cuenta Gmail), `SMTP_APP_PASSWORD` (contraseña de aplicación de esa cuenta, sin espacios) y `FRONTEND_URL` (origen del frontend; por defecto producción). Nunca en variables `VITE_*` ni en git. Configurar también las variables en el proyecto backend de Vercel; se aplican al siguiente despliegue. Nodemailer usa TLS y `verify()` comprueba autenticación sin enviar mensajes; referencia: [transporte SMTP](https://nodemailer.com/smtp). Gmail puede limitar o rechazar envíos; el panel conserva los fallos sin repetir asignaciones.

**Antes de desplegar** aplicar `prisma/patches/20261127_exchange_draws.sql` y ejecutar `pnpm db:generate`. El parche aditivo e idempotente crea `exchange_draws`, `exchange_assignments` y triggers de bloqueo transaccional; no ejecuta seed ni modifica invitados/asistencias existentes. `db:push` por sí solo no instala los triggers. Validado en PostgreSQL temporal y aplicado a Neon el 2026-11-27, tras autorización del usuario; se confirmó con lectura de tablas y triggers. Sin sorteos ni envíos reales.

Endpoints Express bajo `/api/v1/admin/exchange`: `GET /events/:eventId`, `POST /events/:eventId/draw`, `GET /:id`, `POST /:id/start`, `POST /:id/send-next`, `POST /:id/mail/:assignmentId`. Requieren `X-Admin-Key` de superusuario y usan `Cache-Control: no-store`. Contrato y errores en [Swagger](/api/docs). El envío y las revisiones usan controles de concurrencia para no sobrescribir otra pestaña ni reclamar dos veces el mismo correo.


### Sorteos públicos sin evento

`/sorteos` es un módulo independiente de administración y aparece en el header. Público, anfitriones e invitados solo disponen de sorteos manuales; la opción **Desde un evento** requiere superusuario. El frontend consume Express bajo `/api/v1/raffles`; las rutas `/admin/exchange` anteriores se conservan como alias exclusivos del superusuario. `/sorteo` y su revisión redirigen a las páginas nuevas.

Los manuales aceptan entre 2 y 50 participantes: nombre, correo válido único y regalos opcionales. Se pueden capturar por filas o pegar CSV/columnas desde una hoja de cálculo; no se importan listas parcialmente inválidas. Fecha y bases son opcionales. Las personas no se convierten en invitados de los eventos ni reciben perfiles de Guest. El campo obligatorio **Título del intercambio** reutiliza name. Antes de confirmar se puede editar la lista o repetir el borrador; al confirmar las asignaciones quedan bloqueadas, aunque se compartan solo por WhatsApp. El correo manual conserva la plantilla y logo, con regalos enlazados, y explica cómo guardar el resultado; no incluye enlaces a perfiles inexistentes ni el acceso privado del organizador.

El organizador verifica su correo con un código de seis cifras (10 minutos, cinco intentos por código). Su token se guarda como hash y dura 30 días; se transmite con `Authorization: Bearer`, sin acceso a `/admin`, eventos ni otros sorteos. **Mis sorteos** muestra solo los propios. **Recuperar mis sorteos** envía un enlace de una hora y un uso; el token viaja en el fragmento del frontend y se elimina antes de continuar. La respuesta de recuperación no revela si existe ese correo. El superusuario utiliza su acceso actual y no necesita esta verificación.

**Cuota pública confirmada:** tres operaciones por IP al día, con cambio a medianoche en Ciudad de México. Un envío completo de hasta 50 personas cuenta como una; cada correo de prueba y cada reintento individual confirmado como fallido cuenta como otra. Las reservas son atómicas y persistidas en PostgreSQL, compartidas por todas las sesiones de la IP. La misma orden de prueba/reintento no se cobra ni envía dos veces. El bloqueo de esa orden convierte su resultado void a text para ser compatible con PrismaPg; conserva el bloqueo transaccional y evita un 500 previo al envío. Continuar un lote ya publicado no consume otra operación, incluso al reabrirlo. Los intentos fallidos consumen la operación reservada; generar, revisar, repetir borradores, confirmar resultados y generar/copiar tarjetas o mensajes no consume envíos. Superusuario exento. Verificación y recuperación tienen su propio límite combinado: seis solicitudes por IP y correo al día y una por minuto/IP.

En Vercel se toma la IP del encabezado de su plataforma, solo cuando `VERCEL=1`; fuera de Vercel se usa la conexión directa y se ignoran encabezados reenviados. La IP se guarda únicamente como HMAC, junto con el identificador del día; no aparece en respuestas ni se almacena en claro. Rotar `ADMIN_API_KEY` invalida códigos pendientes y cambia las claves de cuota; no hacerlo para reiniciar límites. Referencias de implementación: [encabezados de Vercel](https://vercel.com/docs/headers/request-headers), [proxies en Express](https://expressjs.com/en/guide/behind-proxies/).

**Correo de prueba:** nombre/correo del receptor, nombre simulado de la persona asignada y textarea de regalos. La vista previa no envía; el botón de envío exige organizador verificado o superusuario. Marca `[PRUEBA]` en el asunto y aviso visible en HTML/texto. No crea sorteos, participantes ni perfiles. Una respuesta incierta no se repite automáticamente; para sorteos públicos el administrador debe comprobar Gmail antes de resolverla.

Requiere el parche aditivo e idempotente `prisma/patches/20261127_public_raffles.sql`: cuatro tablas de organizadores/accesos/cuotas/operaciones; evento/fecha opcionales y participantes manuales en `ExchangeDraw`, referencias de participantes sin Guest en `ExchangeAssignment`. Aplicado y verificado en Neon el 2026-11-27, en el primer intento como operación única; los tres triggers anteriores siguen activos, sin cambios de invitados ni asistencias. No requiere nuevas variables: reutiliza SMTP y FRONTEND_URL del backend. No se enviaron correos reales durante QA.

Contrato completo de acceso, importación, publicación, seguimiento y pruebas en Swagger, etiqueta **Sorteos públicos**. La aplicación sigue siendo el único punto de envío; no hay cron ni procesos automáticos de reparto.


### Confirmación independiente y tarjetas (2026-11-30)

`POST /api/v1/raffles/draws/:id/confirm` recibe `{revision}` y confirma sin SMTP ni cuota. `GET /api/v1/raffles/draws/:id/cards/:assignmentId` entrega datos privados de la tarjeta y su mensaje únicamente al propietario manual o superusuario, después de confirmar. No incluye correo ni claves. El renderer PNG y portapapeles viven en el frontend; permisos, instantáneas, mensajes, fechas y nombres de archivo los prepara Express. Se conservan las reglas previas y todos los participantes del intercambio, sin selector de exclusión.

`locked_at` representa confirmación; `mail_started_at` representa inicio del correo. Estado nuevo `confirmed` entre `draft` y `sending`; `completed` conserva su significado. `/start` inicia la cuota/lote, `/send-next` exige ese inicio y no basta con confirmar. Los alias anteriores conservan compatibilidad confirmando primero cuando el cliente solicita iniciar un borrador.

Aplicar `prisma/patches/20261130_exchange_confirmation.sql` después de los dos parches anteriores y regenerar Prisma. Añade únicamente `mail_started_at` y rellena sorteos que ya estaban bloqueados según la semántica anterior. El relleno ocurre solo al crear la columna: repetir el parche no transforma resultados nuevos confirmados sin correo en lotes iniciados. Aplicado a Neon el 2026-11-30 en el primer intento; sin nuevos sorteos ni envíos reales. No requiere variables nuevas.


### Refrescar un borrador sin repetir el sorteo

`POST /api/v1/raffles/draws/:id/refresh` recibe `{revision}`. Requiere el acceso privado existente (eventos solo superusuario). Cuando cambió el origen, `can_refresh` y `refresh_issues` indican si se puede actualizar o qué se debe corregir. En una transacción se guardan los datos actuales y la huella nueva, conservando IDs de asignación, participantes emparejados, orden y estados. La revisión aumenta para evitar confirmaciones desde otra pestaña con datos viejos; el rótulo de la interfaz indica **Revisión**, no un sorteo nuevo. Sin cambios, no incrementa revisión. No requiere SMTP, no consume cuota, no cambia asistentes y no envía correos. Los resultados confirmados permanecen fijos. Sin migración ni nuevas variables.


### Reenvío de resultados e historial (2026-12-01)

En la revisión de un resultado confirmado, **Reenviar correo** permite corregir el destino y enviar otra copia de la misma asignación y los regalos confirmados. La casilla **Actualizar también el correo del perfil** aparece solo para eventos/superusuario y empieza desmarcada. Sin marcarla, el perfil permanece igual; el destino corregido se guarda por separado para futuros intentos de ese resultado. Un correo que pertenece a otro perfil impide actualizarlo, sin enviar ni consumir cuota. En un resultado todavía sin intento, se inicia primero el lote.

`GET /api/v1/raffles/draws/:id/mail/:assignmentId/history` entrega historial privado y capacidades; `POST .../resend` recibe `{request_id,email,update_profile?,checked_previous_delivery?}`. La misma orden no reenvía ni consume otra operación. Cada reenvío nuevo público consume una de las tres operaciones por IP/día; root exento. Un intento en curso bloquea otro. Los inciertos requieren al superusuario y comprobar Enviados en Gmail antes de repetir; marcar un incierto como enviado también actualiza su historial. El frontend conserva la orden cuando no sabe su resultado y ofrece **Comprobar intento**, evitando crear otra solicitud a ciegas.

Los intentos iniciales, reintentos y reenvíos se guardan con destino, fecha, estado y Message-ID propio. Las asignaciones y snapshots permanecen fijos. El estado del resultado refleja el último intento; el historial conserva aceptaciones o fallos anteriores. Aceptado por Gmail no garantiza recepción en bandeja. No se reenvía al cargar la página ni existe un proceso automático.

Antes de desplegar, aplicar `prisma/patches/20261201_exchange_mail_deliveries.sql` y regenerar Prisma. Parche aditivo e idempotente: `exchange_assignments.delivery_email`, tabla `exchange_mail_deliveries` y tipo resend permitido en operaciones de correo. La primera ejecución importa únicamente el último estado conocido de intentos anteriores como legacy; no inventa un historial completo. Reejecutar no duplica registros ni cambia destinatarios/perfiles/participantes. No requiere variables nuevas ni seed. Aplicado y verificado en Neon el 2026-12-01 en el primer intento: historial disponible, destinos existentes conservados y tres guards previos activos. Sin correos reales durante la validación.
