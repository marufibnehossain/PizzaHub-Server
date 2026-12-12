import "dotenv/config";

export const SUBSCRIPTION_PLANS = {
    FREE: "free",
    PREMIUM: "premium",
};

export const FREE_MENU_ITEM_LIMIT = 3;

export const PREMIUM_SUBSCRIPTION = {
    PRICE_CENTS: Number(process.env.PREMIUM_PRICE_CENTS),
    CURRENCY: "usd",
    DURATION_DAYS: Number(process.env.PREMIUM_DURATION_DAYS),
};