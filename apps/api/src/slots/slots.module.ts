import { Module } from "@nestjs/common";
import { SlotsService } from "./slots.service";
import { SupabaseService } from "../supabase.service";

@Module({
  providers: [SlotsService, SupabaseService],
  exports: [SlotsService],
})
export class SlotsModule {}
