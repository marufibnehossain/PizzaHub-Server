import { ObjectId } from "mongodb";
import { SUBSCRIPTION_PLANS } from "../constants/subscription.js";
import { getEffectiveSubscription } from "./getEffectiveSubscription.js";

export const fulfillPremiumSubscription = async (checkoutSession, mongoClient, userCollection, transactionsCollection) => {
    const { vendorId, plan, durationDays, expectedAmount, currency } = checkoutSession.metadata || {};
    const amount = Number(expectedAmount);
    const days = Number(durationDays);

    if (checkoutSession.metadata?.application !== "pizzahub") {
        throw new Error("Invalid payment application.");
    }

    if (!vendorId || plan !== SUBSCRIPTION_PLANS.PREMIUM || checkoutSession.client_reference_id !== vendorId) {
        throw new Error("Invalid subscription metadata.");
    }

    if (checkoutSession.livemode !== false || checkoutSession.mode !== "payment" || checkoutSession.payment_status !== "paid" || checkoutSession.status !== "complete") {
        throw new Error("Checkout payment is not eligible for fulfillment.");
    }

    if (!Number.isSafeInteger(amount) || amount < 50 || !Number.isSafeInteger(days) || days <= 0 || days > 365 || currency !== "usd") {
        throw new Error("Invalid subscription payment configuration.");
    }

    if (checkoutSession.amount_total !== amount || checkoutSession.currency !== currency) {
        throw new Error("Subscription payment amount or currency does not match.");
    }

    const paymentIntentId = checkoutSession.payment_intent;

    if (typeof paymentIntentId !== "string" || !paymentIntentId) {
        throw new Error("Missing Stripe payment identifier.");
    }

    const databaseSession = mongoClient.startSession();

    try {
        return await databaseSession.withTransaction(async () => {
            const existingTransaction = await transactionsCollection.findOne({ stripeSessionId: checkoutSession.id }, { session: databaseSession });

            if (existingTransaction) {
                return { alreadyProcessed: true };
            }

            const vendorFilter = {
                _id: ObjectId.isValid(vendorId) ? new ObjectId(vendorId) : vendorId,
                role: "vendor",
            };

            const vendor = await userCollection.findOne(vendorFilter, { session: databaseSession });

            if (!vendor) {
                throw new Error("Subscription vendor not found.");
            }

            const now = new Date();
            const isPremium = getEffectiveSubscription(vendor) === SUBSCRIPTION_PLANS.PREMIUM;
            const subscriptionStartsAt = isPremium ? new Date(vendor.subscriptionExpiresAt) : now;
            const subscriptionExpiresAt = new Date(subscriptionStartsAt.getTime() + days * 24 * 60 * 60 * 1000);

            const transaction = {
                vendorId,
                vendorName: vendor.businessName?.trim() || vendor.name,
                vendorEmail: vendor.email,
                stripeSessionId: checkoutSession.id,
                paymentIntentId,
                plan: SUBSCRIPTION_PLANS.PREMIUM,
                amount,
                currency,
                status: "paid",
                durationDays: days,
                subscriptionStartsAt,
                subscriptionExpiresAt,
                createdAt: now,
            };

            await transactionsCollection.insertOne(transaction, { session: databaseSession });

            const result = await userCollection.updateOne(
                vendorFilter,
                {
                    $set: {
                        subscriptionPlan: SUBSCRIPTION_PLANS.PREMIUM,
                        subscriptionExpiresAt,
                        updatedAt: now,
                    },
                },
                { session: databaseSession }
            );

            if (result.matchedCount !== 1) {
                throw new Error("Failed to activate Premium subscription.");
            }

            return { alreadyProcessed: false, subscriptionExpiresAt };
        });
    } finally {
        await databaseSession.endSession();
    }
};