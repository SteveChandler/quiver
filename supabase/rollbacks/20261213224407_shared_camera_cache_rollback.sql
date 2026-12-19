-- Disable new loads first. Empty and delete the private camera-relay bucket
-- through the Storage API after all outstanding delivery URLs have expired.
begin;
drop function if exists public.claim_camera_resource(text, uuid);
drop function if exists public.publish_camera_resource(text, uuid, jsonb, integer);
drop table if exists public.camera_relay_cache;
commit;
