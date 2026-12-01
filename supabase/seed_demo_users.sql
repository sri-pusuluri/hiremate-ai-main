-- Seed / repair the four demo personas shown on the login screen (?demo=true).
--
-- Run manually in the Supabase SQL editor (or psql as postgres). Idempotent:
-- creates missing users, and resets password / confirms email / fixes role and
-- tenant for users that already exist.
--
-- Not a migration on purpose: these are well-known weak passwords and should
-- not be applied automatically to every environment.
--
-- Role mapping follows supabase/functions/invite-user: the app_role enum only
-- has 'admin' | 'recruiter'. Platform super admin is derived from the email
-- (admin@hiremate.ai) in useAuth; tenant comes from user_roles.client_id.

DO $$
DECLARE
  rec RECORD;
  fk RECORD;
  v_uid uuid;
  v_old_commit uuid;
  c_commit CONSTANT uuid := '00000000-0000-0000-0000-000000000004';
  c_zool   CONSTANT uuid := '00000000-0000-0000-0000-000000000001';
BEGIN
  -- The app hardcodes these tenant IDs (DEFAULT_COMMIT_CLIENT / DEFAULT_ZOOL_CLIENT
  -- in useAuth, invite-user, etc.). If a tenant exists under a different ID
  -- (e.g. Commit created via the UI), re-key it to the canonical ID and move
  -- every row that references it via a foreign key to public.clients(id).
  -- NB: variables are assigned with := and no scratch tables are used, because
  -- the Supabase dashboard mistakes select-into for table creation and injects
  -- "ALTER TABLE ... ENABLE ROW LEVEL SECURITY" lines that break the script.
  v_old_commit := (SELECT id FROM public.clients
                    WHERE slug = 'commit' AND id <> c_commit LIMIT 1);

  IF v_old_commit IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.clients WHERE id = c_commit) THEN
    -- Free the unique slug, clone the row (all columns) under the canonical id.
    UPDATE public.clients SET slug = 'commit__rekey_old' WHERE id = v_old_commit;
    INSERT INTO public.clients
      SELECT (jsonb_populate_record(
                NULL::public.clients,
                to_jsonb(c) || jsonb_build_object('id', c_commit, 'slug', 'commit')
             )).*
        FROM public.clients c
       WHERE c.id = v_old_commit;

    FOR fk IN
      SELECT cl.relnamespace::regnamespace::text AS sch, cl.relname AS tbl, a.attname AS col
        FROM pg_constraint con
        JOIN pg_class cl     ON cl.oid = con.conrelid
        JOIN pg_attribute a  ON a.attrelid = con.conrelid AND a.attnum = con.conkey[1]
       WHERE con.contype = 'f'
         AND con.confrelid = 'public.clients'::regclass
         AND array_length(con.conkey, 1) = 1
    LOOP
      EXECUTE format('UPDATE %I.%I SET %I = $1 WHERE %I = $2', fk.sch, fk.tbl, fk.col, fk.col)
        USING c_commit, v_old_commit;
    END LOOP;

    DELETE FROM public.clients WHERE id = v_old_commit;
    RAISE NOTICE 'Re-keyed Commit client % -> %', v_old_commit, c_commit;
  END IF;

  -- Ensure both tenants exist.
  INSERT INTO public.clients (id, name, slug, theme_color) VALUES
    (c_zool,   'Zool',   'zool',   '#2563eb'),
    (c_commit, 'Commit', 'commit', '#10b981')
  ON CONFLICT DO NOTHING;

  IF NOT EXISTS (SELECT 1 FROM public.clients WHERE id = c_commit)
     OR NOT EXISTS (SELECT 1 FROM public.clients WHERE id = c_zool) THEN
    RAISE EXCEPTION 'Commit/Zool tenant missing under canonical id; check public.clients slugs';
  END IF;

  FOR rec IN
    SELECT * FROM (VALUES
      ('admin@hiremate.ai',     'admin123',     'HireSort SuperAdmin',    'admin'::public.app_role,     NULL::uuid),
      ('admin@commit.com',      'commit123',    'Commit Workspace Admin', 'admin'::public.app_role,     '00000000-0000-0000-0000-000000000004'::uuid),
      ('admin@zool.in',         'zool123',      'Zool Workspace Admin',   'admin'::public.app_role,     '00000000-0000-0000-0000-000000000001'::uuid),
      ('recruiter@hiremate.ai', 'recruiter123', 'Jane Recruiter',         'recruiter'::public.app_role, '00000000-0000-0000-0000-000000000001'::uuid)
    ) AS t(email, password, full_name, role, client_id)
  LOOP
    v_uid := (SELECT id FROM auth.users WHERE lower(email) = rec.email LIMIT 1);

    IF v_uid IS NULL THEN
      v_uid := gen_random_uuid();

      -- Fires public.handle_new_user(), which creates the profile + a default role.
      INSERT INTO auth.users (
        instance_id, id, aud, role, email, encrypted_password,
        email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
        created_at, updated_at,
        confirmation_token, recovery_token, email_change, email_change_token_new
      ) VALUES (
        '00000000-0000-0000-0000-000000000000', v_uid, 'authenticated', 'authenticated',
        rec.email, extensions.crypt(rec.password, extensions.gen_salt('bf')),
        now(), '{"provider":"email","providers":["email"]}'::jsonb,
        jsonb_build_object('full_name', rec.full_name),
        now(), now(),
        '', '', '', ''
      );

      INSERT INTO auth.identities (
        id, provider_id, user_id, identity_data, provider,
        last_sign_in_at, created_at, updated_at
      ) VALUES (
        gen_random_uuid(), v_uid::text, v_uid,
        jsonb_build_object('sub', v_uid::text, 'email', rec.email, 'email_verified', true),
        'email', now(), now(), now()
      );
    ELSE
      UPDATE auth.users
         SET encrypted_password = extensions.crypt(rec.password, extensions.gen_salt('bf')),
             email_confirmed_at = COALESCE(email_confirmed_at, now()),
             banned_until       = NULL,
             raw_user_meta_data = COALESCE(raw_user_meta_data, '{}'::jsonb)
                                  || jsonb_build_object('full_name', rec.full_name),
             updated_at         = now()
       WHERE id = v_uid;

      IF NOT EXISTS (SELECT 1 FROM auth.identities WHERE user_id = v_uid AND provider = 'email') THEN
        INSERT INTO auth.identities (
          id, provider_id, user_id, identity_data, provider,
          last_sign_in_at, created_at, updated_at
        ) VALUES (
          gen_random_uuid(), v_uid::text, v_uid,
          jsonb_build_object('sub', v_uid::text, 'email', rec.email, 'email_verified', true),
          'email', now(), now(), now()
        );
      END IF;
    END IF;

    -- Profile
    INSERT INTO public.profiles (id, email, full_name)
    VALUES (v_uid, rec.email, rec.full_name)
    ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email, full_name = EXCLUDED.full_name;

    -- Exactly one role row (useAuth reads it with maybeSingle()).
    DELETE FROM public.user_roles WHERE user_id = v_uid;
    INSERT INTO public.user_roles (user_id, role, client_id)
    VALUES (v_uid, rec.role, rec.client_id);
  END LOOP;
END $$;

-- Check
SELECT u.email, u.email_confirmed_at IS NOT NULL AS confirmed, r.role, r.client_id
  FROM auth.users u
  LEFT JOIN public.user_roles r ON r.user_id = u.id
 WHERE u.email IN ('admin@hiremate.ai','admin@commit.com','admin@zool.in','recruiter@hiremate.ai')
 ORDER BY u.email;
