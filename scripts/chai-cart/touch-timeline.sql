-- Owner-only read-only detail. Paste an exact opaque Account label from the CSV;
-- the blank default is deliberately a no-op. No email address or message content.
with args as (
  select 'PASTE_Q_LABEL_HERE'::text as label,
         '2026-09-12 07:00Z'::timestamptz as start_at, '2026-12-11 08:00Z'::timestamptz as end_at
), contact as (
  select p.id,p.email,a.start_at,a.end_at
  from public.profiles p cross join args a
  where a.label = 'Q-'||upper(substr(md5('quiver-chai-report-v2:'||p.id::text),1,16))
    and p.analytics_is_real_user is true and p.allow_implicit_tracking is true and p.deleted_at is null
    and not coalesce(p.is_mock,false) and not coalesce(p.is_admin,false) and not coalesce(p.is_system_account,false)
), touches as (
  select e.created_at as observed_at,
    case when e.metadata->>'_platform' in ('native-ios','native-android') or e.event_type like 'native_%'
      then 'native' else 'web or unspecified' end as source,
    e.event_type::text as touch,
    case when e.event_type in ('native_open_from_push','native_open_from_email') then 'prompted'
         when e.event_type in ('native_app_first_open','native_app_foreground') then 'recorded; entry source unverified'
         else 'observed; not proof of independent return' end as evidence
  from public.user_events e join contact c on e.user_id=c.id
  where e.created_at>=c.start_at and e.created_at<c.end_at and not coalesce(e.bot_flagged,false)
    and coalesce(e.metadata->>'is_emulator','false')<>'true'
    and e.event_type in ('page_view','beach_view','forecast_interaction','native_app_first_open','native_app_foreground',
                         'native_open_from_push','native_open_from_email','session_log_submit','alert_rule_created')
  union all
  select e.received_at,'Resend','threaded reply','exact unique account email; reply contents not imported'
  from contact c join public.email_reply_events e on lower(trim(e.sender))=lower(trim(c.email))
  where e.received_at>=c.start_at and e.received_at<c.end_at
    and (nullif(e.thread_id,'') is not null or nullif(e.in_reply_to,'') is not null)
    and (select count(*) from public.profiles p where p.deleted_at is null and lower(trim(p.email))=lower(trim(c.email)))=1
  union all
  select e.clicked_at,'Resend','link click','unverified; may be a scanner'
  from contact c join public.email_send_log e on e.user_id=c.id
  where e.clicked_at>=c.start_at and e.clicked_at<c.end_at
  union all
  select e.event_timestamp,'RevenueCat',
    case when e.period_type='TRIAL' then 'trial started'
         when e.event_type='RENEWAL' then 'paid renewal' else 'paid start' end,'verified production store event'
  from contact c join public.revenuecat_provider_events e on e.app_user_id=c.id
  where e.event_timestamp>=c.start_at and e.event_timestamp<c.end_at and e.environment_verified is true
    and upper(e.environment)='PRODUCTION' and e.app_user_id_status='uuid'
    and e.store in ('APP_STORE','PLAY_STORE')
    and ((e.event_type='INITIAL_PURCHASE' and (e.period_type='TRIAL' or e.price>0))
      or (e.event_type='RENEWAL' and e.price>0 and e.period_type<>'TRIAL'))
)
select observed_at,source,touch,evidence from touches
order by observed_at,source,touch,evidence;
