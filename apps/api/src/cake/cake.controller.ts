import { BadRequestException, Body, Controller, Get, Headers, Param, ParseUUIDPipe, Post, Put, Query } from "@nestjs/common";
import {
  cakeAdvanceCheckSchema,
  cakeAdvanceSchema,
  cakeChangeSchema,
  cakeDeclineSchema,
  cakeQuoteSchema,
  cakeRequestSchema,
  cakeSettingsSchema,
} from "@thanjozmart/shared";
import { z, type ZodTypeAny } from "zod";
import { SupabaseService } from "../supabase.service";
import { requireUser } from "../auth";
import { requireAdmin } from "../admin/admin.guard";
import { CakeService } from "./cake.service";

function parse<S extends ZodTypeAny>(schema: S, body: unknown): z.infer<S> {
  const r = schema.safeParse(body);
  if (!r.success) throw new BadRequestException(r.error.issues.map((i) => i.message).join("; "));
  return r.data;
}
const uuid = () => new ParseUUIDPipe();

/** Custom cakes, for the customer: ask a bakery, read its reply, agree, pay the advance. */
@Controller("cake")
export class CakeController {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly cake: CakeService,
  ) {}

  /** GET /cake/shops?addressId= — the bakeries that take custom cakes for this address. */
  @Get("shops")
  async shops(@Headers("authorization") auth: string | undefined, @Query("addressId", uuid()) addressId: string) {
    const user = await requireUser(this.supabase, auth);
    return this.cake.shopsFor(user.id, addressId);
  }

  /** GET /cake/times?dealerId= — the delivery times that bakery can be asked for. */
  @Get("times")
  async times(@Headers("authorization") auth: string | undefined, @Query("dealerId", uuid()) dealerId: string) {
    await requireUser(this.supabase, auth);
    return this.cake.timesFor(dealerId);
  }

  @Get("requests")
  async mine(@Headers("authorization") auth: string | undefined) {
    const user = await requireUser(this.supabase, auth);
    return this.cake.mine(user.id);
  }

  @Post("requests")
  async create(@Headers("authorization") auth: string | undefined, @Body() body: unknown) {
    const user = await requireUser(this.supabase, auth);
    return this.cake.create(user.id, parse(cakeRequestSchema, body));
  }

  @Get("requests/:id")
  async detail(@Headers("authorization") auth: string | undefined, @Param("id", uuid()) id: string) {
    const user = await requireUser(this.supabase, auth);
    return this.cake.detail(user.id, id);
  }

  @Post("requests/:id/accept")
  async accept(@Headers("authorization") auth: string | undefined, @Param("id", uuid()) id: string) {
    const user = await requireUser(this.supabase, auth);
    return this.cake.accept(user.id, id);
  }

  @Post("requests/:id/change")
  async change(@Headers("authorization") auth: string | undefined, @Param("id", uuid()) id: string, @Body() body: unknown) {
    const user = await requireUser(this.supabase, auth);
    return this.cake.change(user.id, id, parse(cakeChangeSchema, body));
  }

  @Post("requests/:id/cancel")
  async cancel(@Headers("authorization") auth: string | undefined, @Param("id", uuid()) id: string) {
    const user = await requireUser(this.supabase, auth);
    return this.cake.cancel(user.id, id);
  }

  /** POST /cake/requests/:id/advance { photo } — the screenshot of the UPI payment. */
  @Post("requests/:id/advance")
  async advance(@Headers("authorization") auth: string | undefined, @Param("id", uuid()) id: string, @Body() body: unknown) {
    const user = await requireUser(this.supabase, auth);
    return this.cake.sendAdvance(user.id, id, parse(cakeAdvanceSchema, body).photo);
  }
}

/** Custom cakes, for the bakery (shop app): its settings, the requests, its reply, the advance. */
@Controller("dealer/cake")
export class CakeDealerController {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly cake: CakeService,
  ) {}

  private async shop(auth: string | undefined) {
    const user = await requireUser(this.supabase, auth);
    return this.cake.dealerOf(user.id);
  }

  @Get("settings")
  async settings(@Headers("authorization") auth: string | undefined) {
    return this.cake.settingsOf(await this.shop(auth));
  }

  @Put("settings")
  async saveSettings(@Headers("authorization") auth: string | undefined, @Body() body: unknown) {
    const shop = await this.shop(auth);
    return this.cake.saveSettings(shop.id, parse(cakeSettingsSchema, body));
  }

  @Get("requests")
  async list(@Headers("authorization") auth: string | undefined) {
    return this.cake.shopList((await this.shop(auth)).id);
  }

  @Get("requests/:id")
  async detail(@Headers("authorization") auth: string | undefined, @Param("id", uuid()) id: string) {
    return this.cake.shopDetail((await this.shop(auth)).id, id);
  }

  /** POST /dealer/cake/requests/:id/quote { price, advance, slot?, note? } */
  @Post("requests/:id/quote")
  async quote(@Headers("authorization") auth: string | undefined, @Param("id", uuid()) id: string, @Body() body: unknown) {
    return this.cake.quote((await this.shop(auth)).id, id, parse(cakeQuoteSchema, body));
  }

  @Post("requests/:id/decline")
  async decline(@Headers("authorization") auth: string | undefined, @Param("id", uuid()) id: string, @Body() body: unknown) {
    return this.cake.decline((await this.shop(auth)).id, id, parse(cakeDeclineSchema, body ?? {}).note);
  }

  /** POST /dealer/cake/requests/:id/advance { received, note? } — received: the order is placed. */
  @Post("requests/:id/advance")
  async advance(@Headers("authorization") auth: string | undefined, @Param("id", uuid()) id: string, @Body() body: unknown) {
    const v = parse(cakeAdvanceCheckSchema, body);
    return this.cake.checkAdvance((await this.shop(auth)).id, id, v.received, v.note);
  }
}

/** Custom cakes, for the admins: every request, each bakery's settings, closing one by hand. */
@Controller("admin/cake")
export class CakeAdminController {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly cake: CakeService,
  ) {}

  /** GET /admin/cake/requests?status=open|sent|quoted|… — requests and the bakeries' settings. */
  @Get("requests")
  async list(@Headers("authorization") auth: string | undefined, @Query("status") status?: string) {
    await requireAdmin(this.supabase, auth);
    return this.cake.adminList(status || undefined);
  }

  @Get("requests/:id")
  async detail(@Headers("authorization") auth: string | undefined, @Param("id", uuid()) id: string) {
    await requireAdmin(this.supabase, auth);
    return this.cake.adminDetail(id);
  }

  @Post("requests/:id/close")
  async close(@Headers("authorization") auth: string | undefined, @Param("id", uuid()) id: string, @Body() body: unknown) {
    await requireAdmin(this.supabase, auth);
    return this.cake.adminClose(id, parse(z.object({ note: z.string().trim().min(3, "Say why it is closed").max(300) }), body).note);
  }

  @Put("bakeries/:dealerId")
  async settings(@Headers("authorization") auth: string | undefined, @Param("dealerId", uuid()) dealerId: string, @Body() body: unknown) {
    await requireAdmin(this.supabase, auth);
    return this.cake.saveSettings(dealerId, parse(cakeSettingsSchema, body));
  }
}
