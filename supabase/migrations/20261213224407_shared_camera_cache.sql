begin;

-- Only trusted API workers see playlists or short-lived delivery URLs.
create table public.camera_relay_cache (
  resource_key text primary key check (resource_key ~ '^[0-9a-f]{64}$'),
  lease_owner uuid,
  payload jsonb check (octet_length(payload::text) <= 524288),
  expires_at timestamptz not null,
  check ((lease_owner is null) <> (payload is null))
);
create index camera_relay_expiry on public.camera_relay_cache (expires_at);
alter table public.camera_relay_cache enable row level security;
revoke all on public.camera_relay_cache from public, anon, authenticated;
grant select, insert, update, delete on public.camera_relay_cache to service_role;

-- A null owner can only observe. Waiting requests cannot accidentally take
-- over an expired lease. Never hold a transaction open during a network call.
create function public.claim_camera_resource(p_key text, p_owner uuid)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  v_payload jsonb;
begin
  select payload into v_payload from public.camera_relay_cache
    where resource_key = p_key and expires_at > clock_timestamp();
  if found then
    return coalesce(v_payload, '{"state":"busy"}'::jsonb);
  end if;
  if p_owner is null then
    return '{"state":"expired"}'::jsonb;
  end if;

  insert into public.camera_relay_cache as c (resource_key, lease_owner, expires_at)
    values (p_key, p_owner, clock_timestamp() + interval '40 seconds')
    on conflict (resource_key) do update
    set lease_owner = excluded.lease_owner, payload = null, expires_at = excluded.expires_at
    where c.expires_at <= clock_timestamp();
  if found then
    return '{"state":"claimed"}'::jsonb;
  end if;
  return '{"state":"busy"}'::jsonb;
end;
$$;

create function public.publish_camera_resource(
  p_key text, p_owner uuid, p_payload jsonb, p_ttl_ms integer
) returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  -- Keep the provider deadline across RPC transit. Unbounded responses use the normal TTL.
  v_deadline timestamptz := to_timestamp((p_payload ->> 'expiresAtMs')::double precision / 1000);
begin
  update public.camera_relay_cache set
    lease_owner = null,
    payload = case when v_deadline <= clock_timestamp() then '{"state":"expired"}'::jsonb
      else jsonb_build_object('state', 'ready', 'resource', p_payload) end,
    expires_at = least(clock_timestamp() + p_ttl_ms * interval '1 millisecond', v_deadline)
  where resource_key = p_key and lease_owner = p_owner
    and expires_at > clock_timestamp() and p_ttl_ms between 1 and 3600000;
  return found and (v_deadline is null or v_deadline > clock_timestamp());
end;
$$;

revoke all on function public.claim_camera_resource(text, uuid),
  public.publish_camera_resource(text, uuid, jsonb, integer) from public, anon, authenticated;
grant execute on function public.claim_camera_resource(text, uuid),
  public.publish_camera_resource(text, uuid, jsonb, integer) to service_role;

-- Fail on a conflicting bucket. Never reuse a public or unrelated bucket.
insert into storage.buckets (id, name, public, file_size_limit)
  values ('camera-relay', 'camera-relay', false, 10485760);

commit;
