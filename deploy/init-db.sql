\getenv shadow_password SHADOW_DB_PASSWORD
CREATE ROLE shadow LOGIN PASSWORD :'shadow_password';
ALTER DATABASE shadow OWNER TO shadow;
ALTER SCHEMA public OWNER TO shadow;
