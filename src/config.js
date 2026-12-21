// App-wide constants. Rename the product here.
export const BRAND = 'WhatsappPlus+';
export const TAGLINE = 'Clinic CRM for WhatsApp';
export const LOCALE = 'en-US';

// The demo clock starts at this local time every day, so the seeded schedule
// is always mid-morning and "live" whenever the app is opened.
export const DEMO_DAY_START = { h: 10, m: 30 };

// Live: data comes from the local server and staff sign in (npm run dev -- --mode live, B3).
// Anything else, including the public demo site, keeps everything in this browser.
export const LIVE = import.meta.env.VITE_DATA_SOURCE === 'live';
