import { BadRequestException, Body, Controller, Delete, Get, Headers, Param, ParseUUIDPipe, Post, Put, Query, UploadedFile, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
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
type Upload = { buffer: Buffer; mimetype?: string; size: number } | undefined;
const priorityBody = z.object({ dealerIds: z.array(z.string().uuid()).max(50) });
const minutesBody = z.object({ minutes: z.number().int().min(5).max(720) });
const aboutBody = z.object({ about: z.string().trim().max(300).nullable() });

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

  /** GET /cake/wanted?addressId= — has this customer already asked for a bakery in this address's pincode? */
  @Get("wanted")
  async wanted(@Headers("authorization") auth: string | undefined, @Query("addressId", uuid()) addressId: string) {
    const user = await requireUser(this.supabase, auth);
    return this.cake.wanted(user.id, addressId, false);
  }

  /** POST /cake/wanted { addressId } — "bring a bakery to my area": counted once per customer and pincode. */
  @Post("wanted")
  async want(@Headers("authorization") auth: string | undefined, @Body("addressId", uuid()) addressId: string) {
    const user = await requireUser(this.supabase, auth);
    return this.cake.wanted(user.id, addressId, true);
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

  /** The bakery the customer picked could not take it: send it to the others, in the admin's order. */
  @Post("requests/:id/reroute")
  async reroute(@Headers("authorization") auth: string | undefined, @Param("id", uuid()) id: string) {
    const user = await requireUser(this.supabase, auth);
    return this.cake.reroute(user.id, id);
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

  /** POST /dealer/cake/logo — the bakery puts up or changes its own brand logo. */
  @Post("logo")
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: 6_000_000 } }))
  async logo(@Headers("authorization") auth: string | undefined, @UploadedFile() file: Upload) {
    const shop = await this.shop(auth);
    if (!file) throw new BadRequestException("Choose a picture");
    return this.cake.setCover(shop.id, file);
  }

  /** DELETE /dealer/cake/logo — the bakery takes its logo off. */
  @Delete("logo")
  async noLogo(@Headers("authorization") auth: string | undefined) {
    return this.cake.setCover((await this.shop(auth)).id, null);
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

  /** Yes, we can make it. */
  @Post("requests/:id/take")
  async take(@Headers("authorization") auth: string | undefined, @Param("id", uuid()) id: string) {
    return this.cake.take((await this.shop(auth)).id, id);
  }

  /** No: the request goes to the next bakery. */
  @Post("requests/:id/reject")
  async reject(@Headers("authorization") auth: string | undefined, @Param("id", uuid()) id: string, @Body() body: unknown) {
    return this.cake.reject((await this.shop(auth)).id, id, parse(cakeDeclineSchema, body ?? {}).note);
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

  /** GET /admin/cake/priority — the bakeries in the admin's order (one order for everywhere); and how long a bakery has to answer. */
  @Get("priority")
  async priority(@Headers("authorization") auth: string | undefined) {
    await requireAdmin(this.supabase, auth);
    return this.cake.adminPriority();
  }

  /** PUT /admin/cake/priority/all { dealerIds } — the bakeries, first to last. */
  @Put("priority/:pincode")
  async setPriority(@Headers("authorization") auth: string | undefined, @Param("pincode") pincode: string, @Body() body: unknown) {
    await requireAdmin(this.supabase, auth);
    // One order for everywhere ("all"); a pincode from the admin build before that saves the same general order.
    if (pincode !== "all" && !/^\d{6}$/.test(pincode)) throw new BadRequestException("Not a pincode");
    return this.cake.setPriority(parse(priorityBody, body).dealerIds);
  }

  /** PUT /admin/cake/offer-minutes { minutes } — how long a bakery has to say yes or no. */
  @Put("offer-minutes")
  async offerMinutes(@Headers("authorization") auth: string | undefined, @Body() body: unknown) {
    await requireAdmin(this.supabase, auth);
    return this.cake.setOfferMinutes(parse(minutesBody, body).minutes);
  }

  @Put("bakeries/:dealerId/about")
  async about(@Headers("authorization") auth: string | undefined, @Param("dealerId", uuid()) dealerId: string, @Body() body: unknown) {
    await requireAdmin(this.supabase, auth);
    return this.cake.setAbout(dealerId, parse(aboutBody, body).about);
  }

  @Post("bakeries/:dealerId/cover")
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: 6_000_000 } }))
  async cover(@Headers("authorization") auth: string | undefined, @Param("dealerId", uuid()) dealerId: string, @UploadedFile() file: Upload) {
    await requireAdmin(this.supabase, auth);
    if (!file) throw new BadRequestException("Choose a picture");
    return this.cake.setCover(dealerId, file);
  }

  @Delete("bakeries/:dealerId/cover")
  async noCover(@Headers("authorization") auth: string | undefined, @Param("dealerId", uuid()) dealerId: string) {
    await requireAdmin(this.supabase, auth);
    return this.cake.setCover(dealerId, null);
  }

  @Post("bakeries/:dealerId/photos")
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: 6_000_000 } }))
  async photo(@Headers("authorization") auth: string | undefined, @Param("dealerId", uuid()) dealerId: string, @UploadedFile() file: Upload) {
    await requireAdmin(this.supabase, auth);
    if (!file) throw new BadRequestException("Choose a picture");
    return this.cake.addPhoto(dealerId, file);
  }

  @Delete("bakeries/:dealerId/photos/:photoId")
  async noPhoto(@Headers("authorization") auth: string | undefined, @Param("dealerId", uuid()) dealerId: string, @Param("photoId", uuid()) photoId: string) {
    await requireAdmin(this.supabase, auth);
    return this.cake.removePhoto(dealerId, photoId);
  }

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
