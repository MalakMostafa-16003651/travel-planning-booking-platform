import { advanceBookingVersion, incrementableVersion } from '../common/booking-gate';
import { FlightSeatAssignmentsService } from '../flight-bookings/flight-seat-assignments.service';
import {BadRequestException,ConflictException,ForbiddenException,Injectable,Logger,NotFoundException,OnModuleInit,ServiceUnavailableException,} from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Connection, Model, QueryFilter, Types } from 'mongoose';
import { AirlinesService } from '../airlines/airlines.service';
import { Airline } from '../airlines/schemas/airline.schema';
import { Airport } from '../airports/schemas/airport.schema';
import { BOOKINGS_PAGE_SIZE } from '../flight-bookings/flight-booking.rules';
import { FlightBookingsService } from '../flight-bookings/flight-bookings.service';
import { FlightStatus } from '../common/enums/flight-status.enum';
import { CreateFlightDto } from './dto/create-flight.dto';
import { CreateCabinsDto } from './dto/create-cabins.dto';
import { UpdateFlightDto } from './dto/update-flight.dto';
import { UpdateCabinDto } from './dto/update-cabin.dto';
import { CabinClass, CabinInventory } from './schemas/cabin-inventory.schema';
import { Flight } from './schemas/flight.schema';
import { NotificationType } from '../notifications/notification-type.enum';
import { NotificationsService } from '../notifications/notifications.service';
import { FlightSearchDto, FlightSort, RoundTripSearchDto } from './dto/flight-search.dto';
import { FlightFaresDto } from './dto/flight-fares.dto';
import { localDateBounds, localDateTimeToUtc, utcToLocalDateTime } from './flight-time.util';
import { ItineraryFlightSearch } from '../itineraries/ports/travel-search.port';
import { hasDefinedField } from '../common/validation/defined-fields';

const SEARCH_PAGE_SIZE = BOOKINGS_PAGE_SIZE; // GEN-05: 10 per page

@Injectable()
export class FlightsService implements OnModuleInit {
  private readonly logger = new Logger(FlightsService.name);
  constructor(
    @InjectConnection()
    private readonly connection: Connection,

    @InjectModel(Flight.name)
    private readonly flights: Model<Flight>,

    @InjectModel(CabinInventory.name)
    private readonly cabins: Model<CabinInventory>,

    @InjectModel(Airport.name)
    private readonly airports: Model<Airport>,

    @InjectModel(Airline.name)
    private readonly airlinesModel: Model<Airline>,

    private readonly airlines: AirlinesService,

    private readonly bookings: FlightBookingsService,
    private readonly notifications: NotificationsService,
    private readonly seatAssignments: FlightSeatAssignmentsService,
  ) {}

async onModuleInit(): Promise<void> {
  // Both uniqueness constraints must exist before accepting writes.
  // In particular, create the cabin collection/index outside the transaction's first request.
  await Promise.all([this.flights.init(), this.cabins.init()]);
}

// Helper: Validate MongoDB ObjectId

  private objectId(
    id: string,
    label: string,
  ): Types.ObjectId {
    if (!Types.ObjectId.isValid(id)) {
      throw new NotFoundException(`${label} not found`);
    }

    return new Types.ObjectId(id);
  }

  /** ACC-11/FLT-29: scope the flight before querying any booking. Read-only for every flight status. */
  async listOwnFlightBookings(moderatorId: string, flightId: string, page = 1) {
    const airlineId = await this.airlines.getAssignedAirlineId(moderatorId);
    const flight = await this.flights.findOne({ _id: this.objectId(flightId, 'Flight'), airlineId }).exec();
    if (!flight) throw new NotFoundException('Flight not found for your airline');
    return this.bookings.listBookingsForFlight(flight._id.toString(), page);
  }

  /** Moderator screens: the flights of the moderator's own airline, newest departure first, 10 per page. */
  async listOwnFlights(moderatorId: string, page = 1, status?: FlightStatus) {
    const airlineId = await this.airlines.getAssignedAirlineId(moderatorId);
    await this.markDeparted();
    const filter: QueryFilter<Flight> = { airlineId, ...(status ? { status } : {}) };
    const [total, flights, airline] = await Promise.all([
      this.flights.countDocuments(filter).exec(),
      this.flights.find(filter).sort({ departureAt: -1, _id: -1 }).skip((page - 1) * SEARCH_PAGE_SIZE).limit(SEARCH_PAGE_SIZE).exec(),
      this.airlinesModel.findById(airlineId).exec(),
    ]);
    if (!airline) throw new NotFoundException('Assigned airline not found');
    const airportIds = [...new Set(flights.flatMap((flight) => [flight.departureAirportId.toString(), flight.arrivalAirportId.toString()]))].map((id) => new Types.ObjectId(id));
    const [airports, cabins] = await Promise.all([
      this.airports.find({ _id: { $in: airportIds } }).exec(),
      this.cabins.find({ flightId: { $in: flights.map((flight) => flight._id) } }).sort({ price: 1 }).exec(),
    ]);
    const airportById = new Map(airports.map((airport) => [airport._id.toString(), airport]));
    const items = flights.flatMap((flight) => {
      const departure = airportById.get(flight.departureAirportId.toString());
      const arrival = airportById.get(flight.arrivalAirportId.toString());
      if (!departure || !arrival) return [];
      const own = cabins.filter((cabin) => cabin.flightId.equals(flight._id));
      return [this.flightView(flight, airline, departure, arrival, own)];
    });
        return { items, page, pageSize: SEARCH_PAGE_SIZE, total, totalPages: Math.ceil(total / SEARCH_PAGE_SIZE) };
  }

  // FLT-30: Update flights that have departed

  async markDeparted(): Promise<void> {
    await this.flights
      .updateMany(
        {
          status: FlightStatus.SCHEDULED,
          departureAt: { $lte: new Date() },
        },
        {
          $set: { status: FlightStatus.DEPARTED },
        },
      )
      .exec();
  }

  // FLT-03: Create flight

  async createFlight(
    moderatorId: string,
    input: CreateFlightDto,
  ): Promise<unknown> {
    const airlineId =
      await this.airlines.getAssignedAirlineId(moderatorId);

    const airline =
      await this.airlinesModel.findById(airlineId).exec();

    if (!airline || !airline.isActive) {
      throw new ForbiddenException(
        'Your assigned airline is not active',
      );
    }

    if (
      input.departureAirportCode ===
      input.arrivalAirportCode
    ) {
      throw new BadRequestException(
        'Departure and arrival airports must be different',
      );
    }

    const [departureAirport, arrivalAirport] =
      await Promise.all([
        this.airports
          .findOne({ code: input.departureAirportCode })
          .exec(),

        this.airports
          .findOne({ code: input.arrivalAirportCode })
          .exec(),
      ]);

    if (!departureAirport || !arrivalAirport) {
      throw new BadRequestException(
        'Both airports must exist in the predefined airport catalog',
      );
    }

    const departureAt = localDateTimeToUtc(
      input.departureLocalDateTime,
      departureAirport.timeZone,
    );

    const arrivalAt = localDateTimeToUtc(
      input.arrivalLocalDateTime,
      arrivalAirport.timeZone,
    );

    if (arrivalAt <= departureAt) {
      throw new BadRequestException(
        'Arrival must be after departure when compared in UTC',
      );
    }

    if (departureAt <= new Date()) {
      throw new BadRequestException(
        'Departure must be in the future',
      );
    }

    const departureLocalDate =
      input.departureLocalDateTime.slice(0, 10);

    try {
      const created = await this.flights.create({
        airlineId,
        flightNumber: input.flightNumber,
        status: FlightStatus.SCHEDULED,
        departureAt,
        arrivalAt,
        departureAirportId: departureAirport._id,
        arrivalAirportId: arrivalAirport._id,
        departureLocalDate,
      });
      // Same fields as before (_id, departureAt, ...) plus the readable flight view (flightId, airline and airport names, local times).
      return { ...created.toObject(), ...this.flightView(created, airline, departureAirport, arrivalAirport, []) };
    } catch (error) {
      if ((error as { code?: number }).code === 11000) {
        throw new ConflictException(
          'This airline already has this flight number on that departure date',
        );
      }

      throw error;
    }
  }

  // FLT-04: Create cabin inventory

   async createCabins(
    moderatorId: string,
    flightId: string,
    input: CreateCabinsDto,
  ): Promise<CabinInventory[]> {
    const flight = await this.getOwnedScheduledFlight(
      moderatorId,
      flightId,
    );

    const classes = input.cabins.map(
      (item) => item.cabinClass,
    );

    if (new Set(classes).size !== classes.length) {
      throw new BadRequestException(
        'Each cabin class may be defined only once per flight',
      );
    }

    const session = await this.connection.startSession();

    try {
      let createdCabins: CabinInventory[] = [];

      await session.withTransaction(async () => {
        createdCabins = await this.cabins.insertMany(
          input.cabins.map((item) => ({
            ...item,
            flightId: flight._id,
            bookedSeats: 0,
            heldSeats: 0,
          })),
          {
            session,
            ordered: true,
          },
        );
      });

      return createdCabins;
    } catch (error) {
      if ((error as { code?: number }).code === 11000) {
        throw new ConflictException(
          'A cabin class already exists for this flight',
        );
      }

      throw error;
    } finally {
      await session.endSession();
    }
  }
 // Helper: Verify flight ownership and status

  private async getOwnedScheduledFlight(
    moderatorId: string,
    flightId: string,
  ): Promise<Flight> {
    const airlineId =
      await this.airlines.getAssignedAirlineId(moderatorId);

    const flight = await this.flights
      .findOne({
        _id: this.objectId(flightId, 'Flight'),
        airlineId,
      })
      .exec();

    if (!flight) {
      throw new NotFoundException(
        'Flight not found for your airline',
      );
    }

    // A deactivated airline can no longer create or edit flights and cabins (cancelling stays possible).
    const owner = await this.airlinesModel.findById(airlineId, { isActive: 1 }).exec();
    if (!owner || !owner.isActive) {
      throw new ForbiddenException('Your assigned airline is not active');
    }

    if (
      flight.status === FlightStatus.SCHEDULED &&
      flight.departureAt <= new Date()
    ) {
      await this.flights
        .updateOne(
          { _id: flight._id },
          { $set: { status: FlightStatus.DEPARTED } },
        )
        .exec();

      throw new ConflictException(
        'Only Scheduled flights can be edited or cancelled',
      );
    }

    if (flight.status !== FlightStatus.SCHEDULED) {
      throw new ConflictException(
        'Only Scheduled flights can be edited or cancelled',
      );
    }

    return flight;
  }


  // FLT-05: Update flight schedule

  async updateFlight(
    moderatorId: string,
    flightId: string,
    input: UpdateFlightDto,
  ): Promise<Flight> {
    if (!hasDefinedField(input)) {
      throw new BadRequestException(
        'Supply at least one time field',
      );
    }

    const flight = await this.getOwnedScheduledFlight(
      moderatorId,
      flightId,
    );

    let [departureAirport, arrivalAirport] =
      await Promise.all([
        this.airports
          .findById(flight.departureAirportId)
          .exec(),

        this.airports
          .findById(flight.arrivalAirportId)
          .exec(),
      ]);

    if (!departureAirport || !arrivalAirport) {
      throw new NotFoundException(
        'Flight airport reference is missing',
      );
    }
    const oldDepartureAirport = departureAirport;
    const oldArrivalAirport = arrivalAirport;

    // FLT-05: airports may change only while the flight has no booking (checked again in the transaction below).
    if (input.departureAirportCode !== undefined || input.arrivalAirportCode !== undefined) {
      const [newDeparture, newArrival] = await Promise.all([
        input.departureAirportCode === undefined ? departureAirport : this.airports.findOne({ code: input.departureAirportCode }).exec(),
        input.arrivalAirportCode === undefined ? arrivalAirport : this.airports.findOne({ code: input.arrivalAirportCode }).exec(),
      ]);
      if (!newDeparture || !newArrival) {
        throw new BadRequestException('Both airports must exist in the predefined airport catalog');
      }
      if (newDeparture._id.equals(newArrival._id)) {
        throw new BadRequestException('Departure and arrival airports must be different');
      }
      departureAirport = newDeparture;
      arrivalAirport = newArrival;
    }
    const airportsChanged = !departureAirport._id.equals(flight.departureAirportId)
      || !arrivalAirport._id.equals(flight.arrivalAirportId);

    // When only an airport changes, keep the clock time the moderator already published (local time at the
    // airport) instead of keeping the UTC instant, which would silently shift the local time.
    const departureAt = input.departureLocalDateTime
      ? localDateTimeToUtc(
          input.departureLocalDateTime,
          departureAirport.timeZone,
        )
      : !departureAirport._id.equals(flight.departureAirportId)
        ? localDateTimeToUtc(utcToLocalDateTime(flight.departureAt, oldDepartureAirport.timeZone), departureAirport.timeZone)
        : flight.departureAt;

    const arrivalAt = input.arrivalLocalDateTime
      ? localDateTimeToUtc(
          input.arrivalLocalDateTime,
          arrivalAirport.timeZone,
        )
      : !arrivalAirport._id.equals(flight.arrivalAirportId)
        ? localDateTimeToUtc(utcToLocalDateTime(flight.arrivalAt, oldArrivalAirport.timeZone), arrivalAirport.timeZone)
        : flight.arrivalAt;

    if (arrivalAt <= departureAt) {
      throw new BadRequestException(
        'Arrival must be after departure when compared in UTC',
      );
    }

    if (departureAt <= new Date()) {
      throw new BadRequestException(
        'Departure must remain in the future',
      );
    }

    const timesChanged =
      departureAt.getTime() !== flight.departureAt.getTime() ||
      arrivalAt.getTime() !== flight.arrivalAt.getTime();

    if (!timesChanged && !airportsChanged) {
      return flight;
    }

    const updateFields: Partial<Flight> = {
      departureAt,
      arrivalAt,
      // The duplicate-flight-number rule uses the local departure date at the (possibly new) departure airport.
      departureLocalDate: utcToLocalDateTime(departureAt, departureAirport.timeZone).slice(0, 10),
    };
    if (airportsChanged) {
      updateFields.departureAirportId = departureAirport._id;
      updateFields.arrivalAirportId = arrivalAirport._id;
    }

    let updatedFlight: Flight | null;

    try {
      updatedFlight = airportsChanged
        ? await this.connection.transaction(async (session) => {
          // Same flight gate that booking holds take, so a booking cannot slip in between this check and the write.
          const gate = await this.flights.updateOne({ _id: flight._id, status: FlightStatus.SCHEDULED,
            $expr: incrementableVersion('bookingVersion') },
          advanceBookingVersion(), { session, updatePipeline: true, timestamps: false }).exec();
          if (gate.modifiedCount !== 1) throw new ConflictException('Flight is no longer available for editing');
          const cabinIds = (await this.cabins.find({ flightId: flight._id }, { _id: 1 }).session(session).exec()).map((cabin) => cabin._id);
          const [booked, changing] = await Promise.all([
            this.connection.collection('flightbookings').findOne({ 'segments.flightId': flight._id }, { session, projection: { _id: 1 } }),
            this.connection.collection('flightbookingchanges').findOne({ 'holds.cabinId': { $in: cabinIds } }, { session, projection: { _id: 1 } }),
          ]);
          if (booked || changing) throw new ConflictException('Airports cannot be changed once the flight has any booking');
          return this.flights.findOneAndUpdate({ _id: flight._id, status: FlightStatus.SCHEDULED },
            { $set: updateFields }, { new: true, runValidators: true, session }).exec();
        })
        : await this.flights
          .findOneAndUpdate(
            {
              _id: flight._id,
              status: FlightStatus.SCHEDULED,
            },
            { $set: updateFields },
            { new: true, runValidators: true },
          )
          .exec();
    } catch (error) {
      if ((error as { code?: number }).code === 11000) {
        throw new ConflictException(
          'This airline already has this flight number on that departure date',
        );
      }

      throw error;
    }

    if (!updatedFlight) {
      throw new ConflictException(
        'Flight is no longer available for editing',
      );
    }

    await this.bookings.syncFlightSchedule(
      flight._id.toString(),
      departureAt,
      arrivalAt,
    );

    const confirmedUserIds =
      await this.bookings.findConfirmedUserIdsForFlight(
        flight._id.toString(),
      );

     // GEN-01: tell every passenger with a Confirmed booking. A notification failure must not undo the saved change.
    if (confirmedUserIds.length) {
      try {
        await this.notifications.notifyMany(
          confirmedUserIds,
          NotificationType.FLIGHT_SCHEDULE_CHANGED,
          `Flight ${updatedFlight.flightNumber} has a new schedule: departs ${departureAirport.code} at ${utcToLocalDateTime(departureAt, departureAirport.timeZone).slice(0, 16).replace('T', ' ')} and arrives ${arrivalAirport.code} at ${utcToLocalDateTime(arrivalAt, arrivalAirport.timeZone).slice(0, 16).replace('T', ' ')} (local airport times).`,
        );
      } catch {
        this.logger.error(`Could not create schedule-change notifications for flight ${flight._id.toString()}`);
      }
    }

    return updatedFlight;
  }

  // FLT-05: Update cabin inventory

  async updateCabin(moderatorId: string, flightId: string, cabinId: string, input: UpdateCabinDto): Promise<CabinInventory> {
    if (!hasDefinedField(input)) throw new BadRequestException('Supply at least one cabin field');
    const flight = await this.getOwnedScheduledFlight(moderatorId, flightId);
    const cabinObjectId = this.objectId(cabinId, 'Cabin');
    return this.connection.transaction(async (session) => {
      const gate = await this.flights.updateOne({ _id: flight._id, status: FlightStatus.SCHEDULED,
        departureAt: { $gt: new Date() }, $expr: incrementableVersion('bookingVersion') },
        advanceBookingVersion(), { session, updatePipeline: true, timestamps: false }).exec();
      if (gate.modifiedCount !== 1) throw new ConflictException('Flight is no longer editable');
      if (!await this.cabins.exists({ _id: cabinObjectId, flightId: flight._id }).session(session)) throw new NotFoundException('Cabin not found for this flight');
      if (input.totalSeats !== undefined && input.totalSeats < await this.seatAssignments.highestSeat(cabinId, session)) {
        throw new ConflictException('Seat count cannot remove an assigned seat number');
      }
      const updated = await this.cabins.findOneAndUpdate({ _id: cabinObjectId, flightId: flight._id,
        ...(input.totalSeats === undefined ? {} : { $expr: { $gte: [input.totalSeats, { $add: ['$bookedSeats', '$heldSeats'] }] } }) },
        { $set: input }, { returnDocument: 'after', runValidators: true, session }).exec();
      if (!updated) throw new ConflictException('Seat count cannot be reduced below booked plus held seats');
      return updated;
    });
  }

  // FLT-06: Cancel flight

  async cancelFlight(
    moderatorId: string,
    flightId: string,
  ): Promise<{
    message: string;
    flightId: string;
    status: FlightStatus;
  }> {
    const airlineId =
      await this.airlines.getAssignedAirlineId(moderatorId);

    const id = this.objectId(flightId, 'Flight');

    const flight = await this.flights
      .findOne({
        _id: id,
        airlineId,
      })
      .exec();

    if (!flight) {
      throw new NotFoundException(
        'Flight not found for your airline',
      );
    }

    if (
      flight.status === FlightStatus.SCHEDULED &&
      flight.departureAt <= new Date()
    ) {
      await this.flights
        .updateOne(
          { _id: flight._id },
          { $set: { status: FlightStatus.DEPARTED } },
        )
        .exec();

      throw new ConflictException(
        'Departed flights cannot be cancelled',
      );
    }

    if (flight.status === FlightStatus.DEPARTED) {
      throw new ConflictException(
        'Departed flights cannot be cancelled',
      );
    }

    if (flight.status !== FlightStatus.CANCELLED) {
      await this.flights
        .updateOne(
          {
            _id: flight._id,
            status: FlightStatus.SCHEDULED,
          },
          {
            $set: { status: FlightStatus.CANCELLED },
          },
        )
        .exec();
    }

    try {
      await this.bookings.cancelBookingsForFlight(
        flightId,
      );
    } catch {
      throw new ServiceUnavailableException(
        'Flight is cancelled, but booking cleanup did not finish; retry this cancellation after the booking service is available',
      );
    }

    // Passengers are notified by FlightBookingsService.cancelBookingsForFlight through Person 4's BOOKING_NOTIFICATIONS port.

    return {
      message:
        'Flight cancelled. Its Confirmed bookings are cancelled with a 100% refund, pending holds are released and passengers are notified.',
      flightId,
      status: FlightStatus.CANCELLED,
    };
  }

  // ===== Branch 4: FLT-11 / FLT-12 / FLT-15 flight search =====

  private async searchOneWay(input: FlightSearchDto): Promise<any[]> {
    const passengerCount = input.adults + (input.children ?? 0);
    if (input.minPrice !== undefined && input.maxPrice !== undefined && input.minPrice > input.maxPrice) throw new BadRequestException('minPrice cannot be greater than maxPrice');
    await this.markDeparted();
    const [departureAirport, arrivalAirport] = await Promise.all([
      this.airports.findOne({ code: input.departureAirportCode }).exec(), this.airports.findOne({ code: input.arrivalAirportCode }).exec(),
    ]);
    if (!departureAirport || !arrivalAirport) throw new BadRequestException('Select airports from the predefined airport list');
    if (departureAirport._id.equals(arrivalAirport._id)) throw new BadRequestException('Departure and arrival airports must be different');
    const bounds = localDateBounds(input.departureDate, departureAirport.timeZone);
    const flights = await this.flights.find({
      departureAirportId: departureAirport._id, arrivalAirportId: arrivalAirport._id,
      departureAt: { $gte: bounds.start, $lt: bounds.end, $gt: new Date() }, status: FlightStatus.SCHEDULED,
    }).sort({ departureAt: 1 }).exec();
    if (!flights.length) return [];
    const airlineIds = [...new Set(flights.map((flight) => flight.airlineId.toString()))].map((id) => new Types.ObjectId(id));
    const airlines = await this.airlinesModel.find({ _id: { $in: airlineIds }, isActive: true }).exec();
    const activeIds = new Set(airlines.map((airline) => airline._id.toString()));
    const eligibleFlights = flights.filter((flight) => activeIds.has(flight.airlineId.toString()));
    if (!eligibleFlights.length) return [];
    const flightIds = eligibleFlights.map((flight) => flight._id);
    const cabinFilter: QueryFilter<CabinInventory> = { flightId: { $in: flightIds }, $expr: { $gte: [{ $subtract: ['$totalSeats', { $add: ['$bookedSeats', '$heldSeats'] }] }, passengerCount] } };
    if (input.cabinClass) cabinFilter.cabinClass = input.cabinClass;
    if (input.minPrice !== undefined || input.maxPrice !== undefined) cabinFilter.price = { ...(input.minPrice !== undefined ? { $gte: input.minPrice } : {}), ...(input.maxPrice !== undefined ? { $lte: input.maxPrice } : {}) };
    const cabins = await this.cabins.find(cabinFilter).exec();
    const cabinsByFlight = new Map<string, CabinInventory[]>();
    for (const cabin of cabins) { const key = cabin.flightId.toString(); cabinsByFlight.set(key, [...(cabinsByFlight.get(key) ?? []), cabin]); }
    const airlineById = new Map(airlines.map((airline) => [airline._id.toString(), airline]));
    const results = eligibleFlights.map((flight) => {
      const matchingCabins = cabinsByFlight.get(flight._id.toString()) ?? [];
      if (!matchingCabins.length) return null;
      const airline = airlineById.get(flight.airlineId.toString())!;
      return this.flightView(flight, airline, departureAirport, arrivalAirport, matchingCabins);
    }).filter(Boolean) as any[];
    switch (input.sortBy) {
      case FlightSort.PRICE: results.sort((a, b) => Math.min(...a.cabins.map((c: any) => c.price)) - Math.min(...b.cabins.map((c: any) => c.price))); break;
      case FlightSort.DURATION: results.sort((a, b) => a.durationMinutes - b.durationMinutes); break;
      case FlightSort.DEPARTURE_TIME: results.sort((a, b) => Date.parse(a.departureAtUtc) - Date.parse(b.departureAtUtc)); break;
      default: results.sort((a, b) => Date.parse(a.departureAtUtc) - Date.parse(b.departureAtUtc));
    }
    return results;
  }

  /**
   * Flexible dates: the lowest Economy fare with a free seat for each local departure date of one route.
   * Read-only. Days with no available flight are simply left out: the page shows them as "no flights".
   */
  async lowestFaresByDate(input: FlightFaresDto): Promise<{ date: string; lowestFare: number }[]> {
    if (input.to < input.from) throw new BadRequestException('"to" cannot be before "from"');
    if ((Date.parse(input.to) - Date.parse(input.from)) / 86_400_000 > 13) throw new BadRequestException('The date range can be at most 14 days');
    const [departureAirport, arrivalAirport] = await Promise.all([
      this.airports.findOne({ code: input.departureAirportCode }).exec(), this.airports.findOne({ code: input.arrivalAirportCode }).exec(),
    ]);
    if (!departureAirport || !arrivalAirport) throw new BadRequestException('Select airports from the predefined airport list');
    if (departureAirport._id.equals(arrivalAirport._id)) throw new BadRequestException('Departure and arrival airports must be different');
    const start = localDateBounds(input.from, departureAirport.timeZone).start;
    const end = localDateBounds(input.to, departureAirport.timeZone).end;
    const flights = await this.flights.find({
      departureAirportId: departureAirport._id, arrivalAirportId: arrivalAirport._id,
      departureAt: { $gte: start, $lt: end, $gt: new Date() }, status: FlightStatus.SCHEDULED,
    }).exec();
    if (!flights.length) return [];
    const airlineIds = [...new Set(flights.map((flight) => flight.airlineId.toString()))].map((id) => new Types.ObjectId(id));
    const activeAirlines = await this.airlinesModel.find({ _id: { $in: airlineIds }, isActive: true }).exec();
    const activeIds = new Set(activeAirlines.map((airline) => airline._id.toString()));
    const eligible = flights.filter((flight) => activeIds.has(flight.airlineId.toString()));
    if (!eligible.length) return [];
    const cabins = await this.cabins.find({
      flightId: { $in: eligible.map((flight) => flight._id) }, cabinClass: CabinClass.ECONOMY,
      $expr: { $gte: [{ $subtract: ['$totalSeats', { $add: ['$bookedSeats', '$heldSeats'] }] }, 1] },
    }).exec();
    const flightDate = new Map(eligible.map((flight) => [flight._id.toString(), flight.departureLocalDate]));
    const lowest = new Map<string, number>();
    for (const cabin of cabins) {
      const date = flightDate.get(cabin.flightId.toString());
      if (!date) continue;
      const current = lowest.get(date);
      if (current === undefined || cabin.price < current) lowest.set(date, cabin.price);
    }
    return [...lowest.entries()].map(([date, lowestFare]) => ({ date, lowestFare })).sort((a, b) => a.date.localeCompare(b.date));
  }

  /** GEN-05: 10 results per page; `total: 0` means "no flights found". */
  private paginate<T>(all: T[], page = 1): { items: T[]; page: number; pageSize: number; total: number; totalPages: number } {
    const start = (page - 1) * SEARCH_PAGE_SIZE;
    return { items: all.slice(start, start + SEARCH_PAGE_SIZE), page, pageSize: SEARCH_PAGE_SIZE, total: all.length, totalPages: Math.ceil(all.length / SEARCH_PAGE_SIZE) };
  }

   async search(input: FlightSearchDto) {
    // roundTrip=true here behaves like /search/round-trip (the DTO already requires a returnDate).
    if (input.roundTrip) return this.searchRoundTrip(input as RoundTripSearchDto);
    return this.paginate(await this.searchOneWay(input), input.page);
  }

  async searchRoundTrip(input: RoundTripSearchDto) {
    if (input.returnDate < input.departureDate) throw new BadRequestException('Return date cannot be before departure date');
    const { returnDate, ...outboundInput } = input;
    const outbound = await this.searchOneWay(outboundInput);
    const returnOptions = await this.searchOneWay({ ...outboundInput, departureAirportCode: input.arrivalAirportCode, arrivalAirportCode: input.departureAirportCode, departureDate: returnDate });
    const validReturn = returnOptions.filter((ret) => outbound.some((out) => Date.parse(ret.departureAtUtc) > Date.parse(out.arrivalAtUtc)));
    return { outbound: this.paginate(outbound, input.page), return: this.paginate(validReturn, input.page) };
  }
  /**
   * ITN-26 (Person 7): search from one airport to ANY of several airports (all airports of the
   * itinerary's first city). Every leg reuses searchOneWay, so seats, active airlines, filters and
   * paging rules are identical to /flights/search.
   */
  async searchForItinerary(criteria: ItineraryFlightSearch) {
    const { adults, children, infants } = criteria;
    const cabinClass = criteria.cabinClass as FlightSearchDto['cabinClass'];
    const legs = (from: string, targets: string[], date: string): Promise<any[][]> =>
      Promise.all(targets.map((to) => this.searchOneWay({
        departureAirportCode: from, arrivalAirportCode: to, departureDate: date, roundTrip: false,
        adults, children, infants, cabinClass,
      } as FlightSearchDto)));
    const byDeparture = (a: any, b: any) => Date.parse(a.departureAtUtc) - Date.parse(b.departureAtUtc);

    const outbound = (await legs(criteria.departureAirportCode, criteria.arrivalAirportCodes, criteria.departureDate)).flat().sort(byDeparture);
    if (!criteria.roundTrip) return this.paginate(outbound, criteria.page);

    if (!criteria.returnDate) throw new BadRequestException('A round-trip search requires a return date');
    if (criteria.returnDate < criteria.departureDate) throw new BadRequestException('Return date cannot be before departure date');
    const returning = (await Promise.all(criteria.arrivalAirportCodes.map((from) => this.searchOneWay({
      departureAirportCode: from, arrivalAirportCode: criteria.departureAirportCode, departureDate: criteria.returnDate!, roundTrip: false,
      adults, children, infants, cabinClass,
    } as FlightSearchDto)))).flat().sort(byDeparture);
    // ITN-26 R2: keep a return leg only if some outbound lands where it departs, departs where it lands,
    // and arrives before the return leaves. Every suggested pair then satisfies the booking rule.
    const validReturn = returning.filter((ret) => outbound.some((out) =>
      out.arrivalAirport.code === ret.departureAirport.code
      && out.departureAirport.code === ret.arrivalAirport.code
      && Date.parse(ret.departureAtUtc) > Date.parse(out.arrivalAtUtc)));
    return { outbound: this.paginate(outbound, criteria.page), return: this.paginate(validReturn, criteria.page) };
  }

  async details(flightId: string): Promise<any> {
    await this.markDeparted();
    const flight = await this.flights.findById(this.objectId(flightId, 'Flight')).exec();
    if (!flight) throw new NotFoundException('Flight not found');
    const [airline, departure, arrival, cabins] = await Promise.all([
      this.airlinesModel.findById(flight.airlineId).exec(), this.airports.findById(flight.departureAirportId).exec(),
      this.airports.findById(flight.arrivalAirportId).exec(), this.cabins.find({ flightId: flight._id }).sort({ price: 1 }).exec(),
    ]);
    if (!airline || !departure || !arrival) throw new NotFoundException('Flight reference data is incomplete');
    // Search already hides deactivated airlines; the public detail page does the same.
    if (!airline.isActive) throw new NotFoundException('Flight not found');
    return this.flightView(flight, airline, departure, arrival, cabins);
  }

  private flightView(flight: Flight, airline: Airline, departure: Airport, arrival: Airport, cabins: CabinInventory[]): any {
    return {
      flightId: flight._id.toString(), airlineId: airline._id.toString(), airlineName: airline.name, airlineCode: airline.code,
      flightNumber: flight.flightNumber, status: flight.status,
      departureAirport: { code: departure.code, name: departure.name, city: departure.city, country: departure.country, timeZone: departure.timeZone },
      arrivalAirport: { code: arrival.code, name: arrival.name, city: arrival.city, country: arrival.country, timeZone: arrival.timeZone },
      departureAtUtc: flight.departureAt.toISOString(), arrivalAtUtc: flight.arrivalAt.toISOString(),
      departureLocalDateTime: utcToLocalDateTime(flight.departureAt, departure.timeZone), arrivalLocalDateTime: utcToLocalDateTime(flight.arrivalAt, arrival.timeZone),
      durationMinutes: Math.round((flight.arrivalAt.getTime() - flight.departureAt.getTime()) / 60000),
      cabins: cabins.map((cabin) => ({ cabinId: cabin._id.toString(), cabinClass: cabin.cabinClass, price: cabin.price, totalSeats: cabin.totalSeats, bookedSeats: cabin.bookedSeats, heldSeats: cabin.heldSeats, seatsRemaining: cabin.totalSeats - cabin.bookedSeats - cabin.heldSeats, baggageAllowanceCount: cabin.baggageAllowanceCount, baggageMaxWeightKg: cabin.baggageMaxWeightKg })),
      cancellationTiers: airline.cancellationTiers,
      baggagePolicy: airline.baggagePolicy,
    };
  }
}