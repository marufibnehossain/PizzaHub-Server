import { stripe } from "../utils/stripe.js";
import { fulfillPremiumSubscription } from "../utils/fulfillPremiumSubscription.js";

export const stripeWebhook = (mongoClient, userCollection, transactionsCollection) => async (req, res) => {
    const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
    const signature = req.headers["stripe-signature"];

    if (!webhookSecret) {
        console.error("Stripe webhook signing secret is missing.");
        return res.status(500).json({ received: false });
    }

    if (typeof signature !== "string" || !Buffer.isBuffer(req.body)) {
        return res.status(400).json({ received: false, message: "Invalid webhook request." });
    }

    let event;

    try {
        event = stripe.webhooks.constructEvent(req.body, signature, webhookSecret);
    } catch (error) {
        console.error("Stripe signature verification failed:", error.message);
        return res.status(400).json({ received: false, message: "Invalid webhook signature." });
    }

    if (event.type !== "checkout.session.completed") {
        return res.status(200).json({ received: true });
    }

    try {
        const checkoutSession = event.data.object;

        if (checkoutSession.metadata?.application !== "pizzahub" || checkoutSession.metadata?.plan !== "premium") {
            return res.status(200).json({ received: true });
        }

        const verifiedSession = await stripe.checkout.sessions.retrieve(checkoutSession.id);
        const result = await fulfillPremiumSubscription(verifiedSession, mongoClient, userCollection, transactionsCollection);

        console.log(result.alreadyProcessed ? `Stripe session already fulfilled: ${checkoutSession.id}` : `Premium subscription activated: ${checkoutSession.id}`);

        return res.status(200).json({ received: true });
    } catch (error) {
        console.error("Stripe payment fulfillment error:", error.message);
        return res.status(500).json({ received: false });
    }
};