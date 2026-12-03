import type { FieldDef, MethodDef, SmartMechanism } from './types';

export const apiFields = (name: string): FieldDef[] => [
  { key: 'baseUrl', label: 'API Base URL', type: 'url', required: true, placeholder: 'https://api.example.com', help: `The base URL from ${name}'s official API documentation.` },
  { key: 'apiKey', label: 'API Key', secret: true, required: true, type: 'password', help: 'Issued by the marketplace. A Branch ID is not an API key.' },
  { key: 'merchantId', label: 'Merchant ID', help: 'Only if the marketplace API requires it.' }
];
export const oauthFields = (name: string): FieldDef[] => [
  { key: 'tokenUrl', label: 'Token URL', type: 'url', required: true, help: `OAuth token endpoint from ${name}'s documentation.` },
  { key: 'baseUrl', label: 'API Base URL', type: 'url', required: true },
  { key: 'clientId', label: 'Client ID', secret: true, required: true },
  { key: 'clientSecret', label: 'Client Secret', secret: true, required: true, type: 'password' },
  { key: 'merchantId', label: 'Merchant ID' },
  { key: 'scope', label: 'Scope', help: 'Only if the marketplace requires one.' }
];
export const emailMechanism: SmartMechanism = {
  id: 'email', status: 'unavailable', reason: 'E-mail order parsing needs a documented, permitted notification format from the marketplace. Not yet available.'
};
export const oauthMechanism: SmartMechanism = {
  id: 'oauth', status: 'unavailable', reason: 'Authorized OAuth (authorization-code) connections require marketplace-issued app registration. Not yet available.'
};
export const manualMethod: MethodDef = { method: 'manual', note: 'Add orders manually or import a CSV. Works without any marketplace approval.' };
