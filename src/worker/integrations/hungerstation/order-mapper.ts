import type { OrderMapping } from '../core/types';

/**
 * Default payload mapping for this marketplace. Intentionally empty: no payload format is assumed.
 * The canonical SmartManager shape is used until the administrator configures a mapping from the
 * marketplace's official documentation (Admin → Marketplaces → Specification).
 */
export const hungerstationMapping: OrderMapping = {};
