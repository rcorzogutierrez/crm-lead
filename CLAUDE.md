# CLAUDE.md — CRM Lead (CRM de leads y follow-up)

CRM ligero para un **equipo pequeño compartido** que captura leads y les da seguimiento.
Idea central: **ningún lead activo se queda sin próxima acción**. Todo gira alrededor del
follow-up programado, no del registro.

- Idioma del código de dominio (comentarios): **español**. La interfaz es **bilingüe español/inglés** (español por defecto).
- **i18n en tiempo de ejecución** (`src/app/core/i18n/`), sin librerías y sin recargar: `t('clave', { param })` lee la signal `lang`, así que plantillas y `computed` se actualizan solas. Ningún texto visible va escrito directo en plantillas o servicios: se añade la clave en `es.ts` **y** en `en.ts` (el tipo de `en.ts` obliga a traducirlas todas). Las etiquetas de `STAGES`/`SOURCES`/`CHANNELS` son getters traducidos; fechas y montos usan `intlLocale()`; los `title` de las rutas son claves (`I18nTitleStrategy`). Selector: `shared/lang-switch.ts` (riel, barra móvil, login); la elección se guarda en `localStorage`. No se usa `@angular/localize` porque compila un bundle por idioma y no permite cambiar en caliente.
- **URLs en inglés** (`/today`, `/leads`, `/contacts`, `/pipeline`, `/reports`, `/services`, `/team`, `/login`, `/verify`, `/auth/action`, `/pending`, `/select-company`, `/platform`), igual que los parámetros de filtro (`?search=`, `?stage=open`, `?filter=no-action`…). Las rutas y parámetros antiguos en español redirigen desde `core/legacy-urls.ts`; una ruta nueva va en inglés.
- Skills en `.claude/skills/` (ver `.claude/skills/README.md`): oficiales de Angular y Firebase, y tres de Emil Kowalski (`review-animations`, `mobile-native`, `break-ui`); donde difieran, mandan las convenciones de este archivo y la skill impeccable para diseño.
- Contexto de producto: `PRODUCT.md`. Sistema visual: `DESIGN.md`. Contrato de dirección de diseño: `.impeccable/surfaces/src-app.md`.

## Stack (fijado, no cambiar sin pedirlo)

- **Angular 22**: standalone, zoneless, signals, Signal Forms (`@angular/forms/signals`), control flow nativo, `@Service()` para servicios singleton. OnPush y standalone son el default (no declararlos); bindings en `host`, no `@HostBinding`/`@HostListener`. El resto de convenciones de Angular, en la skill `angular-developer`.
- **Firebase JS SDK 13** (Auth con Google o email/contraseña + Firestore). Plan **Blaze** desde el 1 nov 2026, solo para la Cloud Function de entrada de leads (`functions/`, Node 22, `firebase-functions` v2 + `firebase-admin`). **No** se usa `@angular/fire` (no soporta Angular 22): Firebase se inyecta con los tokens `AUTH` y `FIRESTORE` de `src/app/core/firebase.ts`.
- **Tailwind CSS v4** (config CSS-first en `src/styles.css` con `@theme`; sin `tailwind.config.js`).
- **Iconos: `@lucide/angular`**. Importar cada icono como componente (`LucidePhone` → `<svg lucidePhone [size]="16"></svg>`) o `LucideDynamicIcon` con `[lucideIcon]`. Nunca emoji ni glifos unicode como iconos.
- **Prohibido Angular Material / CDK con estilos Material / cualquier estética Material Design.** Controles nativos estilizados con las clases base de `styles.css`.
- Tipografía: Archivo variable autoalojada (`@fontsource-variable/archivo`).
- Node ≥ 22.22.3 (lo exige Angular CLI 22).

## Comandos

```bash
npm start                 # ng serve contra Firebase en la nube
npm run emulators         # Firebase Emulator Suite (auth + firestore, proyecto demo-crm-lead)
npm run start:emulator    # ng serve conectado a los emuladores
npm run build             # build de producción → dist/crm-lead/browser
npm test                  # Vitest
npm run lint              # ESLint (angular-eslint), también plantillas y accesibilidad
npm run test:rules        # pruebas de firestore.rules contra el emulador (necesita Java)
npm run deploy:rules      # publica firestore.rules + firestore.indexes.json
npm --prefix functions test               # lógica pura de /api/intake (Vitest)
npm --prefix functions run test:emulator  # la transacción de /api/intake contra el emulador (necesita Java)
npm run deploy            # build + Firebase Hosting + reglas
```

CI/CD: `.github/workflows/deploy.yml` publica en cada push a `main` que no sea solo documentación (`paths-ignore`: `*.md`, `docs/`, `LICENSE`, `.claude/`, `.impeccable/`, `.vscode/`) (lint + tests + pruebas de reglas y de la función + build, y luego `firebase deploy --only hosting,firestore,functions --force`; `--force` deja puesta la limpieza de imágenes viejas de las funciones) con el secreto `FIREBASE_SERVICE_ACCOUNT`; en los PR hace lo mismo sin publicar. Las pruebas de reglas viven en `tests/rules/`: un cambio en `firestore.rules` va con su caso.

Con emuladores, `window.__emulatorSignIn(email, nombre)` hace login sin popup (solo existe en la configuración `emulator`).

## Estructura

```
src/app/
  core/            servicios y modelo (sin UI)
    firebase.ts        init de Firebase + tokens DI (emuladores según environment)
    models.ts          tipos, etapas, orígenes, canales (fuente de verdad del dominio)
    auth.service.ts    sesión (Google o email/contraseña, verificación, enlaces) + alta en el equipo (fundador / invitación / pendiente)
    auth.guards.ts     memberGuard, guestGuard, adminGuard
    team-query.ts      consulta en vivo que solo corre si el usuario es miembro
    leads / contacts / catalog / followups / activities / members .service.ts
    dates.ts           fechas relativas en español, atajos de reprogramación
  shared/          componentes reutilizables (followup-item, schedule-form, pickers, badges…)
  features/
    auth/          login (tablero `auth-board` + hoja `login-sheet`: entrar, crear contraseña, recuperar), "Revisa tu correo" (`/verify`),
                   enlaces de los correos (`/auth/action`), acceso pendiente
    shell/         riel/barra de navegación (Hoy, Contactos, Negocios, Reportes, Ajustes) + panel de captura rápida (tecla N)
    today/         "Hoy": la agenda en vista Día (vencidos, horas, sin próxima acción; cualquier día con `?date=AAAA-MM-DD`)
                   o Mes (`?view=month&month=AAAA-MM`, acciones por canal de cada día, `core/month-agenda.ts`); el admin con "Todo el equipo" ve
                   la tabla del equipo de hoy (`core/team-day.ts`) y puede filtrar la agenda por vendedor
    contacts/      clientes y prospectos; ficha con negocios abiertos, servicios comprados e historial; `contacts/import` carga un
                   listado (Excel/CSV o pegado); colas `contacts/complete` ("Por completar") y `contacts/call` ("Por llamar") (`core/contact-import.ts`, `list-queues.ts`)
    services/      catálogo (servicios, productos y materiales) y % de categorías (solo admin edita); con team/ y company/, la entrada "Ajustes"
    sites/         Ajustes → Sitios web (solo admin): una clave por sitio que manda formularios a `/api/intake`
    company/       datos de la empresa que factura (logo, EIN, dirección, % de impuesto, numeración)
    invoices/      factura imprimible (`/invoices/:id`, imprimir o guardar PDF; el admin la anula)
    leads/         Negocios en lista, con búsqueda/filtros en la URL
    lead-detail/   ficha del negocio: etapas, próxima acción, historial, datos editables
    pipeline/      Negocios en tablero por etapas (drag & drop, Alt+←/→); lista y tablero son dos vistas
                   de la misma entrada del menú (`shared/section-tabs.ts`), que recuerda la última usada
    reports/       informe semanal del equipo (admin) y "Mis números" (cada vendedor)
    team/          miembros, roles, invitaciones
    deletions/     registro de borrados (`/deletions`, solo admin; pestaña "Registro" de Ajustes)
    platform/      panel del super-admin (`/platform`, fuera del riel): Empresas (cifras de cada una, siguiente paso de su puesta en marcha, entrar, crear, invitar admin, suspender; ficha `/platform/companies/:id` con la puesta en marcha (`setupOf`: admin con acceso → sitio conectado → primer formulario), su equipo y sus sitios web, donde crea las claves sin entrar en la empresa; la guía de Astro también en `/platform/guide`),
                   Usuarios (todas las personas con su rol en cada empresa), Negocios (todas las empresas, solo lectura) y Avisos (`/platform/inbox`: negocios nuevos de todas las empresas en 14 días, "Abrir" entra en la empresa y abre el negocio; `core/platform-inbox.ts` + `InboxService`, cuyo número de sin ver sale en el riel, la barra móvil y la pestaña); cálculos en `core/platform-stats.ts`
```

## Modelo de datos (Firestore)

**Multiempresa:** cada empresa (tenant) guarda todo en `tenants/{tenantId}/…`; las rutas de la tabla de abajo son relativas a esa empresa. Los servicios nunca escriben `collection(db, 'leads')`: usan `TenantService` (`core/tenant.service.ts`) → `this.tenant.col('leads')`, `this.tenant.doc('meta', 'company')`, que leen la signal de la empresa activa (así `teamQuery` y los `effect` se rehacen al cambiarla). Fuera de las empresas solo hay:

| Colección | Doc | Campos clave |
|---|---|---|
| `tenants/{tenantId}` | empresa | `name`, `active` (suspendida = `false`: nadie de ella lee ni escribe), `createdAt`, `createdBy` — la crea y suspende solo el super-admin |
| `platformAdmins/{uid}` | super-admin de la plataforma | marca creada **a mano en la consola**; la app solo la lee (la propia) y escribe en ella `inboxSeenAt` (hasta cuándo vio sus Avisos, hora del servidor). En `/platform` ve empresas, equipos, sitios, entradas y negocios de todas (con consultas de grupo) y cambia rol y acceso de un miembro (nunca el del último admin activo). Con **Entrar** pasa a cualquier empresa activa como admin sin invitación (`AuthService.enterAsPlatform`: crea o reactiva su `members/{uid}` con `platform: true`, que *Equipo* muestra como "Plataforma") |

Dentro de cada empresa:

| Colección | Doc | Campos clave |
|---|---|---|
| `members/{uid}` | miembro | `uid`, `email`, `displayName`, `photoURL`, `role: admin\|member`, `active`, `platform` (solo el super-admin que entró desde la plataforma) |
| `sessions/{uid}` | última entrada/salida | `signInAt`, `signOutAt`, `signOutReason: manual\|idle` — cada uno escribe solo el suyo con `serverTimestamp()`; solo el admin lee (se muestra en *Equipo*) |
| `invites/{emailEnMinúsculas}` | invitación | `email`, `role`, `invitedBy` — se consume al entrar |
| `contacts/{id}` | persona/empresa | `name`, `company`, `email` (minúsculas), `phone`, `address`, `toComplete` (cargado de un listado sin teléfono o persona; mientras falta la persona, `name` es el negocio y `company` va vacío), `toCall` (del listado, completo y sin saber aún si sirve), `callAttempts`, `lastCallAt`, `assigneeId`, `notes`, `createdBy` + resumen `statsV`, `wonCount`, `wonTotal`, `firstWonAt`, `openBy` (uid → nº abiertos), `archived`, `archivedAt` — "cliente" si `wonCount > 0` |
| `leads/{id}` | lead = oportunidad (un servicio para un contacto) | `contactId`, copia del contacto (`name`, `company`, `email`, `phone`), `serviceId`, `serviceName`, `detail`, `quantity`, `unitPrice`, `tier`, `tierPct`, `value`, `priceAck`, `extras` (más servicios de la misma compra), `source`, `stage`, `wonAt`, `lostAt`, `assigneeId`, `notes`, `lostCode` (motivo de la lista `LOST_REASONS`), `lostReason` (detalle libre), `nextFollowUpAt`, `lastContactAt`, `invoiceId` (factura vigente), `createdBy`, timestamps |
| `services/{id}` | catálogo | `kind: service\|product\|material` (sin campo = servicio; sin stock), `name`, `description`, `price` (oficial, por unidad), `unit`, `active`, `taxable` (sin campo = sí) — solo admin escribe; se archivan, y una vez archivados el admin los puede borrar si ningún negocio abierto los usa |
| `meta/company` | único | `legalName`, `tradeName`, `taxId` (EIN), dirección (`address1/2`, `city`, `state`, `zip`), `phone`, `email`, `website`, `logo` (data URL ≤ 200 KB), `fiscalYearStart` (1–12), `taxRate` (0–30 %), `invoicePrefix` — todos leen, solo admin escribe |
| `meta/invoiceSeq` | único | `next`: próximo número de factura; sube de uno en uno en el mismo lote que la factura; el admin lo fija, y solo baja a un número libre (la app no deja ir por debajo de la última factura que quede) |
| `invoices/{número}` | factura | `number`, `prefix`, `leadId`, `contactId`, `assigneeId`, `billTo`, `issuer` (copia), `lines` (`name`, `quantity`, `unit`, `unitPrice`, `amount`, `taxable`), `subtotal`, `taxable` (base), `taxRate`, `tax`, `total`, `currency: USD`, `notes`, `dueAt`, `status: issued\|void`, `issuedAt/By/ByName`, `voidReason/At/By`, `paid` (suma de pagos vigentes), `lastPaymentId` |
| `invoices/{número}/payments/{id}` | pago (abono) | `amount`, `method` (cash, card, transfer, zelle, check, other), `paidAt`, `note`, `createdBy/ByName/At`; deshecho: `undone`, `undoReason`, `undoneAt/By` — no se edita; se va con la factura anulada que borre el admin |
| `meta/pricing` | único | `bronze`, `silver`, `gold` (% sobre el precio oficial; por defecto 3/5/7) — solo admin |
| `leads/{id}/activities/{id}` | historial | `type` (call, whatsapp, email, meeting, note, stage, created, followup), `body`, `from`/`to`, `createdBy`, `createdAt` |
| `deletions/{id}` | registro de borrados | `kind` (contact, lead, activity, service, member, invoice, site), `refId`, `label`, `detail` (lo que arrastró), `snapshot` (copia de los datos), `by`, `byName`, `at` — se escribe en el mismo lote que el borrado (`DeletionsService.record`); solo el admin lo lee y nadie lo edita ni lo borra |
| `intakeKeys/{id}` | sitio web (clave de entrada) | `name`, `domain`, `assigneeId` (vacío = un admin), `active`, `notifyAssignee` (sin campo = sí), `notifyEmails` (≤ 5), `secretHash` (SHA-256; el secreto no se guarda), `createdBy/At`; contadores que escribe la función: `receivedCount`, `lastReceivedAt`, `windowStart/Count` — solo admin (y el super-admin desde la ficha de la empresa en `/platform`) lee y edita; uno desactivado se puede borrar (deja su entrada `site` en `deletions`; lo que entró por él se queda) |
| `intake/{claveId_envío}` | formulario recibido | los campos del formulario + `keyId`, `site`, `status: processed`, `leadId`, `contactId`, `assigneeId`, `merged`, `receivedAt` — lo escribe solo la función; solo admin lee |
| `followups/{id}` | próxima acción | `leadId`, `leadName`, `company`, `assigneeId`, `dueAt`, `channel`, `note`, `status: pending\|done\|cancelled`, `completedAt`/`outcome` al hacerlo |

Reglas de dominio:
- Etapas en orden: `new → contacted → qualified → proposal → negotiation → won | lost`. `won`/`lost` son cerradas y no necesitan follow-up.
- `leads.nextFollowUpAt` es una **copia desnormalizada** del follow-up pendiente más próximo. Toda escritura de follow-ups (programar, completar, reprogramar, descartar) debe recalcularla en el **mismo batch** (`FollowUpsService`).
- Completar un follow-up = marcarlo `done` + crear actividad + actualizar `lastContactAt` + (opcional) programar el siguiente, todo en un batch.
- Catálogo: cada elemento es un servicio, un producto o un material (`kind`, `ITEM_KINDS`); en pantalla la sección se llama *Catálogo* y cada línea de un negocio, *Concepto*. Todos se venden igual (precio oficial × cantidad + categoría). La unidad es texto libre con sugerencias por tipo; la cantidad admite hasta dos decimales (`parseQuantity`, 2.5 m). No hay control de stock. Reportes reparte lo vendido por tipo (`salesByKind`) cuando hay más de uno.
- Vocabulario de la interfaz: **Contacto → Negocio → Próxima acción → Venta**. En el código y en Firestore el negocio sigue siendo `lead`; en pantalla siempre se llama "negocio" (deal en inglés).
- Cambiar etapa siempre deja una actividad `stage` (`LeadsService.moveToStage`); ganar guarda `wonAt` y perder `lostAt` (los perdidos anteriores usan `updatedAt`). **Cerrar (ganado o perdido) cancela en el mismo batch los follow-ups pendientes del negocio.** Se cierra siempre con `shared/close-deal.ts`, igual desde la ficha y el pipeline: perdido pide `lostCode` (+ detalle opcional), ganado propone la postventa a 30 días. La excepción es la venta en el momento: la captura ("¿Cómo quedó?" → *Vendido*) crea el negocio ya ganado, con su postventa, en el mismo batch (`LeadsService.create`).
- Listados de contactos (`ContactsService.importRows` / `complete` / `noAnswer` / `discard`; decidido con Rafa: son leads que aún no se sabe si sirven): se cargan con nombre y lo que traigan (dirección en varias columnas, teléfono, persona…); repetidos por email, teléfono o nombre + dirección no se cargan. **Ninguno lleva negocio**: sin teléfono o persona quedan `toComplete`; con los dos, `toCall`. Desde "Por llamar": *Le interesa* abre la captura con el contacto (origen `list`) y crear el negocio lo saca de las colas en el mismo batch (`LeadsService.create`, y también la función de entrada web); *No contesta* suma un intento y lo manda al final; *No me sirve* lo archiva (un vendedor, que no archiva, solo lo saca de la cola). Así Negocios y Reportes no cuentan prospectos sin calificar. Las reglas validan `source` con `matches` (una expresión) porque las de leads van justas del tope.
- Spam o promoción: es el motivo de perdido `lostCode: 'spam'` (`isSpam`). En Hoy, un negocio abierto que entró por la web tiene "Es spam" junto a "Ver detalles": lo cierra así en el mismo lote de `moveToStage` y, si es admin y el contacto no tiene ventas ni otro negocio abierto, propone archivar el contacto. Reportes no cuenta el spam como entrado ni como perdido (solo dice cuántos hubo) y Hoy no lo cuenta en "Nuevos 7 d".
- Un negocio abierto que se queda sin próxima acción la pide en el momento: la ficha muestra el formulario y el pipeline lo abre encima del tablero al cambiar de etapa.
- Registrar en la ficha una llamada, WhatsApp, email o reunión da por hecho el follow-up que vence hoy o ya venció (`FollowUpsService.complete` con el canal real); la nota suelta no toca la agenda.
- Completar una postventa (follow-up de un negocio ganado) ofrece abrir un negocio nuevo con el contacto, en vez de otro seguimiento sobre la venta cerrada.
- El responsable del contacto es el "dueño de la cuenta": un admin que abre un negocio nuevo para un contacto existente lo asigna por defecto a ese dueño (si sigue activo).
- Reportes (`/reports`, cálculos puros en `core/reports.ts`): el admin ve el informe de la semana (`?week=AAAA-MM-DD`) o de unas fechas elegidas (`?from=AAAA-MM-DD&to=AAAA-MM-DD`, ambos días incluidos; vencidos, quietos y próximos solo si el rango incluye hoy) y puede pasar a sus números (`?view=mine`); un vendedor solo ve "Mis números" (`?period=week|month|quarter`, o `?period=custom&from=&to=` comparado con los mismos días justo antes). Los follow-ups hechos se piden puntualmente con `FollowUpsService.doneBetween` (índice `assigneeId, status, dueAt`).
- Precio: `value = unitPrice × quantity × (100 + tierPct) / 100` (`salePrice`). Una compra puede llevar hasta 4 servicios (`core/deal-lines.ts`): el primero en los campos de siempre y el resto en `extras` (`serviceId`, `serviceName`, `quantity`, `unitPrice`, `ack`), con una sola categoría; `value` es la suma de las líneas. El tope lo pone el límite de cálculo de las reglas (1000 expresiones por petición): subirlo pide medirlo en `tests/rules/`. Un servicio que sigue en su posición conserva su precio pactado; uno nuevo o movido va al oficial vigente. El vendedor no escribe el precio: elige servicio, cantidad y categoría (bronce por defecto). Las reglas validan que `unitPrice` y `tierPct` sean los vigentes (o los ya pactados) y que un lead ganado no cambie de precio.
- Cambio de precio oficial: los leads guardan su `unitPrice`; los abiertos muestran aviso (actualizar o mantener → `priceAck`). Los ganados nunca cambian.
- Editar un contacto copia nombre/empresa/email/teléfono a sus leads y follow-ups pendientes (`ContactsService.update`). Los leads antiguos sin `contactId` se vinculan con el botón del admin en *Clientes* (`migrateLegacy`).
- Un equipo pequeño cabe en memoria: leads y follow-ups pendientes se escuchan completos en vivo y se filtran en el cliente. Si el volumen crece (> ~5.000 leads), paginar y filtrar en servidor.
- Resumen del contacto: un vendedor no ve los leads de otros, así que el contacto guarda sus compras y quién tiene negocios abiertos. Toda escritura de leads que cambie etapa, responsable o existencia actualiza el contacto en el **mismo batch** (`statsPatch` en `core/contact-stats.ts`, usado por `LeadsService`). La app de un admin lo recalcula desde todos los leads si no coincide (`ContactsService.syncStats`); solo se confía en él si `statsV` coincide. Las reglas solo dejan a un vendedor moverlo lo que mueve un lead suyo (±1 venta, ±1 en su propio `openBy`, sin tocar `statsV`).
- Facturas (EE. UU.): se emiten desde una venta ganada (su responsable o un admin; `InvoicesService.issue`, cálculos puros en `core/invoice-math.ts`). Cada línea lleva su precio con la categoría aplicada (no se muestra el desglose) y suma el valor del negocio; el impuesto de venta va **aparte**, al `taxRate` de la empresa y solo sobre servicios `taxable`. Sin descuentos por ahora. Las reglas exigen el número siguiente, subtotal = `value`, el % vigente y que la venta no tenga ya factura. No se editan: el admin anula (con motivo) y la venta se puede volver a facturar; una factura anulada la puede borrar el admin (una vigente, nunca), con sus pagos.
- Cobro de facturas (`InvoicesService.addPayment` / `undoPayment`, cálculos en `core/invoice-math.ts`): se guardan solo `issued`/`void`; el estado que se muestra se calcula (`payState`): Emitida → Pagada en parte → Pagada, Vencida si pasó `dueAt` con saldo, Anulada. Registra pagos el responsable o un admin, nunca más que el saldo; solo el admin deshace uno (queda tachado con motivo). Pago, `paid` de la factura (con `lastPaymentId`) y actividad `payment` van en el mismo lote; las reglas cuadran `paid` con el pago. Con pagos vigentes la factura no se anula. Reportes muestran *Por cobrar* (`receivables`) desde las facturas vigentes escuchadas en vivo. Con factura vigente la venta no se reabre ni se borra (`LeadsService.locked`). Las reglas de leads van justas del tope de 1000 expresiones (4 servicios): medir antes de añadir más comprobaciones.
- Entrada de leads desde sitios web (`functions/src/`, guía para Astro en `docs/astro-intake.md`): `POST /api/intake` (rewrite de Hosting a la función `intake`, us-central1) con `Authorization: Bearer <empresa>.<clave>.<secreto>`. La función valida (`intake-core.ts`, puro y probado), limita a 30 envíos/min por clave y, en una transacción (`process.ts`), guarda la entrada y crea contacto + negocio (`source: web`, `origin` con sitio, página, UTM, interés y mensaje tal como llegaron) + actividad con lo que pidió + follow-up "Llamar" para ahora (con el interés en la nota), con el resumen del contacto. Contacto existente (email, si no teléfono): va a su dueño si sigue activo; si ya tiene un negocio abierto con él, nota + llamada en ese negocio. Si no, al responsable de la clave, y si no, a un admin activo; sin ninguno (su admin aún no ha entrado), al super-admin que creó la empresa, que queda dentro como admin `platform` (si ya estaba y le quitaron el acceso, 503). Guarda también las preguntas propias de cada formulario (`fields` {etiqueta: valor} y cualquier clave desconocida, hasta 20; `extraFields`) en `origin.fields`. Acepta nombres alternativos comunes (`business` → `company`, `service` → `interest`, `need` → `message`…, `ALIASES`). La ficha del negocio muestra arriba "Lo que pidió en la web" (`webForm`). Tras la transacción manda un **aviso por email con Resend** (`notify-core.ts` puro y probado, `notify.ts` la llamada) al responsable del negocio (salvo `notifyAssignee: false`) y a los `notifyEmails` del sitio (Ajustes → Sitios web → *Avisos*), con copia oculta siempre a los super-admins (`platformAdmins`, su `email` o el de su cuenta); un fallo del aviso solo queda en el log. La clave va en Secret Manager (`RESEND_API_KEY`, `firebase functions:secrets:set`); el remitente (`NOTIFY_FROM`, de un dominio verificado en Resend) y `APP_URL`, en `functions/.env`. Usa Admin SDK (sin reglas): un cambio en cómo la app crea negocios o en el resumen del contacto debe repetirse ahí.
- Índices compuestos requeridos (`firestore.indexes.json`): `followups (status, dueAt)` y `(assigneeId, status, dueAt)`; `leads (assigneeId, createdAt desc)` (valen en cualquier empresa: van por nombre de colección). Y de campo con alcance de grupo: `members.uid`, `invites.email`.

## Acceso y seguridad

- La config web de Firebase en `core/firebase.config.ts` es pública; la seguridad está en `firestore.rules`.
- Empresas: solo el super-admin (`platformAdmins/{uid}`) las crea en `/platform`, junto con la invitación de su primer admin. No hay "primer usuario que se queda de admin".
- Entrar (`AuthService.ensureMembership`): consultas de grupo de colecciones sobre `members` (`uid` = yo) e `invites` (`email` = mi email, minúsculas) en todas las empresas; las reglas solo devuelven lo propio (índices de campo de grupo en `firestore.indexes.json`). Consume las invitaciones de empresas donde aún no tiene ficha (aunque ya esté en otra); sin ninguna empresa activa, "Acceso pendiente". Con una empresa entra en ella; con varias, en la última elegida en este navegador (`localStorage` `crm-lead.tenant`) o, si no hay, pasa por `/select-company` (estado `choose`). `AuthService.tenants` lista sus empresas activas y `enterTenant(id)` cambia en vivo (los servicios rehacen sus consultas al pasar por `loading`). El nombre de la empresa va en el riel bajo "CRM Lead" (con varias, enlaza a `/select-company`) y en la barra móvil; el menú de cuenta tiene "Cambiar de empresa". El super-admin siempre puede cambiar (`AuthService.canSwitch`): `/select-company` le lista todas las empresas activas (en las que no está, entra como admin de la plataforma) y la barra de `/platform` tiene "Cambiar de empresa" e "Ir a {empresa}". Cada pantalla de acceso navega con `statusHome(status)` de `auth.guards.ts`. Una persona = una cuenta, con un rol distinto en cada empresa.
- Solo miembros `active` de una empresa `active` leen/escriben (las reglas leen `tenants/{t}` en `isMember()`). Contactos y catálogo: toda la empresa. Los datos de la raíz (anteriores a la multiempresa) ya no se leen.
- **Leads, su historial y sus follow-ups: un vendedor (`member`) solo ve y toca los suyos** (`assigneeId`); el admin ve todo. Las consultas de un vendedor deben filtrar `where('assigneeId', '==', uid)` o las reglas las rechazan (`LeadsService`, `FollowUpsService`).
- Roles (`admin` / `member` = vendedor): solo un admin cambia el rol o el acceso de **otro** miembro, con confirmación en línea en *Equipo*, y el de una invitación pendiente. Nadie cambia su propio rol ni acceso: así el equipo nunca se queda sin admin activo.
- Solo un admin reasigna (`LeadsService.reassign`, que arrastra los follow-ups pendientes) o cambia el responsable de un contacto. Un vendedor crea leads siempre a su nombre.
- Borrar un lead: admin, o su creador si sigue siendo el responsable.
- Una venta ganada solo la reabre (cambia de etapa) o la borra un admin (`LeadsService.locked`; las reglas lo exigen). El vendedor ve las etapas bloqueadas con aviso y la tarjeta fija en el pipeline.
- Archivar un contacto: solo admin (`ContactsService.archive`); sus negocios abiertos pasan a Perdido y sus follow-ups pendientes se cancelan en el mismo batch. Se oculta de *Clientes* salvo con el filtro *Archivados*. Reactivar lo puede hacer cualquiera: abrir un negocio nuevo con él lo reactiva.
- Borrar un contacto: solo admin, aunque tenga ventas (entonces pide escribir su nombre); se lleva sus negocios con historial, follow-ups y facturas anuladas. Si alguna venta tiene factura vigente, hay que anularla antes. Lo normal con un cliente es archivarlo: borrar lo saca también de los reportes.
- Control total del admin (solo admin, vendedores sin permisos nuevos): borra entradas del historial, servicios archivados, sitios web desactivados, miembros sin acceso (pasando antes sus negocios, contactos y facturas a otro) y facturas anuladas. **Todo borrado deja su entrada en `deletions` en el mismo lote** (también el de un vendedor que borra su negocio); un borrado nuevo debe llamar a `DeletionsService.record`.
- Cambios en reglas: añadir o ajustar su caso en `tests/rules/firestore.rules.test.ts` y pasar `npm run test:rules`.
- Cierre por inactividad (`core/idle.service.ts`, arrancado por el shell): 10 min sin ratón, teclado, toque o scroll cierran la sesión y llevan a `/login`, que explica el motivo. El último minuto muestra una cuenta atrás con "Seguir conectado". La última actividad se comparte entre pestañas en `localStorage` (`crm-lead.lastActivity`).
- Última entrada y salida (`sessions/{uid}`): `AuthService` anota la entrada solo si es un inicio nuevo (`metadata.lastSignInTime` de hace < 5 min, sin repetir en recargas) y la salida antes de `signOut` (botón o inactividad, máx. 2 s de espera). Una sesión restaurada ya caducada se cierra sin anotar salida, y cerrar el navegador no deja salida: *Equipo* lo muestra como "Salida sin registrar".
- Aviso de versión nueva (`core/app-version.ts`, pintado en `app.ts`): cada 5 min con la pestaña a la vista, al volver a ella y al recuperar la red, pide `/index.html` sin caché y compara los hashes de `main-*.js` y `styles-*.css` con los de la página cargada; en `ng serve` (sin hash) no hace nada. `index.html` y las rutas sin punto se sirven con `Cache-Control: no-cache` (`firebase.json`), para que recargar traiga siempre la versión publicada. Complementa `core/stale-chunks.ts`, que recarga si una navegación pide un chunk que ya no existe.
- Cabeceras de seguridad en `firebase.json` (nosniff, `frame-ancestors`, Referrer/Permissions-Policy, HSTS). Si cambia el dominio de hosting, actualizar `frame-ancestors`.
- Acceso con **Google o email y contraseña**; con el mismo email es la misma cuenta (un solo `members/{uid}`). El invitado crea su contraseña en `/login?mode=signup` con el email de la invitación; la cuenta queda en estado `unverified` (pantalla `/verify`) hasta que abre el enlace del correo, porque las reglas exigen `email_verified` (así nadie se queda con una invitación ajena). `/verify` comprueba sola cada 5 s y al volver a la pestaña. Errores de acceso con `authErrorKey`: nunca dicen si un email tiene cuenta. Contraseña: 8+ caracteres con letras y números (`passwordOk`). "Crear/Cambiar contraseña" del menú de cuenta envía el enlace de restablecer al propio email (sirve también a quien solo usa Google).
- Los enlaces de los correos abren `/auth/action` (confirmar email, contraseña nueva) solo si en la consola se puso esa URL como *action URL* de las plantillas; si no, usan la página genérica del proveedor. En pantalla nunca se nombra al proveedor de autenticación.
- Configuración necesaria en la consola de Firebase: habilitar los proveedores Google y Correo electrónico/contraseña en Authentication, poner las plantillas de correo en español con la *action URL* `https://<dominio>/auth/action`, y añadir el dominio de hosting a *Authorized domains*.

## Convenciones de UI

- Las **Reglas fijas** de `DESIGN.md` (13, decididas con Rafa) se cumplen en toda pantalla nueva o cambiada, empezando por la revisión con la skill impeccable antes del PR. Una regla nueva se añade ahí cuando Rafa la decide.
- Marca: **CRM Lead**, icono de embudo (`public/favicon.svg`, mismo dibujo en `shared/logo.ts`; si cambia uno, cambiar el otro y regenerar los PNG de `public/`). El nombre "CRM Lead" del riel, la barra móvil y la barra de `/platform` lleva al inicio (`/today`, o `/platform/companies` en Plataforma) con `.home-link`, cuya área cubre también el logo.
- Nada de modales para tareas en línea: completar/posponer/programar se abre debajo del elemento. El único diálogo es el panel de captura (tecla **N**), cuyo primer campo "¿Para quién?" busca contactos existentes y que termina con "¿Cómo quedó?" (Le interesa / Vendido); **/** abre la búsqueda de clientes.
- Accesibilidad AA (debe pasar AXE): objetivos ≥ 32px (44px en la barra móvil), urgencia siempre con texto y no solo con color.
- Sin tarjetas de métricas gigantes ni gradientes de texto.
