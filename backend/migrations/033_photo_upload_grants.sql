CREATE TABLE photo_upload_grants (
  id uuid PRIMARY KEY,
  author_id bigint NOT NULL REFERENCES users(id),
  purpose text NOT NULL CHECK (purpose IN ('report', 'announcement')),
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  cleanup_after timestamptz NOT NULL,
  report_id bigint UNIQUE REFERENCES laundry_reports(id),
  announcement_photo_id bigint UNIQUE REFERENCES admin_announcement_photos(id),
  CHECK (created_at < expires_at AND expires_at < cleanup_after),
  CHECK ((report_id IS NULL OR (purpose = 'report' AND announcement_photo_id IS NULL))
    AND (announcement_photo_id IS NULL OR (purpose = 'announcement' AND report_id IS NULL)))
);

CREATE INDEX photo_upload_grants_author ON photo_upload_grants (author_id);
CREATE INDEX photo_upload_grants_cleanup ON photo_upload_grants (cleanup_after, id);
