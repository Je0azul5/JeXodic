-- REQUEST FOR AN AUTHORIZED SQL ADMINISTRATOR; do not run automatically.
-- Connect directly to miniapps on cementory.database.windows.net.
-- SQL's resource tenant is 9367efa3-2f2d-4570-8ca0-8bd1c8ff760e,
-- NOT the customer External ID tenant cab93418-13af-4320-98fd-cfeb1fcdcc4c.
-- First configure a Microsoft Entra administrator on logical server cementory.

-- 1. Schema inspection only (no SELECT on application data and no writes).
-- Reviewer UPN verified through Azure CLI: je0azul5@mrg5.onmicrosoft.com
-- Reviewer object ID: cc9f7881-5b6f-43f1-9beb-9a317cbb0837
-- CREATE USER [je0azul5@mrg5.onmicrosoft.com] FROM EXTERNAL PROVIDER;
-- GRANT CONNECT TO [je0azul5@mrg5.onmicrosoft.com];
-- GRANT VIEW DEFINITION TO [je0azul5@mrg5.onmicrosoft.com];

-- 2. After schema inspection and explicit approval, an administrator applies
-- the reviewed migration. No db_owner or DDL permissions are requested for
-- the application or for the read-only schema reviewer.

-- 3. Runtime managed identity of App Service jexodic.
-- Object/principal ID: b5e91570-7fe3-49c8-94ee-1138869d6be9
-- Verify this object when resolving the name (names are not necessarily unique).
-- CREATE USER [jexodic] FROM EXTERNAL PROVIDER;
-- GRANT CONNECT TO [jexodic];
-- GRANT SELECT ON OBJECT::miniapps_auth.Users TO [jexodic];
-- GRANT SELECT ON OBJECT::miniapps_auth.AppPermissions TO [jexodic];
-- GRANT SELECT ON OBJECT::miniapps_auth.AppSubscriptions TO [jexodic];
-- GRANT SELECT, INSERT, DELETE ON OBJECT::miniapps_auth.State TO [jexodic];
-- GRANT EXECUTE ON OBJECT::miniapps_auth.ResolveIdentity TO [jexodic];
-- ResolveIdentity writes Users/Identities through the schema ownership chain.
-- Do not grant direct INSERT/UPDATE on Users, Identities or entitlements.
-- Adapt these object names if the reviewed schema reuses existing tables.

-- Separate prerequisite: approved network path from reviewer/App Service to
-- SQL TCP 1433. Do not enable global public access/Allow Azure services merely
-- to bypass a failed connection. Azure RBAC Contributor does not grant SQL data access.
