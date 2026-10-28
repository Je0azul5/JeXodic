# JeXodic: Entra External ID

## Arquitectura implementada

Vite sirve el cliente y envía `/auth` y `/api` al mismo servidor Node que se empaqueta para App Service. MSAL Node usa un cliente confidencial Web con código de autorización, PKCE S256, state y nonce de un solo uso. `GET /auth/callback` es una ruta real del servidor; no depende del router hash. No se solicita implicit grant ni conexión directa a Google. Solo se piden `openid profile`; no hacen falta Microsoft Graph ni permisos de API personalizados.

`jose` verifica firma RS256, issuer, audience, exp, iat, sub, tenant, oid y nonce usando el JWKS HTTPS del tenant. El issuer verificado en los metadatos públicos es:

`https://cab93418-13af-4320-98fd-cfeb1fcdcc4c.ciamlogin.com/cab93418-13af-4320-98fd-cfeb1fcdcc4c/v2.0`

No confundirlo con el hostname de authority `je0azul5.ciamlogin.com`. MSAL descubre los endpoints de la authority. No se guardan tokens del proveedor en el navegador ni en SQL. No hay cache global de tokens MSAL entre usuarios.

Las cookies son HttpOnly, SameSite=Lax, Path=/ y Secure con prefijo `__Host-` en HTTPS. Contienen 256 bits aleatorios; el servidor conserva solo su hash. Las solicitudes de acceso vencen a los 10 minutos; las sesiones tienen un máximo absoluto de siete días y sobreviven a reinicios usando el almacén persistente. No hay renovación indefinida: vencida la sesión se vuelve a Entra, donde puede reutilizarse su sesión SSO. Logout revoca primero la sesión local y después navega al endpoint de logout de Entra. No cierra la sesión global de Google. El POST de logout requiere origen exacto y token CSRF ligado a la sesión.

`GET /api/session` recupera sesión, nombre, ID interno y permiso Premium sin cache. Las API privadas vuelven a consultar el usuario habilitado y sus permisos/suscripciones de JeXodic; nunca confían en un ID ni rol enviado por el cliente, ni en las antiguas cabeceras Easy Auth. No se aceptan bearer tokens como sesiones de esta aplicación. Un fallo SQL produce error y no concede acceso.

El ID interno es un UUID independiente vinculado por `(TenantId,ObjectId)` validados. Este par permite compartir usuarios entre miniapps del mismo tenant, donde `sub` puede variar entre registros. No se usa correo ni se unen identidades por coincidencia de correo/nombre. El perfil de cuenta solo conserva el nombre visible; nacimiento y favoritos siguen en el navegador. Vincular otra identidad a un usuario existente requiere un futuro proceso explícito autenticado; no hay importación o unión automática.

## Comprobaciones reales del entorno — 28 de octubre de 2026

- Azure CLI confirmó `jexodic.azurewebsites.net`, grupo `gomun`, identidad `SystemAssigned`.
- Los metadatos públicos del tenant respondieron 200 y confirmaron issuer, JWKS y endpoints.
- Existe `cementory.database.windows.net`; tiene `miniapps` y `cementory`, ambas aparecían pausadas.
- JeXodic no tenía ajustes SQL ni Entra; solo configuración de IA y alojamiento.
- Se autorizó consultar el esquema de `miniapps`. El intento con token de Azure CLI falló con ELOGIN: el servidor no acepta esa identidad. La consulta de administradores Entra devolvió una lista vacía. No se obtuvo el esquema ni se leyeron datos de usuarios.
- No se cambió configuración de Azure ni se ejecutaron migraciones ni despliegues.

## Configuración exacta del portal

1. Cambia al tenant externo **jeminiapps**, ID `cab93418-13af-4320-98fd-cfeb1fcdcc4c`. Abre App registrations → **JeXodic**, client ID `11836551-efee-4532-93e4-c66845a9cd24`.
2. Authentication → Add a platform → **Web**. Registra estas URI exactas de acceso:

   | Entorno | Redirect URI |
   |---|---|
   | Desarrollo | `http://localhost:5173/auth/callback` |
   | Producción | `https://jexodic.azurewebsites.net/auth/callback` |

   Registra también como Web Redirect URI los destinos de retorno tras logout: `http://localhost:5173/auth/signed-out` y `https://jexodic.azurewebsites.net/auth/signed-out`. No son callbacks de Google. Deja desmarcados Access tokens e ID tokens de **Implicit grant and hybrid flows**; no habilites public client flows. No hace falta Front-channel logout URL para este cierre iniciado desde la aplicación.
3. Certificates & secrets → crea una credencial de **JeXodic**. Guarda su **Value** como `ENTRA_CLIENT_SECRET`, nunca el Secret ID ni el secreto de Google. No lo pegues en el chat ni en Git. Para Azure, usa App Service Environment variables o una referencia de Key Vault con los permisos correspondientes. Planifica su rotación antes del vencimiento.
4. Confirma External Identities → User flows → `RegistroJeXodic` → Applications: JeXodic asociado; Identity providers: Google y correo con código de un solo uso. Esta asociación elige el flujo; no se añade un parámetro B2C `p=RegistroJeXodic`.
5. App Service → Authentication: si Easy Auth estaba habilitado para otro diseño, deshabilítalo antes de probar esta integración, tras aprobar el cambio. Este código autentica directamente y no usa `/.auth/*`, `APP_SERVICE_AUTH_ENABLED` ni `AUTH_PROVIDERS`.
6. Tras preparar SQL y aprobar el despliegue, configura los ajustes de producción del ejemplo: `APP_SSO_ENABLED=true`, `PUBLIC_ORIGIN=https://jexodic.azurewebsites.net`, `ENTRA_TENANT_ID`, `ENTRA_CLIENT_ID`, `ENTRA_AUTHORITY`, `ENTRA_CLIENT_SECRET`, `SQL_SERVER=cementory.database.windows.net`, `SQL_DATABASE=miniapps`, `NODE_ENV=production`. Conserva los ajustes IA existentes. Ninguna credencial debe llevar prefijo `VITE_`.

## SQL: trabajo pendiente antes de producción

El archivo `web/migrations/001-miniapps-auth.sql` es un **borrador sin aplicar**. Primero un administrador debe habilitar acceso de lectura autorizado y revisar el esquema real de `miniapps`. Si ya existen perfiles, identidades, permisos o suscripciones compartidos, adaptar el repositorio SQL y la migración para reutilizarlos; no crear un segundo catálogo de usuarios. Este requisito bloquea considerar la persistencia SQL lista para producción.

El borrador propone el esquema aislado `miniapps_auth`: Users, Identities, AppPermissions, AppSubscriptions y State. ResolveIdentity usa transacción y bloqueo de rango para resolver concurrentemente una identidad sin duplicarla. Los permisos/suscripciones incluyen AppId; JeXodic consulta solo `jexodic`. Crear una cuenta no inserta permisos ni suscripciones. No se almacenan contraseñas, correo, credenciales de Google ni datos de nacimiento.

Una vez revisado, aplicar el SQL con una herramienta que soporte `GO`, bajo autorización de cambio y con respaldo. No ejecutarlo desde el arranque del servidor. Un administrador del servidor SQL debe configurar Microsoft Entra en el tenant propietario del recurso, crear el usuario contenido de la identidad administrada de **App Service jexodic** y conceder solamente SELECT en Users/AppPermissions/AppSubscriptions/State, INSERT/DELETE en State y EXECUTE en ResolveIdentity (ejemplos comentados en el archivo). No conceder db_owner ni escrituras de permisos/suscripciones a la aplicación. Los clientes finales del tenant externo no son los usuarios SQL.

Permitir conectividad de red entre App Service y SQL según la arquitectura aprobada, sin abrir el firewall globalmente. El controlador usa identidad administrada de App Service en Azure, TLS y certificado verificado; localmente, si configuras SQL, usa DefaultAzureCredential. No hay fallback a contraseñas. La compatibilidad de conexión y permisos reales sigue sin comprobar por ELOGIN.

State contiene el verificador PKCE temporal, nonce y state necesarios para el intercambio y el ID interno/CSRF de sesiones. Restringir su lectura a la aplicación y operadores autorizados. Los registros vencidos se purgan al insertar nuevo estado. El límite de acceso de 20 inicios/minuto por dirección y el presupuesto IA son por proceso; un despliegue con múltiples instancias debe añadir límites compartidos/perimetrales según el tráfico.

**Advertencia del IaC existente:** `infra/modules/app-service.bicep` reemplaza la colección de app settings. Si se vuelve a aplicar, deben restaurarse todos los ajustes SSO/SQL y secretos, además del de IA. No se modificó ni ejecutó infraestructura en este trabajo.

## Desarrollo y prueba manual

1. En `web`, copia `.env.example` a `.env.local` y completa **localmente** `ENTRA_CLIENT_SECRET`. Mantén `PUBLIC_ORIGIN=http://localhost:5173`; no alternes `127.0.0.1` y localhost. No definas SQL para probar con `.local/auth.json` (ignorado por Git, permisos privados, solo desarrollo).
2. Ejecuta `npm ci`, `npm test`, `npm run dev`. Abre `http://localhost:5173/#cuenta`. El puerto 5173 es fijo; el backend privado de desarrollo usa un puerto interno efímero. En Azure se utiliza el servidor empaquetado, no Vite.
3. Selecciona Crear cuenta o iniciar sesión. Prueba primero correo con código. Comprueba retorno a `/#cuenta`, nombre de sesión y `/api/session` autenticado. Cierra el navegador y vuelve: la cookie persistente recupera la sesión; reiniciar el backend conserva el ID interno en el archivo local o SQL.
4. Repite con Google. Si Google está en **Testing**, en Google Auth Platform → Audience (o OAuth consent screen → Test users) autoriza primero la cuenta exacta que probarás. No se pudo comprobar esta lista desde la sesión actual.
5. Cierra sesión y verifica `/api/session` anónimo y rechazo 401 de API privada. Una cuenta sin permiso Premium recibe 403; el registro no simula una compra. Conceder Premium para una prueba debe hacerse de forma administrativa y explícita en la aplicación `jexodic`.
6. Prueba cancelar el proveedor, volver atrás, callback sin state y recargar un callback ya consumido. No debe aparecer una sesión nueva ni mostrarse el mensaje crudo del proveedor.
7. Tras revisar SQL, ejecutar la migración aprobada, configurar el portal y autorizar un despliegue, repetir estas pruebas en producción y en una segunda instancia del servidor para comprobar persistencia compartida.

## Google: rotación y errores de Redirect URI

El secreto de Google expuesto en la captura **debe reemplazarse si sigue vigente**: genera otro en Google Cloud, actualízalo solo en el proveedor Google de Entra, verifica el acceso y revoca el anterior. No se necesita ese secreto en JeXodic ni en este chat.

Si aparece `redirect_uri_mismatch`, inspecciona en la solicitud a Google el valor real de `redirect_uri` y compáralo literalmente con Authorized redirect URIs del cliente Google. Microsoft documenta varios formatos: `https://je0azul5.ciamlogin.com/cab93418-13af-4320-98fd-cfeb1fcdcc4c/federation/oauth2`, `https://je0azul5.ciamlogin.com/je0azul5.onmicrosoft.com/federation/oauth2` y variantes con hostname GUID y `/federation/oidc/accounts.google.com`. No asumir cuál se envía sin observarlo. Las URI Google→Entra no son las dos URI `/auth/callback` de JeXodic.

Referencias oficiales: [MSAL Node para tenants externos](https://learn.microsoft.com/en-us/entra/identity-platform/tutorial-web-app-node-sign-in-sign-out), [Google en Entra External ID y lista de URI](https://learn.microsoft.com/en-us/entra/external-id/customers/how-to-google-federation-customers), [validación con jose](https://github.com/panva/jose), [mssql y autenticación Azure](https://github.com/tediousjs/node-mssql).

## Estado de validación

Comprobados: `npm test` (37 pruebas), `npm run package:azure`, arranque local del paquete (`/healthz`, `/api/session` y `/` con HTTP 200), `git diff --check` y `npm audit --json` (0 vulnerabilidades reportadas). MSAL generó una URL contra los metadatos reales con `response_type=code`, `response_mode=query`, PKCE S256 y el callback local exacto, usando una credencial ficticia que no se envió para ningún intercambio de tokens.

Las pruebas automatizadas usan proveedor simulado para el intercambio y claves RSA locales para verificar tokens válidos/manipulados. Comprueban PKCE, state, nonce, firma, issuer, audience, expiración, identidad estable, persistencia, revocación, CSRF y rechazo de identidades enviadas en cabeceras. Eso no demuestra un inicio de sesión real contra Entra ni el funcionamiento del SQL remoto. El intercambio completo requiere la credencial JeXodic y las Redirect URI configuradas; la prueba Google requiere cuenta autorizada y confirmar su rotación. No se han recibido ni solicitado secretos por chat.


## Continuación con credencial configurada

La comprobación segura `cd web && node scripts/check-entra.mjs` informa presencia/corrección de ajustes sin imprimir valores sensibles. `node scripts/check-entra.mjs --dev` obtiene la credencial de App Service en memoria, inicia Vite en `http://localhost:5173` con almacenamiento local y desconecta SQL de producción. No modifica Azure ni escribe la credencial a `.env.local`. Requiere Azure CLI autenticado con permiso de lectura de app settings y conectividad a Azure/Entra. Al cerrar el proceso deja de utilizarse esa copia en memoria. Para desarrollo independiente, completa las variables del ejemplo localmente; no es necesario volver a registrar Redirect URI.

Se verificó que el secreto está configurado, pero faltan en App Service `APP_SSO_ENABLED`, `ENTRA_TENANT_ID`, `ENTRA_CLIENT_ID`, `ENTRA_AUTHORITY`, `SQL_SERVER` y `SQL_DATABASE`. `PUBLIC_ORIGIN` y `NODE_ENV` coinciden con producción. Las rutas públicas `/api/session` y `/auth/login` devuelven 404: el paquete SSO todavía no está desplegado. No basta con guardar el secreto para habilitar el código nuevo.

El administrador Entra de `cementory` sigue sin configurar. La identidad administrada de JeXodic pertenece al tenant propietario del recurso `9367efa3-2f2d-4570-8ca0-8bd1c8ff760e`, con principal ID `b5e91570-7fe3-49c8-94ee-1138869d6be9`; no confundirlo con el client ID del registro External ID. La cuenta revisora de Azure CLI es `je0azul5@mrg5.onmicrosoft.com` (object ID `cc9f7881-5b6f-43f1-9beb-9a317cbb0837`).

[Solicitud SQL de permisos mínimos](miniapps-sql-access.sql): para revisar el esquema, usuario contenido + CONNECT + VIEW DEFINITION sobre miniapps, sin SELECT de datos ni escrituras. Tras revisar y aprobar la migración, el administrador la aplica y concede a la identidad administrada solo los permisos por objeto del archivo. No se requiere db_owner para el revisor ni para la aplicación. Azure RBAC Reader/Contributor por sí solo no concede acceso a los datos SQL. Es preciso configurar el administrador Entra y la ruta de red autorizada; no se han cambiado esos recursos.

El flujo real de Google alcanzó la página de Entra de registro y consentimiento; la URI Google→Entra observada fue `https://je0azul5.ciamlogin.com/cab93418-13af-4320-98fd-cfeb1fcdcc4c/federation/oauth2`. La cuenta de prueba pudo avanzar sin bloqueo por Testing ni error de coincidencia de URI. Esto no comprueba que el secreto de Google expuesto haya sido rotado.

Durante la prueba real se detectó `nonce_mismatch` en MSAL 7: esta versión exige recibir también el nonce esperado en `acquireTokenByCode`. Se corrigió para transmitir el nonce almacenado en la transacción, además de la validación independiente con jose. No se desactivó la comprobación de nonce. También se corrigió el cierre asíncrono del backend durante reinicios de Vite y se asigna un puerto interno efímero para evitar colisiones al recrear el servidor.


### Resultado de la prueba real

Con los dos consentimientos autorizados por el usuario, se completó el registro federado con Google, el intercambio de código y la validación del ID token; JeXodic mostró la cuenta autenticada. Se comprobó un segundo inicio de sesión, manteniendo un único usuario interno, y recuperación de sesión tanto al recargar como al reiniciar el servidor local. Logout revocó la sesión local y Entra mostró «You signed out of your account». No se cerró la sesión global de Google. Se añadió `client_id` a la solicitud estándar de logout para identificar la aplicación junto con `post_logout_redirect_uri`; se verificó el retorno automático a JeXodic en estado anónimo.

La prueba valida la credencial JeXodic guardada en App Service para este registro. No se copió a archivos ni se mostró. No se comprobó el método de código por correo ni la persistencia SQL remota. La producción sigue sin el paquete SSO y sin las variables señaladas arriba; no se desplegó ni se modificaron ajustes de Azure o datos SQL.

Documentación de permisos: [configurar autenticación Entra en Azure SQL](https://learn.microsoft.com/en-us/azure/azure-sql/database/authentication-aad-configure?view=azuresql), [usuarios y permisos de base de datos](https://learn.microsoft.com/en-us/azure/azure-sql/database/logins-create-manage?view=azuresql) y [logout iniciado por la aplicación](https://openid.net/specs/openid-connect-rpinitiated-1_0-final.html).
