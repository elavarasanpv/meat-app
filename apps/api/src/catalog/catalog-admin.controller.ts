import { BadRequestException, Body, Controller, Delete, Get, Headers, Param, Patch, Post, Put, Query, UploadedFile, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import type { ZodTypeAny, z } from "zod";
import {
  adminStoreSellingSchema,
  adminStoreTypeSchema,
  catalogCategorySchema,
  catalogTagSchema,
  catalogTimingSchema,
  comboPartsSchema,
  comboSchema,
  comboUpdateSchema,
  importRowDecisionSchema,
  masterBulkReviewSchema,
  masterMergeSchema,
  masterProductSchema,
  masterReviewSchema,
  shopPhotosRejectSchema,
  storeListingPatchSchema,
  storeListingSchema,
  verticalToggleSchema,
} from "@thanjozmart/shared";
import { SupabaseService } from "../supabase.service";
import { requireAdmin } from "../admin/admin.guard";
import { ImagesService } from "../images/images.service";
import { CatalogService } from "./catalog.service";
import { ShopShelfService } from "./shop-shelf.service";
import { CatalogExtrasService, MAX_PHOTOS } from "./catalog-extras.service";

type Upload = { buffer: Buffer; originalname?: string; mimetype?: string; size: number };

/** The sections that open pincode by pincode. */
function areaType(type: string): "grocery" | "bakery" {
  if (type !== "grocery" && type !== "bakery") throw new BadRequestException("This section has no area switches");
  return type;
}

function parse<S extends ZodTypeAny>(schema: S, body: unknown): z.infer<S> {
  const r = schema.safeParse(body);
  if (!r.success) throw new BadRequestException(r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  return r.data;
}

type Vertical = "meat" | "grocery" | "bakery";

/** Admin side of the grocery and bakery catalog: categories (with bakery's
 *  timing rules), master + approval queue, occasions, combos, a shop's
 *  listings (incl. the selling-price lock), imports. */
@Controller("admin/catalog")
export class CatalogAdminController {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly catalog: CatalogService,
    private readonly extras: CatalogExtrasService,
    private readonly images: ImagesService,
    private readonly shelf: ShopShelfService,
  ) {}

  private guard(auth: string | undefined) {
    return requireAdmin(this.supabase, auth);
  }

  // ── verticals ──
  @Get("verticals")
  async verticals(@Headers("authorization") auth: string | undefined) {
    await this.guard(auth);
    return this.catalog.verticals();
  }

  @Patch("verticals/:type")
  async toggleVertical(@Headers("authorization") auth: string | undefined, @Param("type") type: string, @Body() body: unknown) {
    await this.guard(auth);
    return this.catalog.setVertical(type, parse(verticalToggleSchema, body).isActive);
  }

  /** A section by area (grocery or bakery): each delivery pincode and whether the section is open there. */
  @Get("verticals/:type/areas")
  async areas(@Headers("authorization") auth: string | undefined, @Param("type") type: string) {
    await this.guard(auth);
    return this.extras.areas(areaType(type));
  }

  @Patch("verticals/:type/areas/:pincode")
  async setArea(@Headers("authorization") auth: string | undefined, @Param("type") type: string, @Param("pincode") pincode: string, @Body() body: unknown) {
    await this.guard(auth);
    if (!/^[1-9][0-9]{5}$/.test(pincode)) throw new BadRequestException("A pincode has 6 digits");
    return this.extras.setArea(areaType(type), pincode, parse(verticalToggleSchema, body).isActive);
  }

  // ── categories ──
  @Get("categories")
  async categories(@Headers("authorization") auth: string | undefined, @Query("vertical") vertical?: string) {
    await this.guard(auth);
    return this.catalog.categories((vertical as Vertical) ?? "grocery");
  }

  /** The timing rules of every category of a section (bakery), by category id. */
  @Get("timing")
  async timings(@Headers("authorization") auth: string | undefined, @Query("vertical") vertical?: string) {
    await this.guard(auth);
    return this.extras.categoryTimings(vertical ?? "bakery");
  }

  /** Save a category's timing rules whole (an empty value = no rule). */
  @Put("categories/:id/timing")
  async setCategoryTiming(@Headers("authorization") auth: string | undefined, @Param("id") id: string, @Body() body: unknown) {
    const a = await this.guard(auth);
    return this.extras.setCategoryTiming(id, parse(catalogTimingSchema, body), a);
  }

  // ── occasions (tags on products) ──
  @Get("tags")
  async tags(@Headers("authorization") auth: string | undefined, @Query("vertical") vertical?: string) {
    await this.guard(auth);
    return this.extras.tags(vertical ?? "bakery");
  }

  @Post("tags")
  async createTag(@Headers("authorization") auth: string | undefined, @Body() body: unknown) {
    await this.guard(auth);
    return this.extras.createTag(parse(catalogTagSchema, body));
  }

  @Patch("tags/:id")
  async updateTag(@Headers("authorization") auth: string | undefined, @Param("id") id: string, @Body() body: unknown) {
    await this.guard(auth);
    return this.extras.updateTag(id, parse(catalogTagSchema.partial(), body));
  }

  @Delete("tags/:id")
  async deleteTag(@Headers("authorization") auth: string | undefined, @Param("id") id: string) {
    await this.guard(auth);
    return this.extras.deleteTag(id, this.images);
  }

  @Post("tags/:id/image")
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: 6_000_000 } }))
  async tagImage(@Headers("authorization") auth: string | undefined, @Param("id") id: string, @UploadedFile() file: Upload | undefined) {
    await this.guard(auth);
    return this.extras.setTagImage(id, file ? await this.images.store("catalog_tag", id, file) : null, this.images);
  }

  @Delete("tags/:id/image")
  async clearTagImage(@Headers("authorization") auth: string | undefined, @Param("id") id: string) {
    await this.guard(auth);
    return this.extras.setTagImage(id, null, this.images);
  }

  @Post("categories")
  async createCategory(@Headers("authorization") auth: string | undefined, @Body() body: unknown) {
    await this.guard(auth);
    return this.catalog.createCategory(parse(catalogCategorySchema, body));
  }

  @Patch("categories/:id")
  async updateCategory(@Headers("authorization") auth: string | undefined, @Param("id") id: string, @Body() body: unknown) {
    await this.guard(auth);
    return this.catalog.updateCategory(id, parse(catalogCategorySchema.partial(), body));
  }

  // ── master ──
  @Post("categories/:id/image")
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: 6_000_000 } }))
  async categoryImage(@Headers("authorization") auth: string | undefined, @Param("id") id: string, @UploadedFile() file: Upload | undefined) {
    await this.guard(auth);
    return this.catalog.setCategoryImage(id, file ? await this.images.store("catalog_category", id, file) : null, this.images);
  }

  @Delete("categories/:id/image")
  async clearCategoryImage(@Headers("authorization") auth: string | undefined, @Param("id") id: string) {
    await this.guard(auth);
    return this.catalog.setCategoryImage(id, null, this.images);
  }

  @Get("master")
  async master(
    @Headers("authorization") auth: string | undefined,
    @Query("vertical") vertical?: string,
    @Query("status") status?: string,
    @Query("q") q?: string,
    @Query("category") categoryId?: string,
    @Query("limit") limit?: string,
    @Query("offset") offset?: string,
    @Query("kind") kind?: string,
  ) {
    await this.guard(auth);
    return this.catalog.listMaster({
      vertical: vertical as Vertical | undefined,
      kind: kind === "combo" || kind === "product" ? kind : undefined,
      status,
      q,
      categoryId,
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
    });
  }

  @Get("brands")
  async brands(@Headers("authorization") auth: string | undefined, @Query("vertical") vertical?: string) {
    await this.guard(auth);
    return this.catalog.listBrands(vertical as Vertical | undefined);
  }

  @Post("master")
  async createMaster(@Headers("authorization") auth: string | undefined, @Body() body: unknown) {
    const a = await this.guard(auth);
    const input = parse(masterProductSchema, body);
    await this.extras.requireFlavour(input.categoryId, input.tagIds ?? []);
    const m = await this.catalog.createMaster(input, a);
    // Bakery: one row per size, and the occasions on all of them.
    if (input.sizes?.length) await this.extras.setSizes(m.id, input.sizes);
    if (input.tagIds?.length) await this.extras.setProductTags(m.id, input.tagIds);
    return input.sizes?.length ? this.catalog.getMaster(m.id) : m;
  }

  @Patch("master/:id")
  async updateMaster(@Headers("authorization") auth: string | undefined, @Param("id") id: string, @Body() body: unknown) {
    await this.guard(auth);
    const input = parse(masterProductSchema.partial(), body);
    if (input.categoryId !== undefined || input.tagIds !== undefined) await this.extras.requireFlavourFor(id, input.categoryId, input.tagIds);
    const m = await this.catalog.updateMaster(id, input);
    // The size being edited may itself be taken off: answer with one that is left.
    const left = input.sizes !== undefined ? await this.extras.setSizes(id, input.sizes) : null;
    const keep = left && !left.includes(id) && left.length ? left[0] : id;
    if (input.tagIds !== undefined) await this.extras.setProductTags(keep, input.tagIds);
    return left ? this.catalog.getMaster(keep) : m;
  }

  /** A product's own timing rules and its category's. */
  @Get("master/:id/timing")
  async productTiming(@Headers("authorization") auth: string | undefined, @Param("id") id: string) {
    await this.guard(auth);
    return this.extras.productTiming(id);
  }

  /** Save a product's own timing rules (an empty value = same as its category). */
  @Put("master/:id/timing")
  async setProductTiming(@Headers("authorization") auth: string | undefined, @Param("id") id: string, @Body() body: unknown) {
    const a = await this.guard(auth);
    return this.extras.setProductTiming(id, parse(catalogTimingSchema, body), a);
  }

  // ── combos ──
  /** Build a combo for a shop from products it sells. On sale at once; POST master/:id/review takes it off sale or puts it back. */
  @Post("stores/:dealerId/combos")
  async createCombo(@Headers("authorization") auth: string | undefined, @Param("dealerId") dealerId: string, @Body() body: unknown) {
    const a = await this.guard(auth);
    return this.extras.createCombo(dealerId, parse(comboSchema, body), a);
  }

  /** Change a combo whole: its name, what it holds, its price. */
  @Put("combos/:id")
  async updateCombo(@Headers("authorization") auth: string | undefined, @Param("id") id: string, @Body() body: unknown) {
    const a = await this.guard(auth);
    const input = parse(comboUpdateSchema, body);
    const m = await this.extras.updateCombo(id, input);
    const selling = input.sellingPrice ?? input.shopPrice;
    await this.catalog.patchListing(m.owner_dealer_id as string, id, { shopPrice: input.shopPrice, sellingPrice: selling, priceMode: selling !== input.shopPrice ? "custom" : "same", egglessExtra: m.options?.egg === "both" ? (input.egglessExtra ?? null) : null }, a);
    return m;
  }

  @Put("combos/:id/parts")
  async setComboParts(@Headers("authorization") auth: string | undefined, @Param("id") id: string, @Body() body: unknown) {
    await this.guard(auth);
    return this.extras.setComboParts(id, parse(comboPartsSchema, body).parts);
  }

  /** Upload (replace) a master product's photo; resized to WebP, stored in product-images. */
  @Post("master/:id/image")
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: 6_000_000 } }))
  async masterImage(@Headers("authorization") auth: string | undefined, @Param("id") id: string, @UploadedFile() file: Upload | undefined) {
    await this.guard(auth);
    return this.catalog.setMasterImage(id, file ? await this.images.store("master", id, file) : null, this.images);
  }

  @Delete("master/:id/image")
  async clearMasterImage(@Headers("authorization") auth: string | undefined, @Param("id") id: string) {
    await this.guard(auth);
    return this.catalog.setMasterImage(id, null, this.images);
  }

  /** Add a photo to a product (up to three; the first is the main one). */
  @Post("master/:id/photos")
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: 6_000_000 } }))
  async addMasterPhoto(@Headers("authorization") auth: string | undefined, @Param("id") id: string, @UploadedFile() file: Upload | undefined) {
    await this.guard(auth);
    if (!file) throw new BadRequestException("No file");
    if ((await this.extras.photoCount(id)) >= MAX_PHOTOS) throw new BadRequestException(`A product can have up to ${MAX_PHOTOS} photos. Remove one first.`);
    return this.extras.addPhoto(id, await this.images.store("master", id, file), this.images);
  }

  @Delete("master/:id/photos/:index")
  async removeMasterPhoto(@Headers("authorization") auth: string | undefined, @Param("id") id: string, @Param("index") index: string) {
    await this.guard(auth);
    return this.extras.removePhoto(id, Number(index), this.images);
  }

  /** Swap the photo at this place for a new one. */
  @Post("master/:id/photos/:index/replace")
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: 6_000_000 } }))
  async replaceMasterPhoto(@Headers("authorization") auth: string | undefined, @Param("id") id: string, @Param("index") index: string, @UploadedFile() file: Upload | undefined) {
    await this.guard(auth);
    if (!file) throw new BadRequestException("No file");
    return this.extras.replacePhoto(id, Number(index), await this.images.store("master", id, file), this.images);
  }

  @Post("master/:id/photos/:index/main")
  async mainMasterPhoto(@Headers("authorization") auth: string | undefined, @Param("id") id: string, @Param("index") index: string) {
    await this.guard(auth);
    return this.extras.mainPhoto(id, Number(index));
  }

  // ── photos a shop added to a Thanjozmart product ──
  /** GET /admin/catalog/shop-photos — what is waiting for an answer. */
  @Get("shop-photos")
  async shopPhotos(@Headers("authorization") auth: string | undefined) {
    await this.guard(auth);
    return this.shelf.waitingPhotos();
  }

  @Post("shop-photos/:dealerId/:key/approve")
  async approveShopPhotos(@Headers("authorization") auth: string | undefined, @Param("dealerId") dealerId: string, @Param("key") key: string) {
    const admin = await this.guard(auth);
    return this.shelf.decidePhotos(admin, dealerId, key, true, null, this.images);
  }

  @Post("shop-photos/:dealerId/:key/reject")
  async rejectShopPhotos(@Headers("authorization") auth: string | undefined, @Param("dealerId") dealerId: string, @Param("key") key: string, @Body() body: unknown) {
    const admin = await this.guard(auth);
    return this.shelf.decidePhotos(admin, dealerId, key, false, parse(shopPhotosRejectSchema, body).reason, this.images);
  }

  // ── festival cards: what shops put on them (0084) ──
  @Get("tags/:id/shop-picks")
  async festivalPicks(@Headers("authorization") auth: string | undefined, @Param("id") id: string) {
    await this.guard(auth);
    return this.shelf.festivalShopPicks(id);
  }

  @Delete("tags/:id/shop-picks/:dealerId/:key")
  async festivalPickRemove(@Headers("authorization") auth: string | undefined, @Param("id") id: string, @Param("dealerId") dealerId: string, @Param("key") key: string) {
    await this.guard(auth);
    return this.shelf.removeFestivalPick(id, dealerId, key);
  }

  @Post("master/:id/review")
  async review(@Headers("authorization") auth: string | undefined, @Param("id") id: string, @Body() body: unknown) {
    const a = await this.guard(auth);
    const input = parse(masterReviewSchema, body);
    return this.catalog.reviewMaster(id, input.action, input.note, a);
  }

  @Post("master/bulk-review")
  async bulkReview(@Headers("authorization") auth: string | undefined, @Body() body: unknown) {
    const a = await this.guard(auth);
    const input = parse(masterBulkReviewSchema, body);
    return this.catalog.bulkReview(input.ids, input.action, a);
  }

  @Post("master/:id/merge")
  async merge(@Headers("authorization") auth: string | undefined, @Param("id") id: string, @Body() body: unknown) {
    const a = await this.guard(auth);
    return this.catalog.mergeMaster(id, parse(masterMergeSchema, body).targetId, a);
  }

  // ── a shop's listings ──
  @Get("stores/:dealerId/products")
  async storeProducts(@Headers("authorization") auth: string | undefined, @Param("dealerId") dealerId: string) {
    await this.guard(auth);
    return this.catalog.storeListings(dealerId);
  }

  /** List a master product for a shop, with prices the owner gave the admin. */
  @Post("stores/:dealerId/products")
  async addStoreProduct(@Headers("authorization") auth: string | undefined, @Param("dealerId") dealerId: string, @Body() body: unknown) {
    const a = await this.guard(auth);
    return this.catalog.listProduct(dealerId, parse(storeListingSchema, body), a);
  }

  @Patch("stores/:dealerId/products/:masterId")
  async patchStoreProduct(@Headers("authorization") auth: string | undefined, @Param("dealerId") dealerId: string, @Param("masterId") masterId: string, @Body() body: unknown) {
    const a = await this.guard(auth);
    return this.catalog.patchListing(dealerId, masterId, parse(storeListingPatchSchema, body), a, true);
  }

  /** Lock the customer price (or hand it back with sellingPrice: null). */
  @Post("stores/:dealerId/products/:masterId/selling")
  async setSelling(@Headers("authorization") auth: string | undefined, @Param("dealerId") dealerId: string, @Param("masterId") masterId: string, @Body() body: unknown) {
    const a = await this.guard(auth);
    return this.catalog.adminSetSelling(dealerId, masterId, parse(adminStoreSellingSchema, body).sellingPrice, a);
  }

  @Patch("stores/:dealerId/type")
  async setStoreType(@Headers("authorization") auth: string | undefined, @Param("dealerId") dealerId: string, @Body() body: unknown) {
    await this.guard(auth);
    return this.catalog.setStoreType(dealerId, parse(adminStoreTypeSchema, body).storeType);
  }

  // ── imports (admin can run one on a shop's behalf) ──
  @Get("imports")
  async imports(@Headers("authorization") auth: string | undefined, @Query("dealer") dealerId?: string) {
    await this.guard(auth);
    return this.catalog.listImports(dealerId);
  }

  @Get("imports/:id")
  async importDetail(@Headers("authorization") auth: string | undefined, @Param("id") id: string) {
    await this.guard(auth);
    return this.catalog.getImport(undefined, id);
  }

  @Post("stores/:dealerId/imports")
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: 5_000_000 } }))
  async createImport(@Headers("authorization") auth: string | undefined, @Param("dealerId") dealerId: string, @UploadedFile() file: Upload | undefined) {
    const a = await this.guard(auth);
    if (!file?.buffer?.length) throw new BadRequestException("No file");
    const { data: dealer } = await this.supabase.admin.from("dealers").select("store_type").eq("id", dealerId).maybeSingle();
    if (!dealer) throw new BadRequestException("Shop not found");
    return this.catalog.createCsvImport(dealerId, dealer.store_type as Vertical, file.buffer.toString("utf8"), a);
  }

  @Post("imports/:id/rows/:rowId")
  async decideRow(@Headers("authorization") auth: string | undefined, @Param("id") id: string, @Param("rowId") rowId: string, @Body() body: unknown) {
    await this.guard(auth);
    const input = parse(importRowDecisionSchema, body);
    return this.catalog.decideRow(undefined, id, Number(rowId), input.action, input.masterProductId);
  }

  @Post("imports/:id/apply")
  async applyImport(@Headers("authorization") auth: string | undefined, @Param("id") id: string) {
    const a = await this.guard(auth);
    return this.catalog.applyImport(undefined, id, a);
  }
}
