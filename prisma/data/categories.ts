import type { ProductKind } from "../../src/modules/products/product-kinds/product-kind.types";

export interface CategorySeed {
  name: string;
  nameBn: string;
  slug: string;
  productKind: ProductKind;
}

export const DEFAULT_CATEGORIES: CategorySeed[] = [
  { name: "Indoor Plants", nameBn: "ইনডোর গাছ", slug: "indoor-plants", productKind: "PLANT" },
  { name: "Outdoor Plants", nameBn: "আউটডোর গাছ", slug: "outdoor-plants", productKind: "PLANT" },
  { name: "Flowering Plants", nameBn: "ফুলের গাছ", slug: "flowering-plants", productKind: "PLANT" },
  { name: "Fruit Plants", nameBn: "ফলের গাছ", slug: "fruit-plants", productKind: "PLANT" },
  { name: "Herbs & Medicinal", nameBn: "ভেষজ ও ঔষধি", slug: "herbs-medicinal", productKind: "PLANT" },
  { name: "Succulents & Cactus", nameBn: "সাকুলেন্ট ও ক্যাকটাস", slug: "succulents-cactus", productKind: "PLANT" },
  { name: "Bonsai", nameBn: "বনসাই", slug: "bonsai", productKind: "PLANT" },
  { name: "Seeds", nameBn: "বীজ", slug: "seeds", productKind: "SEED" },
  { name: "Pots & Planters", nameBn: "পট ও প্লান্টার", slug: "pots-planters", productKind: "CONTAINER" },
  // Note for the owner: this category mixes soil and fertilizer. It is seeded as
  // SOIL; split it into separate SOIL and FERTILIZER categories if both need
  // their own forms.
  { name: "Soil & Fertilizer", nameBn: "মাটি ও সার", slug: "soil-fertilizer", productKind: "SOIL" },
  { name: "Gardening Tools", nameBn: "বাগান সরঞ্জাম", slug: "gardening-tools", productKind: "TOOL" },
];
