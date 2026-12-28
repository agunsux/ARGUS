-- Migration 036: Event Image Resolver Metadata Columns (Idempotent, Non-Destructive)
-- Target: PostgreSQL 14+ (canonical_events)
-- Stores verified remote URL provenance & Wikimedia/official attribution without
-- persisting ephemeral image files on container filesystem.

ALTER TABLE canonical_events
  ADD COLUMN IF NOT EXISTS image_source_url TEXT,
  ADD COLUMN IF NOT EXISTS image_source_type VARCHAR(32),
  ADD COLUMN IF NOT EXISTS image_credit TEXT,
  ADD COLUMN IF NOT EXISTS image_status VARCHAR(32),
  ADD COLUMN IF NOT EXISTS image_checked_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_canonical_events_image_status
  ON canonical_events (image_status);
