import { Types } from "mongoose";
import { IOrder, Order } from "../models/order.model";
import { User } from "../models/user.model";
import { WalletTransaction } from "../models/walletTransaction.model";
import { calculateCashback } from "../utils/cashbackUtils";

export async function awardDeliveredOrderCashback(
  order: Pick<
    IOrder,
    "_id" | "user" | "status" | "subtotal" | "discount" | "cashbackUsed" | "total" | "cashbackEarned"
  >,
): Promise<number> {
  if (order.status !== "delivered") return 0;

  const existingTransaction = await WalletTransaction.findOne({
    order: order._id,
    type: "earned",
  });
  if (existingTransaction) {
    await Order.updateOne(
      { _id: order._id, cashbackCreditedAt: { $exists: false } },
      { $set: { cashbackCreditedAt: new Date() } },
    );
    return 0;
  }

  const cashbackEarned = calculateCashback(
    order.subtotal - order.discount - order.cashbackUsed,
  );
  const claimedOrder = await Order.findOneAndUpdate(
    {
      _id: order._id,
      status: "delivered",
      cashbackCreditedAt: { $exists: false },
    },
    {
      $set: { cashbackCreditedAt: new Date(), cashbackEarned },
    },
    { new: true },
  );
  if (!claimedOrder) return 0;

  order.cashbackEarned = cashbackEarned;
  if (cashbackEarned > 0) {
    const userId = order.user as Types.ObjectId;
    const updatedUser = await User.findByIdAndUpdate(userId, {
      $inc: { cashbackBalance: cashbackEarned },
    });
    if (!updatedUser) throw new Error(`Cannot award cashback: user ${userId} was not found`);
    await WalletTransaction.create({
      user: userId,
      order: order._id,
      cashbackAmount: cashbackEarned,
      orderTotal: order.total,
      type: "earned",
    });
  }

  return cashbackEarned;
}
