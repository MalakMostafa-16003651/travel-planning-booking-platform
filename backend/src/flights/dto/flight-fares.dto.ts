import { ApiProperty } from '@nestjs/swagger';
import { IsISO8601, IsString, Matches } from 'class-validator';

/** Flexible dates: the lowest Economy fare per day for one route over a short date range. */
export class FlightFaresDto {
  @ApiProperty({ example: 'CAI' })
  @IsString()
  @Matches(/^[A-Z]{3}$/)
  departureAirportCode!: string;

  @ApiProperty({ example: 'DXB' })
  @IsString()
  @Matches(/^[A-Z]{3}$/)
  arrivalAirportCode!: string;

  @ApiProperty({ example: '2026-12-07', description: 'First local date at the departure airport.' })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsISO8601({ strict: true }, { message: 'from must be a real calendar date' })
  from!: string;

  @ApiProperty({ example: '2026-12-13', description: 'Last local date at the departure airport. At most 14 days from "from".' })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsISO8601({ strict: true }, { message: 'to must be a real calendar date' })
  to!: string;
}
