import Stripe from "stripe";
import "dotenv/config";

const stripeSecretKey = process.env.STRIPE_SECRET_KEY;

if (!stripeSecretKey || !stripeSecretKey.startsWith("sk_test_")) {
    throw new Error("A valid Stripe test secret key is required.");
}

export const stripe = new Stripe(stripeSecretKey);