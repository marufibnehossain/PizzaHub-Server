import { MENU_STATUS } from "../constants/menu.js";
import { FREE_MENU_ITEM_LIMIT } from "../constants/subscription.js";

export const getFreePlanVisibleItemIds = async (vendorIds, menuItemsCollection) => {
    if (vendorIds.length === 0) return new Set();
    
    const approvedItems = await menuItemsCollection.find({ vendorId: { $in: vendorIds }, status: MENU_STATUS.APPROVED }, { projection: { _id: 1, vendorId: 1 } }).sort({ createdAt: 1, _id: 1 }).toArray();

    const visibleItemIds = new Set();

    const vendorCounts = new Map();

    for (const item of approvedItems) {
        const count = vendorCounts.get(item.vendorId) || 0;
        if (count >= FREE_MENU_ITEM_LIMIT) continue;
        visibleItemIds.add(String(item._id));
        vendorCounts.set(item.vendorId, count + 1);
    }

    return visibleItemIds;
};