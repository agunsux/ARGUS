-- =============================================================================
-- Migration 036: GTM Launch Accelerator — First-Party Funnel Events & UTM
--                Attribution on Waitlist (Strictly Additive, RLS Enabled)
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.gtm_funnel_events (
  id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  event_id TEXT,
  utm_source TEXT,
  utm_medium TEXT,
  utm_campaign TEXT,
  referrer_path TEXT,
  locale TEXT NOT NULL DEFAULT 'id',
  meta_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_gtm_funnel_events_type_created
  ON public.gtm_funnel_events (event_type, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_gtm_funnel_events_utm_event
  ON public.gtm_funnel_events (utm_source, event_id);

ALTER TABLE public.gtm_funnel_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.gtm_funnel_events FROM anon, authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tikum_app') THEN
    GRANT ALL ON TABLE public.gtm_funnel_events TO tikum_app;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'gtm_funnel_events' AND policyname = 'tikum_app_full_access') THEN
      CREATE POLICY tikum_app_full_access ON public.gtm_funnel_events FOR ALL TO tikum_app USING (true) WITH CHECK (true);
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') THEN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'gtm_funnel_events' AND policyname = 'postgres_full_access') THEN
      CREATE POLICY postgres_full_access ON public.gtm_funnel_events FOR ALL TO postgres USING (true) WITH CHECK (true);
    END IF;
  END IF;
END $$;

ALTER TABLE IF EXISTS public.ticket_waitlist_requests
  ADD COLUMN IF NOT EXISTS utm_source TEXT,
  ADD COLUMN IF NOT EXISTS utm_medium TEXT,
  ADD COLUMN IF NOT EXISTS utm_campaign TEXT,
  ADD COLUMN IF NOT EXISTS referrer_path TEXT;
