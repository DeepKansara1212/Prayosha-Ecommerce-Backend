import { Schema, model, Document, Types } from "mongoose";

export interface IProductShipping {
  weight?: string;
  totalWeight?: string;
  length?: string;
  breadth?: string;
  height?: string;
}

export interface IProductDetails {
  weight?: string;
  length?: string;
  breadth?: string;
  height?: string;
  dimensions?: string;
  size?: string;
  ingredients?: string;
}

interface IRatings {
  average: number;
  count: number;
}

interface IProductCategorySubCategory {
  category: Types.ObjectId;
  subCategory?: Types.ObjectId;
}

export interface IProduct extends Document {
  name: string;
  slug: string;
  sku: string;
  description: string;
  shortDescription?: string;
  price?: number;
  comparePrice?: number;
  costPrice?: number;
  images: string[];
  video?: string;
  category: Types.ObjectId;
  categories?: Types.ObjectId[];
  categorySubCategories?: IProductCategorySubCategory[];
  subCategory?: Types.ObjectId;
  tags: string[];
  chakra?: string;
  shape?: string;
  color?: string;
  purposeTags?: Types.ObjectId[];
  meaningTags?: Types.ObjectId[];
  rudrakshaFaces?: string;
  beadSize?: string;
  stone?: string;
  noOfSticks?: number;
  badge?: "HOT SELLING" | "TRENDING" | "NEW ARRIVAL" | "OUR COLLECTION";
  stock: number;
  lowStockThreshold: number;
  useCategoryShipping: boolean;
  shipping?: IProductShipping;
  productDetails?: IProductDetails;
  careInstructions?: string;
  howToUse?: string;
  metaphysicalProperties?: string;
  isFeatured: boolean;
  isActive: boolean;
  hasFreeGift: boolean;
  ratings: IRatings;
  createdAt: Date;
  updatedAt: Date;
}

const productSchema = new Schema<IProduct>(
  {
    name: { type: String, required: true, trim: true },
    slug: { type: String, required: true, unique: true, lowercase: true },
    sku: { type: String, required: true, unique: true, uppercase: true },
    description: { type: String, required: true },
    shortDescription: { type: String, maxlength: 200 },
    price: { type: Number, min: 0 },
    comparePrice: { type: Number },
    costPrice: { type: Number, select: false },
    images: { type: [String], validate: [(v: string[]) => v.length <= 6, "Max 6 images allowed"] },
    video: { type: String, trim: true },
    category: { type: Schema.Types.ObjectId, ref: "Category", required: true },
    categories: { type: [Schema.Types.ObjectId], ref: "Category", default: undefined },
    categorySubCategories: {
      type: [
        new Schema<IProductCategorySubCategory>(
          {
            category: { type: Schema.Types.ObjectId, ref: "Category", required: true },
            subCategory: { type: Schema.Types.ObjectId, ref: "SubCategory" },
          },
          { _id: false }
        ),
      ],
      default: [],
    },
    subCategory: { type: Schema.Types.ObjectId, ref: "SubCategory" },
    tags: { type: [String], default: [] },
    chakra: { type: String },
    shape: { type: String, trim: true, maxlength: 100 },
    color: { type: String, trim: true, maxlength: 100 },
    purposeTags: { type: [Schema.Types.ObjectId], ref: "Purpose", default: [] },
    meaningTags: { type: [Schema.Types.ObjectId], ref: "Meaning", default: [] },
    rudrakshaFaces: { type: String, trim: true, maxlength: 50 },
    beadSize: { type: String, trim: true, maxlength: 50 },
    stone: { type: String, trim: true, maxlength: 100 },
    noOfSticks: { type: Number, min: 1 },
    badge: { type: String, enum: ["HOT SELLING", "TRENDING", "NEW ARRIVAL", "OUR COLLECTION"] },
    stock: { type: Number, required: true, default: 0, min: 0 },
    lowStockThreshold: { type: Number, default: 5 },
    useCategoryShipping: { type: Boolean, default: true },
    shipping: {
      type: new Schema<IProductShipping>(
        {
          weight: { type: String, trim: true },
          totalWeight: { type: String, trim: true },
          length: { type: String, trim: true },
          breadth: { type: String, trim: true },
          height: { type: String, trim: true },
        },
        { _id: false }
      ),
    },
    productDetails: {
      type: new Schema<IProductDetails>(
        {
          weight: { type: String, trim: true },
          length: { type: String, trim: true },
          breadth: { type: String, trim: true },
          height: { type: String, trim: true },
          dimensions: { type: String, trim: true },
          size: { type: String, trim: true },
          ingredients: { type: String, trim: true },
        },
        { _id: false }
      ),
    },
    careInstructions: { type: String },
    howToUse: { type: String },
    metaphysicalProperties: { type: String },
    isFeatured: { type: Boolean, default: false },
    isActive: { type: Boolean, default: true },
    hasFreeGift: { type: Boolean, default: false },
    ratings: {
      average: { type: Number, default: 0, min: 0, max: 5 },
      count: { type: Number, default: 0 },
    },
  },
  { timestamps: true }
);

// ─── Indexes ──────────────────────────────────────────────────────────────────

productSchema.index({ category: 1 });
productSchema.index({ categories: 1 });
productSchema.index({ purposeTags: 1 });
productSchema.index({ meaningTags: 1 });
productSchema.index({ isFeatured: 1, isActive: 1 });
productSchema.index({ name: "text", description: "text", tags: "text" });

// ─── Pre-save: auto-generate slug from name ───────────────────────────────────

productSchema.pre("validate", function (next) {
  if ((!this.categories || this.categories.length === 0) && this.category) {
    this.categories = [this.category];
  }
  if (!this.slug && this.name) {
    this.slug = this.name
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "");
  }
  next();
});

export const Product = model<IProduct>("Product", productSchema);
