// Next.js inlines this literal public environment lookup when the frontend is built.
export const PLATFORM_CURRENCY = process.env.NEXT_PUBLIC_PLATFORM_CURRENCY?.trim().toUpperCase() || 'USD';
