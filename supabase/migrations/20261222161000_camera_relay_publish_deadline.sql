begin;

-- 20261213224407 reached production on 2026-12-14 in its first form, where
-- publication ignored the provider deadline. Replace only that function.
-- The signature is unchanged, so the service-only grants stay in place.
create or replace function public.publish_camera_resource(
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

commit;
