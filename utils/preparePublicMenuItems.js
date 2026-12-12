import { ObjectId } from "mongodb";
import { MENU_STATUS } from "../constants/menu.js";
import { getEffectiveSubscription } from "./getEffectiveSubscription.js";
import { SUBSCRIPTION_PLANS } from "../constants/subscription.js";
import { getFreePlanVisibleItemIds } from "./getFreePlanVisibleItemIds.js";

export const preparePublicMenuItems = async (menuItems, userCollection, menuItemsCollection) => {
    if (menuItems.length === 0) {
        return [];
    }

    const vendorIds = [
        ...new Set(
            menuItems.map((item) => item.vendorId)
        ),
    ];

    const userIds = vendorIds.map((id) =>
        ObjectId.isValid(id)
            ? new ObjectId(id)
            : id
    );

    const vendors = await userCollection.find(
        {
            _id: {
                $in: userIds,
            },
            role: "vendor",
            isBlocked: {
                $ne: true,
            },
        },
        {
            projection: {
                name: 1,
                businessName: 1,
                subscriptionPlan: 1,
                subscriptionExpiresAt: 1,
            },
        }
    ).toArray();

    const freeVendorIds = vendors.filter((vendor) => getEffectiveSubscription(vendor) === SUBSCRIPTION_PLANS.FREE).map((vendor) => String(vendor._id));
    
    const freePlanVisibleItemIds = await getFreePlanVisibleItemIds(freeVendorIds, menuItemsCollection);

    const publicItems = [];

    for (const item of menuItems) {
        if (item.status !== MENU_STATUS.APPROVED) {
            continue;
        }

        const vendor = vendors.find(
            (user) =>
                String(user._id) === item.vendorId
        );

        if (!vendor) {
            continue;
        }

        const effectivePlan = getEffectiveSubscription(vendor);
    
        if (effectivePlan === SUBSCRIPTION_PLANS.FREE && !freePlanVisibleItemIds.has(String(item._id))) {
            continue;
        }

        publicItems.push({
            _id: item._id,
            vendorId: item.vendorId,
            itemName: item.itemName,
            category: item.category,
            description: item.description,
            price: item.price,
            location: item.location,
            images: item.images,
            createdAt: item.createdAt,

            vendor: {
                id: String(vendor._id),
                displayName: vendor.businessName?.trim() || vendor.name,
                subscriptionPlan: effectivePlan,
            },
        });
    }

    return publicItems;
};