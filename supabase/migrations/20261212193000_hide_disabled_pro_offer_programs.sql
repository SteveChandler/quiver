-- Hide offers whose program is turned off. On 2026-12-12 both pro_offer_programs rows were set to
-- enabled=false, but list_owned_pro_offers did not read p.enabled, so enrolled users still saw
-- "Log 5 sessions, get a free month" in Settings while begin_pro_offer refused every claim.
-- An award stays listed while its program is enabled, while a claim is in flight, or while a
-- verified month is still running, so nobody loses sight of Pro they already have.
-- Rollback: re-apply list_owned_pro_offers from 20261018090100_session_waves_triggers.sql.
BEGIN;

CREATE OR REPLACE FUNCTION public.list_owned_pro_offers(p_user_id uuid) RETURNS jsonb
LANGUAGE sql SET search_path=public,pg_temp AS $$
 SELECT jsonb_build_object('contract_version',1,'user_id',p_user_id,'enrollment', (SELECT jsonb_build_object('terms_version',terms_version) FROM public.pro_offer_programs WHERE id='five_sessions_month' AND enabled AND automatic_enrollment AND approved_at<=now() AND expires_at>now() AND (max_awards IS NULL OR (SELECT count(*) FROM public.pro_offer_awards WHERE program_id='five_sessions_month')<max_awards) AND NOT EXISTS(SELECT 1 FROM public.pro_offer_awards WHERE user_id=p_user_id AND program_id='return_three_months' AND (state<>'verified' OR expires_at>now()))), 'offers',coalesce(jsonb_agg(jsonb_build_object(
 'award_id',a.id,'program_id',a.program_id,'months',p.months,'terms_version',a.terms_version,'state',a.state,
 'earned',a.earned_at IS NOT NULL,'claim_requested',a.claim_requested_at IS NOT NULL,
 'completed_sessions',(SELECT count(*) FROM public.sessions s WHERE user_id=p_user_id AND status='completed' AND deleted_at IS NULL AND NOT public.is_historical_file_import(s.source, s.arrival_time, s.duration_minutes, s.created_at)),
 'expires_at',CASE WHEN a.state='verified' THEN a.expires_at END,'mirror_verified',a.mirror_verified_at IS NOT NULL) ORDER BY a.enrolled_at),'[]'))
 FROM public.pro_offer_awards a JOIN public.pro_offer_programs p ON p.id=a.program_id WHERE a.user_id=p_user_id
 AND (p.enabled OR a.state IN ('reserved','handoff_started','unknown') OR (a.state='verified' AND a.expires_at>now()))
 AND (a.program_id='return_three_months' OR NOT EXISTS(SELECT 1 FROM public.pro_offer_awards other WHERE other.user_id=p_user_id AND other.program_id='return_three_months' AND (other.state<>'verified' OR other.expires_at>now())));
$$;

COMMIT;
