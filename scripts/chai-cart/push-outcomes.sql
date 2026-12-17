-- Private read-only report. Refresh frame.asof explicitly (UTC).
-- A message can produce multiple rule receipts; keep one row per account/message.
-- A no-match means no corresponding event recorded, not no human return.
with frame as (select '2026-12-12 04:02Z'::timestamptz as asof),
attempts as materialized (
 select (array_agg(a.queue_id order by a.attempted_at,a.queue_id))[1] queue_id,
 (array_agg(a.rule_id order by a.attempted_at,a.queue_id))[1] rule_id,
 a.user_id,a.message_instance_id,min(a.attempted_at) sent_at
 from public.alert_delivery_attempts a join public.alert_rules r on r.id=a.rule_id and r.user_id=a.user_id
 cross join frame f where a.channel='push' and a.status='sent' and r.beach_id is not null
 and a.attempted_at>=f.asof-interval '7 days' and a.attempted_at<=f.asof-interval '2 hours'
 group by a.user_id,a.message_instance_id,case when a.message_instance_id is null then a.id end
),
reportable as (
 select a.*,p.timezone,z.name zone, q.window_start,q.window_end
 from attempts a join public.profiles p on a.user_id=p.id
 left join (select distinct name from pg_timezone_names) z on p.timezone=z.name
 left join public.alert_queue q on q.id=a.queue_id and q.user_id=a.user_id and q.rule_id=a.rule_id
 where p.analytics_is_real_user is true and p.allow_implicit_tracking is true and p.deleted_at is null
 and not coalesce(p.is_admin,false) and not coalesce(p.is_mock,false) and not coalesce(p.is_system_account,false)
),
by_send as (
 select s.*,coalesce(t.hits,0) hits,t.first_tap,t.first_return,t.first_decision,
 prior.dow,prior.hr,prior.days,prior.ties,
 s.sent_at at time zone s.zone as local_send
 from reportable s
 left join lateral (
    select count(*) filter (where e.event_type in ('native_open_from_push','alert_app_returned')) as hits,
     min(e.created_at) filter (where e.event_type='native_open_from_push') first_tap,
     min(e.created_at) filter (where e.event_type='alert_app_returned') first_return,
     min(e.created_at) filter (where e.event_type='alert_return_to_decision') first_decision
    from public.user_events e
    where s.message_instance_id is not null and e.user_id=s.user_id
     and (e.metadata->>'message_instance_id')=s.message_instance_id::text
     and e.created_at>=s.sent_at and e.created_at<s.sent_at+interval '2 hours'
     and e.event_type in ('native_open_from_push','alert_app_returned','alert_return_to_decision')
     and not coalesce(e.bot_flagged,false)
 ) t on true
 left join lateral (
   with activity as (
      select e.created_at at time zone s.zone as local_at
      from public.user_events e
      where s.zone is not null and e.user_id=s.user_id and e.created_at<s.sent_at and e.created_at>=s.sent_at-interval '56 days'
      and not coalesce(e.bot_flagged,false)
      and ((e.event_type='page_view' and e.metadata->>'_platform'='web')
        or (e.event_type in ('forecast_interaction','beach_view','session_log_submit','alert_rule_created')
          and e.metadata->>'_platform' in ('native-ios','native-android')))
      and coalesce(lower(e.metadata->>'utm_medium'),'') not in ('push','email')
      and coalesce(e.metadata->>'message_instance_id','')=''
   ), slots as (
      select extract(isodow from local_at)::int dow,extract(hour from local_at)::int hr,
        count(distinct local_at::date) days
      from activity group by 1,2 having count(distinct local_at::date)>=3
   )
   select *, count(*) over(partition by days) ties from slots order by days desc,dow,hr limit 1
 ) prior on true
),
export as (
 select 'Q-'||upper(substr(md5('quiver-chai-report-v2:'||user_id::text),1,16)) as account,
 sent_at,local_send,zone,
 case when message_instance_id is null then 'Unmatchable - no message ID'
      when hits>0 then 'Matched app return within 2h'
      else 'No matched app return recorded within 2h' end as returned,
 least(first_tap,first_return) return_at,first_decision,
 case when ties=1 then dow end dow,case when ties=1 then hr end hr,
 case when ties=1 then days end days,
 case when zone is null then 'Unknown - no timezone'
      when dow is null or ties<>1 then 'Unknown - no clear pre-send activity hour'
      when extract(isodow from local_send)=dow and extract(hour from local_send)=hr then 'Matches earlier recurring hour'
      else 'Outside earlier recurring hour' end as timing,
 case when window_start is null or window_end is null then 'No linked forecast window'
      when sent_at<window_start then 'Before forecast window'
      when sent_at>=window_end then 'After forecast window'
      else 'Within forecast window' end as forecast,
 case when window_start is not null then round(extract(epoch from (window_start-sent_at))/60)::int end as lead_minutes
 from by_send
)
select (select count(*) from attempts) total,
 json_agg(json_build_array(account,sent_at,local_send,zone,returned,return_at,first_decision,dow,hr,days,timing,forecast,lead_minutes)
 order by sent_at,account) rows from export;
