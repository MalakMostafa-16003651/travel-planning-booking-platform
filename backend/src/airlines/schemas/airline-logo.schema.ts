import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types } from 'mongoose';

/** Uses the airline ID as its key and keeps the image out of airline queries. */
@Schema({ collection: 'airlinelogos', versionKey: false })
export class AirlineLogo {
  @Prop({ type: Types.ObjectId, ref: 'Airline', required: true })
  _id!: Types.ObjectId;

  @Prop({ type: Buffer, required: true })
  data!: Buffer;

  @Prop({ type: String, required: true, enum: ['image/jpeg', 'image/png'] })
  contentType!: 'image/jpeg' | 'image/png';
}

export const AirlineLogoSchema = SchemaFactory.createForClass(AirlineLogo);
