import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, MaxLength, Min, MinLength } from 'class-validator';
import { PROVIDER_TYPES, ProviderType } from './provider-params.dto';

export const PROVIDER_STATUSES = ['ACTIVE', 'INACTIVE'] as const;
export type ProviderStatusFilter = (typeof PROVIDER_STATUSES)[number];

export class ListProvidersQueryDto {
  @ApiProperty({ enum: PROVIDER_TYPES, description: 'airline or hotel. One kind per list, matching the moderator role being created.' })
  @IsIn(PROVIDER_TYPES, { message: 'Type must be airline or hotel' })
  type!: ProviderType;

  @ApiPropertyOptional({ example: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Page must be a whole number' })
  @Min(1, { message: 'Page must be at least 1' })
  page?: number;

  @ApiPropertyOptional({ example: 'nile', description: 'Part of the name, airline code or hotel city, case-insensitive.' })
  @IsOptional()
  @IsString({ message: 'Search must be text' })
  @MinLength(1, { message: 'Search must not be empty' })
  @MaxLength(100, { message: 'Search must be at most 100 characters' })
  search?: string;

  @ApiPropertyOptional({ enum: PROVIDER_STATUSES, description: 'ACTIVE or INACTIVE (deactivated, ACC-15). Both are listed when omitted.' })
  @IsOptional()
  @IsIn(PROVIDER_STATUSES, { message: 'Status must be ACTIVE or INACTIVE' })
  status?: ProviderStatusFilter;
}
