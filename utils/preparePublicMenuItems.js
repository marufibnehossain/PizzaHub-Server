import { ObjectId } from "mongodb";
import { MENU_STATUS } from "../constants/menu.js";
import { getEffectiveSubscription } from "./getEffectiveSubscription.js";

export const preparePublicMenuItems = async (menuItems, userCollection) => {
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

    const vendors = await userCollection
        .find(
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
        )
        .toArray();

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
                displayName:
                    vendor.businessName?.trim() ||
                    vendor.name,
                subscriptionPlan:
                    getEffectiveSubscription(vendor),
            },
        });
    }

    return publicItems;
};