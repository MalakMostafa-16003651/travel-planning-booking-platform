import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuthModule } from '../auth/auth.module';
import { Airline, AirlineSchema } from './schemas/airline.schema';
import { AirlineLogo, AirlineLogoSchema } from './schemas/airline-logo.schema';
import { AirlineAssetsController } from './airline-assets.controller';
import { AirlineLogoService } from './airline-logo.service';
import { AirlinesController } from './airlines.controller';
import { AirlinesService } from './airlines.service';
import { AuditLogsModule } from '../audit-logs/audit-logs.module';

@Module({
  imports: [
    AuthModule,
    AuditLogsModule,
    MongooseModule.forFeature([
      { name: Airline.name, schema: AirlineSchema },
      { name: AirlineLogo.name, schema: AirlineLogoSchema },
    ]),
  ],
  controllers: [AirlinesController, AirlineAssetsController],
  providers: [AirlinesService, AirlineLogoService],
  exports: [AirlinesService],
})
export class AirlinesModule {}
