import { RiderRingService } from "./rider-ring.service";
import { Module } from "@nestjs/common";
import { DealerController } from "./dealer.controller";
import { DealerService } from "./dealer.service";
import { AssignmentService } from "./assignment.service";
import { OrdersService } from "../orders/orders.service";
import { SupabaseService } from "../supabase.service";
import { PushService } from "../push/push.service";
import { OffersModule } from "../offers/offers.module";

@Module({
  imports: [OffersModule],
  controllers: [DealerController],
  providers: [DealerService, AssignmentService, RiderRingService, OrdersService, SupabaseService, PushService],
  exports: [AssignmentService, RiderRingService, PushService],
})
export class DealerModule {}
