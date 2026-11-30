ALTER TABLE laundry_attendance_policy
  ADD COLUMN confirmation_minutes integer NOT NULL DEFAULT 10 CHECK (confirmation_minutes BETWEEN 1 AND 60),
  ADD COLUMN strike_threshold integer NOT NULL DEFAULT 3 CHECK (strike_threshold BETWEEN 1 AND 20),
  ADD COLUMN handover_minutes integer NOT NULL DEFAULT 10 CHECK (handover_minutes BETWEEN 0 AND 60 AND handover_minutes % 5 = 0),
  ADD COLUMN queue_offer_minutes integer NOT NULL DEFAULT 5 CHECK (queue_offer_minutes BETWEEN 1 AND 30);

ALTER TABLE laundry_reservations
  ADD COLUMN confirmation_minutes integer NOT NULL DEFAULT 10 CHECK (confirmation_minutes BETWEEN 1 AND 60),
  ADD COLUMN handover_minutes integer NOT NULL DEFAULT 10 CHECK (handover_minutes BETWEEN 0 AND 60 AND handover_minutes % 5 = 0),
  DROP CONSTRAINT laundry_reservations_handover,
  ADD CONSTRAINT laundry_reservations_handover CHECK (
    (finished_at IS NULL AND original_ends_at IS NULL
      AND ends_at - use_ends_at IN (interval '0 minutes', make_interval(mins => handover_minutes)))
    OR (finished_at IS NOT NULL AND original_ends_at IS NOT NULL
      AND finished_at = use_ends_at AND original_ends_at >= ends_at
      AND ends_at - use_ends_at <= make_interval(mins => handover_minutes))
  );

ALTER TABLE laundry_queue_offers
  ADD COLUMN handover_minutes integer NOT NULL DEFAULT 10 CHECK (handover_minutes BETWEEN 0 AND 60 AND handover_minutes % 5 = 0);
