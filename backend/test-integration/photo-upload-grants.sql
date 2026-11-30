BEGIN;
INSERT INTO users (email, password_hash) VALUES ('grant-test@example.invalid', 'synthetic') RETURNING id \gset
INSERT INTO photo_upload_grants (id, author_id, purpose, created_at, expires_at, cleanup_after)
VALUES ('00000000-0000-4000-8000-000000000001', :id, 'report', now(), now() + interval '15 minutes', now() + interval '135 minutes');
DO $$
BEGIN
  BEGIN
    INSERT INTO photo_upload_grants (id, author_id, purpose, created_at, expires_at, cleanup_after)
    SELECT '00000000-0000-4000-8000-000000000002', author_id, 'invalid', created_at, expires_at, cleanup_after
    FROM photo_upload_grants LIMIT 1;
    RAISE EXCEPTION 'invalid purpose accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    UPDATE photo_upload_grants SET expires_at = created_at - interval '1 second';
    RAISE EXCEPTION 'invalid expiry accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END $$;
ROLLBACK;
