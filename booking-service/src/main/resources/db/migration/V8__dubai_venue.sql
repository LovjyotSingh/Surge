-- The booking service keeps a local copy for seat maps and ticket details.
UPDATE event_ref
SET venue_name = 'Mall of the Emirates, Dubai'
WHERE venue_name = 'Coca-Cola Arena, Dubai' AND zone_id = 'Asia/Dubai';
