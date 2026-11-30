CREATE TABLE IF NOT EXISTS public.blog_posts (
  id uuid PRIMARY KEY,
  slug text UNIQUE NOT NULL CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  status text NOT NULL CHECK (status IN ('DRAFT','SCHEDULED','PUBLISHED','ARCHIVED')),
  scheduled_publish_at timestamptz,
  published_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  document jsonb NOT NULL CHECK (jsonb_typeof(document) = 'object'),
  geo_score integer NOT NULL CHECK (geo_score BETWEEN 0 AND 100),
  geo_audit_json jsonb NOT NULL,
  CHECK (status <> 'SCHEDULED' OR scheduled_publish_at IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS blog_due_idx ON public.blog_posts (scheduled_publish_at) WHERE status = 'SCHEDULED';

CREATE TABLE IF NOT EXISTS public.blog_publish_runs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  trigger_source text NOT NULL CHECK (trigger_source IN ('VERCEL_CRON','ADMIN_MANUAL')),
  actor_id text,
  published_count integer NOT NULL CHECK (published_count >= 0),
  executed_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.blog_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.blog_publish_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.blog_posts, public.blog_publish_runs FROM PUBLIC;