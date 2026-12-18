import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, Headers, Param, Patch, Post, Put, Query, UploadedFile, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import type { ZodTypeAny, z } from "zod";
import { customProductSchema, importRowDecisionSchema, ownProductPatchSchema, shopBakeryPricesSchema, shopBakeryProductSchema, shopComboSchema, shopFestivalPickSchema, shopFlavourSchema, storeListingPatchSchema, storeListingSchema } from "@thanjozmart/shared";
import { SupabaseService } from "../supabase.service";
import { requireUser } from "../auth";
import { ImagesService } from "../images/images.service";
import { CatalogService } from "./catalog.service";
import { CatalogExtrasService, MAX_PHOTOS } from "./catalog-extras.service";
import { ShopShelfService } from "./shop-shelf.service";
import { ShopBakeryService } from "./shop-bakery.service";

type Upload = { buffer: Buffer; originalname?: string; mimetype?: string; size: number };

function parse<S extends ZodTypeAny>(schema: S, body: unknown): z.infer<S> {
  const r = schema.safeParse(body);
  if (!r.success) throw new BadRequestException(r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  return r.data;
}

/** The shop's side of its own catalog. Every route resolves the caller's
 *  dealer row first, so a shop can only ever touch its own listings. */
@Controller("dealer/catalog")
export class CatalogDealerController {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly catalog: CatalogService,
    private readonly images: ImagesService,
    private readonly extras: CatalogExtrasService,
    private readonly bakery: ShopBakeryService,
    private readonly shelf: ShopShelfService,
  ) {}

  /** Same rule as DealerService.resolveDealer (active shop owned by the caller),
   *  inlined so this module doesn't pull in the whole dealer/orders graph. */
  private async shop(auth: string | undefined) {
    const user = await requireUser(this.supabase, auth);
    const { data } = await this.supabase.admin.from("dealers").select("id, store_type").eq("profile_id", user.id).eq("is_active", true).maybeSingle();
    if (!data) throw new ForbiddenException("Not a dealer");
    return { user, dealerId: data.id as string, vertical: (data.store_type ?? "meat") as "meat" | "grocery" | "bakery" };
  }

  /** The caller's shop, which must be a bakery. */
  private async bakeryShop(auth: string | undefined) {
    const s = await this.shop(auth);
    if (s.vertical !== "bakery") throw new ForbiddenException("Only a bakery can do this");
    return s;
  }

  // ── bakery: the shop's own products (sizes, choices, making time, ready today) ──
  /** GET /dealer/catalog/bakery/setup — what the product form offers: categories, flavours, occasions. */
  @Get("bakery/setup")
  async bakerySetup(@Headers("authorization") auth: string | undefined) {
    await this.bakeryShop(auth);
    return this.bakery.setup();
  }

  /** GET /dealer/catalog/bakery/catalogue — the Thanjoz Mart bakery products the shop can choose to sell. */
  @Get("bakery/catalogue")
  async bakeryCatalogue(@Headers("authorization") auth: string | undefined) {
    const s = await this.bakeryShop(auth);
    return this.bakery.catalogue(s.dealerId);
  }

  /** GET /dealer/catalog/bakery/ready — made to order or not, and how many are ready today, for each product I sell. */
  @Get("bakery/ready")
  async bakeryReady(@Headers("authorization") auth: string | undefined) {
    const s = await this.bakeryShop(auth);
    return this.bakery.readyList(s.dealerId);
  }

  /** POST /dealer/catalog/bakery/flavours — a new flavour for a category browsed by flavour. */
  @Post("bakery/flavours")
  async bakeryFlavour(@Headers("authorization") auth: string | undefined, @Body() body: unknown) {
    await this.bakeryShop(auth);
    return this.bakery.addFlavour(parse(shopFlavourSchema, body));
  }

  /** GET /dealer/catalog/bakery/festivals — the festival cards Thanjozmart has open, and which of my products are on each. */
  @Get("bakery/festivals")
  async bakeryFestivals(@Headers("authorization") auth: string | undefined) {
    const s = await this.bakeryShop(auth);
    return this.shelf.myFestivals(s.dealerId);
  }

  /** PUT /dealer/catalog/bakery/festivals/:tagId/:masterId — put my product on the card, or take it off. */
  @Put("bakery/festivals/:tagId/:masterId")
  async bakeryFestivalPick(@Headers("authorization") auth: string | undefined, @Param("tagId") tagId: string, @Param("masterId") masterId: string, @Body() body: unknown) {
    const s = await this.bakeryShop(auth);
    return this.shelf.setFestivalPick(s.dealerId, tagId, masterId, parse(shopFestivalPickSchema, body).on);
  }

  /** GET /dealer/catalog/bakery/combos — my combos, and the products I can put in one. */
  @Get("bakery/combos")
  async bakeryCombos(@Headers("authorization") auth: string | undefined) {
    const s = await this.bakeryShop(auth);
    return this.bakery.combos(s.dealerId);
  }

  /** POST /dealer/catalog/bakery/combos — build a combo from what I sell; on sale at once. */
  @Post("bakery/combos")
  async bakeryComboCreate(@Headers("authorization") auth: string | undefined, @Body() body: unknown) {
    const s = await this.bakeryShop(auth);
    return this.bakery.createCombo(s.dealerId, parse(shopComboSchema, body), s.user);
  }

  @Put("bakery/combos/:id")
  async bakeryComboUpdate(@Headers("authorization") auth: string | undefined, @Param("id") id: string, @Body() body: unknown) {
    const s = await this.bakeryShop(auth);
    return this.bakery.updateCombo(s.dealerId, id, parse(shopComboSchema, body), s.user);
  }

  @Delete("bakery/combos/:id")
  async bakeryComboRemove(@Headers("authorization") auth: string | undefined, @Param("id") id: string) {
    const s = await this.bakeryShop(auth);
    return this.bakery.removeCombo(s.dealerId, id);
  }

  @Get("bakery/:masterId")
  async bakeryProduct(@Headers("authorization") auth: string | undefined, @Param("masterId") masterId: string) {
    const s = await this.bakeryShop(auth);
    return this.bakery.product(s.dealerId, masterId);
  }

  /** POST /dealer/catalog/bakery — a new product of my own, with its sizes and prices. */
  @Post("bakery")
  async bakeryCreate(@Headers("authorization") auth: string | undefined, @Body() body: unknown) {
    const s = await this.bakeryShop(auth);
    return this.bakery.create(s.dealerId, parse(shopBakeryProductSchema, body), s.user);
  }

  /** PUT /dealer/catalog/bakery/:masterId — save a product of my own whole. */
  @Put("bakery/:masterId")
  async bakeryUpdate(@Headers("authorization") auth: string | undefined, @Param("masterId") masterId: string, @Body() body: unknown) {
    const s = await this.bakeryShop(auth);
    return this.bakery.update(s.dealerId, masterId, parse(shopBakeryProductSchema, body), s.user);
  }

  /** PATCH /dealer/catalog/bakery/:masterId/prices — a product that is not my own: prices and ready count only. */
  @Patch("bakery/:masterId/prices")
  async bakeryPrices(@Headers("authorization") auth: string | undefined, @Param("masterId") masterId: string, @Body() body: unknown) {
    const s = await this.bakeryShop(auth);
    return this.bakery.setPrices(s.dealerId, masterId, parse(shopBakeryPricesSchema, body), s.user);
  }

  /** POST /dealer/catalog/bakery/:masterId/photos — add a photo (up to three) to a product of my own. */
  @Post("bakery/:masterId/photos")
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: 1_000_000 } }))
  async bakeryAddPhoto(@Headers("authorization") auth: string | undefined, @Param("masterId") masterId: string, @UploadedFile() file: Upload | undefined) {
    const s = await this.bakeryShop(auth);
    if (!file?.buffer?.length) throw new BadRequestException("No file");
    await this.catalog.assertOwned(s.dealerId, masterId);
    if ((await this.extras.photoCount(masterId)) >= MAX_PHOTOS) throw new BadRequestException(`A product can have up to ${MAX_PHOTOS} photos. Remove one first.`);
    return this.extras.addPhoto(masterId, await this.images.store("master", masterId, file), this.images);
  }

  /** Swap the photo at this place (0 = the main one) for a new one. */
  @Post("bakery/:masterId/photos/:index/replace")
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: 1_000_000 } }))
  async bakeryReplacePhoto(@Headers("authorization") auth: string | undefined, @Param("masterId") masterId: string, @Param("index") index: string, @UploadedFile() file: Upload | undefined) {
    const s = await this.bakeryShop(auth);
    if (!file?.buffer?.length) throw new BadRequestException("No file");
    await this.catalog.assertOwned(s.dealerId, masterId);
    return this.extras.replacePhoto(masterId, Number(index), await this.images.store("master", masterId, file), this.images);
  }

  @Delete("bakery/:masterId/photos/:index")
  async bakeryRemovePhoto(@Headers("authorization") auth: string | undefined, @Param("masterId") masterId: string, @Param("index") index: string) {
    const s = await this.bakeryShop(auth);
    await this.catalog.assertOwned(s.dealerId, masterId);
    return this.extras.removePhoto(masterId, Number(index), this.images);
  }

  // ── bakery: my own photos of a Thanjozmart product (they wait for the admin's approval) ──
  @Post("bakery/:masterId/shop-photos")
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: 1_000_000 } }))
  async bakeryAddShopPhoto(@Headers("authorization") auth: string | undefined, @Param("masterId") masterId: string, @UploadedFile() file: Upload | undefined) {
    const s = await this.bakeryShop(auth);
    if (!file?.buffer?.length) throw new BadRequestException("No file");
    return this.shelf.addShopPhoto(s.dealerId, masterId, file, this.images);
  }

  @Post("bakery/:masterId/shop-photos/:index/replace")
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: 1_000_000 } }))
  async bakeryReplaceShopPhoto(@Headers("authorization") auth: string | undefined, @Param("masterId") masterId: string, @Param("index") index: string, @UploadedFile() file: Upload | undefined) {
    const s = await this.bakeryShop(auth);
    if (!file?.buffer?.length) throw new BadRequestException("No file");
    return this.shelf.replaceShopPhoto(s.dealerId, masterId, Number(index), file, this.images);
  }

  @Delete("bakery/:masterId/shop-photos/:index")
  async bakeryRemoveShopPhoto(@Headers("authorization") auth: string | undefined, @Param("masterId") masterId: string, @Param("index") index: string) {
    const s = await this.bakeryShop(auth);
    return this.shelf.removeShopPhoto(s.dealerId, masterId, Number(index), this.images);
  }

  /** DELETE /dealer/catalog/bakery/:masterId/shop-photos — back to the Thanjozmart photos. */
  @Delete("bakery/:masterId/shop-photos")
  async bakeryResetShopPhotos(@Headers("authorization") auth: string | undefined, @Param("masterId") masterId: string) {
    const s = await this.bakeryShop(auth);
    return this.shelf.resetShopPhotos(s.dealerId, masterId, this.images);
  }

  /**
   * DELETE /dealer/catalog/bakery/:masterId?confirm=1 — take the product off my shop for good.
   * Refused while an order I accepted has it. Orders still waiting for my answer lose the item
   * (their customers are told) once I confirm.
   */
  @Delete("bakery/:masterId")
  async bakeryRemove(@Headers("authorization") auth: string | undefined, @Param("masterId") masterId: string, @Query("confirm") confirm?: string) {
    const s = await this.bakeryShop(auth);
    return this.shelf.remove(s.dealerId, masterId, confirm === "1", s.user, this.images);
  }

  /** GET /dealer/catalog — my listings with the three prices and stock. */
  @Get()
  async mine(@Headers("authorization") auth: string | undefined) {
    const s = await this.shop(auth);
    return this.catalog.storeListings(s.dealerId);
  }

  /** GET /dealer/catalog/search?q=|barcode= — what I can list (shared + my own). */
  @Get("search")
  async search(@Headers("authorization") auth: string | undefined, @Query("q") q?: string, @Query("barcode") barcode?: string) {
    const s = await this.shop(auth);
    return this.catalog.searchForDealer(s.dealerId, s.vertical, q, barcode);
  }

  /** GET /dealer/catalog/categories — the category tree to file a product under. */
  @Get("categories")
  async categories(@Headers("authorization") auth: string | undefined) {
    const s = await this.shop(auth);
    return (await this.catalog.categories(s.vertical)).filter((c) => c.is_active);
  }

  /** PATCH /dealer/catalog/:masterId/product — details, MRP and prices of an item I added myself. */
  @Patch(":masterId/product")
  async patchOwn(@Headers("authorization") auth: string | undefined, @Param("masterId") masterId: string, @Body() body: unknown) {
    const s = await this.shop(auth);
    return this.catalog.updateOwnProduct(s.dealerId, masterId, parse(ownProductPatchSchema, body), s.user);
  }

  /** POST /dealer/catalog/:masterId/image — photo of an item I added myself. The app sends it under 1 MB. */
  @Post(":masterId/image")
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: 1_000_000 } }))
  async ownImage(@Headers("authorization") auth: string | undefined, @Param("masterId") masterId: string, @UploadedFile() file: Upload | undefined) {
    const s = await this.shop(auth);
    if (!file?.buffer?.length) throw new BadRequestException("No file");
    await this.catalog.assertOwned(s.dealerId, masterId);
    return this.catalog.setOwnImage(s.dealerId, masterId, await this.images.store("master", masterId, file), this.images);
  }

  @Delete(":masterId/image")
  async clearOwnImage(@Headers("authorization") auth: string | undefined, @Param("masterId") masterId: string) {
    const s = await this.shop(auth);
    return this.catalog.setOwnImage(s.dealerId, masterId, null, this.images);
  }

  /** POST /dealer/catalog/list — list a master product at my price. */
  @Post("list")
  async list(@Headers("authorization") auth: string | undefined, @Body() body: unknown) {
    const s = await this.shop(auth);
    return this.catalog.listProduct(s.dealerId, parse(storeListingSchema, body), s.user);
  }

  /** POST /dealer/catalog/custom — my own item (pending for admin) + listing. */
  @Post("custom")
  async custom(@Headers("authorization") auth: string | undefined, @Body() body: unknown) {
    const s = await this.shop(auth);
    return this.catalog.createCustom(s.dealerId, s.vertical, parse(customProductSchema, body), s.user);
  }

  /** PATCH /dealer/catalog/:masterId — price / stock / active. Admin-locked selling is refused. */
  @Patch(":masterId")
  async patch(@Headers("authorization") auth: string | undefined, @Param("masterId") masterId: string, @Body() body: unknown) {
    const s = await this.shop(auth);
    return this.catalog.patchListing(s.dealerId, masterId, parse(storeListingPatchSchema, body), s.user, false);
  }

  // ── imports ──
  @Get("imports")
  async imports(@Headers("authorization") auth: string | undefined) {
    const s = await this.shop(auth);
    return this.catalog.listImports(s.dealerId);
  }

  @Post("imports")
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: 5_000_000 } }))
  async createImport(@Headers("authorization") auth: string | undefined, @UploadedFile() file: Upload | undefined) {
    const s = await this.shop(auth);
    if (!file?.buffer?.length) throw new BadRequestException("No file");
    return this.catalog.createCsvImport(s.dealerId, s.vertical, file.buffer.toString("utf8"), s.user);
  }

  @Get("imports/:id")
  async importDetail(@Headers("authorization") auth: string | undefined, @Param("id") id: string) {
    const s = await this.shop(auth);
    return this.catalog.getImport(s.dealerId, id);
  }

  @Post("imports/:id/rows/:rowId")
  async decideRow(@Headers("authorization") auth: string | undefined, @Param("id") id: string, @Param("rowId") rowId: string, @Body() body: unknown) {
    const s = await this.shop(auth);
    const input = parse(importRowDecisionSchema, body);
    return this.catalog.decideRow(s.dealerId, id, Number(rowId), input.action, input.masterProductId);
  }

  @Post("imports/:id/apply")
  async apply(@Headers("authorization") auth: string | undefined, @Param("id") id: string) {
    const s = await this.shop(auth);
    return this.catalog.applyImport(s.dealerId, id, s.user);
  }
}
