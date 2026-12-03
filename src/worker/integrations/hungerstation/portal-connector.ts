import type { SmartMechanism } from '../core/types';

/**
 * Authorized merchant-portal connector — NOT implemented.
 * It may only exist if HungerStation permits portal automation for this merchant in writing. It must never bypass
 * CAPTCHA/MFA/anti-bot controls, never use undocumented endpoints, and should use a user-authorized session rather than
 * stored merchant passwords. Heavy browser automation would run in a separate optional service, not in the Worker.
 */
export const portalMechanism: SmartMechanism = {
  id: 'portal', status: 'unavailable',
  reason: 'Requires written approval from HungerStation for portal automation. Not approved or implemented; no merchant passwords are collected.'
};
