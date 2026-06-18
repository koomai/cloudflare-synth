-- Store a short prompt preview on the run row so the history sidebar can list runs
-- without an R2 read per run.

ALTER TABLE runs ADD COLUMN prompt_preview TEXT;
