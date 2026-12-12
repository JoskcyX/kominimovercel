-- ═══════════════════════════════════════════════════════════════════════════════════════════
-- 0008 · Downloadable materials
--
--  • class_resources.downloadable: the lecturer decides, per uploaded file, whether students may
--    save a copy to their own device. Off by default — nothing becomes downloadable unless the
--    lecturer turns it on.
--  • class_snapshot(): includes the flag so the student page knows whether to show a Download button.
--  • class_file_download(): the ONLY way a student gets a download link. It returns the storage key
--    and title only if the member is approved, the material is visible AND the lecturer allowed
--    downloads. (Viewing is unchanged and still goes through class_file_key().)
-- ═══════════════════════════════════════════════════════════════════════════════════════════

ALTER TABLE public.class_resources
  ADD COLUMN downloadable boolean NOT NULL DEFAULT false;

-- Same as 0007's class_snapshot(), plus 'downloadable' on each resource.
CREATE OR REPLACE FUNCTION public.class_snapshot(_member_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH me AS (SELECT class_id FROM public.class_members WHERE id = _member_id),
       c  AS (SELECT cl.* FROM public.classes cl JOIN me ON me.class_id = cl.id)
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM me) THEN NULL ELSE jsonb_build_object(
    'class_id', (SELECT id FROM c),
    'live',     (SELECT live_room_name IS NOT NULL FROM c),
    'rep',      (SELECT rep_member_id FROM c),
    -- id → [status, name] for every student, so each student's poll is answered from memory
    'members',  (SELECT coalesce(jsonb_object_agg(m.id::text, jsonb_build_array(m.status::text, m.name)), '{}'::jsonb)
                   FROM public.class_members m WHERE m.class_id = (SELECT class_id FROM me)),
    'resources', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'title', r.title, 'kind', r.kind, 'url', r.url,
                         'body', r.body, 'order_index', r.order_index,
                         'downloadable', (r.downloadable AND r.url LIKE 'storage:%')) ORDER BY r.order_index, r.created_at), '[]'::jsonb)
                   FROM public.class_resources r WHERE r.class_id = (SELECT class_id FROM me) AND r.visible),
    'quizzes',  (SELECT coalesce(jsonb_agg(jsonb_build_object('quiz_id', q.id, 'title', q.title, 'join_code', q.join_code,
                         'mode', cq.mode, 'pushed_at', cq.pushed_at, 'quiz_status', q.status, 'opens_at', q.opens_at,
                         'closes_at', q.closes_at) ORDER BY cq.created_at DESC), '[]'::jsonb)
                   FROM public.class_quizzes cq JOIN public.quizzes q ON q.id = cq.quiz_id
                  WHERE cq.class_id = (SELECT class_id FROM me) AND (cq.mode = 'async' OR cq.pushed_at IS NOT NULL)),
    'presentation', (SELECT jsonb_build_object('resource_id', c.presenting_resource_id, 'title', r.title, 'page', c.presenting_page)
                       FROM c LEFT JOIN public.class_resources r ON r.id = c.presenting_resource_id
                      WHERE c.presenting_resource_id IS NOT NULL)
  ) END
$$;

-- The storage key + title of a file this member may DOWNLOAD (else no rows).
CREATE OR REPLACE FUNCTION public.class_file_download(_member_id uuid, _resource_id uuid)
RETURNS TABLE (storage_key text, title text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT substr(r.url, 9), r.title
  FROM public.class_resources r JOIN public.class_members m ON m.class_id = r.class_id
  WHERE m.id = _member_id AND m.status = 'approved' AND r.id = _resource_id
    AND r.url LIKE 'storage:%' AND r.visible AND r.downloadable
$$;
GRANT EXECUTE ON FUNCTION public.class_file_download(uuid, uuid) TO app_runtime;
