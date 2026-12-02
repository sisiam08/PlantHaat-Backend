import { Injectable } from "@nestjs/common";
import { EventEmitter2 } from "@nestjs/event-emitter";

import { AppException } from "../../common/errors/app.exception";
import { ErrorCode } from "../../common/errors/error-codes";
import { toSlug, toUniqueSlug } from "../../common/utils/slug";
import { PrismaService } from "../../prisma/prisma.service";
import { UploadsService } from "../uploads/uploads.service";
import type { CreateCategoryDto, UpdateCategoryDto } from "./dto/category.dto";

@Injectable()
export class AdminCategoriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly uploads: UploadsService,
    private readonly events: EventEmitter2,
  ) {}

  list() {
    return this.prisma.category.findMany({
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      include: { _count: { select: { products: true, children: true } } },
    });
  }

  async create(dto: CreateCategoryDto) {
    const parent = dto.parentId ? await this.assertParent(dto.parentId) : null;
    const productKind =
      dto.productKind !== undefined ? dto.productKind : (parent?.productKind ?? null);
    const slug = dto.slug
      ? await this.ensureUniqueSlug(toSlug(dto.slug))
      : await this.ensureUniqueSlug(toUniqueSlug(dto.name));
    const created = await this.prisma.$transaction(async (tx) => {
      const category = await tx.category.create({
        data: {
          name: dto.name.trim(),
          nameBn: dto.nameBn ?? null,
          slug,
          parentId: dto.parentId ?? null,
          imageUrl: dto.imageUrl ?? null,
          productKind,
          sortOrder: dto.sortOrder ?? 0,
          isActive: dto.isActive ?? true,
        },
      });
      await this.uploads.attachAssetsInTransaction(tx, [category.imageUrl]);
      return category;
    });
    this.events.emit("category.changed");
    return created;
  }

  async update(id: string, dto: UpdateCategoryDto) {
    const existing = await this.getOrThrow(id);
    if (dto.parentId) {
      if (dto.parentId === id) {
        throw AppException.badRequest(
          ErrorCode.VALIDATION_FAILED,
          "A category cannot be its own parent",
        );
      }
      await this.assertParent(dto.parentId);
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      const category = await tx.category.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.nameBn !== undefined ? { nameBn: dto.nameBn } : {}),
          ...(dto.slug !== undefined ? { slug: toSlug(dto.slug) } : {}),
          ...(dto.parentId !== undefined ? { parentId: dto.parentId } : {}),
          ...(dto.imageUrl !== undefined ? { imageUrl: dto.imageUrl } : {}),
          ...(dto.productKind !== undefined ? { productKind: dto.productKind } : {}),
          ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        },
      });
      // Inherit the new kind to descendants that still carry the old parent kind;
      // a child that was deliberately given another kind is left alone.
      if (dto.productKind !== undefined && dto.productKind !== existing.productKind) {
        const affected = [id];
        let frontier = [id];
        while (frontier.length > 0) {
          const children = await tx.category.findMany({
            where: { parentId: { in: frontier } },
            select: { id: true, productKind: true },
          });
          const inheriting = children
            .filter((child) => child.productKind === existing.productKind)
            .map((child) => child.id);
          if (inheriting.length > 0) {
            await tx.category.updateMany({
              where: { id: { in: inheriting } },
              data: { productKind: dto.productKind },
            });
          }
          affected.push(...inheriting);
          frontier = inheriting;
        }
        // Products that only had the old default (GENERIC) follow the category.
        // Products with an explicit kind are left for the seller to align.
        if (dto.productKind !== null) {
          await tx.product.updateMany({
            where: { categoryId: { in: affected }, kind: "GENERIC" },
            data: { kind: dto.productKind },
          });
        }
      }
      await this.uploads.attachAssetsInTransaction(tx, [category.imageUrl]);
      return category;
    });
    if (existing.imageUrl && existing.imageUrl !== updated.imageUrl) {
      await this.uploads.deleteByUrl(existing.imageUrl);
    }
    this.events.emit("category.changed");
    return updated;
  }

  async remove(id: string): Promise<void> {
    const existing = await this.getOrThrow(id);
    const products = await this.prisma.product.count({ where: { categoryId: id } });
    if (products > 0) {
      throw AppException.conflict(
        ErrorCode.CATEGORY_HAS_PRODUCTS,
        "This category has products; deactivate it instead",
      );
    }
    const children = await this.prisma.category.count({ where: { parentId: id } });
    if (children > 0) {
      throw AppException.conflict(
        ErrorCode.CATEGORY_HAS_PRODUCTS,
        "This category has sub-categories; remove them first",
      );
    }
    await this.prisma.category.delete({ where: { id } });
    await this.uploads.deleteByUrl(existing.imageUrl);
    this.events.emit("category.changed");
  }

  private async assertParent(parentId: string) {
    const parent = await this.prisma.category.findUnique({
      where: { id: parentId },
      select: { id: true, productKind: true },
    });
    if (!parent) {
      throw AppException.badRequest(ErrorCode.VALIDATION_FAILED, "Unknown parent category");
    }
    return parent;
  }

  private async ensureUniqueSlug(slug: string): Promise<string> {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const candidate = attempt === 0 ? slug : `${slug}-${attempt}`;
      const existing = await this.prisma.category.findUnique({
        where: { slug: candidate },
        select: { id: true },
      });
      if (!existing) {
        return candidate;
      }
    }
    return toUniqueSlug(slug);
  }

  private async getOrThrow(id: string) {
    const category = await this.prisma.category.findUnique({
      where: { id },
      select: { id: true, imageUrl: true, productKind: true },
    });
    if (!category) {
      throw AppException.notFound(ErrorCode.NOT_FOUND, "Category not found");
    }
    return category;
  }
}
