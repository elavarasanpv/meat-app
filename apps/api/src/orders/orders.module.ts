import { Module } from "@nestjs/common";
import { OrdersController } from "./orders.controller";
import { OrdersService } from "./orders.service";
import { PushService } from "../push/push.service";
import { SuggestionsService } from "./suggestions.service";
import { OffersModule } from "../offers/offers.module";
import { SupabaseService } from "../supabase.service";
import { DealerModule } from "../dealer/dealer.module";
import { GroceryOffersModule } from "../grocery-offers/grocery-offers.module";
import { SlotsModule } from "../slots/slots.module";

@Module({
  imports: [DealerModule, OffersModule, GroceryOffersModule, SlotsModule],
  controllers: [OrdersController],
  providers: [OrdersService, PushService, SuggestionsService, SupabaseService],
})
export class OrdersModule {}
