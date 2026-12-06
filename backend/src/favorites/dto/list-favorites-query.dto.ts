import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';
import { FAVORITES_PAGE_SIZE } from '../favorites.constants';

export const FAVORITE_TARGET_TYPES = ['hotel', 'itinerary'] as const;
export type FavoriteTargetType = typeof FAVORITE_TARGET_TYPES[number];

export class ListFavoritesQueryDto {
  @ApiPropertyOptional({ enum: FAVORITE_TARGET_TYPES, description: 'Filter saved references by target type, including unavailable targets. Omit for the existing mixed list.' })
  @IsOptional()
  @IsIn(FAVORITE_TARGET_TYPES)
  type?: FavoriteTargetType;

  @ApiPropertyOptional({ default: 1, minimum: 1, maximum: Math.floor(Number.MAX_SAFE_INTEGER / FAVORITES_PAGE_SIZE) })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(Math.floor(Number.MAX_SAFE_INTEGER / FAVORITES_PAGE_SIZE))
  page?: number;
}
