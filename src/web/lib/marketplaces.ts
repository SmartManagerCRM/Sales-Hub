export const MP_COLORS: Record<string, string> = { hungerstation: '#F5A300', mrsool: '#14B08B', keeta: '#E0B400', 'the-chefz': '#D6336C', custom: '#16845B' };
export const MP_NAMES: Record<string, string> = { hungerstation: 'HungerStation', mrsool: 'Mrsool', keeta: 'Keeta', 'the-chefz': 'The Chefz', custom: 'Other' };
export const mpName = (id: string) => MP_NAMES[id] ?? id;
