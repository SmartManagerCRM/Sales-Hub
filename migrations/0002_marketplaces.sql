-- Marketplace directory. Endpoint specifications (config_json) are intentionally empty:
-- they are filled by the platform administrator ONLY from the marketplace's official documentation.
INSERT INTO marketplace_definitions (id, name, country, color, enabled, sort) VALUES
 ('hungerstation', 'HungerStation', 'SA', '#F5A300', 1, 10),
 ('mrsool',        'Mrsool',        'SA', '#14B08B', 1, 20),
 ('keeta',         'Keeta',         'SA', '#FFD100', 1, 30),
 ('the-chefz',     'The Chefz',     'SA', '#D6336C', 1, 40),
 ('custom',        'Other marketplace', 'SA', '#16845B', 1, 90);
