import { Module } from "@nestjs/common";
import { HealthController } from "./health.controller";
import { OrdersModule } from "./orders/orders.module";
import { RiderModule } from "./rider/rider.module";
import { DealerModule } from "./dealer/dealer.module";
import { AdminModule } from "./admin/admin.module";
import { SupportModule } from "./support/support.module";
import { OffersModule } from "./offers/offers.module";
import { VoiceModule } from "./voice/voice.module";
import { CatalogModule } from "./catalog/catalog.module";
import { GroceryOffersModule } from "./grocery-offers/grocery-offers.module";
import { AutoPushModule } from "./auto-push/auto-push.module";
import { CakeModule } from "./cake/cake.module";

@Module({
  imports: [OrdersModule, RiderModule, DealerModule, AdminModule, SupportModule, OffersModule, VoiceModule, CatalogModule, GroceryOffersModule, AutoPushModule, CakeModule],
  controllers: [HealthController],
})
export class AppModule {}
