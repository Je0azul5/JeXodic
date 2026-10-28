-- DRAFT: review against the existing miniapps schema before execution.
-- No migration runs at application startup. Back up the database before applying.
SET XACT_ABORT ON;
BEGIN TRANSACTION;
IF SCHEMA_ID('miniapps_auth') IS NULL EXEC('CREATE SCHEMA miniapps_auth');
IF OBJECT_ID('miniapps_auth.Users','U') IS NULL
CREATE TABLE miniapps_auth.Users (
  UserId uniqueidentifier NOT NULL CONSTRAINT PK_MiniappsAuthUsers PRIMARY KEY DEFAULT NEWID(),
  DisplayName nvarchar(200) NOT NULL,
  CreatedAt datetime2 NOT NULL DEFAULT SYSUTCDATETIME(),
  DisabledAt datetime2 NULL
);
IF OBJECT_ID('miniapps_auth.Identities','U') IS NULL
CREATE TABLE miniapps_auth.Identities (
  TenantId uniqueidentifier NOT NULL,
  ObjectId uniqueidentifier NOT NULL,
  UserId uniqueidentifier NOT NULL REFERENCES miniapps_auth.Users(UserId),
  CreatedAt datetime2 NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT PK_MiniappsAuthIdentities PRIMARY KEY (TenantId,ObjectId)
);
IF OBJECT_ID('miniapps_auth.AppPermissions','U') IS NULL
CREATE TABLE miniapps_auth.AppPermissions (
  UserId uniqueidentifier NOT NULL REFERENCES miniapps_auth.Users(UserId),
  AppId varchar(80) NOT NULL,
  Permission varchar(80) NOT NULL,
  CONSTRAINT PK_MiniappsAuthPermissions PRIMARY KEY (UserId,AppId,Permission)
);
IF OBJECT_ID('miniapps_auth.AppSubscriptions','U') IS NULL
CREATE TABLE miniapps_auth.AppSubscriptions (
  UserId uniqueidentifier NOT NULL REFERENCES miniapps_auth.Users(UserId),
  AppId varchar(80) NOT NULL,
  Status varchar(20) NOT NULL CHECK (Status IN ('active','cancelled','expired')),
  ExpiresAt datetime2 NOT NULL,
  CONSTRAINT PK_MiniappsAuthSubscriptions PRIMARY KEY (UserId,AppId)
);
IF OBJECT_ID('miniapps_auth.State','U') IS NULL
BEGIN
CREATE TABLE miniapps_auth.State (
  Kind varchar(16) NOT NULL CHECK (Kind IN ('sessions','transactions')),
  StateHash varchar(64) NOT NULL,
  Payload nvarchar(max) NOT NULL CHECK (ISJSON(Payload)=1),
  ExpiresAt datetime2 NOT NULL,
  CONSTRAINT PK_MiniappsAuthState PRIMARY KEY (Kind,StateHash)
);
CREATE INDEX IX_MiniappsAuthStateExpiry ON miniapps_auth.State(ExpiresAt);
END;
COMMIT;
GO
CREATE OR ALTER PROCEDURE miniapps_auth.ResolveIdentity
  @tenant uniqueidentifier, @object uniqueidentifier, @name nvarchar(200)
AS
BEGIN
  SET NOCOUNT ON;
  SET XACT_ABORT ON;
  BEGIN TRANSACTION;
  DECLARE @id uniqueidentifier;
  SELECT @id=UserId FROM miniapps_auth.Identities WITH (UPDLOCK,HOLDLOCK)
    WHERE TenantId=@tenant AND ObjectId=@object;
  IF @id IS NULL
  BEGIN
    SET @id=NEWID();
    INSERT miniapps_auth.Users(UserId,DisplayName) VALUES (@id,@name);
    INSERT miniapps_auth.Identities(TenantId,ObjectId,UserId) VALUES (@tenant,@object,@id);
  END
  ELSE UPDATE miniapps_auth.Users SET DisplayName=@name WHERE UserId=@id AND DisabledAt IS NULL;
  SELECT UserId,DisplayName FROM miniapps_auth.Users WHERE UserId=@id AND DisabledAt IS NULL;
  COMMIT;
END;
GO
-- After schema review, an administrator can create the contained database user
-- for the App Service managed identity (NOT the External ID customer tenant):
-- CREATE USER [jexodic] FROM EXTERNAL PROVIDER;
-- GRANT CONNECT TO [jexodic];
-- GRANT SELECT ON OBJECT::miniapps_auth.Users TO [jexodic];
-- GRANT SELECT ON OBJECT::miniapps_auth.AppPermissions TO [jexodic];
-- GRANT SELECT ON OBJECT::miniapps_auth.AppSubscriptions TO [jexodic];
-- GRANT SELECT ON OBJECT::miniapps_auth.State TO [jexodic];
-- GRANT INSERT, DELETE ON OBJECT::miniapps_auth.State TO [jexodic];
-- GRANT EXECUTE ON OBJECT::miniapps_auth.ResolveIdentity TO [jexodic];
-- Do not grant clients write access to permissions/subscriptions, or db_owner.
