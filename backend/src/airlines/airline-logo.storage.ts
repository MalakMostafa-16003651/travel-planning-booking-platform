import { promises as fs } from 'node:fs';
import { join } from 'node:path';

export const AIRLINE_LOGO_FIELD = 'logo';
export const AIRLINE_LOGO_MAX_BYTES = 5 * 1024 * 1024; // GEN-08: 5 MB

/** Read logos from checkouts that received uploads before MongoDB storage was added. */
export async function readLegacyAirlineLogo(airlineId: string): Promise<{ data: Buffer; mimeType: string } | null> {
  const logoDirectory = join(process.cwd(), 'uploads', 'airline-logos');
  for (const [extension, mimeType] of [['png', 'image/png'], ['jpg', 'image/jpeg']] as const) {
    try {
      return { data: await fs.readFile(join(logoDirectory, `${airlineId}.${extension}`)), mimeType };
    } catch {
      // not in this format; try the next one
    }
  }
  return null;
}
