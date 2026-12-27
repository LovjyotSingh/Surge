-- Keep the seeded venue ID so the catalog and its search documents stay in sync.
UPDATE venue
SET name = 'Mall of the Emirates, Dubai', latitude = 25.118060, longitude = 55.200560
WHERE id = 2 AND name = 'Coca-Cola Arena, Dubai' AND city = 'Dubai';
