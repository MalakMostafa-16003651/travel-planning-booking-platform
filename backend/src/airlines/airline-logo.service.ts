import { BadRequestException, Injectable, NotFoundException, PayloadTooLargeException } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Connection, Model, Types } from 'mongoose';
import { detectImageExtension } from '../common/files/image-type';
import { AIRLINE_LOGO_MAX_BYTES, readLegacyAirlineLogo } from './airline-logo.storage';
import { AirlinesService } from './airlines.service';
import { Airline } from './schemas/airline.schema';
import { AirlineLogo } from './schemas/airline-logo.schema';

export interface UploadedLogo {
  buffer: Buffer;
  size: number;
}

function airlineLogoUrl(airlineId: Types.ObjectId): string {
  return `/api/airlines/${airlineId.toString()}/logo`;
}

/** FLT-01 / GEN-08: one JPG or PNG logo per airline, at most 5 MB, stored in MongoDB and served by URL. */
@Injectable()
export class AirlineLogoService {
  constructor(
    @InjectModel(Airline.name) private readonly airlines: Model<Airline>,
    @InjectModel(AirlineLogo.name) private readonly logos: Model<AirlineLogo>,
    @InjectConnection() private readonly connection: Connection,
    private readonly airlinesService: AirlinesService,
  ) {}

  /** Public view: a deactivated airline is hidden (ACC-15). */
  async getPublic(id: string): Promise<Airline> {
    const airline = await this.airlinesService.getById(id);
    if (!airline.isActive) throw new NotFoundException('Airline not found');
    return airline;
  }

  async saveMine(moderatorId: string, file: UploadedLogo | undefined): Promise<Airline> {
    if (!file?.buffer?.length) throw new BadRequestException('Send the image in the "logo" form field');
    if (file.size > AIRLINE_LOGO_MAX_BYTES) throw new PayloadTooLargeException('The logo must be at most 5 MB');
    const extension = detectImageExtension(file.buffer);
    if (!extension) throw new BadRequestException('The logo must be a JPG or PNG image');
    const airlineId = await this.airlinesService.getAssignedAirlineId(moderatorId);
    const contentType = extension === 'png' ? 'image/png' : 'image/jpeg';
    return this.connection.transaction(async (session) => {
      const updated = await this.airlines.findByIdAndUpdate(
        airlineId, { $set: { logo: airlineLogoUrl(airlineId) } }, { returnDocument: 'after', session },
      ).exec();
      if (!updated) throw new NotFoundException('Assigned airline not found');
      await this.logos.updateOne(
        { _id: airlineId }, { $set: { data: file.buffer, contentType } }, { upsert: true, session },
      ).exec();
      return updated;
    });
  }

  async read(id: string): Promise<{ data: Buffer; mimeType: string }> {
    const airline = await this.getPublic(id);
    if (airline.logo !== airlineLogoUrl(airline._id)) throw new NotFoundException('This airline has no logo');
    const stored = await this.logos.findById(airline._id).exec();
    if (stored) return { data: stored.data, mimeType: stored.contentType };
    const legacy = await readLegacyAirlineLogo(airline._id.toString());
    if (legacy) return legacy;
    throw new NotFoundException('This airline has no logo');
  }
}
