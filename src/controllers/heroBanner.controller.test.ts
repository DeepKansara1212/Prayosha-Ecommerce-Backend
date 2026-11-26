import { afterEach, describe, expect, it, vi } from "vitest";
import { Types } from "mongoose";

const { findCategory, findSubCategory } = vi.hoisted(() => ({
  findCategory: vi.fn(),
  findSubCategory: vi.fn(),
}));

vi.mock("../models/heroBanner.model", () => ({ HeroBanner: {} }));
vi.mock("../models/category.model", () => ({
  Category: { findOne: findCategory },
}));
vi.mock("../models/subCategory.model", () => ({
  SubCategory: { findOne: findSubCategory },
}));
vi.mock("../middleware/upload", () => ({
  uploadOriginalToCloudinary: vi.fn(),
  deleteFromCloudinary: vi.fn(),
}));

import { resolveBannerTarget } from "./heroBanner.controller";

afterEach(() => {
  vi.clearAllMocks();
});

describe("resolveBannerTarget", () => {
  it("allows a category destination without a subcategory", async () => {
    const categoryId = new Types.ObjectId();
    findCategory.mockReturnValue({
      select: vi.fn().mockResolvedValue({ _id: categoryId, slug: "bracelets" }),
    });

    await expect(resolveBannerTarget("bracelets", "")).resolves.toEqual({
      category: "bracelets",
    });
    expect(findSubCategory).not.toHaveBeenCalled();
  });

  it("requires a selected subcategory to belong to its category", async () => {
    const categoryId = new Types.ObjectId();
    const subCategoryId = new Types.ObjectId();
    findCategory.mockReturnValue({
      select: vi.fn().mockResolvedValue({ _id: categoryId, slug: "bracelets" }),
    });
    findSubCategory.mockReturnValue({
      select: vi.fn().mockResolvedValue({ _id: subCategoryId }),
    });

    await expect(
      resolveBannerTarget("bracelets", subCategoryId.toString()),
    ).resolves.toEqual({
      category: "bracelets",
      subCategory: subCategoryId,
    });
    expect(findSubCategory).toHaveBeenCalledWith({
      _id: subCategoryId.toString(),
      parentCategory: categoryId,
      isActive: true,
    });
  });

  it("rejects a subcategory that does not belong to the selected category", async () => {
    const categoryId = new Types.ObjectId();
    const subCategoryId = new Types.ObjectId();
    findCategory.mockReturnValue({
      select: vi.fn().mockResolvedValue({ _id: categoryId, slug: "bracelets" }),
    });
    findSubCategory.mockReturnValue({
      select: vi.fn().mockResolvedValue(null),
    });

    await expect(
      resolveBannerTarget("bracelets", subCategoryId.toString()),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it("rejects a subcategory without a category", async () => {
    await expect(
      resolveBannerTarget("", new Types.ObjectId().toString()),
    ).rejects.toMatchObject({ statusCode: 400 });
  });
});
