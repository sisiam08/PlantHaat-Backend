import { Module } from "@nestjs/common";
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, APP_PIPE } from "@nestjs/core";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { ScheduleModule } from "@nestjs/schedule";
import { ThrottlerModule } from "@nestjs/throttler";

import { AllExceptionsFilter } from "./common/filters/all-exceptions.filter";
import { AppValidationPipe } from "./common/pipes/app-validation.pipe";
import { AppThrottlerGuard } from "./common/guards/app-throttler.guard";
import { JwtAuthGuard } from "./common/guards/jwt-auth.guard";
import { OriginGuard } from "./common/guards/origin.guard";
import { RolesGuard } from "./common/guards/roles.guard";
import { LoggingInterceptor } from "./common/interceptors/logging.interceptor";
import { ResponseEnvelopeInterceptor } from "./common/interceptors/response-envelope.interceptor";
import { AppConfigService } from "./config/app-config.service";
import { AppConfigModule } from "./config/config.module";
import { AddressesModule } from "./modules/addresses/addresses.module";
import { AdminModule } from "./modules/admin/admin.module";
import { AnalyticsModule } from "./modules/analytics/analytics.module";
import { AnnouncementsModule } from "./modules/announcements/announcements.module";
import { AuditModule } from "./modules/audit/audit.module";
import { AvailabilityModule } from "./modules/availability/availability.module";
import { AuthModule } from "./modules/auth/auth.module";
import { CalendarModule } from "./modules/calendar/calendar.module";
import { CartModule } from "./modules/cart/cart.module";
import { ClientIpModule } from "./common/client-ip/client-ip.module";
import { CodRiskModule } from "./modules/cod-risk/cod-risk.module";
import { CategoriesModule } from "./modules/categories/categories.module";
import { CommissionsModule } from "./modules/commissions/commissions.module";
import { ComplaintsModule } from "./modules/complaints/complaints.module";
import { ContentModule } from "./modules/content/content.module";
import { CourierModule } from "./modules/courier/courier.module";
import { DeliveryQuoteModule } from "./modules/delivery-quote/delivery-quote.module";
import { HealthModule } from "./modules/health/health.module";
import { LedgerModule } from "./modules/ledger/ledger.module";
import { LocationsModule } from "./modules/locations/locations.module";
import { MailModule } from "./modules/mail/mail.module";
import { NotificationsModule } from "./modules/notifications/notifications.module";
import { OrdersModule } from "./modules/orders/orders.module";
import { PaymentsModule } from "./modules/payments/payments.module";
import { PayoutsModule } from "./modules/payouts/payouts.module";
import { ProductsModule } from "./modules/products/products.module";
import { QaModule } from "./modules/qa/qa.module";
import { SearchModule } from "./modules/search/search.module";
import { RealtimeModule } from "./modules/realtime/realtime.module";
import { ReconciliationModule } from "./modules/reconciliation/reconciliation.module";
import { RefundsModule } from "./modules/refunds/refunds.module";
import { ReviewsModule } from "./modules/reviews/reviews.module";
import { SellersModule } from "./modules/sellers/sellers.module";
import { SettingsModule } from "./modules/settings/settings.module";
import { UploadsModule } from "./modules/uploads/uploads.module";
import { UsersModule } from "./modules/users/users.module";
import { WalletModule } from "./modules/wallet/wallet.module";
import { WishlistModule } from "./modules/wishlist/wishlist.module";
import { PrismaModule } from "./prisma/prisma.module";

@Module({
  imports: [
    AppConfigModule,
    PrismaModule,
    ClientIpModule,
    EventEmitterModule.forRoot(),
    ScheduleModule.forRoot(),
    ThrottlerModule.forRootAsync({
      imports: [AppConfigModule],
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => ({
        throttlers: [
          {
            ttl: config.values.THROTTLE_TTL * 1000,
            limit: config.values.THROTTLE_LIMIT,
          },
        ],
      }),
    }),
    MailModule,
    AuditModule,
    LocationsModule,
    CategoriesModule,
    UploadsModule,
    UsersModule,
    AddressesModule,
    NotificationsModule,
    SettingsModule,
    AvailabilityModule,
    SellersModule,
    ProductsModule,
    QaModule,
    SearchModule,
    DeliveryQuoteModule,
    CalendarModule,
    CartModule,
    CodRiskModule,
    OrdersModule,
    CommissionsModule,
    LedgerModule,
    PayoutsModule,
    RefundsModule,
    WalletModule,
    WishlistModule,
    ReviewsModule,
    ComplaintsModule,
    RealtimeModule,
    ReconciliationModule,
    ContentModule,
    AnnouncementsModule,
    AnalyticsModule,
    AdminModule,
    AuthModule,
    HealthModule,
    PaymentsModule,
    CourierModule,
  ],
  providers: [
    {
      provide: APP_PIPE,
      useValue: new AppValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: false },
      }),
    },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    { provide: APP_GUARD, useClass: AppThrottlerGuard },
    { provide: APP_GUARD, useClass: OriginGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_INTERCEPTOR, useClass: LoggingInterceptor },
    { provide: APP_INTERCEPTOR, useClass: ResponseEnvelopeInterceptor },
  ],
})
export class AppModule {}

