# GitHub Actions → JeXodic en Azure App Service

## Resultado preparado

Un solo workflow: `.github/workflows/main_jexodic.yml`. Se comprobó la copia local y el árbol completo de `Je0azul5/JeXodic` en `main`: no había archivos bajo `.github/workflows`. El árbol remoto consultado fue `ff6a0c13abc4fd9ded19963b9a25b4dabe3c4295`.

El workflow ejecuta `npm ci`, `npm test`, `npm run package:azure` y `npm run verify:azure` dentro de `web`, con Node.js 24 y runner Ubuntu 24.04. No usa el build de Sites/Worker (`npm run build`), que produce un formato diferente al de App Service. El ZIP correcto es `web/dist/jexodic-azure.zip`; contiene solamente `package.json` y `server.mjs`, con cliente, bibliotecas y recursos públicos embebidos. El manifest del ZIP inicia con `npm start` → `node server.mjs`. El servidor escucha en `0.0.0.0` y en el puerto `PORT` asignado por App Service.

`verify:azure` extrae el ZIP en una carpeta temporal, comprueba su lista exacta de archivos, Node 24, manifest y ausencia de dependencias externas, y arranca el servidor aislado para comprobar web, health y sesión. Esa prueba usa acceso abierto explícito, sin credenciales ni SQL, para verificar el empaquetado. No acredita autenticación ni conectividad SQL de producción.

Push a `main` y PR hacia `main` ejecutan las comprobaciones. Solo push a main o ejecución manual en main pueden desplegar. El job de despliegue está bloqueado hasta que la variable **de repositorio** `AZURE_DEPLOY_ENABLED` valga exactamente `true`; por defecto, vacía o false, se omite. Así se puede publicar y revisar el workflow sin lanzar el primer despliegue. El job también exige `environment: production`. No usa `pull_request_target`, publish profile, Azure client secret, ni permisos de escritura del repositorio.

El build tiene solo `contents: read`; `id-token: write` existe únicamente en el job de despliegue. El deploy descarga exclusivamente el ZIP verificado de la misma ejecución y commit, inicia sesión con OIDC y despliega mediante Azure Web Apps Deploy. No usa `auth-type: IDENTITY`, que requeriría un entorno con endpoint de identidad administrada; en un runner hospedado de GitHub, la identidad asignada por el usuario se autentica mediante la federación OIDC y su client ID. Antes de escribir comprueba runtime y comando de arranque; después comprueba `/healthz` y la sesión anónima de la nueva API. No ejecuta Bicep, no aplica migraciones, no configura app settings ni activa autenticación básica. No interrumpe un despliegue en curso cuando llega un push nuevo.

Las acciones están fijadas a commits completos verificados en los repositorios oficiales (checkout/setup-node v7, upload-artifact v7, download-artifact v8, Azure login v3 y Web Apps Deploy v3). Revisar las versiones y actualizar sus SHA cuando se publiquen correcciones.

## Identificadores verificados — 28 de octubre de 2026

| Configuración | Valor |
|---|---|
| Repositorio y rama | `Je0azul5/JeXodic`, `main` |
| Suscripción | `JeSubs` |
| Subscription ID | `683edf68-183f-4abd-9520-f25e5766bfef` |
| Tenant de los recursos Azure | `9367efa3-2f2d-4570-8ca0-8bd1c8ff760e` |
| Grupo de recursos | `gomun` |
| App Service | `jexodic` |
| Hostname | `jexodic.azurewebsites.net` |
| Runtime consultado | `NODE\|24-lts` |
| Comando de arranque consultado | `npm start` |
| Health check configurado | `/healthz` |
| Identidad runtime actual | `SystemAssigned` |
| Identidad de despliegue propuesta | `jexodic-mi`: aún no existe en la suscripción consultada |
| Client ID y principal ID de `jexodic-mi` | **Pendientes de crear/consultar; no inventados** |

El tenant de despliegue y el client ID de la identidad administrada **son distintos** del tenant y client ID de Entra External ID usados para clientes finales. No usar `cab93418-13af-4320-98fd-cfeb1fcdcc4c` ni `11836551-efee-4532-93e4-c66845a9cd24` para `azure/login`. La identidad de despliegue no necesita permisos SQL ni acceso Graph y no sustituye a la identidad administrada del runtime que accederá a SQL.

## Azure: configuración pendiente

Un administrador autorizado debe preparar lo siguiente, sin activar aún el despliegue:

1. En Managed Identities, crear la identidad **asignada por el usuario** `jexodic-mi`, suscripción JeSubs y grupo gomun. Copiar su **Client ID** para GitHub y verificar su Principal/Object ID para RBAC. No crear un secreto ni un registro de aplicación adicional para el despliegue.
2. En App Service `jexodic` → Access control (IAM), asignar **Website Contributor** a esa identidad, limitado al recurso exacto:

   `/subscriptions/683edf68-183f-4abd-9520-f25e5766bfef/resourceGroups/gomun/providers/Microsoft.Web/sites/jexodic`

   No asignar Contributor/Owner a toda la suscripción o al grupo. Website Contributor es el rol integrado documentado por Microsoft para esta integración; incluye capacidades de administración de la web, por lo que el scope se limita a una app. Este workflow solo realiza el despliegue y lecturas de configuración no sensible. No se añade la identidad de despliegue al runtime ni se le conceden permisos SQL.
3. En `jexodic-mi` → Federated credentials → Add → GitHub Actions deploying Azure resources, configurar:

   | Campo | Valor exacto |
   |---|---|
   | Organización/owner | `Je0azul5` |
   | Repositorio | `JeXodic` |
   | Entity type | **Environment** |
   | Environment | `production` |
   | Issuer | `https://token.actions.githubusercontent.com` |
   | Subject | `repo:Je0azul5/JeXodic:environment:production` |
   | Audience | `api://AzureADTokenExchange` |
   | Nombre propuesto de la federación | `github-production` |

   El nombre es una propuesta; el subject, issuer y audience deben coincidir exactamente. No seleccionar entidad Branch para este workflow: al usar un environment, el subject contiene `environment:production`, no `ref:refs/heads/main`. Si Deployment Center crea una federación de rama, adaptar/reemplazar esa federación antes de activar el flujo. La restricción a main se configura también en GitHub.
4. Mantener `NODE|24-lts` y el comando **`npm start`**. Verificar en App settings `SCM_DO_BUILD_DURING_DEPLOYMENT=false`, `WEBSITE_RUN_FROM_PACKAGE=1`, `NODE_ENV=production` y `PUBLIC_ORIGIN=https://jexodic.azurewebsites.net`. FTP/SCM basic authentication permanecen deshabilitados.
5. Mantener `ENTRA_CLIENT_SECRET` y `AZURE_OPENAI_API_KEY` exclusivamente en App Service/Key Vault. No copiarlos a GitHub ni a `.env` para CI. El build no los recibe, no descarga app settings y no los incluye en el artefacto. Los tres IDs de OIDC no son contraseñas ni credenciales permanentes y se guardan como variables de GitHub.

Crear la identidad/federación requiere permisos de administración de identidades en el grupo; conceder el rol requiere permiso para crear asignaciones RBAC sobre la app. Esas operaciones son tareas del administrador, no permisos que necesite el workflow en ejecución.

## GitHub: configuración pendiente

1. Publicar en `main`, después de revisar, **el conjunto de cambios de aplicación y dependencias requerido**, además del workflow y `verify-azure-package.mjs`. Hay cambios locales previos de SSO no publicados: no basta con subir únicamente el YAML si faltan las bibliotecas, scripts o código que usa. No incluir `.env.local`, `.local/`, credenciales ni `dist/`.
2. Settings → Environments: crear **`production`** y limitar Deployment branches a **Selected branches → main**. Configurar aprobación por revisores antes del primer despliegue cuando el plan/visibilidad del repositorio lo permita; la compuerta de variable permanece desactivada mientras se revisa la preparación.
3. En Settings → Secrets and variables → Actions → **Variables**, crear:

   | Variable | Valor |
   |---|---|
   | `AZURE_CLIENT_ID` | Client ID real de **jexodic-mi**, pendiente |
   | `AZURE_TENANT_ID` | `9367efa3-2f2d-4570-8ca0-8bd1c8ff760e` |
   | `AZURE_SUBSCRIPTION_ID` | `683edf68-183f-4abd-9520-f25e5766bfef` |
   | `AZURE_DEPLOY_ENABLED` | `false` inicialmente; variable de repositorio |

   Los tres IDs pueden estar en variables del environment production o del repositorio; evita definir valores contradictorios en ambos. La compuerta `AZURE_DEPLOY_ENABLED` debe ser variable del repositorio para evaluarse antes de entrar al environment. No se requiere ningún Azure secret, publish profile, `AZURE_CREDENTIALS` ni `ENTRA_CLIENT_SECRET` en GitHub.
4. Permitir las acciones oficiales usadas por el workflow si la organización aplica una allowlist. Proteger `main` con revisión y las comprobaciones del job de build según las reglas disponibles.

## Deployment Center: qué seleccionar

**No guardar «Add a workflow».** Generaría y publicaría un YAML genérico adicional que podría desplegar el directorio equivocado y duplicar el despliegue.

Después de que `.github/workflows/main_jexodic.yml` esté publicado en `main`, seleccionar **Use available workflow**, organización Je0azul5, repositorio JeXodic, rama main y el archivo existente `main_jexodic.yml`. Si la opción aparece antes de crear la identidad, preparar primero la identidad y la federación descritas arriba y elegir `jexodic-mi` como identidad existente. No es necesario usar Deployment Center para ejecutar este workflow: GitHub Actions + OIDC funcionan con la configuración manual descrita. Si el portal no detecta el archivo, no generar otro como solución alternativa; verificar que ya esté en main y actualizar el selector.

Guardar la configuración del portal puede crear/modificar federación, RBAC o la conexión de origen: revisar esos cambios y mantener `AZURE_DEPLOY_ENABLED=false`. Evitar una federación adicional de rama si ya se configuró la del environment production.

## Antes del primer despliegue

El SSO de producción requiere revisar el esquema real de SQL miniapps, aplicar la migración aprobada o adaptar el repositorio SQL al esquema existente y conceder acceso a la identidad runtime. La conexión de esquema falló anteriormente con ELOGIN y ese trabajo continúa pendiente. No activar despliegues mientras falte: las comprobaciones del paquete no sustituyen una prueba real de SQL. Ver [guía de Entra](entra-external-id.md) y [permisos SQL](miniapps-sql-access.sql).

Tras comprobar app settings, SQL, permisos/federación OIDC y que la CI de main termina bien, autorizar el primer despliegue y cambiar `AZURE_DEPLOY_ENABLED` a `true`. Ese cambio de variable no dispara un workflow: usar **Actions → JeXodic · Azure App Service → Run workflow → main** para el primero. Después, cada push a main desplegará automáticamente, sujeto a las protecciones del environment. Para detener despliegues futuros, volver la variable a false; no elimina ni revierte la versión publicada.

El workflow no modifica infraestructura ni aplica migraciones. Los despliegues de código preservan app settings; un despliegue Bicep separado sigue teniendo el riesgo existente de reemplazar la colección de settings. No se añade una ejecución de Bicep a este pipeline.

## Validación y límites

Validación completada: actionlint 1.7.12 sin errores de workflow/expresiones (`-shellcheck=`; ShellCheck no instalado), parseo YAML correcto y `git diff --check` sin errores. Con Node.js 24.22.1: `npm ci` completó con 0 vulnerabilidades reportadas, las 37 pruebas pasaron, `npm run package:azure` generó el ZIP y `npm run verify:azure` confirmó el contenido y el arranque aislado. El workflow no se ha publicado ni ejecutado en GitHub, ni se ha creado jexodic-mi, su federación o su rol. La autenticación OIDC y el despliegue remoto siguen pendientes de completar esa configuración y autorizar la primera ejecución.

Referencias: [App Service con GitHub Actions y OIDC](https://learn.microsoft.com/en-us/azure/app-service/deploy-github-actions), [Azure Login](https://github.com/Azure/login), [OIDC con Azure en GitHub](https://docs.github.com/en/actions/how-tos/secure-your-work/security-harden-deployments/oidc-in-azure), [Web Apps Deploy](https://github.com/Azure/webapps-deploy).
