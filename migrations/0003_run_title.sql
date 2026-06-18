-- User-editable title for a run (shown in the history sidebar). Falls back to the
-- prompt preview when unset.

ALTER TABLE runs ADD COLUMN title TEXT;
