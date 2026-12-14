import { Module } from "@nestjs/common";
import { CakeAdminController, CakeController, CakeDealerController } from "./cake.controller";
import { CakeService } from "./cake.service";
import { SupabaseService } from "../supabase.service";
import { PushService } from "../push/push.service";
import { SlotsModule } from "../slots/slots.module";
import { DealerModule } from "../dealer/dealer.module";

/** Custom cake requests: asked by a customer, priced by the bakery, an order once the advance is confirmed. */
@Module({
  imports: [SlotsModule, DealerModule],
  controllers: [CakeController, CakeDealerController, CakeAdminController],
  providers: [CakeService, SupabaseService, PushService],
})
export class CakeModule {}
