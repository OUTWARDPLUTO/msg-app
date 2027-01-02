// Legal & business compliance metadata.
// Override any value at build time via VITE_LEGAL_* environment variables
// (e.g. in Vercel Project Settings -> Environment Variables).
import { getBrandConfig } from './brand.js';

function readEnv(key, fallback) {
  const raw = import.meta.env?.[key];
  const val = typeof raw === 'string' ? raw.trim() : '';
  return val || fallback;
}

export function getLegalConfig() {
  const brand = getBrandConfig();
  const brandName = brand.appName || 'MSG — My Smart Gains';
  const shortName = brand.appName || 'MSG';

  return {
    brandName,
    shortName,
    legalEntityName: readEnv('VITE_LEGAL_ENTITY_NAME', 'My Smart Gains'),
    supportEmail: readEnv('VITE_LEGAL_EMAIL', 'support@mysmartgains.com'),
    supportPhone: readEnv('VITE_LEGAL_PHONE', '+91 98765 43210'),
    registeredAddress: readEnv('VITE_LEGAL_ADDRESS', 'New Delhi, Delhi 110001, India'),
    jurisdiction: readEnv('VITE_LEGAL_JURISDICTION', 'New Delhi, India'),
    grievanceOfficer: readEnv('VITE_LEGAL_GRIEVANCE_OFFICER', 'Grievance Officer, My Smart Gains'),
    supportHours: readEnv('VITE_LEGAL_SUPPORT_HOURS', 'Monday – Saturday, 10:00 AM – 7:00 PM IST'),
    websiteUrl: readEnv(
      'VITE_LEGAL_WEBSITE',
      typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin
        : 'https://mysmartgains.com'
    ),
    lastUpdated: 'January 2, 2027',
    annualPlanPrice: '₹5,999/year',
  };
}
