# Camera viewers

The web and native players send `cam_playback` to PostHog when tracking is allowed and the visible video clock advances. The first valid interval starts the session. A heartbeat requires more progress after at least 15 seconds. Pausing, leaving the view or changing the source ends the session. A brief stall or live re-sync does not end it. The jump in the clock is not counted. A playback gap longer than 45 seconds starts a new session when playback resumes.

Each event includes a random `playback_id`, `beach_id`, `surface` (home or beach_detail), `phase`, increasing `sequence` and cumulative `played_seconds`. The event payload omits the camera URL. SDKs add platform and environment metadata. The install sheet keeps its own clock.

On the web, consent withdrawal, a pending consent check, a new identity or a PostHog reset discards the old ID and progress without sending another event. Tracking resumes with a new ID only after consent and fresh visible playback. The previous session expires from the active count within 45 seconds.

## Active viewers

Run this query in the Quiver PostHog SQL editor. It counts distinct tracked people and active players separately. Two visible players for one person count as two players and one viewer. A stop with a higher sequence wins even if PostHog receives events out of order. A session without a final stop disappears after 45 seconds. Ingestion delays can affect this estimate.

```sql
SELECT uniqExact(viewer) AS active_viewers, count() AS active_players
FROM (
  SELECT properties.playback_id AS playback,
         argMax(person_id, toInt(properties.sequence)) AS viewer,
         argMax(properties.phase, toInt(properties.sequence)) AS latest_phase
  FROM events
  WHERE event = 'cam_playback'
    AND timestamp <= now()
    AND properties.playback_id IS NOT NULL
    AND coalesce(properties.$is_emulator, false) = false
    AND (
      (properties.platform = 'web' AND properties.$app_namespace IS NULL
        AND properties.environment = 'production')
      OR (properties.platform IN ('native-ios', 'native-android')
        AND properties.$app_namespace IS NOT NULL AND properties.expo_channel = 'production')
    )
    AND timestamp >= now() - INTERVAL 45 SECOND
  GROUP BY playback
)
WHERE latest_phase IN ('start', 'heartbeat')
```

## Recent viewers

```sql
SELECT min(timestamp) AS first_seen, max(timestamp) AS last_seen,
       uniqExactIf(person_id, timestamp >= now() - INTERVAL 1 DAY) AS viewers_24h,
       uniqExact(person_id) AS viewers_7d
FROM events
WHERE event = 'cam_playback'
  AND timestamp <= now()
  AND properties.playback_id IS NOT NULL
  AND coalesce(properties.$is_emulator, false) = false
  AND (
    (properties.platform = 'web' AND properties.$app_namespace IS NULL
      AND properties.environment = 'production')
    OR (properties.platform IN ('native-ios', 'native-android')
      AND properties.$app_namespace IS NOT NULL AND properties.expo_channel = 'production')
  )
  AND timestamp >= now() - INTERVAL 7 DAY
  AND properties.phase IN ('start', 'heartbeat')
HAVING count() > 0
```

Use the first and last event timestamps to check coverage. Treat empty results before rollout as missing data. For one beach, add a `properties.beach_id` filter inside the event query. The queries exclude emulators and restrict native events to the production channel. Verify production platform and channel values after each release.

Visible autoplay counts. Consent opt-outs, older app builds, invisible players, failed loads, stills, external links and third-party embeds can leave playback unmeasured. Anonymous identities can split across devices. Preserve these limits when reporting viewer counts. Use provider request logs to verify shared delivery.

## Weekly web usage

For `surf-cam-hls-playback`, count distinct web viewers with `cam_playback`, `phase = 'start'` and `environment = 'production'` in the week. Compare that count with `web_wau`. Count a viewer once even if they start playback more than once. [PR #1780](https://github.com/SteveChandler/quiver/pull/1780)
