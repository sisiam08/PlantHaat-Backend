import { Controller, Get, Header } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";

import { Public } from "../../common/decorators/public.decorator";
import { ApiEnvelopeResponse } from "../../common/swagger/api-response.decorators";
import { ProductKindsResponseDto } from "./dto/product-kind-response.dto";
import { PRODUCT_KINDS, PRODUCT_KIND_REGISTRY } from "./product-kinds/product-kind.types";

/**
 * The seller form and PDP read the field registry from here instead of keeping
 * a second copy. The payload is static for a deployment, so it is cached for an
 * hour; the client also caches it with TanStack Query.
 */
const PRODUCT_KINDS_RESPONSE = {
  kinds: PRODUCT_KINDS.map((kind) => PRODUCT_KIND_REGISTRY[kind]),
};

@ApiTags("Catalog")
@Controller("product-kinds")
export class ProductKindsController {
  @Public()
  @Get()
  @Header("Cache-Control", "public, max-age=3600")
  @ApiOperation({ summary: "Field registry for every product kind (cached for one hour)" })
  @ApiEnvelopeResponse(ProductKindsResponseDto)
  get() {
    return PRODUCT_KINDS_RESPONSE;
  }
}
