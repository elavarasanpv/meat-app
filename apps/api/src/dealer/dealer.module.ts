import { RiderRingService } from "./rider-ring.service";
import { BatchService } from "./batch.service";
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
  providers: [DealerService, AssignmentService, RiderRingService, BatchService, OrdersService, SupabaseService, PushService],
  exports: [AssignmentService, RiderRingService, BatchService, PushService],
})
export class DealerModule {}
