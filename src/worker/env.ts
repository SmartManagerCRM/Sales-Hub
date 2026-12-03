export interface Env {
  DB: D1Database;
  ASSETS?: Fetcher; // absent in the embedded-assets deployment
  ENVIRONMENT: string;
  APP_NAME: string;
  REQUIRE_EMAIL_VERIFICATION?: string;
  EMAIL_FROM?: string;
  // secrets
  CREDENTIAL_ENCRYPTION_KEY?: string;
  PLATFORM_ADMIN_EMAIL?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  RESEND_API_KEY?: string;
}

import type { Role } from '../shared/constants';
export interface Ctx {
  env: Env;
  req: Request;
  url: URL;
  user?: { id: string; email: string; name: string; locale: string; isPlatformAdmin: boolean; emailVerified: boolean };
  sessionId?: string;
  businessId?: string;
  role?: Role;
  branchIds?: string[] | null; // null = all
  waitUntil: (p: Promise<unknown>) => void;
  params: Record<string, string>;
}
