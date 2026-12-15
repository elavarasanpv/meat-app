import { Module } from "@nestjs/common";
import { SupabaseService } from "../supabase.service";
import { CatalogService } from "./catalog.service";
import { CatalogExtrasService } from "./catalog-extras.service";
import { ShopBakeryService } from "./shop-bakery.service";
import { StockService } from "./stock.service";
import { PushService } from "../push/push.service";
import { CatalogAdminController } from "./catalog-admin.controller";
import { CatalogDealerController } from "./catalog-dealer.controller";
import { ImagesModule } from "../images/images.module";

/** Grocery vertical catalog (G1). Dormant until verticals.grocery is active. */
@Module({
  imports: [ImagesModule],
  controllers: [CatalogAdminController, CatalogDealerController],
  providers: [CatalogService, CatalogExtrasService, ShopBakeryService, StockService, PushService, SupabaseService],
  exports: [CatalogService],
})
export class CatalogModule {}
