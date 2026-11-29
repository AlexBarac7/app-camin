ALTER TABLE laundry_end_reminder_emails RENAME TO laundry_notification_emails;
ALTER INDEX laundry_end_reminder_emails_due RENAME TO laundry_notification_emails_due;
ALTER TABLE laundry_notification_emails ADD COLUMN attempts integer NOT NULL DEFAULT 0;
