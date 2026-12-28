-- Admin Users page (2026-12-28): every login in one list, with when it last signed in and whether it
-- still has the default password. Passwords stay hashed; nobody can read them.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- True when this bcrypt hash is of the default password (DEFAULT_PASSWORD in src/lib/server/auth.ts;
-- tests/unit/usersList.test.ts fails if the two ever differ). A value that is not a bcrypt hash is
-- never the default.
CREATE OR REPLACE FUNCTION is_default_password(hash TEXT) RETURNS BOOLEAN
LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
    IF hash IS NULL OR hash NOT LIKE '$2%' THEN
        RETURN false;
    END IF;
    RETURN hash = crypt('Test1234!', hash);
EXCEPTION WHEN others THEN
    RETURN false;
END;
$$;

-- Kept by the database itself on every insert and password change, so no code that sets a password
-- (resets, imports, migrations, scripts) can leave it wrong.
CREATE OR REPLACE FUNCTION set_password_is_default() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    NEW.password_is_default := is_default_password(NEW.password_hash);
    RETURN NEW;
END;
$$;

DO $$
DECLARE t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY['admins', 'vendors', 'plant_managers', 'pumps'] LOOP
        EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ', t);
        EXECUTE format(
            'ALTER TABLE %I ADD COLUMN IF NOT EXISTS password_is_default BOOLEAN NOT NULL DEFAULT false', t);
        -- Once, for the passwords already there (one bcrypt check per login).
        EXECUTE format('UPDATE %I SET password_is_default = is_default_password(password_hash)', t);
        EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_password_is_default', t);
        EXECUTE format(
            'CREATE TRIGGER %I BEFORE INSERT OR UPDATE OF password_hash ON %I
             FOR EACH ROW EXECUTE FUNCTION set_password_is_default()',
            t || '_password_is_default', t);
    END LOOP;
END;
$$;
