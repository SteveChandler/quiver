-- Chai Cart read-only evidence report. No user IDs or message contents leave SQL.
-- Replace the endpoints to refresh (start inclusive, end exclusive).
with bounds as (
  select '2026-09-12 07:00Z'::timestamptz as start_at, '2026-12-11 08:00Z'::timestamptz as end_at
), profiles_ok as materialized (
  select p.id, tz.name as zone, p.allow_implicit_tracking is true as tracking_ok
  from public.profiles p
  left join (select distinct name from pg_timezone_names) tz on p.timezone = tz.name
  where p.analytics_is_real_user is true and p.deleted_at is null
    and not coalesce(p.is_mock,false) and not coalesce(p.is_admin,false) and not coalesce(p.is_system_account,false)
), activity as materialized (
  select e.user_id, e.event_type, e.created_at, e.metadata, p.tracking_ok, p.zone
  from public.user_events e join profiles_ok p on p.id=e.user_id cross join bounds b
  where not coalesce(e.bot_flagged,false) and e.created_at >= b.start_at and e.created_at < b.end_at
    and e.event_type in ('page_view','forecast_interaction','session_log_submit','native_app_first_open',
                          'native_open_from_push','native_open_from_email','native_app_foreground','alert_rule_created','beach_view')
    and (e.event_type not like 'native_%' or coalesce(e.metadata->>'is_emulator','false') <> 'true')
), qualified_billing as materialized (
  select r.app_user_id as user_id, r.event_timestamp,
    case when r.event_type='INITIAL_PURCHASE' and r.period_type='TRIAL' then 'trial_start'
         when r.event_type='INITIAL_PURCHASE' and r.price>0 then 'paid_start'
         when r.event_type='RENEWAL' and r.price>0 then 'paid_renewal' end as billing_kind
  from public.revenuecat_provider_events r join profiles_ok p on p.id=r.app_user_id cross join bounds b
  where r.event_timestamp >= b.start_at and r.event_timestamp < b.end_at and r.environment_verified is true
    and upper(r.environment)='PRODUCTION' and r.app_user_id_status='uuid'
    and r.store in ('APP_STORE','PLAY_STORE')
    and r.event_type in ('INITIAL_PURCHASE','RENEWAL')
), cohort as (
  select user_id from activity
  union select user_id from qualified_billing where billing_kind is not null
), distinct_native as (
  select user_id,event_type,
    coalesce(nullif(case when event_type='native_app_first_open' then metadata->>'native_install_id'
      when event_type='native_app_foreground' then metadata->>'foreground_instance_id'
      else metadata->>'message_instance_id' end,''), created_at::date::text) as touch_key,
    max(created_at) as latest
  from activity where tracking_ok and event_type like 'native_%' group by 1,2,3
), opens as (
  select user_id,
    count(*) filter(where event_type='native_app_first_open') as first_opens,
    max(latest) filter(where event_type='native_app_first_open') as last_first_open,
    count(*) filter(where event_type in ('native_open_from_push','native_open_from_email')) as linked_opens,
    max(latest) filter(where event_type in ('native_open_from_push','native_open_from_email')) as last_linked_open,
    count(*) filter(where event_type='native_app_foreground') as foregrounds,
    max(latest) filter(where event_type='native_app_foreground') as last_foreground
  from distinct_native group by 1
), billing as (
  select user_id, count(*) filter(where billing_kind='trial_start') as trials,
    max(event_timestamp) filter(where billing_kind='trial_start') as last_trial,
    count(*) filter(where billing_kind='paid_start') as paid_starts,
    count(*) filter(where billing_kind='paid_renewal') as renewals,
    max(event_timestamp) filter(where billing_kind in ('paid_start','paid_renewal')) as last_paid
  from qualified_billing where billing_kind is not null group by 1
), native_actions as (
  select user_id, count(*) filter(where event_type='forecast_interaction') forecast_actions,
    count(*) filter(where event_type='beach_view') beaches,
    count(*) filter(where event_type='session_log_submit') logs,
    count(*) filter(where event_type='alert_rule_created') alerts,
    count(distinct (created_at at time zone zone)::date) active_days, max(created_at) latest
  from activity where tracking_ok and metadata->>'_platform' in ('native-ios','native-android')
    and event_type in ('forecast_interaction','beach_view','session_log_submit','alert_rule_created')
  group by user_id
), unique_sender as (
  select lower(trim(email)) sender,(array_agg(id))[1] user_id from public.profiles
  where email is not null and deleted_at is null group by 1 having count(*)=1
), direct_replies as (
  select s.user_id,count(distinct x.provider_id) replies,max(x.received_at) last_reply
  from public.email_reply_events x join unique_sender s on lower(trim(x.sender))=s.sender
  cross join bounds b where x.received_at>=b.start_at and x.received_at<b.end_at
    and (nullif(x.thread_id,'') is not null or nullif(x.in_reply_to,'') is not null) group by 1
), recorded_clicks as (
  select x.user_id,count(*) n,max(x.clicked_at) last_click from public.email_send_log x cross join bounds b
  where x.clicked_at>=b.start_at and x.clicked_at<b.end_at group by 1
), timing_input as (
  -- Known prompted/unknown native entries remain in evidence, not in timing.
  select user_id, created_at at time zone zone as local_at, 1 as weight
  from activity where tracking_ok and zone is not null and event_type='page_view'
    and coalesce(lower(metadata->>'utm_medium'),'') not in ('email','push')
    and coalesce(metadata->>'message_instance_id','')=''
  union all
  -- First-party intentional app actions contribute to observed activity timing,
  -- not proof the app was opened independently.
  select user_id, created_at at time zone zone,
    case when event_type in ('session_log_submit','alert_rule_created') then 4 else 2 end
  from activity where tracking_ok and zone is not null
    and metadata->>'_platform' in ('native-ios','native-android')
    and event_type in ('forecast_interaction','beach_view','session_log_submit','alert_rule_created')
    and coalesce(lower(metadata->>'utm_medium'),'') not in ('email','push')
    and coalesce(metadata->>'message_instance_id','')=''
  union all
  -- A verified user-initiated start counts once as strong evidence. A renewal never moves the slot.
  select f.user_id, f.event_timestamp at time zone p.zone, 6
  from qualified_billing f join profiles_ok p on p.id=f.user_id
  where f.billing_kind in ('trial_start','paid_start') and p.tracking_ok and p.zone is not null
), per_local_hour as (
  select user_id, extract(isodow from local_at)::int as dow, extract(hour from local_at)::int as hour,
    local_at::date as day, max(weight) as weight
  from timing_input group by 1,2,3,4
), cadence as (
  select h.user_id, count(distinct day) filter(where day >= local_end - 14 and day < local_end) as recent_days,
    count(distinct day) filter(where day >= local_end - 28 and day < local_end - 14) as prior_days,
    local_end - max(day) filter(where day < local_end) as days_since
  from per_local_hour h join profiles_ok p on p.id=h.user_id cross join bounds b
  cross join lateral (select (b.end_at at time zone p.zone)::date local_end) t
  group by h.user_id,local_end
), scores as (
  select user_id,dow,hour,count(*) as weeks,sum(weight) as score
  from per_local_hour group by 1,2,3 having count(*)>=2
), ranked as (
  select *, row_number() over(partition by user_id order by score desc,weeks desc,dow,hour) AS slot_rank
  from scores
), report as (
  select 'Q-'||upper(substr(md5('quiver-chai-report-v2:'||c.user_id::text),1,16)) as label,
    case when not p.tracking_ok then 'Tracking not allowed' when p.zone is null then 'No timezone' when x.dow is null then 'Not enough repeat timing' else 'Observed in at least two weeks' end as timing,
    x.dow,x.hour,case when x.dow is not null then p.zone end as zone,x.weeks,y.dow as second_dow,y.hour as second_hour,
    o.first_opens,o.last_first_open,o.linked_opens,o.last_linked_open,o.foregrounds,o.last_foreground,
    case when p.tracking_ok then coalesce(b.trials,0) end as trials,case when p.tracking_ok then b.last_trial end as last_trial,
    case when p.tracking_ok then coalesce(b.paid_starts,0) end as paid_starts,
    case when p.tracking_ok then coalesce(b.renewals,0) end as renewals,case when p.tracking_ok then b.last_paid end as last_paid
  , a.forecast_actions,a.beaches,a.logs,a.alerts,a.active_days,a.latest,
    case when p.tracking_ok then m.replies end as replies,
    case when p.tracking_ok then m.last_reply end as last_reply,
    case when p.tracking_ok then k.n end as raw_clicks,
    case when p.tracking_ok then k.last_click end as last_click,
    d.recent_days,d.prior_days,d.days_since,
    case when d.prior_days >= 4 and d.recent_days * 2 <= d.prior_days and d.days_since >= 4 then 'Review: activity down' end as winback,
    case when d.prior_days >= 4 and d.recent_days * 2 <= d.prior_days and d.days_since >= 4 then
      case when coalesce(a.logs,0) >= 2 then 'Quick surf log template'
        when coalesce(a.forecast_actions,0)+coalesce(a.beaches,0)>0 then 'Free home-break alert or local forecast plan'
        else 'Free next-surf planning checklist' end end as perk
  from cohort c join profiles_ok p on p.id=c.user_id left join ranked x on x.user_id=c.user_id and x.slot_rank=1
    left join ranked y on y.user_id=c.user_id and y.slot_rank=2
    left join opens o on o.user_id=c.user_id left join billing b on b.user_id=c.user_id
    left join native_actions a on a.user_id=c.user_id left join direct_replies m on m.user_id=c.user_id
    left join recorded_clicks k on k.user_id=c.user_id left join cadence d on d.user_id=c.user_id
)
select json_agg(json_build_array(label,timing,dow,hour,zone,weeks,second_dow,second_hour,
  first_opens,last_first_open,linked_opens,last_linked_open,foregrounds,last_foreground,
  trials,last_trial,paid_starts,renewals,last_paid,forecast_actions,beaches,logs,alerts,active_days,latest,replies,last_reply,raw_clicks,last_click,recent_days,prior_days,days_since,winback,perk) order by label) as rows
from report;
