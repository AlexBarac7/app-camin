CREATE TABLE laundry_schedule (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  weekly jsonb NOT NULL CHECK (jsonb_typeof(weekly) = 'array' AND jsonb_array_length(weekly) = 7),
  washer_minutes integer NOT NULL CHECK (washer_minutes BETWEEN 1 AND 1440),
  dryer_minutes integer NOT NULL CHECK (dryer_minutes BETWEEN 1 AND 1440),
  revision bigint NOT NULL DEFAULT 0
);

INSERT INTO laundry_schedule (weekly, washer_minutes, dryer_minutes)
SELECT jsonb_agg(CASE WHEN day <= 5 THEN jsonb_build_object('opens', '08:00', 'closes', '20:00') END
  ORDER BY day), 180, 240
FROM generate_series(1, 7) day;

CREATE TABLE laundry_schedule_exceptions (
  day date PRIMARY KEY,
  hours jsonb NOT NULL
);

CREATE FUNCTION laundry_schedule_for(local_day date)
RETURNS TABLE (opens_at timestamptz, closes_at timestamptz, washer_minutes integer,
  dryer_minutes integer, revision bigint)
LANGUAGE sql STABLE AS $$
  SELECT (local_day + (effective.hours ->> 'opens')::time) AT TIME ZONE 'Europe/Bucharest',
         (local_day + (effective.hours ->> 'closes')::time) AT TIME ZONE 'Europe/Bucharest',
         washer_minutes, dryer_minutes, revision
  FROM laundry_schedule
  LEFT JOIN laundry_schedule_exceptions exception ON exception.day = local_day
  CROSS JOIN LATERAL (
    SELECT coalesce(exception.hours, weekly -> (extract(isodow FROM local_day)::integer - 1)) AS hours
  ) effective
$$;

ALTER TABLE laundry_queue_entries DROP CONSTRAINT laundry_queue_entries_duration_minutes_check,
  ADD CHECK (duration_minutes BETWEEN 1 AND 1455);

ALTER TABLE laundry_notifications
  DROP CONSTRAINT equipment_notice_machine,
  ADD CONSTRAINT equipment_notice_machine CHECK (
    CASE WHEN kind IN ('access-request', 'announcement', 'laundry-policy') THEN machine_id IS NULL
      ELSE report_id IS NOT NULL OR machine_id IS NOT NULL END
  ),
  DROP CONSTRAINT laundry_notifications_kind_check;
ALTER TABLE laundry_notifications ADD CONSTRAINT laundry_notifications_kind_check CHECK (
  (announcement_id IS NULL AND (
    (reservation_id IS NULL AND report_id IS NULL AND kind IN (
      'shutdown', 'inspection', 'restored', 'access-request', 'queue-turn', 'laundry-policy'
    )) OR
    (reservation_id IS NULL AND report_id IS NOT NULL AND kind IN ('report-new', 'report-taken', 'report-resolved')) OR
    (reservation_id IS NOT NULL AND report_id IS NULL AND kind IN (
      'reservation-reminder', 'reservation-start', 'reservation-end-reminder', 'strike-issued', 'strike-received', 'strike-corrected'
    ))
  )) OR (kind = 'announcement' AND announcement_id IS NOT NULL
    AND reservation_id IS NULL AND report_id IS NULL AND machine_id IS NULL)
);
