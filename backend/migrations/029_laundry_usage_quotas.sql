ALTER TABLE laundry_attendance_policy
  ADD COLUMN washer_quota_minutes integer NOT NULL DEFAULT 1800 CHECK (washer_quota_minutes > 0),
  ADD COLUMN dryer_quota_minutes integer NOT NULL DEFAULT 2400 CHECK (dryer_quota_minutes > 0);
