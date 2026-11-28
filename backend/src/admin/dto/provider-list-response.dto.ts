import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PROVIDER_TYPES, ProviderType } from './provider-params.dto';

export class ProviderListItemDto {
  @ApiProperty({ enum: PROVIDER_TYPES }) type!: ProviderType;
  @ApiProperty({ description: 'The airline or hotel ID: the providerId used by POST /api/admin/moderators and the :id of the deactivate/reactivate routes.' })
  providerId!: string;
  @ApiProperty() name!: string;
  @ApiPropertyOptional({ description: 'Airlines only.' }) code?: string;
  @ApiPropertyOptional({ description: 'Hotels only.' }) city?: string;
  @ApiPropertyOptional({ description: 'Hotels only, ISO 3166-1 alpha-2.' }) countryCode?: string;
  @ApiProperty({ description: 'false when deactivated by an administrator (ACC-15).' }) isActive!: boolean;
  @ApiPropertyOptional({ type: Date }) createdAt?: Date;
}

export class ProviderPageDto {
  @ApiProperty({ type: ProviderListItemDto, isArray: true }) items!: ProviderListItemDto[];
  @ApiProperty({ example: 1 }) page!: number;
  @ApiProperty({ example: 10 }) pageSize!: number;
  @ApiProperty({ example: 14 }) total!: number;
  @ApiProperty({ example: 2, description: 'Number of pages for this filter (0 when there are no results).' }) totalPages!: number;
}
