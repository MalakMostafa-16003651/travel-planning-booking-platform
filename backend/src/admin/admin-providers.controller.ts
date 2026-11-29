import { Controller, Get, Header, HttpCode, Param, Patch, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBadRequestResponse, ApiConflictResponse, ApiCookieAuth, ApiForbiddenResponse, ApiInternalServerErrorResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags, ApiUnauthorizedResponse } from '@nestjs/swagger';
import { AuthenticatedRequest, AuthGuard } from '../auth/auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { ApiErrorDto } from '../common/dto/api-error.dto';
import { UserRole } from '../common/enums/user-role.enum';
import { AdminProvidersService } from './admin-providers.service';
import { ListProvidersQueryDto } from './dto/list-providers-query.dto';
import { ProviderPageDto } from './dto/provider-list-response.dto';
import { ProviderParamsDto } from './dto/provider-params.dto';
import { ProviderStatusDto } from './dto/provider-status-response.dto';

@ApiTags('Administration')
@ApiCookieAuth('accessToken')
@UseGuards(AuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
@ApiUnauthorizedResponse({ type: ApiErrorDto, description: 'Missing or expired session.' })
@ApiForbiddenResponse({ type: ApiErrorDto, description: 'Not an administrator.' })
@ApiBadRequestResponse({ type: ApiErrorDto, description: 'Type is not airline or hotel, or the ID is invalid.' })
@ApiNotFoundResponse({ type: ApiErrorDto, description: 'No such airline or hotel.' })
@ApiInternalServerErrorResponse({ type: ApiErrorDto, description: 'Provider status, audit and notification writes roll back together on failure.' })
@Controller('admin/providers')
export class AdminProvidersController {
  constructor(private readonly providers: AdminProvidersService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'ACC-13/ACC-15: list airlines or hotels for administrators',
    description: 'ADMIN only, read-only. type=airline or type=hotel; active and deactivated providers, newest first, 10 per page (GEN-05). Optional search (name, airline code or hotel city) and status (ACTIVE or INACTIVE). providerId is the ID used by POST /api/admin/moderators and by the deactivate/reactivate routes.',
  })
  @ApiOkResponse({ type: ProviderPageDto })
  list(@Query() query: ListProvidersQueryDto): Promise<ProviderPageDto> {
    return this.providers.list(query);
  }

  @Patch(':type/:id/deactivate')
  @HttpCode(200)
  @ApiOperation({
    summary: 'ACC-15: deactivate an airline or hotel',
    description: 'ADMIN only. :type is airline or hotel. The provider is hidden from search and cannot be booked; existing Confirmed bookings remain valid. Separate from suspending its moderator. Its moderators and customers with Confirmed bookings are notified (GEN-01); audited (GEN-07). Status, audit and inbox entries commit together. Hotel pending holds are released after commit; confirmed stays remain valid.',
  })
  @ApiOkResponse({ type: ProviderStatusDto })
  @ApiConflictResponse({ type: ApiErrorDto, description: 'Already deactivated.' })
  deactivate(@Req() request: AuthenticatedRequest, @Param() params: ProviderParamsDto): Promise<ProviderStatusDto> {
    return this.providers.deactivate(request.user!.userId, params.type, params.id);
  }

  @Patch(':type/:id/reactivate')
  @HttpCode(200)
  @ApiOperation({
    summary: 'ACC-15: reactivate an airline or hotel',
    description: 'ADMIN only. The provider becomes searchable and bookable again. Its moderators are notified (GEN-01); audited (GEN-07).',
  })
  @ApiOkResponse({ type: ProviderStatusDto })
  @ApiConflictResponse({ type: ApiErrorDto, description: 'Already active.' })
  reactivate(@Req() request: AuthenticatedRequest, @Param() params: ProviderParamsDto): Promise<ProviderStatusDto> {
    return this.providers.reactivate(request.user!.userId, params.type, params.id);
  }
}
